"""Tests M8 : périodes de rééchantillonnage personnalisées (3m/10m/2h/6h/12h), modèles d'indicateurs et simulation paper trading temps réel."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import settings
from app.db import init_db
from app.main import create_app
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.providers.yahoo import RESAMPLE_SPEC, aggregate_bars


class DummyM8Provider(MarketDataProvider):
    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        base = 1700000400  # Alignement minute pleine
        spec = RESAMPLE_SPEC.get(interval)
        if spec:
            step = 60 if spec[0] == "1m" else 3600
            raw = [
                BarModel(
                    ts=base + i * step,
                    open=100.0 + i,
                    high=102.0 + i,
                    low=99.0 + i,
                    close=101.0 + i,
                    volume=100.0,
                    session="regular",
                    trade_date="2024-01-01",
                )
                for i in range(18)
            ]
            return aggregate_bars(symbol, raw, spec[1], interval)

        return [
            BarModel(
                ts=base + i * 300,
                open=100.0 + i,
                high=102.0 + i,
                low=99.0 + i,
                close=101.0 + i,
                volume=500.0,
                session="regular",
                trade_date="2024-01-01",
            )
            for i in range(12)
        ]

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=110.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


def test_custom_resample_bars_and_indicator_templates(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(settings, "openview_access_password", "")
    # Tester l'algorithme d'agrégation pur : 6 bougies 1m -> 2 bougies 3m
    base = 1700000280  # Utiliser un horodatage divisible par 180
    aligned = (1700000000 // 180) * 180
    one_min = [
        BarModel(ts=aligned + i * 60, open=10.0 + i, high=12.0 + i, low=9.0 + i, close=11.0 + i, volume=50.0)
        for i in range(6)
    ]
    bars_3m = aggregate_bars("AAPL", one_min, 180, "3m")
    assert len(bars_3m) == 2
    assert bars_3m[0].open == 10.0
    assert bars_3m[0].high == 14.0
    assert bars_3m[0].low == 9.0
    assert bars_3m[0].close == 13.0
    assert bars_3m[0].volume == 150.0

    app = create_app(db_path=str(tmp_path / "m8_tpl.db"), provider=DummyM8Provider(), enable_background_tasks=False)
    with TestClient(app) as client:
        for iv in ("3m", "10m", "2h", "6h", "12h"):
            r = client.get(f"/api/bars?symbol=AAPL&interval={iv}")
            assert r.status_code == 200
            assert r.json()["interval"] == iv
            assert len(r.json()["bars"]) >= 1

        # CRUD des modèles d'indicateurs + 2 ensembles prédéfinis
        tpls = client.get("/api/indicator-templates").json()
        assert len(tpls) == 2
        created = client.post(
            "/api/indicator-templates",
            json={
                "name": "Mon ensemble Bollinger RSI",
                "indicators": [{"id": "rsi-1", "kind": "RSI", "name": "RSI", "pane": "sub", "visible": True, "params": {"period": 14}}],
            },
        )
        assert created.status_code == 200
        tid = created.json()["id"]
        assert len(client.get("/api/indicator-templates").json()) == 3
        assert client.delete(f"/api/indicator-templates/{tid}").status_code == 200

        # Après suppression de tous les modèles prédéfinis, init_db ne doit pas les faire revivre
        for preset_id in ("tpl-ind-trend", "tpl-ind-momentum"):
            assert client.delete(f"/api/indicator-templates/{preset_id}").status_code == 200
        assert client.get("/api/indicator-templates").json() == []
        init_db(str(tmp_path / "m8_tpl.db"))
        assert client.get("/api/indicator-templates").json() == []


def test_paper_trading_lifecycle_market_limit_sl_tp_close_reset(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(settings, "openview_access_password", "")
    app = create_app(db_path=str(tmp_path / "m8_paper.db"), provider=DummyM8Provider(), enable_background_tasks=False)

    with TestClient(app) as client:
        # 1. Compte par défaut initialisé à 100 000
        acc = client.get("/api/paper/account").json()
        assert acc["account"]["cash"] == 100000.0
        assert acc["positions"] == []

        # 2. Achat au marché long 10 titres AAPL @ 100 -> cash 99 000
        r1 = client.post(
            "/api/paper/orders",
            json={"symbol": "AAPL", "side": "buy", "order_type": "market", "qty": 10, "reference_price": 100.0},
        )
        assert r1.status_code == 200
        snap = r1.json()
        assert snap["account"]["cash"] == 99000.0
        assert snap["positions"][0]["side"] == "long"
        assert snap["positions"][0]["qty"] == 10.0
        assert snap["positions"][0]["avg_price"] == 100.0

        # 3. Renforcement même sens 10 titres @ 120 -> prix moyen 110, cash 97 800
        r2 = client.post(
            "/api/paper/orders",
            json={"symbol": "AAPL", "side": "buy", "order_type": "market", "qty": 10, "reference_price": 120.0},
        )
        snap = r2.json()
        assert snap["account"]["cash"] == 97800.0
        assert snap["positions"][0]["qty"] == 20.0
        assert snap["positions"][0]["avg_price"] == 110.0

        # 4. Définir stop loss 105 / take profit 130
        r_sltp = client.patch("/api/paper/positions/AAPL", json={"stop_loss": 105.0, "take_profit": 130.0})
        assert r_sltp.status_code == 200
        assert r_sltp.json()["positions"][0]["take_profit"] == 130.0

        # 5. Le marché monte à 131 -> evaluate déclenche le take profit, clôture auto du long, cash = 97800 + 20 * 131 = 100 420 (gain net 420)
        r_eval = client.post("/api/paper/evaluate", json={"symbol": "AAPL", "price": 131.0})
        assert r_eval.status_code == 200
        snap = r_eval.json()
        assert snap["positions"] == []
        assert snap["account"]["cash"] == 100420.0
        assert any("TP clôturant le long" in msg for msg in snap["triggered_events"])

        # 6. Ordre limite short 5 titres NVDA @ 150 -> d'abord annuler, puis repasser et déclencher l'exécution via evaluate, puis clôture en un clic
        r_lim = client.post(
            "/api/paper/orders",
            json={"symbol": "NVDA", "side": "sell", "order_type": "limit", "qty": 5, "limit_price": 150.0},
        )
        lim_id = r_lim.json()["orders"][0]["id"]
        assert client.delete(f"/api/paper/orders/{lim_id}").json()["orders"][0]["status"] == "cancelled"

        client.post(
            "/api/paper/orders",
            json={"symbol": "NVDA", "side": "sell", "order_type": "limit", "qty": 5, "limit_price": 150.0},
        )
        snap_trig = client.post("/api/paper/evaluate", json={"symbol": "NVDA", "price": 151.0}).json()
        assert snap_trig["positions"][0]["symbol"] == "NVDA"
        assert snap_trig["positions"][0]["side"] == "short"
        assert snap_trig["positions"][0]["avg_price"] == 150.0

        snap_closed = client.post("/api/paper/positions/NVDA/close", json={"reference_price": 140.0}).json()
        assert snap_closed["positions"] == []
        assert snap_closed["orders"][0]["realized_pnl"] == 50.0

        # 7. Réinitialiser le compte
        reset_snap = client.post("/api/paper/reset", json={"initial_cash": 50000.0}).json()
        assert reset_snap["account"]["cash"] == 50000.0
        assert reset_snap["orders"] == []
