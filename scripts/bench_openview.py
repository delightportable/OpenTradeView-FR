"""Benchmarks empiriques du backend OpenView et script de statistiques de failures/lignes (comparaison avant/après refonte)."""

from __future__ import annotations

import asyncio
import os
import pathlib
import sys
import tempfile
import time
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parents[1]
BACKEND_APP = ROOT / "backend"
sys.path.insert(0, str(BACKEND_APP))

from fastapi.testclient import TestClient

from app.config import settings
from app.db import get_db, init_db
from app.main import create_app
from app.models import AlertConditionModel, BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.services.alert_engine import evaluate_condition
from app.services.backtester import RSI as bt_rsi, _compile_strategy_class
from app.services.bar_store import BarStoreService
from app.services.market_hub import _compute_rsi14 as hub_rsi
from app.services.streamer import apply_tick_to_bar


def count_backend_loc() -> dict[str, int]:
    files = list((BACKEND_APP / "app").rglob("*.py"))
    total = sum(len(p.read_text(encoding="utf-8").splitlines()) for p in files)
    return {"files": len(files), "lines": total}


def bench_sqlite_and_bar_store() -> dict[str, float]:
    with tempfile.TemporaryDirectory() as td:
        db = os.path.join(td, "bench.db")
        init_db(db)
        rows = [
            ("AAPL", "1m", 1700000040 + i * 60, 100.0, 101.0, 99.0, 100.5, 1000.0, "regular", "2024-01-01", 1700000000)
            for i in range(100_000)
        ]
        with get_db(db) as c:
            c.executemany("INSERT INTO bars VALUES (?,?,?,?,?,?,?,?,?,?,?)", rows)

        t0 = time.perf_counter()
        init_db(db)
        t_init_100k = (time.perf_counter() - t0) * 1000

        t0 = time.perf_counter()
        for _ in range(200):
            with get_db(db) as c:
                c.execute(
                    "SELECT ts, close FROM bars WHERE symbol=? AND interval=? ORDER BY ts DESC LIMIT 1",
                    ("AAPL", "1m"),
                ).fetchone()
        t_200_reads = (time.perf_counter() - t0) * 1000

        store = BarStoreService(provider=None, db_path=db)  # type: ignore[arg-type]
        t0 = time.perf_counter()
        for _ in range(50):
            store.read_cached_page("AAPL", "1m", limit=800)
        t_50_pages = (time.perf_counter() - t0) * 1000

        return {
            "init_db_100k_ms": round(t_init_100k, 2),
            "point_query_200x_ms": round(t_200_reads, 2),
            "read_cached_page_50x_ms": round(t_50_pages, 2),
        }


def bench_alert_indicators() -> float:
    bars = [
        BarModel(
            ts=1700000000 + i * 60,
            open=100 + i * 0.01,
            high=101 + i * 0.01,
            low=99 + i * 0.01,
            close=100 + (i % 17) * 0.3,
            volume=1000,
            session="regular",
            trade_date="2024-01-01",
        )
        for i in range(500)
    ]
    cond_rsi = AlertConditionModel(kind="rsi_above", value=70, period=14)
    cond_macd = AlertConditionModel(kind="macd_cross_up", value=0, fast=12, slow=26, signal=9)
    t0 = time.perf_counter()
    for _ in range(500):
        evaluate_condition(cond_rsi, bars)
        evaluate_condition(cond_macd, bars)
    return round((time.perf_counter() - t0) * 1000, 2)


class _SpyProvider(MarketDataProvider):
    def __init__(self) -> None:
        self.fetch_bars_calls = 0

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        self.fetch_bars_calls += 1
        return [
            BarModel(
                ts=1700000000 + i * 300,
                open=100.0,
                high=101.0,
                low=99.0,
                close=100.0 + i * 0.1,
                volume=1000.0,
                session="regular",
                trade_date="2024-01-01",
            )
            for i in range(30)
        ]

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=102.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


def bench_alert_engine_network_calls() -> int:
    spy = _SpyProvider()
    with tempfile.TemporaryDirectory() as td:
        db = os.path.join(td, "alert_bench.db")
        old_pw = settings.openview_access_password
        settings.openview_access_password = ""
        try:
            app = create_app(db_path=db, provider=spy, enable_background_tasks=False)
            with TestClient(app) as client:
                for i in range(10):
                    sym = f"SYM{i}"
                    client.post(
                        "/api/alerts",
                        json={
                            "symbol": sym,
                            "interval": "5m",
                            "condition": {"kind": "price_above", "value": 9999.0},
                            "channels": {"popup": True, "sound": False, "feishu": False},
                        },
                    )
                # Préchauffer le cache et les cotations en mémoire puis exécuter deux cycles evaluate_all_once
                asyncio.run(app.state.alert_engine.evaluate_all_once())
                before = spy.fetch_bars_calls
                asyncio.run(app.state.alert_engine.evaluate_all_once())
                after = spy.fetch_bars_calls
                return after - before
        finally:
            settings.openview_access_password = old_pw


def check_security_and_logic() -> dict[str, Any]:
    results: dict[str, Any] = {}

    # 1. Détection d'échappement RCE
    pocs = {
        "pd_read_csv": "class E1(Strategy):\n    x = pd.read_csv('/etc/hosts', header=None)\n    def init(self): pass\n    def next(self): pass",
        "pd_io_common_os": "class E2(Strategy):\n    x = pd.io.common.os.name\n    def init(self): pass\n    def next(self): pass",
        "gi_frame": "class E3(Strategy):\n    g = (i for i in range(1))\n    x = g.gi_frame.f_globals\n    def init(self): pass\n    def next(self): pass",
    }
    rce_blocked = {}
    for name, code in pocs.items():
        try:
            _compile_strategy_class(code)
            rce_blocked[name] = False
        except Exception:
            rce_blocked[name] = True
    results["rce_blocked"] = rce_blocked

    # 2. Test de changement de journee
    day1 = BarModel(ts=1733184000, open=100, high=102, low=99, close=101, volume=1000, session="regular", trade_date="2024-12-03")
    res = apply_tick_to_bar(day1, "AAPL", "1d", price=150.0, tick_ts=1733184000 + 86400 * 3, volume_delta=500)
    results["cross_day_new_bar"] = bool(res and res.ts > day1.ts)

    # 3. Interception du découvert en simulation
    with tempfile.TemporaryDirectory() as td:
        db = os.path.join(td, "paper_check.db")
        old_pw = settings.openview_access_password
        settings.openview_access_password = ""
        try:
            app = create_app(db_path=db, provider=_SpyProvider(), enable_background_tasks=False)
            with TestClient(app) as client:
                r = client.post(
                    "/api/paper/orders",
                    json={"symbol": "AAPL", "side": "buy", "order_type": "market", "qty": 10000, "reference_price": 200.0},
                )
                results["overdraft_rejected"] = r.status_code == 400
        finally:
            settings.openview_access_password = old_pw

    # 4. Cohérence du RSI entre méthodes
    closes = [100 + i * 0.5 if i % 3 else 100 - i * 0.4 for i in range(40)]
    r_bt = float(bt_rsi(closes, 14).iloc[-1])
    r_hub = hub_rsi(closes)
    results["rsi_diff_bt_vs_hub"] = round(abs(r_bt - (r_hub or 0.0)), 4)

    return results


def main() -> None:
    loc = count_backend_loc()
    sql = bench_sqlite_and_bar_store()
    ind_ms = bench_alert_indicators()
    alert_http = bench_alert_engine_network_calls()
    sec = check_security_and_logic()
    print("=== BACKEND BENCHMARK ===")
    print(f"LOC: {loc}")
    print(f"SQLite: {sql}")
    print(f"AlertIndicators_500x_ms: {ind_ms}")
    print(f"AlertEngine_10syms_2nd_round_fetch_calls: {alert_http}")
    print(f"Checks: {sec}")


if __name__ == "__main__":
    main()
