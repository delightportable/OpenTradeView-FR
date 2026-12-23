"""Tests des adaptateurs OKX spot et perpétuel, du routeur Composite et du flux temps réel OKX WS (100 % mocké, zéro réseau)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from app.db import init_db
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.providers.composite import CompositeMarketDataProvider
from app.providers.okx import OkxProvider, parse_okx_candles
from app.services.bar_store import BarStoreService
from app.services.okx_live import OkxLiveClient, normalize_okx_ticker
from app.services.streamer import QuoteStreamer
from app.sessions import (
    detect_market_type,
    is_crypto_swap_symbol,
    is_crypto_symbol,
    to_okx_inst_id,
)


def test_crypto_symbol_classification_and_okx_mapping():
    for sym in ("BTC-USD", "ETH-USDT", "BTC-USDT-SWAP", "ETH-USD-SWAP", "SOL-USDC-SWAP"):
        assert detect_market_type(sym) == "crypto"
        assert is_crypto_symbol(sym) is True
    assert detect_market_type("AAPL") == "us_equity"
    assert is_crypto_symbol("AAPL") is False
    assert is_crypto_swap_symbol("BTC-USDT-SWAP") is True
    assert is_crypto_swap_symbol("BTC-USD") is False

    assert to_okx_inst_id("btc-usd") == "BTC-USDT"
    assert to_okx_inst_id("eth-usdt") == "ETH-USDT"
    assert to_okx_inst_id("btc-usdt-swap") == "BTC-USDT-SWAP"
    assert to_okx_inst_id("btc-usd-swap") == "BTC-USD-SWAP"


def test_parse_okx_candles_volume_semantics_and_order():
    # Retour OKX en ordre inverse : [ts_ms, o, h, l, c, vol, volCcy, volCcyQuote, confirm]
    rows = [
        ["1796393400000", "52077.2", "52171.5", "51960", "52067.6", "47200", "472.0095", "24563596.5", "0"],
        ["1796393100000", "52000.0", "52100.0", "51950", "52077.2", "30000", "300.5", "15600000.0", "1"],
    ]
    swap_bars = parse_okx_candles("BTC-USDT-SWAP", rows, "5m", is_swap=True)
    spot_bars = parse_okx_candles("BTC-USD", rows, "5m", is_swap=False)

    assert [b.ts for b in swap_bars] == [1796393100, 1796393400]
    assert swap_bars[0].volume == pytest.approx(300.5)   # SWAP prend volCcy
    assert spot_bars[0].volume == pytest.approx(30000.0) # SPOT prend vol
    assert all(b.session == "24x7" for b in swap_bars)


@pytest.mark.asyncio
async def test_okx_provider_bars_summary_and_search(monkeypatch):
    calls: list[tuple[str, dict[str, Any]]] = []

    class _FakeResp:
        def __init__(self, data: Any) -> None:
            self._data = data

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return {"code": "0", "msg": "", "data": self._data}

    class _FakeClient:
        async def get(self, url: str, params: dict[str, Any] | None = None, timeout: float = 10.0):
            p = dict(params or {})
            calls.append((url, p))
            if url.endswith("/api/v5/market/candles"):
                # Retour en ordre inverse de 4 bougies 1m
                base_ms = 1796393400_000
                data = [
                    [str(base_ms + 180_000), "52030", "52040", "52020", "52035", "100", "1.0", "52035", "0"],
                    [str(base_ms + 120_000), "52020", "52035", "52010", "52030", "150", "1.5", "78045", "1"],
                    [str(base_ms + 60_000), "52010", "52025", "52005", "52020", "200", "2.0", "104040", "1"],
                    [str(base_ms), "52000", "52015", "51990", "52010", "250", "2.5", "130025", "1"],
                ]
                return _FakeResp(data)
            if url.endswith("/api/v5/market/history-candles"):
                return _FakeResp([])
            if url.endswith("/api/v5/market/ticker"):
                return _FakeResp([{
                    "instId": p["instId"],
                    "last": "52067.7",
                    "open24h": "53323.1",
                    "high24h": "55029.5",
                    "low24h": "50068",
                    "vol24h": "36000",
                    "volCcy24h": "437640.7",
                    "ts": "1796393571268",
                }])
            if url.endswith("/api/v5/public/funding-rate"):
                return _FakeResp([{"fundingRate": "0.00007", "nextFundingTime": "1796428800000"}])
            if url.endswith("/api/v5/public/mark-price"):
                return _FakeResp([{"markPx": "52065.5"}])
            if url.endswith("/api/v5/public/open-interest"):
                return _FakeResp([{"oiUsd": "1913004795.9"}])
            if url.endswith("/api/v5/public/instruments"):
                if p.get("instType") == "SWAP":
                    return _FakeResp([{"instId": "BTC-USDT-SWAP", "state": "live"}])
                return _FakeResp([{"instId": "BTC-USDT", "baseCcy": "BTC", "quoteCcy": "USDT", "state": "live"}])
            return _FakeResp([])

    monkeypatch.setattr("app.providers.okx.get_http_client", lambda: _FakeClient())
    okx = OkxProvider(base_url="https://mock.okx")

    # 1. BTC-USD automatiquement mappé vers BTC-USDT, et 2m agrégé automatiquement depuis 1m en 2 bougies
    bars_2m = await okx.fetch_bars("BTC-USD", "2m", period="1d")
    assert len(bars_2m) == 2
    assert bars_2m[0].volume == pytest.approx(450.0)
    assert any(c[1].get("instId") == "BTC-USDT" for c in calls if c[0].endswith("/candles"))

    # 2. L'aperçu SWAP retourne taux de financement, heure de règlement, prix marqueur et OI
    summary = await okx.fetch_summary("BTC-USDT-SWAP")
    assert summary["exchange"] == "OKX"
    assert summary["inst_type"] == "SWAP"
    assert summary["funding_rate"] == pytest.approx(0.00007)
    assert summary["next_funding_time"] == 1796428800
    assert summary["mark_price"] == pytest.approx(52065.5)
    assert summary["open_interest_usd"] == pytest.approx(1913004795.9)
    assert summary["volume_24h_usd"] == pytest.approx(437640.7 * 52067.7)

    # 3. La recherche filtre les anciens résultats crypto Yahoo et privilégie OKX spot + perpétuel
    class _StubYahoo:
        async def search_symbols(self, q: str):
            return [
                SearchResultModel(symbol="BTC-USD", name="Yahoo Crypto", exchange="CCC", quote_type="CRYPTOCURRENCY", market_type="crypto"),
                SearchResultModel(symbol="BTCT", name="Btc Stock", exchange="NASDAQ", quote_type="EQUITY", market_type="us_equity"),
            ]

    comp = CompositeMarketDataProvider(yahoo=_StubYahoo(), okx=okx)  # type: ignore[arg-type]
    merged = await comp.search_symbols("BTC")
    syms = [m.symbol for m in merged]
    assert "BTC-USD" not in syms
    assert "BTC-USDT-SWAP" in syms and "BTC-USDT" in syms and "BTCT" in syms
    assert syms.index("BTC-USDT-SWAP") < syms.index("BTCT")


@pytest.mark.asyncio
async def test_okx_live_client_and_streamer_fanout_and_persist(tmp_path: Path):
    db_file = str(tmp_path / "okx_live.db")
    init_db(db_file)

    norm = normalize_okx_ticker(
        {"instId": "BTC-USDT-SWAP", "last": "52100.5", "open24h": "50000", "volCcy24h": "1000", "ts": "1796393580000"},
        "BTC-USDT-SWAP",
    )
    assert norm is not None
    quote, ts_sec, vol24 = norm
    assert quote.symbol == "BTC-USDT-SWAP"
    assert quote.price == 52100.5
    assert vol24 == 1000.0
    assert ts_sec == 1796393580

    class _DummyProvider(MarketDataProvider):
        async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
            return []

        async def fetch_quote(self, symbol: str) -> QuoteModel:
            return QuoteModel(symbol=symbol, price=52000.0)

        async def search_symbols(self, query: str) -> list[SearchResultModel]:
            return []

        async def fetch_summary(self, symbol: str) -> dict[str, Any]:
            return {"symbol": symbol}

    class _FakeOkxWS:
        def __init__(self, frames: list[str]) -> None:
            self.frames = list(frames)
            self.sent: list[str] = []

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def send(self, payload: str):
            self.sent.append(payload)

        async def close(self):
            return None

        def __aiter__(self):
            return self

        async def __anext__(self) -> str:
            if self.frames:
                await asyncio.sleep(0.01)
                return self.frames.pop(0)
            await asyncio.sleep(0.2)
            raise StopAsyncIteration

    frame = json.dumps({
        "arg": {"channel": "tickers", "instId": "BTC-USDT"},
        "data": [{"instId": "BTC-USDT", "last": "52200.0", "open24h": "52000.0", "vol24h": "100.0", "ts": "1796393640000"}],
    })
    okx_client = OkxLiveClient(url="wss://mock.okx", ws_connect=lambda _u: _FakeOkxWS([frame]))
    store = BarStoreService(provider=_DummyProvider(), db_path=db_file)
    streamer = QuoteStreamer(
        provider=_DummyProvider(),
        bar_store=store,
        enable_yahoo_ws=False,
        enable_okx_ws=True,
        okx_client=okx_client,
        db_path=db_file,
        record_watchlist=True,
        throttle_sec=0.0,
        persist_interval_sec=0.05,
    )
    streamer.reload_watchlist_symbols()
    # La watchlist par défaut contient BTC-USD (abonnement automatiquement mappé vers BTC-USDT)
    assert "BTC-USDT" in okx_client._desired_insts

    streamer.start()
    await asyncio.sleep(0.15)
    await streamer.stop()

    bars_1m, _ = store.read_cached_bars("BTC-USD", "1m", "eth", limit=5)
    assert len(bars_1m) >= 1
    assert bars_1m[-1].close == pytest.approx(52200.0)
    assert bars_1m[-1].session == "24x7"
