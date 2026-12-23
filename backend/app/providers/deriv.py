"""Flux Deriv public (gratuit, sans clé) : forex, métaux précieux et indices en temps réel.

Portage depuis TradeX (AGPL-3.0) — requêtes WebSocket `ticks_history` / `active_symbols`.
"""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any

from websockets.asyncio.client import connect as async_ws_connect

from app.core.cache import TTLCache
from app.core.indicators import clean_float
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.sessions import classify_bar_session, get_current_market_status

DERIV_WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public"
_PREFIX = "DRV_"

# choice: granularités Deriv en secondes (map complète des intervalles OpenView) ;
# si une granularité est refusée par l'API, l'intervalle échoue proprement (RuntimeError).
_GRANULARITY = {
    "1m": 60, "2m": 120, "3m": 180, "5m": 300, "10m": 600, "15m": 900, "30m": 1800,
    "1h": 3600, "2h": 7200, "4h": 14400, "6h": 21600, "12h": 43200,
    "1d": 86400, "1wk": 604800, "1mo": 2592000,
}

# choice: classification session = forex ("=X") pour tous les symboles Deriv (FX/CFD/métaux/indices) :
# plus proche disponible dans OpenView ; le crypto Deriv est rare et traité pareil.
_MARKET_MAP = {"forex": "forex", "commodities": "futures", "indices": "futures", "cryptocurrency": "crypto"}

_FALLBACK_CATALOG: list[tuple[str, str]] = [
    ("frxEURUSD", "Euro / US Dollar (Forex)"),
    ("frxGBPUSD", "British Pound / US Dollar (Forex)"),
    ("frxUSDJPY", "US Dollar / Japanese Yen (Forex)"),
    ("frxXAUUSD", "Gold / USD (spot)"),
    ("frxXAGUSD", "Silver / USD (spot)"),
    ("OTC_FCHI", "France 40 (CAC index)"),
]

_METAL_BASES = {"XAUUSD", "XAGUSD", "XPTUSD", "XPDUSD"}


def _normalize(base: str) -> str:
    # choice: les symboles Deriv portent un préfixe d'échange (frx/cry/OTC_) — confirmé via
    # active_symbols le 2026-12-22 ; normalisation des paires nues pour symboles conviviaux.
    if base.startswith(("FRX", "CRY", "OTC_")):
        return base
    if len(base) == 6 and base.isalpha():
        return "frx" + base
    if base in _METAL_BASES:
        return "frx" + base
    return base


class DerivProvider(MarketDataProvider):
    """Adaptateur Deriv public via WebSocket options (sans authentification)."""

    def __init__(self) -> None:
        self._rid = 0
        self._catalog: TTLCache[str, list[SearchResultModel]] = TTLCache(maxsize=1, default_ttl=3600.0)

    async def _request(self, req: dict[str, Any], *, timeout: float = 20.0) -> dict[str, Any]:
        self._rid += 1
        rid = self._rid
        async with async_ws_connect(DERIV_WS_URL, open_timeout=10) as ws:
            await ws.send(json.dumps({**req, "req_id": rid}))
            while True:
                raw = await asyncio.wait_for(ws.recv(), timeout=timeout)
                if isinstance(raw, bytes):
                    raw = raw.decode("utf-8", errors="ignore")
                r = json.loads(raw)
                if r.get("req_id") in (rid, None):
                    if r.get("error"):
                        raise RuntimeError(f"Deriv : {r['error'].get('message')}")
                    return r

    @staticmethod
    def _base(symbol: str) -> str:
        return _normalize(symbol.strip().upper()[len(_PREFIX):])

    def _parse(self, base: str, candles: list[Any], interval: str) -> list[BarModel]:
        out: dict[int, BarModel] = {}
        for c in candles:
            if not isinstance(c, dict):
                continue
            try:
                ts = int(c["epoch"])
                o, h, l, cl = (clean_float(c[k]) for k in ("open", "high", "low", "close"))
            except (KeyError, TypeError, ValueError):
                continue
            if o is None or h is None or l is None or cl is None or o <= 0:
                continue
            session, trade_date = classify_bar_session(base + "=X", ts, interval=interval)
            out[ts] = BarModel(
                ts=ts, open=o, high=max(o, h, l, cl), low=min(o, h, l, cl),
                close=cl, volume=0.0, session=session, trade_date=trade_date,
            )
        return [out[t] for t in sorted(out)]

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        base = self._base(symbol)
        gran = _GRANULARITY.get(interval)
        if not gran:
            raise ValueError(f"Intervalle Deriv non supporté : {interval}")
        r = await self._request({
            "ticks_history": base, "style": "candles", "granularity": gran,
            "count": 1000 if period is None else 500, "end": "latest", "adjust_start_time": 1,
        })
        return self._parse(base, r.get("candles") or [], interval)

    async def fetch_bars_deep_history(self, symbol: str, interval: str) -> list[BarModel]:
        # choice: Deriv répond ≤ 1000 bougies/requête → fenêtres parallèles asyncio
        # (une connexion par fenêtre), motif du pool TradeX adapté à l'asynchrone.
        base = self._base(symbol)
        gran = _GRANULARITY.get(interval)
        if not gran:
            raise ValueError(f"Intervalle Deriv non supporté : {interval}")
        now = int(time.time())
        now -= now % gran
        span = 1000 * gran
        ends = [now - k * span for k in range(5)]
        results = await asyncio.gather(*[
            self._request({
                "ticks_history": base, "style": "candles", "granularity": gran,
                "start": end - span, "end": end, "count": 1000,
            })
            for end in ends
        ], return_exceptions=True)
        bars: dict[int, BarModel] = {}
        for r in results:
            if isinstance(r, Exception):
                continue
            for b in self._parse(base, r.get("candles") or [], interval):
                bars[b.ts] = b
        return [bars[t] for t in sorted(bars)][-5000:]

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        base = self._base(symbol)
        # choice: clôture de la bougie 1m courante comme prix — requête unique sans abonnement tick.
        r = await self._request({
            "ticks_history": base, "style": "candles", "granularity": 60,
            "count": 2, "end": "latest",
        })
        candles = r.get("candles") or []
        price = clean_float(candles[-1].get("close")) if candles else None
        prev_close = clean_float(candles[-2].get("close")) if len(candles) > 1 else None
        if price is None or price <= 0:
            raise RuntimeError(f"Deriv : cotation indisponible pour {base}")
        change = (price - prev_close) if (prev_close and prev_close > 0) else None
        change_pct = ((change / prev_close) * 100.0) if (change is not None and prev_close) else None
        # choice: devise = 3 dernières lettres de la paire FX (EURUSD→USD, USDJPY→JPY) ; sinon USD.
        currency = base[-3:] if len(base) == 6 and base.isalpha() else "USD"
        status = get_current_market_status(base + "=X")
        return QuoteModel(
            symbol=symbol.strip().upper(), name=base, price=price, prev_close=prev_close,
            change=change, change_percent=change_pct, market_type=status["market_type"],
            session=status["session"], session_label=status["session_label"],
            currency=currency, updated_at=int(time.time()),
        )

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        quote = await self.fetch_quote(symbol)
        base = self._base(symbol)
        return {
            "symbol": quote.symbol, "name": base, "exchange": "Deriv", "sector": "CFD",
            "industry": "Flux Deriv public", "currency": quote.currency,
            "price": quote.price, "prev_close": quote.prev_close,
            "day_high": None, "day_low": None,
            **get_current_market_status(base + "=X"),
        }

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        q = query.strip().upper()
        try:
            cached = self._catalog.get("all")
            if cached is not None:
                catalog = cached
            else:
                r = await self._request({"active_symbols": "brief"})
                catalog = []
                for s in r.get("active_symbols") or []:
                    market = _MARKET_MAP.get(s.get("market"))
                    sym = str(s.get("underlying_symbol") or "").strip().upper()
                    if not market or not sym:
                        continue
                    catalog.append(SearchResultModel(
                        symbol=_PREFIX + sym,
                        name=str(s.get("underlying_symbol_name") or sym),
                        exchange="Deriv", quote_type="CFD", market_type=market,
                    ))
                if catalog:
                    self._catalog.set("all", catalog)
        except Exception:
            catalog = []
        if not catalog:
            catalog = [
                SearchResultModel(symbol=_PREFIX + s, name=n, exchange="Deriv", quote_type="CFD", market_type="forex")
                for s, n in _FALLBACK_CATALOG
            ]
        if not q:
            return catalog[:10]
        matches = [it for it in catalog if q in it.symbol or q in it.name.upper()]
        return matches[:20]
