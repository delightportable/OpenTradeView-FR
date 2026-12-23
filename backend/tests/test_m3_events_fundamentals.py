"""Tests unitaires M3 : événements société (E/D/S), trois états financiers complets, notes et interfaces d'actualités."""

from pathlib import Path
from typing import Any, Literal

import pandas as pd
from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.models import (
    AnalystRatingsModel,
    BarModel,
    FinancialPeriodModel,
    FundamentalsResponse,
    MarketEventModel,
    NewsItemModel,
    QuoteModel,
    SearchResultModel,
)
from app.providers.base import MarketDataProvider
from app.providers.yahoo import YahooProvider


class DummyM3Provider(MarketDataProvider):
    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        return []

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=210.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}

    async def fetch_events(self, symbol: str) -> list[MarketEventModel]:
        return [
            MarketEventModel(ts=1700000000, date="2023-11-14", event_type="D", title="Dividende 0,240 $", value=0.24),
            MarketEventModel(ts=1705000000, date="2024-01-11", event_type="E", title="Résultats BPA 2.18", value=2.18),
            MarketEventModel(ts=1710000000, date="2024-03-09", event_type="S", title="Split 4:1", value=4.0),
        ]

    async def fetch_fundamentals(
        self, symbol: str, period_type: Literal["annual", "quarterly"] = "annual"
    ) -> FundamentalsResponse:
        return FundamentalsResponse(
            symbol=symbol.upper(),
            period_type=period_type,
            income=[FinancialPeriodModel(period="2024-09-30", metrics={"revenue": 391e9, "net_income": 93.7e9})],
            balance=[FinancialPeriodModel(period="2024-09-30", metrics={"total_assets": 364e9, "equity": 56.9e9})],
            cashflow=[FinancialPeriodModel(period="2024-09-30", metrics={"operating_cf": 118e9, "free_cf": 108e9})],
            ratings=AnalystRatingsModel(strong_buy=15, buy=20, hold=8, sell=1, target_mean=245.5, recommendation="buy"),
            news=[NewsItemModel(title="Apple publie ses résultats trimestriels", publisher="Reuters", link="https://example.com", published_at=1710000000)],
        )


def test_m3_events_and_fundamentals_routes(tmp_path: Path, monkeypatch):
    db_file = str(tmp_path / "m3.db")
    monkeypatch.setattr(settings, "openview_access_password", "")
    app = create_app(db_path=db_file, provider=DummyM3Provider(), enable_background_tasks=False)

    with TestClient(app) as client:
        ev_resp = client.get("/api/events/AAPL")
        assert ev_resp.status_code == 200
        events = ev_resp.json()
        assert [e["event_type"] for e in events] == ["D", "E", "S"]

        fund_a = client.get("/api/fundamentals/AAPL?period_type=annual")
        assert fund_a.status_code == 200
        data_a = fund_a.json()
        assert data_a["period_type"] == "annual"
        assert data_a["income"][0]["metrics"]["revenue"] == 391e9
        assert data_a["ratings"]["target_mean"] == 245.5
        assert data_a["news"][0]["publisher"] == "Reuters"

        fund_q = client.get("/api/fundamentals/AAPL?period_type=quarterly")
        assert fund_q.status_code == 200
        assert fund_q.json()["period_type"] == "quarterly"


def test_yahoo_statement_extractor_handles_nan():
    df = pd.DataFrame(
        {
            pd.Timestamp("2024-09-30"): [100.0, float("nan")],
            pd.Timestamp("2023-09-30"): [90.0, 20.0],
        },
        index=["Total Revenue", "Net Income"],
    )
    periods = YahooProvider._extract_statement_periods(
        df, {"revenue": ["Total Revenue"], "net_income": ["Net Income"]}
    )
    assert [p.period for p in periods] == ["2023-09-30", "2024-09-30"]
    assert periods[0].metrics["net_income"] == 20.0
    assert periods[1].metrics["net_income"] is None
