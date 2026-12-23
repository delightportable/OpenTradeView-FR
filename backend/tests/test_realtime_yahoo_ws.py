"""Tests unitaires du flux temps réel Yahoo WebSocket natif (phase 1), de synthèse des bougies et de repli par polling."""

import asyncio
import base64
import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from yfinance.pricing_pb2 import PricingData

from app.db import init_db
from app.main import create_app
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.services.bar_store import BarStoreService
from app.services.streamer import QuoteStreamer, apply_tick_to_bar
from app.services.yahoo_live import YahooLiveClient, decode_yahoo_pricing_message, normalize_yahoo_tick


class DummyRealtimeProvider(MarketDataProvider):
    def __init__(self, price: float = 150.0) -> None:
        self.price = price
        self.quote_calls = 0

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        base_ts = 1764700200  # Alignement seau 300 s
        return [
            BarModel(
                ts=base_ts - 300,
                open=self.price - 2,
                high=self.price,
                low=self.price - 3,
                close=self.price - 1,
                volume=500.0,
                session="regular",
                trade_date="2025-12-02",
            ),
            BarModel(
                ts=base_ts,
                open=self.price - 1,
                high=self.price + 0.5,
                low=self.price - 1.5,
                close=self.price,
                volume=1200.0,
                session="regular",
                trade_date="2025-12-02",
            ),
        ]

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        self.quote_calls += 1
        return QuoteModel(symbol=symbol, name=symbol, price=self.price, prev_close=self.price - 1.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


class FakeWsClient:
    """Simule un frontend ou une connexion de test au WebSocket backend."""

    def __init__(self) -> None:
        self.accepted = False
        self.sent: list[dict[str, Any]] = []

    async def accept(self) -> None:
        self.accepted = True

    async def send_json(self, payload: dict[str, Any]) -> None:
        self.sent.append(payload)


def _encode_pricing_envelope(
    symbol: str,
    price: float,
    ts_ms: int,
    change: float = 0.0,
    prev_close: float = 0.0,
    day_volume: int = 0,
) -> str:
    msg = PricingData()
    msg.id = symbol
    msg.price = price
    msg.time = ts_ms
    if change:
        msg.change = change
    if prev_close:
        msg.previous_close = prev_close
    if day_volume:
        msg.day_volume = day_volume
    encoded = base64.b64encode(msg.SerializeToString()).decode("ascii")
    return json.dumps({"message": encoded})


def test_decode_and_normalize_yahoo_pricing_message():
    raw_env = json.loads(
        _encode_pricing_envelope(
            symbol="BTC-USD",
            price=95123.5,
            ts_ms=1764700325000,
            change=1123.5,
            day_volume=42000,
        )
    )
    decoded = decode_yahoo_pricing_message(raw_env["message"])
    assert decoded is not None
    assert decoded["id"] == "BTC-USD"

    res = normalize_yahoo_tick(decoded)
    assert res is not None
    quote, tick_ts, day_vol = res
    assert quote.symbol == "BTC-USD"
    assert round(quote.price or 0.0, 2) == 95123.5
    assert tick_ts == 1764700325
    assert day_vol == 42000.0
    # En l'absence de previous_close, le déduire automatiquement via price - change
    assert quote.prev_close is not None
    assert abs(quote.prev_close - 94000.0) < 0.05
    assert quote.change_percent is not None
    assert abs(quote.change_percent - (1123.5 / 94000.0) * 100.0) < 0.05


def test_apply_tick_to_bar_update_new_bucket_and_daily():
    seed = BarModel(
        ts=1764700200,
        open=100.0,
        high=102.0,
        low=99.5,
        close=101.0,
        volume=500.0,
        session="regular",
        trade_date="2025-12-02",
    )
    # Mise à jour jitter high/low/close/volume dans le même seau 5m
    same_bucket = apply_tick_to_bar(seed, "AAPL", "5m", price=103.5, tick_ts=1764700280, volume_delta=45.0)
    assert same_bucket is not None
    assert same_bucket.ts == 1764700200
    assert same_bucket.high == 103.5
    assert same_bucket.low == 99.5
    assert same_bucket.close == 103.5
    assert same_bucket.volume == 545.0

    # Passage au seau 5m suivant : nouvelle bougie automatique
    next_bucket = apply_tick_to_bar(same_bucket, "AAPL", "5m", price=104.2, tick_ts=1764700512, volume_delta=12.0)
    assert next_bucket is not None
    assert next_bucket.ts == 1764700500
    assert next_bucket.open == 104.2
    assert next_bucket.high == 104.2
    assert next_bucket.low == 104.2
    assert next_bucket.close == 104.2
    assert next_bucket.volume == 12.0

    # Ignorer les ticks anciens désordonnés
    stale = apply_tick_to_bar(next_bucket, "AAPL", "5m", price=99.0, tick_ts=1764700100, volume_delta=10.0)
    assert stale is None

    # La daily se met à jour sur place sans scinder un nouveau seau
    daily_seed = seed.model_copy(update={"ts": 1764633600})
    daily_updated = apply_tick_to_bar(daily_seed, "AAPL", "1d", price=105.0, tick_ts=1764700999, volume_delta=30.0)
    assert daily_updated is not None
    assert daily_updated.ts == 1764633600
    assert daily_updated.high == 105.0
    assert daily_updated.close == 105.0
    assert daily_updated.volume == 530.0


async def test_yahoo_live_client_reconnects_and_syncs_subscriptions():
    attempts = 0
    sent_messages: list[dict[str, Any]] = []
    received_raw: list[dict[str, Any]] = []
    statuses: list[str] = []

    class MockUpstreamWs:
        def __init__(self, idx: int) -> None:
            self.idx = idx
            self.closed = False
            self._queue: asyncio.Queue[str | Exception] = asyncio.Queue()
            if idx == 1:
                self._queue.put_nowait(_encode_pricing_envelope("BTC-USD", 91000.0, 1764700210000))
                self._queue.put_nowait(RuntimeError("Simule une coupure de jitter réseau"))
            else:
                self._queue.put_nowait(_encode_pricing_envelope("BTC-USD", 91200.0, 1764700220000))

        async def send(self, payload: str) -> None:
            sent_messages.append(json.loads(payload))

        async def close(self) -> None:
            self.closed = True
            self._queue.put_nowait(StopAsyncIteration())

        def __aiter__(self):
            return self

        async def __anext__(self) -> str:
            item = await self._queue.get()
            if isinstance(item, Exception):
                raise item
            return item

    @asynccontextmanager
    async def mock_connect(_url: str):
        nonlocal attempts
        attempts += 1
        ws = MockUpstreamWs(attempts)
        yield ws

    client = YahooLiveClient(heartbeat_interval=5.0, ws_connect=mock_connect)
    client.set_subscriptions({"BTC-USD"})

    async def on_msg(raw: dict[str, Any]) -> None:
        received_raw.append(raw)
        if len(received_raw) >= 2:
            await client.stop()

    async def on_status(status: str) -> None:
        statuses.append(status)

    await asyncio.wait_for(client.run(on_msg, on_status), timeout=6.0)
    assert attempts >= 2
    assert "live" in statuses
    assert "reconnecting" in statuses
    assert len(received_raw) >= 2
    assert any("BTC-USD" in m.get("subscribe", []) for m in sent_messages)


async def test_quote_streamer_pushes_realtime_ticks_and_falls_back_to_polling(tmp_path: Path):
    db_file = str(tmp_path / "rt.db")
    init_db(db_file)
    provider = DummyRealtimeProvider(price=200.0)
    bar_store = BarStoreService(provider=provider, db_path=db_file)
    # Précharger des seed bars pour pouvoir composer immédiatement la bougie temps réel
    bar_store.save_bars(
        "NVDA",
        "1m",
        [
            BarModel(
                ts=1764700200,
                open=199.0,
                high=200.0,
                low=198.5,
                close=199.5,
                volume=100.0,
                session="regular",
                trade_date="2025-12-02",
            )
        ],
    )

    class ControllableWs:
        def __init__(self, queue: asyncio.Queue[str | Exception]) -> None:
            self._queue = queue

        async def send(self, _payload: str) -> None:
            return None

        async def close(self) -> None:
            return None

        def __aiter__(self):
            return self

        async def __anext__(self) -> str:
            item = await self._queue.get()
            if isinstance(item, Exception):
                raise item
            return item

    ws_queue: asyncio.Queue[str | Exception] = asyncio.Queue()

    @asynccontextmanager
    async def mock_connect(_url: str):
        yield ControllableWs(ws_queue)

    yahoo_client = YahooLiveClient(heartbeat_interval=10.0, ws_connect=mock_connect)
    streamer = QuoteStreamer(
        provider=provider,
        bar_store=bar_store,
        poll_interval_sec=1,
        enable_yahoo_ws=True,
        bar_sync_interval_sec=60,
        yahoo_client=yahoo_client,
        throttle_sec=0.0,
        reconnect_grace_sec=0.2,
    )
    streamer.start()

    client_ws = FakeWsClient()
    await streamer.register(client_ws)  # type: ignore[arg-type]
    streamer.update_subscription(
        client_ws,  # type: ignore[arg-type]
        symbols=["NVDA", "AAPL"],
        active_symbol="NVDA",
        interval="1m",
        active_panes=[("NVDA", "1m")],
    )

    # Pousser 2 ticks temps réel (le second franchit dans la bougie minute suivante)
    await ws_queue.put(_encode_pricing_envelope("NVDA", 201.8, 1764700220000, prev_close=198.0, day_volume=5000))
    await ws_queue.put(_encode_pricing_envelope("NVDA", 202.4, 1764700265000, prev_close=198.0, day_volume=5150))

    for _ in range(30):
        bar_msgs = [m for m in client_ws.sent if m.get("type") == "bar"]
        if len(bar_msgs) >= 2:
            break
        await asyncio.sleep(0.05)

    quote_msgs = [m for m in client_ws.sent if m.get("type") == "quote" and m["data"]["symbol"] == "NVDA"]
    bar_msgs = [m for m in client_ws.sent if m.get("type") == "bar" and m["symbol"] == "NVDA"]
    assert any(abs((m["data"]["price"] or 0.0) - 202.4) < 1e-4 for m in quote_msgs)
    assert any(m["bar"]["ts"] == 1764700260 and abs(m["bar"]["close"] - 202.4) < 1e-4 for m in bar_msgs)

    # Simuler une coupure WS amont ; vérifier le basculement automatique vers le polling de secours et le tirage quote au-delà de grace
    calls_before_drop = provider.quote_calls
    await ws_queue.put(RuntimeError("upstream closed"))

    for _ in range(30):
        modes = [m.get("mode") for m in client_ws.sent if m.get("type") == "stream_status"]
        if "polling" in modes and provider.quote_calls > calls_before_drop:
            break
        await asyncio.sleep(0.1)

    await streamer.stop()
    modes = [m.get("mode") for m in client_ws.sent if m.get("type") == "stream_status"]
    assert "live" in modes
    assert "polling" in modes
    assert provider.quote_calls > calls_before_drop


def test_ws_quotes_endpoint_accepts_active_panes_and_emits_status(tmp_path: Path):
    db_file = str(tmp_path / "ws_route.db")
    app = create_app(db_path=db_file, provider=DummyRealtimeProvider(), enable_background_tasks=False)
    with TestClient(app) as client:
        with client.websocket_connect("/ws/quotes") as ws:
            first = ws.receive_json()
            assert first["type"] == "stream_status"
            assert first["connected"] is True

            ws.send_json(
                {
                    "action": "subscribe",
                    "symbols": ["AAPL", "BTC-USD"],
                    "active_symbol": "AAPL",
                    "interval": "5m",
                    "active_panes": [
                        {"symbol": "AAPL", "interval": "5m"},
                        {"symbol": "BTC-USD", "interval": "1m"},
                    ],
                }
            )
            ws.send_json({"action": "ping"})
            seen_types: list[str] = []
            for _ in range(10):
                pkt = ws.receive_json()
                seen_types.append(pkt["type"])
                if pkt["type"] == "pong":
                    break
            assert "pong" in seen_types
            assert "quote" in seen_types


async def test_watchlist_overnight_and_commodity_live_recording_persists_multi_interval_and_survives_rest_refresh(tmp_path: Path):
    """Sans connexion frontend, les actifs US ETF / matières / crypto de la watchlist enregistrent toujours les bougies nocturnes multi-périodes en temps réel et résistent au rafraîchissement REST Yahoo."""
    from app.db import get_db

    db_file = str(tmp_path / "watchlist_rec.db")
    init_db(db_file)

    class OvernightGapProvider(MarketDataProvider):
        async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
            # Simuler un Yahoo REST ne retournant que jusqu'au post-clôture 12/03 19:59 ET (1796345940), sans données nocturnes 21:49
            if symbol == "SOXL" and interval == "1m":
                return [
                    BarModel(ts=1796345940, open=48.0, high=48.2, low=47.9, close=48.15, volume=0.0, session="post", trade_date="2026-12-03")
                ]
            return []

        async def fetch_quote(self, symbol: str) -> QuoteModel:
            return QuoteModel(symbol=symbol, name=symbol, price=44.0)

        async def search_symbols(self, query: str) -> list[SearchResultModel]:
            return []

        async def fetch_summary(self, symbol: str) -> dict[str, Any]:
            return {"symbol": symbol}

    with get_db(db_file, write=True) as conn:
        conn.execute("DELETE FROM watchlist")
        for idx, (sym, name, cat) in enumerate([("SOXL", "Semi-conducteurs 3x", "Actions US / ETF"), ("CL=F", "Pétrole WTI", "Futures / métaux précieux / forex"), ("BTC-USD", "Bitcoin", "Crypto")]):
            conn.execute(
                "INSERT INTO watchlist (symbol, name, category, sort_order, added_at) VALUES (?, ?, ?, ?, 1700000000)",
                (sym, name, cat, idx),
            )

    bar_store = BarStoreService(provider=OvernightGapProvider(), db_path=db_file)
    # Écrire d'avance la bougie historique post-clôture 19:59 ET
    await bar_store.get_bars("SOXL", interval="1m", session_mode="eth", refresh=True)

    subscribed_batches: list[list[str]] = []
    ws_queue: asyncio.Queue[str | Exception] = asyncio.Queue()

    class MockWs:
        def __init__(self, q: asyncio.Queue[str | Exception]) -> None:
            self._q = q

        async def send(self, payload: str) -> None:
            data = json.loads(payload)
            if "subscribe" in data:
                subscribed_batches.append(data["subscribe"])

        async def close(self) -> None:
            self._q.put_nowait(StopAsyncIteration())  # type: ignore[arg-type]

        def __aiter__(self):
            return self

        async def __anext__(self) -> str:
            item = await self._q.get()
            if isinstance(item, Exception):
                raise item
            return item

    @asynccontextmanager
    async def mock_connect(_url: str):
        yield MockWs(ws_queue)

    yahoo_client = YahooLiveClient(heartbeat_interval=10.0, ws_connect=mock_connect)
    streamer = QuoteStreamer(
        provider=bar_store.provider,
        bar_store=bar_store,
        enable_yahoo_ws=True,
        yahoo_client=yahoo_client,
        record_watchlist=True,
        persist_interval_sec=0.2,
        throttle_sec=0.0,
    )
    streamer.start()
    try:
        # 2026-12-03 21:49:10 ET (EST = UTC-5 -> 2026-12-04 02:49:10 UTC = 1796352550)
        ts_2149_10_ms = 1796352550 * 1000
        ts_2149_45_ms = (1796352550 + 35) * 1000
        ts_2150_05_ms = (1796352550 + 55) * 1000
        await ws_queue.put(_encode_pricing_envelope("SOXL", 44.10, ts_2149_10_ms, prev_close=47.62))
        await ws_queue.put(_encode_pricing_envelope("SOXL", 44.35, ts_2149_45_ms, prev_close=47.62))
        await ws_queue.put(_encode_pricing_envelope("SOXL", 43.98, ts_2150_05_ms, prev_close=47.62))
        await ws_queue.put(_encode_pricing_envelope("CL=F", 68.50, ts_2149_10_ms, prev_close=69.0))
        await ws_queue.put(_encode_pricing_envelope("BTC-USD", 95100.0, ts_2149_10_ms, prev_close=94000.0))

        for _ in range(30):
            if subscribed_batches and any("CL=F" in b and "SOXL" in b for b in subscribed_batches):
                break
            await asyncio.sleep(0.05)

        await asyncio.sleep(0.35)
    finally:
        await streamer.stop()

    assert any({"BTC-USD", "CL=F", "SOXL"}.issubset(set(b)) for b in subscribed_batches)

    # Vérifier que tous les multi-periods sont en base et que 21:49 conserve open 44,10, high 44,35, close 44,35
    soxl_1m, _ = bar_store.read_cached_bars("SOXL", "1m", "eth", limit=10)
    by_ts_1m = {b.ts: b for b in soxl_1m}
    ts_2149_bucket = (1796352550 // 60) * 60
    ts_2150_bucket = ts_2149_bucket + 60
    assert ts_2149_bucket in by_ts_1m and ts_2150_bucket in by_ts_1m
    assert by_ts_1m[ts_2149_bucket].session == "overnight"
    assert abs(by_ts_1m[ts_2149_bucket].open - 44.10) < 1e-4
    assert abs(by_ts_1m[ts_2149_bucket].high - 44.35) < 1e-4
    assert abs(by_ts_1m[ts_2149_bucket].close - 44.35) < 1e-4

    # Vérifier que 5m, 15m, 1h et la matière première CL=F sont tous persistés
    for iv in ("5m", "15m", "1h"):
        bars_iv, _ = bar_store.read_cached_bars("SOXL", iv, "eth", limit=10)
        assert len(bars_iv) >= 1 and bars_iv[-1].session == "overnight"
    cl_1m, _ = bar_store.read_cached_bars("CL=F", "1m", "eth", limit=10)
    assert len(cl_1m) >= 1 and abs(cl_1m[-1].close - 68.50) < 1e-4

    # Vérifier qu'un second redémarrage à même horodatage écrivant un nouveau tick n'écrase pas l'open existant et conserve les extrêmes
    bar_store.save_live_bars_batch([
        ("SOXL", "1m", BarModel(ts=ts_2149_bucket, open=44.22, high=44.50, low=43.95, close=44.30, volume=10.0, session="overnight", trade_date="2026-12-04"))
    ])
    soxl_after_conflict, _ = bar_store.read_cached_bars("SOXL", "1m", "eth", limit=10)
    b2149 = {b.ts: b for b in soxl_after_conflict}[ts_2149_bucket]
    assert abs(b2149.open - 44.10) < 1e-4
    assert abs(b2149.high - 44.50) < 1e-4
    assert abs(b2149.low - 43.95) < 1e-4

    # Vérifier que quand Yahoo REST refresh=True ne retourne que jusqu'au post-clôture 19:59, les bougies nocturnes déjà enregistrées ne sont pas perdues
    refreshed = await bar_store.get_bars("SOXL", interval="1m", session_mode="eth", refresh=True)
    assert any(b.ts == ts_2150_bucket for b in refreshed.bars)


def test_market_bars_merges_unflushed_live_overnight_bar_and_respects_rth(tmp_path: Path):
    """La dernière bougie nocturne temps réel non synchronisée est fusionnée instantanément dans la réponse /api/bars eth, et le filtre rth ne fuite pas les bougies nocturnes US."""
    db_file = str(tmp_path / "overlay_route.db")
    app = create_app(db_path=db_file, provider=DummyRealtimeProvider(), enable_background_tasks=False)
    with TestClient(app) as client:
        app.state.bar_store.save_bars(
            "SOXL",
            "1m",
            [BarModel(ts=1796345940, open=48.0, high=48.2, low=47.9, close=48.15, volume=0.0, session="post", trade_date="2026-12-03")],
        )
        overnight_bar = BarModel(
            ts=1796352540, open=44.10, high=44.15, low=43.98, close=44.02, volume=10.0, session="overnight", trade_date="2026-12-04"
        )
        app.state.streamer._pending_persist[("SOXL", "1m", overnight_bar.ts)] = overnight_bar

        eth_resp = client.get("/api/bars", params={"symbol": "SOXL", "interval": "1m", "session_mode": "eth"})
        assert eth_resp.status_code == 200
        assert any(b["ts"] == overnight_bar.ts for b in eth_resp.json()["bars"])

        rth_resp = client.get("/api/bars", params={"symbol": "SOXL", "interval": "1m", "session_mode": "rth"})
        assert rth_resp.status_code == 200
        assert not any(b["ts"] == overnight_bar.ts for b in rth_resp.json()["bars"])


def test_normalize_yahoo_tick_prefers_price_minus_change_over_stale_prev_quote():
    prev_q = QuoteModel(symbol="SI=F", price=45.0, prev_close=44.1, updated_at=1764600000)
    res = normalize_yahoo_tick(
        {"id": "SI=F", "price": 46.12, "change": 1.058, "time": 1764700325000},
        prev_quote=prev_q,
    )
    assert res is not None
    q, _ts, _vol = res
    assert abs((q.prev_close or 0.0) - 45.062) < 1e-3


def test_api_quote_prefers_streamer_fresh_quote_and_seeds(tmp_path: Path):
    db_file = str(tmp_path / "quote_route.db")

    class _CountingProvider(DummyRealtimeProvider):
        async def fetch_quote(self, symbol: str) -> QuoteModel:
            self.quote_calls += 1
            return QuoteModel(
                symbol=symbol,
                name=symbol,
                price=self.price,
                prev_close=self.price - 2.0,
                change=2.0,
                change_percent=1.01,
                updated_at=1764700100,
            )

    provider = _CountingProvider(price=210.0)
    app = create_app(db_path=db_file, provider=provider, enable_background_tasks=False)
    with TestClient(app) as client:
        # 1. Hit direct quand le streamer a déjà une cotation fraîche <30 s ; plus de traversée vers l'ancien REST
        fresh_q = QuoteModel(symbol="SOXL", name="SOXL", price=35.67, prev_close=33.36, change=2.31, change_percent=6.92, session="overnight", session_label="Nocturne", updated_at=1764700500)
        app.state.streamer.seed_quote(fresh_q)
        resp1 = client.get("/api/quote", params={"symbol": "SOXL"})
        assert resp1.status_code == 200
        assert resp1.json()["price"] == 35.67
        assert provider.quote_calls == 0

        # 2. L'actif non caché passe par le provider et réécrit le cache streamer
        resp2 = client.get("/api/quote", params={"symbol": "GC=F"})
        assert resp2.status_code == 200
        assert resp2.json()["price"] == 210.0
        assert provider.quote_calls == 1
        assert app.state.streamer.get_fresh_quote("GC=F") is not None
