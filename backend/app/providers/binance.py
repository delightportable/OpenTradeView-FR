"""Flux Binance public : bougies spot et futures USD-M + tickers 24h (sans clé).

Portage depuis TradeX (AGPL-3.0) — mapping métaux via futures USD-M (testé par TradeX le 2026-11-23).
Convention de symboles OpenView : BIN_<PAIRE> spot (BIN_BTC-USDT), BIN_<PAIRE>-SWAP futures.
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

_PREFIX = "BIN_"
_SPOT_REST = "https://api.binance.com/api/v3"
_FUT_REST = "https://fapi.binance.com/fapi/v1"
_TF_MAP = {
    "1m": "1m", "3m": "3m", "5m": "5m", "15m": "15m", "30m": "30m",
    "1h": "1h", "2h": "2h", "4h": "4h", "6h": "6h", "12h": "12h",
    "1d": "1d", "1wk": "1w", "1mo": "1M",
}
_RESAMPLE_MAP = {"2m": ("1m", 120), "10m": ("5m", 600)}

# choice: métaux via futures USD-M d'après le mapping TradeX (XAUUSD→XAUUSDT, XAGUSD→XAGUSDT).
_METAL_ALIAS = {"XAUUSD": "XAUUSDT", "XAGUSD": "XAGUSDT"}

_POPULAR: list[tuple[str, str, str]] = [
    ("BTC-USDT", "Bitcoin / Tether (spot)", "SPOT"),
    ("ETH-USDT", "Ethereum / Tether (spot)", "SPOT"),
    ("SOL-USDT", "Solana / Tether (spot)", "SPOT"),
    ("XAUUSD", "Or (futures USD-M)", "SWAP"),
]


def _quote_currency(core: str) -> str:
    for ccy in ("USDT", "USDC", "USD", "BTC", "ETH", "EUR"):
        if core.endswith(ccy):
            return ccy
    return "USD"


class BinanceProvider(MarketDataProvider):
    """Adaptateur Binance public REST (spot + futures USD-M)."""

    @staticmethod
    def _parse_symbol(symbol: str) -> tuple[str, bool]:
        raw = symbol.strip().upper()[len(_PREFIX):]
        is_fut = raw.endswith("-SWAP")
        core = raw[:-5] if is_fut else raw
        if not is_fut and core in _METAL_ALIAS:
            return _METAL_ALIAS[core], True
        return core.replace("-", ""), is_fut

    async def _get(self, url: str, params: dict[str, Any]) -> Any:
        resp = await get_http_client().get(url, params=params, timeout=15.0)
        resp.raise_for_status()
        return resp.json()

    def _parse(self, core: str, rows: list[Any], interval: str) -> list[BarModel]:
        # choice: produits bourse crypto (métaux futures inclus) → session 24x7 via suffixe -USDT.
        session_sym = core + "-USDT"
        out: dict[int, BarModel] = {}
        for k in rows:
            try:
                ts = int(k[0]) // 1000
                o, h, l, c = (clean_float(k[i]) for i in (1, 2, 3, 4))
                v = clean_float(k[5], 0.0) or 0.0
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
        core, is_fut = self._parse_symbol(symbol)
        spec = _RESAMPLE_MAP.get(interval)
        base_iv = spec[0] if spec else interval
        binance_iv = _TF_MAP.get(base_iv)
        if not binance_iv:
            raise ValueError(f"Intervalle Binance non supporté : {interval}")
        url = f"{_FUT_REST if is_fut else _SPOT_REST}/klines"
        rows = await self._get(url, {"symbol": core, "interval": binance_iv, "limit": 1000})
        all_rows: list[Any] = list(rows) if isinstance(rows, list) else []
        for _ in range(max(0, _pages - 1)):
            if not all_rows:
                break
            end_ms = int(all_rows[0][0]) - 1
            more = await self._get(url, {"symbol": core, "interval": binance_iv, "limit": 1000, "endTime": end_ms})
            if not isinstance(more, list) or not more:
                break
            all_rows = list(more) + all_rows
        bars = self._parse(core, all_rows, base_iv)
        return aggregate_bars(core, bars, spec[1], interval) if spec else bars

    async def fetch_bars_deep_history(self, symbol: str, interval: str) -> list[BarModel]:
        return await self.fetch_bars(symbol, interval, period=None, _pages=4)

    async def _ticker(self, core: str, is_fut: bool) -> dict[str, Any]:
        url = f"{_FUT_REST if is_fut else _SPOT_REST}/ticker/24hr"
        data = await self._get(url, {"symbol": core})
        if not isinstance(data, dict):
            raise RuntimeError(f"Binance : ticker invalide pour {core}")
        return data

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        core, is_fut = self._parse_symbol(symbol)
        data = await self._ticker(core, is_fut)
        price = clean_float(data.get("lastPrice"))
        if price is None or price <= 0:
            raise RuntimeError(f"Binance : cotation indisponible pour {core}")
        change = clean_float(data.get("priceChange"))
        prev_close = (price - change) if (change is not None and (price - change) > 0) else None
        change_pct = clean_float(data.get("priceChangePercent"))
        status = get_current_market_status(core + "-USDT")
        return QuoteModel(
            symbol=symbol.strip().upper(), name=core, price=price, prev_close=prev_close,
            change=change, change_percent=change_pct, market_type=status["market_type"],
            session=status["session"], session_label=status["session_label"],
            currency=_quote_currency(core), updated_at=int(time.time()),
        )

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        core, is_fut = self._parse_symbol(symbol)
        data = await self._ticker(core, is_fut)
        quote = QuoteModel(
            symbol=symbol.strip().upper(), name=core,
            price=clean_float(data.get("lastPrice")) or 0.0,
            currency=_quote_currency(core), updated_at=int(time.time()),
        )
        return {
            "symbol": quote.symbol, "name": core, "exchange": "Binance",
            "sector": "Crypto", "industry": "Futures USD-M" if is_fut else "Spot",
            "currency": quote.currency, "price": quote.price,
            "prev_close": clean_float(data.get("priceChange")),
            "day_high": clean_float(data.get("highPrice")),
            "day_low": clean_float(data.get("lowPrice")),
            **get_current_market_status(core + "-USDT"),
        }

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        q = query.strip().upper()
        out = [
            SearchResultModel(symbol=_PREFIX + s, name=n, exchange="Binance", quote_type=qt, market_type="crypto")
            for s, n, qt in _POPULAR
        ]
        if not q:
            return out[:10]
        return [it for it in out if q in it.symbol or q in it.name.upper()][:20]
