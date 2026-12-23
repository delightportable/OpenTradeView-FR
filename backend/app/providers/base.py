"""Interface abstraite des sources de données de marché branchables."""

from abc import ABC, abstractmethod
from typing import Any, Literal

from app.models import (
    AnalystRatingsModel,
    BarModel,
    FundamentalsResponse,
    MarketEventModel,
    NewsItemModel,
    QuoteModel,
    SearchResultModel,
)


class MarketDataProvider(ABC):
    """Classe de base des fournisseurs de données de marché."""

    @abstractmethod
    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        """Récupération des bougies historiques pour l'actif et la période indiqués."""

    async def fetch_bars_deep_history(self, symbol: str, interval: str) -> list[BarModel]:
        return await self.fetch_bars(symbol, interval, period=None)

    async def fetch_bars_range(
        self,
        symbol: str,
        interval: str,
        start_ts: int,
        end_ts: int,
        *,
        max_pages: int = 35,
    ) -> list[BarModel]:
        """Récupération de la plage historique de bougies par timestamps Unix de début/fin (recalée par défaut sur les données récentes)."""
        bars = await self.fetch_bars(symbol, interval, period=None)
        return [b for b in bars if start_ts <= b.ts <= end_ts]

    @abstractmethod
    async def fetch_quote(self, symbol: str) -> QuoteModel:
        """Récupération d'un instantané de cotation pour un seul actif."""

    @abstractmethod
    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        """Liste de suggestions d'actifs à rechercher."""

    @abstractmethod
    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        """Récupération des fondamentaux et du profil de l'actif."""

    async def fetch_events(self, symbol: str) -> list[MarketEventModel]:
        return []

    async def fetch_news(self, symbol: str) -> list[NewsItemModel]:
        """Récupération légère du flux de news d'un actif — repli par défaut sur fetch_fundamentals."""
        return (await self.fetch_fundamentals(symbol, "annual")).news

    async def fetch_fundamentals(
        self, symbol: str, period_type: Literal["annual", "quarterly"] = "annual"
    ) -> FundamentalsResponse:
        return FundamentalsResponse(
            symbol=symbol.strip().upper(),
            period_type=period_type,
            income=[],
            balance=[],
            cashflow=[],
            ratings=AnalystRatingsModel(),
            news=[],
        )
