"""Routeur de données multi-marchés : préfixes explicites MT5_/DRV_/BIN_/BYBIT_, puis crypto -> OKX, métaux spot -> TV, reste -> Yahoo."""

from __future__ import annotations

import asyncio
from typing import Any, Literal

from app.models import (
    BarModel,
    FundamentalsResponse,
    MarketEventModel,
    NewsItemModel,
    QuoteModel,
    SearchResultModel,
)
from app.providers.base import MarketDataProvider
from app.providers.binance import BinanceProvider
from app.providers.bybit import BybitProvider
from app.providers.deriv import DerivProvider
from app.providers.mt5 import Mt5Provider
from app.providers.okx import OkxProvider
from app.providers.tv_spot import TvSpotProvider
from app.providers.yahoo import YahooProvider
from app.sessions import is_crypto_symbol, is_tv_spot_symbol

CRYPTO_HINT_TOKENS = frozenset({
    "BTC", "ETH", "SOL", "BNB", "XRP", "DOGE", "ADA", "AVAX", "LINK", "DOT",
    "PEPE", "SUI", "TON", "LTC", "ARB", "OP", "OKB", "SHIB", "USDT", "USDC", "SWAP",
})
SPOT_METAL_HINTS = ("XAU", "XAG", "XPT", "XPD", "GOLD", "SILVER", "Or", "Prix de l'or", "Argent", "Prix de l'argent", "Platine", "Palladium")

# Routage par préfixe explicite : le symbole porte sa source (MT5_EURUSD, DRV_FRXEURUSD, BIN_BTCUSDT, BYBIT_BTCUSDT).
PREFIX_TO_ATTR = (
    ("MT5_", "mt5"),
    ("DRV_", "deriv"),
    ("BIN_", "binance"),
    ("BYBIT_", "bybit"),
)


class CompositeMarketDataProvider(MarketDataProvider):
    """Route par préfixe explicite (MT5_/DRV_/BIN_/BYBIT_), puis par classe d'actif : crypto -> OkxProvider, métaux spot -> TvSpotProvider, reste -> YahooProvider."""

    def __init__(
        self,
        yahoo: YahooProvider | None = None,
        okx: OkxProvider | None = None,
        tv_spot: TvSpotProvider | None = None,
        mt5: Mt5Provider | None = None,
        deriv: DerivProvider | None = None,
        binance: BinanceProvider | None = None,
        bybit: BybitProvider | None = None,
    ) -> None:
        self.yahoo = yahoo or YahooProvider()
        self.okx = okx or OkxProvider()
        self.tv_spot = tv_spot or TvSpotProvider()
        self.mt5 = mt5 or Mt5Provider()
        self.deriv = deriv or DerivProvider()
        self.binance = binance or BinanceProvider()
        self.bybit = bybit or BybitProvider()

    def _pick(self, symbol: str) -> MarketDataProvider:
        upper = symbol.strip().upper()
        for prefix, attr in PREFIX_TO_ATTR:
            if upper.startswith(prefix):
                return getattr(self, attr)
        if is_crypto_symbol(symbol):
            return self.okx
        if is_tv_spot_symbol(symbol):
            return self.tv_spot
        return self.yahoo

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        return await self._pick(symbol).fetch_bars(symbol, interval, period=period)

    async def fetch_bars_deep_history(self, symbol: str, interval: str) -> list[BarModel]:
        return await self._pick(symbol).fetch_bars_deep_history(symbol, interval)

    async def fetch_bars_range(
        self,
        symbol: str,
        interval: str,
        start_ts: int,
        end_ts: int,
        *,
        max_pages: int = 35,
    ) -> list[BarModel]:
        return await self._pick(symbol).fetch_bars_range(symbol, interval, start_ts, end_ts, max_pages=max_pages)

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return await self._pick(symbol).fetch_quote(symbol)

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return await self._pick(symbol).fetch_summary(symbol)

    async def fetch_events(self, symbol: str) -> list[MarketEventModel]:
        return await self._pick(symbol).fetch_events(symbol)

    async def fetch_news(self, symbol: str) -> list[NewsItemModel]:
        return await self._pick(symbol).fetch_news(symbol)

    async def fetch_fundamentals(
        self, symbol: str, period_type: Literal["annual", "quarterly"] = "annual"
    ) -> FundamentalsResponse:
        return await self._pick(symbol).fetch_fundamentals(symbol, period_type=period_type)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        q = query.strip().upper()
        yahoo_res, okx_res, tv_res, mt5_res, deriv_res, binance_res, bybit_res = await asyncio.gather(
            self.yahoo.search_symbols(q),
            self.okx.search_symbols(q),
            self.tv_spot.search_symbols(q),
            self.mt5.search_symbols(q),
            self.deriv.search_symbols(q),
            self.binance.search_symbols(q),
            self.bybit.search_symbols(q),
            return_exceptions=True,
        )

        def _items(res: Any) -> list[SearchResultModel]:
            return res if isinstance(res, list) else []

        yahoo_items = [it for it in _items(yahoo_res) if it.market_type != "crypto"]
        okx_items = _items(okx_res)
        tv_items = _items(tv_res)
        fused_items = _items(mt5_res) + _items(deriv_res) + _items(binance_res) + _items(bybit_res)

        if not q:
            return (tv_items[:2] + yahoo_items[:8] + okx_items[:5])[:15]

        prefer_spot = any(tok in q for tok in SPOT_METAL_HINTS)
        prefer_okx = (
            "-USDT" in q
            or "-SWAP" in q
            or "USDT" in q
            or "SWAP" in q
            or q in CRYPTO_HINT_TOKENS
            or any(q.startswith(tok + "-") for tok in CRYPTO_HINT_TOKENS)
        )
        base_order = tv_items + yahoo_items + okx_items
        ordered = fused_items + ((okx_items + base_order) if prefer_okx else base_order)

        merged: list[SearchResultModel] = []
        seen: set[str] = set()
        for item in ordered:
            if item.symbol in seen:
                continue
            seen.add(item.symbol)
            merged.append(item)
        return merged[:25]
