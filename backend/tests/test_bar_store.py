"""Tests unitaires de lecture/écriture du cache SQLite, de fusion dédupliquée, d'agrégation 4 h et de filtrage RTH/ETH."""

from pathlib import Path
from typing import Any

import pytest

from app.db import init_db
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.providers.yahoo import aggregate_bars_4h
from app.services.bar_store import BarStoreService


class MockProvider(MarketDataProvider):
    def __init__(self, bars: list[BarModel]) -> None:
        self.bars = bars
        self.fetch_calls = 0

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        self.fetch_calls += 1
        return self.bars

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=100.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


@pytest.mark.asyncio
async def test_bar_store_cache_and_rth_filter(tmp_path: Path):
    db_file = str(tmp_path / "test.db")
    init_db(db_file)

    sample_bars = [
        BarModel(ts=1700000000, open=100, high=102, low=99, close=101, volume=500, session="overnight", trade_date="2026-12-07"),
        BarModel(ts=1700000300, open=101, high=103, low=100, close=102, volume=600, session="pre", trade_date="2026-12-07"),
        BarModel(ts=1700000600, open=102, high=105, low=101, close=104, volume=1500, session="regular", trade_date="2026-12-07"),
        BarModel(ts=1700000900, open=104, high=106, low=103, close=105, volume=700, session="post", trade_date="2026-12-07"),
    ]
    provider = MockProvider(sample_bars)
    store = BarStoreService(provider=provider, db_path=db_file)

    # Le premier tirage doit toucher l'amont et être persisté en base
    resp_eth = await store.get_bars("AAPL", interval="5m", session_mode="eth")
    assert len(resp_eth.bars) == 4
    assert resp_eth.cache_hit is False
    assert provider.fetch_calls == 1

    # Le second tirage non expiré doit toucher directement le cache SQLite
    resp_eth_cached = await store.get_bars("AAPL", interval="5m", session_mode="eth")
    assert len(resp_eth_cached.bars) == 4
    assert resp_eth_cached.cache_hit is True
    assert provider.fetch_calls == 1

    # Le mode RTH ne conserve que la séance regular
    resp_rth = await store.get_bars("AAPL", interval="5m", session_mode="rth")
    assert len(resp_rth.bars) == 1
    assert resp_rth.bars[0].session == "regular"

    # L'insertion d'un horodatage dupliqué doit écraser de façon idempotente, pas croître en double
    store.save_bars("AAPL", "5m", [BarModel(ts=1700000600, open=102, high=108, low=101, close=107, volume=2000, session="regular", trade_date="2026-12-07")])
    merged, _ = store.read_cached_bars("AAPL", "5m", session_mode="eth")
    assert len(merged) == 4
    assert [b for b in merged if b.ts == 1700000600][0].close == 107


def test_aggregate_bars_4h():
    base = 1700006400  # Limite de seau 4h pleine (multiple exact de 14400)
    assert base % (4 * 3600) == 0
    hourly = [
        BarModel(ts=base, open=10, high=12, low=9, close=11, volume=100),
        BarModel(ts=base + 3600, open=11, high=15, low=10, close=14, volume=200),
        BarModel(ts=base + 7200, open=14, high=14.5, low=8, close=13, volume=150),
        BarModel(ts=base + 14400, open=13, high=16, low=12, close=15, volume=300),
    ]
    agg = aggregate_bars_4h("GC=F", hourly)
    assert len(agg) == 2
    assert agg[0].open == 10
    assert agg[0].high == 15
    assert agg[0].low == 8
    assert agg[0].close == 13
    assert agg[0].volume == 450
    assert agg[1].ts == base + 14400
