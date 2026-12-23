"""Flux Bybit public v5 : perpétuels linéaires, spot et inverse — bougies + tickers (sans clé).

Portage depuis TradeX (AGPL-3.0). Convention de symboles : BYBIT_<SYM> linéaire,
BYBIT_S_<SYM> spot, BYBIT_I_<SYM> inverse (format TradeX conservé).
Note TradeX : Bybit bloque certains pays et IP de centre de données — réseau résidentiel OK.
"""

from __future__ import annotations

import time
from typing import Any

from app.core.http_safe import get_http_client
from app.core.indicators import clean_float
from app.core.timeframes import aggregate_bars
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.sessions import classify_bar_session, get_current_market_status

_PREFIX = "BYBIT_"
_REST = "https://api.bybit.com/v5/market"
_TF_MAP = {
    "1m": "1", "3m": "3", "5m": "5", "15m": "15", "30m": "30",
    "1h": "60", "2h": "120", "4h": "240", "6h": "360", "12h": "720",
    "1d": "D", "1wk": "W", "1mo": "M",
}
_RESAMPLE_MAP = {"2m": ("1m", 120), "10m": ("5m", 600)}

_POPULAR: list[tuple[str, str, str]] = [
    ("BYBIT_BTCUSDT", "Bitcoin / USDT perpétuel (Bybit)", "SWAP"),
    ("BYBIT_ETHUSDT", "Ethereum / USDT perpétuel (Bybit)", "SWAP"),
    ("BYBIT_S_BTCUSDT", "Bitcoin / USDT spot (Bybit)", "SPOT"),
]


def _parse_symbol(symbol: str) -> tuple[str, str]:
    raw = symbol.strip().upper()[len(_PREFIX):]
    cat = "linear"
    if raw.startswith("S_"):
        return raw[2:], "spot"
    if raw.startswith("I_"):
        return raw[2:], "inverse"
    return raw, cat


class BybitProvider(MarketDataProvider):
    """Adaptateur Bybit public REST v5."""

    async def _get(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        resp = await get_http_client().get(f"{_REST}{path}", params=params, timeout=15.0)
        resp.raise_for_status()
        data = resp.json()
        if not isinstance(data, dict) or data.get("retCode"):
            msg = data.get("retMsg", "erreur Bybit") if isinstance(data, dict) else "réponse invalide"
            raise RuntimeError(f"Bybit : {msg}")
        return data

    def _parse(self, sym: str, rows: list[Any], interval: str) -> list[BarModel]:
        # choice: session 24x7 via suffixe -USDT (produits bourse crypto, cf. BinanceProvider).
        session_sym = sym.replace("_", "-") + "-USDT" if not sym.endswith("-USDT") else sym
        out: dict[int, BarModel] = {}
        for k in rows:
            try:
                ts = int(k[0]) // 1000
                o, h, l, c = (clean_float(k[i]) for i in (1, 2, 3, 4))
                v = clean_float(k[5], 0.0) or 0.0 if len(k) > 5 else 0.0
            except (TypeError, ValueError, IndexError):
                continue
            if o is None or h is None or l is None or c is None or o <= 0:
                continue
            session, trade_date = classify_bar_session(session_sym, ts, interval=interval)
            out[ts] = BarModel(
                ts=ts, open=o, high=max(o, h, l, c), low=min(o, h, l, c),
                close=c, volume=max(0.0, v), session=session, trade_date=trade_date,
            )
        return [out[t] for t in sorted(out)]

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None, *, _pages: int = 1) -> list[BarModel]:
        sym, cat = _parse_symbol(symbol)
        spec = _RESAMPLE_MAP.get(interval)
        base_iv = spec[0] if spec else interval
        bybit_iv = _TF_MAP.get(base_iv)
        if not bybit_iv:
            raise ValueError(f"Intervalle Bybit non supporté : {interval}")
        params: dict[str, Any] = {"category": cat, "symbol": sym, "interval": bybit_iv, "limit": 1000}
        data = await self._get("/kline", params)
        rows: list[Any] = (data.get("result") or {}).get("list") or []
        all_rows: list[Any] = list(rows)
        for _ in range(max(0, _pages - 1)):
            if not all_rows:
                break
            oldest_ms = min(int(k[0]) for k in all_rows if isinstance(k, (list, tuple)) and len(k) > 0)
            params["end"] = str(oldest_ms - 1)
            data = await self._get("/kline", params)
            more: list[Any] = (data.get("result") or {}).get("list") or []
            if not more:
                break
            all_rows = list(more) + all_rows
        bars = self._parse(sym, all_rows, base_iv)
        return aggregate_bars(sym, bars, spec[1], interval) if spec else bars

    async def fetch_bars_deep_history(self, symbol: str, interval: str) -> list[BarModel]:
        return await self.fetch_bars(symbol, interval, period=None, _pages=4)

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        sym, cat = _parse_symbol(symbol)
        data = await self._get("/tickers", {"category": cat, "symbol": sym})
        rows = (data.get("result") or {}).get("list") or []
        if not rows or not isinstance(rows[0], dict):
            raise RuntimeError(f"Bybit : cotation indisponible pour {sym}")
        item = rows[0]
        price = clean_float(item.get("lastPrice"))
        if price is None or price <= 0:
            raise RuntimeError(f"Bybit : prix invalide pour {sym}")
        prev_close = clean_float(item.get("prevPrice24h"))
        pct = clean_float(item.get("price24hPcnt"))
        # choice: si prevPrice24h absent, reconstruction depuis la variation 24h (pct en %).
        if prev_close is None and pct is not None and (100.0 + pct) != 0:
            prev_close = price / (1.0 + pct / 100.0)
        change = (price - prev_close) if (prev_close and prev_close > 0) else None
        change_pct = ((change / prev_close) * 100.0) if (change is not None and prev_close) else pct
        # choice: session 24x7 via suffixe -USDT.
        session_sym = sym if sym.endswith("-USDT") else sym + "-USDT"
        status = get_current_market_status(session_sym)
        return QuoteModel(
            symbol=symbol.strip().upper(), name=sym, price=price, prev_close=prev_close,
            change=change, change_percent=change_pct, market_type=status["market_type"],
            session=status["session"], session_label=status["session_label"],
            currency="USDT" if sym.endswith("USDT") else "USD", updated_at=int(time.time()),
        )

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        sym, cat = _parse_symbol(symbol)
        data = await self._get("/tickers", {"category": cat, "symbol": sym})
        rows = (data.get("result") or {}).get("list") or []
        item = rows[0] if rows and isinstance(rows[0], dict) else {}
        price = clean_float(item.get("lastPrice"))
        session_sym = sym if sym.endswith("-USDT") else sym + "-USDT"
        return {
            "symbol": symbol.strip().upper(), "name": sym, "exchange": "Bybit",
            "sector": "Crypto", "industry": cat, "currency": "USDT" if sym.endswith("USDT") else "USD",
            "price": price, "prev_close": clean_float(item.get("prevPrice24h")),
            "day_high": clean_float(item.get("highPrice24h")),
            "day_low": clean_float(item.get("lowPrice24h")),
            **get_current_market_status(session_sym),
        }

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        q = query.strip().upper()
        out = [
            SearchResultModel(symbol=s, name=n, exchange="Bybit", quote_type=qt, market_type="crypto")
            for s, n, qt in _POPULAR
        ]
        if not q:
            return out[:10]
        return [it for it in out if q in it.symbol or q in it.name.upper()][:20]
