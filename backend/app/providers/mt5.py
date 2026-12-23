"""Flux Vantage MT5 (compte réel, terminal local) : forex, métaux, indices, actions US, crypto CFD.

Portage de l'intégration MT5 de TradeX (AGPL-3.0) vers le contrat MarketDataProvider d'OpenView.
Convention de symboles : MT5_<SYMBOLE_COURTIER> — ex. MT5_EURUSD, MT5_XAUUSD+, MT5_AAPL.
Le terminal se connecte en auto-login ; les identifiants .env ne servent que de repli.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any, Callable

import MetaTrader5 as mt5

from app.config import settings
from app.core.cache import TTLCache
from app.core.indicators import clean_float
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.sessions import classify_bar_session, detect_market_type, get_current_market_status

_PREFIX = "MT5_"

_TIMEFRAME_MAP: dict[str, int] = {
    "1m": mt5.TIMEFRAME_M1, "2m": mt5.TIMEFRAME_M2, "3m": mt5.TIMEFRAME_M3,
    "5m": mt5.TIMEFRAME_M5, "10m": mt5.TIMEFRAME_M10, "15m": mt5.TIMEFRAME_M15,
    "30m": mt5.TIMEFRAME_M30, "1h": mt5.TIMEFRAME_H1, "2h": mt5.TIMEFRAME_H2,
    "4h": mt5.TIMEFRAME_H4, "6h": mt5.TIMEFRAME_H6, "12h": mt5.TIMEFRAME_H12,
    "1d": mt5.TIMEFRAME_D1, "1wk": mt5.TIMEFRAME_W1, "1mo": mt5.TIMEFRAME_MN1,
}

# choice: noms d'indices Vantage relevés le 2026-12-23 (symbole par symbole) ; variantes « ft » incluses.
_INDEX_NAMES = {"SPX", "NAS100", "NAS100FT", "GER40", "GER40FT", "UK100", "UK100FT", "NIKKEI225", "BVSPX"}


def _session_symbol(base: str) -> str:
    # choice: heuristique de classification pour les sessions (approximation v1 assumée) :
    # paire FX nue -> forex ; métaux/indices -> futures ; crypto -> 24x7 ; actions -> règles US par défaut.
    u = base.strip().upper()
    if len(u) == 6 and u.isalpha():
        return u + "=X"
    if u.startswith(("XAU", "XAG", "XPT", "XPD")):
        return u + "=F"
    if u in _INDEX_NAMES:
        return u + "=F"
    if u.startswith(("BTC", "ETH")) and 6 <= len(u) <= 8 and u.isalpha():
        return u + "-USDT"
    return u


def _quote_currency(base: str) -> str:
    u = base.strip().upper()
    return u[-3:] if len(u) == 6 and u.isalpha() else "USD"


class Mt5Provider(MarketDataProvider):
    """Adaptateur MetaTrader5 local (paquet Python synchrone -> asyncio.to_thread)."""

    def __init__(self) -> None:
        self._ready = False
        self._symbols_cache: TTLCache[str, list[str]] = TTLCache(maxsize=1, default_ttl=3600.0)

    def _ensure(self) -> None:
        if self._ready:
            return
        path = settings.openview_mt5_terminal_path
        if not mt5.initialize(path=path):
            raise RuntimeError(f"MT5 initialize KO ({path}) : {mt5.last_error()}")
        if mt5.account_info() is None:
            login = settings.openview_mt5_login
            if not login:
                raise RuntimeError("MT5 : aucun compte connecté et OPENVIEW_MT5_LOGIN absent du .env")
            ok = mt5.login(login=login, password=settings.openview_mt5_password,
                           server=settings.openview_mt5_server or None)
            if not ok:
                raise RuntimeError(f"MT5 login KO : {mt5.last_error()}")
        self._ready = True

    async def _call(self, fn: Callable[..., Any], *args: Any) -> Any:
        await asyncio.to_thread(self._ensure)
        result = await asyncio.to_thread(fn, *args)
        if result is None:
            # choice: un résultat None indique une erreur terminal/symbole ; on réinitialise
            # la connexion pour la tentative suivante (reconnexion paresseuse).
            err = mt5.last_error()
            self._ready = False
            raise RuntimeError(f"MT5 : {getattr(fn, '__name__', fn)} KO {err}")
        return result

    def _parse(self, base: str, rates: Any, interval: str) -> list[BarModel]:
        session_sym = _session_symbol(base)
        out: dict[int, BarModel] = {}
        for r in rates:
            try:
                ts = int(r["time"])
                o, h, l, c = (clean_float(r["open"]), clean_float(r["high"]),
                              clean_float(r["low"]), clean_float(r["close"]))
            except (TypeError, ValueError, IndexError, KeyError):
                continue
            if o is None or h is None or l is None or c is None or o <= 0:
                continue
            vol_raw = r["real_volume"] if r["real_volume"] else r["tick_volume"]
            vol = max(0.0, clean_float(vol_raw, 0.0) or 0.0)
            session, trade_date = classify_bar_session(session_sym, ts, interval=interval)
            out[ts] = BarModel(
                ts=ts, open=o, high=max(o, h, l, c), low=min(o, h, l, c),
                close=c, volume=vol, session=session, trade_date=trade_date,
            )
        return [out[t] for t in sorted(out)]

    @staticmethod
    def _base(symbol: str) -> str:
        return symbol.strip().upper()[len(_PREFIX):]

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        base = self._base(symbol)
        tf = _TIMEFRAME_MAP.get(interval)
        if tf is None:
            raise ValueError(f"Intervalle MT5 non supporté : {interval}")
        count = 1000 if period is None else 500
        rates = await self._call(mt5.copy_rates_from_pos, base, tf, 0, count)
        return self._parse(base, rates, interval)

    async def fetch_bars_deep_history(self, symbol: str, interval: str) -> list[BarModel]:
        base = self._base(symbol)
        tf = _TIMEFRAME_MAP.get(interval)
        if tf is None:
            raise ValueError(f"Intervalle MT5 non supporté : {interval}")
        rates = await self._call(mt5.copy_rates_from_pos, base, tf, 0, 5000)
        return self._parse(base, rates, interval)

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        base = self._base(symbol)
        tick = await self._call(mt5.symbol_info_tick, base)
        price = clean_float(tick.last)
        if price is None or price <= 0:
            price = clean_float(tick.bid)
        if price is None or price <= 0:
            raise RuntimeError(f"MT5 : cotation indisponible pour {base}")
        status = get_current_market_status(_session_symbol(base))
        return QuoteModel(
            symbol=symbol.strip().upper(), name=base, price=price, prev_close=None,
            change=None, change_percent=None, market_type=status["market_type"],
            session=status["session"], session_label=status["session_label"],
            currency=_quote_currency(base), updated_at=int(time.time()),
        )

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        base = self._base(symbol)
        info = await self._call(mt5.symbol_info, base)
        tick = await self._call(mt5.symbol_info_tick, base)
        price = clean_float(tick.last) if tick is not None else None
        description = getattr(info, "description", "") or base
        return {
            "symbol": symbol.strip().upper(), "name": description, "exchange": "Vantage",
            "sector": "CFD courtier", "industry": detect_market_type(_session_symbol(base)),
            "currency": _quote_currency(base), "price": price, "prev_close": None,
            "day_high": None, "day_low": None,
            **get_current_market_status(_session_symbol(base)),
        }

    async def _load_symbol_names(self) -> list[str]:
        cached = self._symbols_cache.get("all")
        if cached is not None:
            return cached
        syms = await self._call(mt5.symbols_get, "*")
        names = [s.name for s in syms] if syms is not None else []
        if names:
            self._symbols_cache.set("all", names)
        return names

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        q = query.strip().upper()
        try:
            names = await self._load_symbol_names()
        except Exception:
            names = []
        if not names:
            names = ["EURUSD", "XAUUSD+", "SPX", "NAS100", "AAPL", "BTCUSD"]

        def _result(name: str) -> SearchResultModel:
            return SearchResultModel(
                symbol=_PREFIX + name, name=name, exchange="Vantage", quote_type="CFD",
                market_type=detect_market_type(_session_symbol(name)),
            )

        if not q:
            return [_result(n) for n in names[:10]]
        matches = [n for n in names if q in n.upper()][:25]
        return [_result(n) for n in matches]
