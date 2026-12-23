"""Tests unitaires M5 : évaluation des conditions d'alerte 24/7, franchissement par interpolation des tracés, signature Feishu et push REST/WS."""

import base64
import hashlib
import hmac
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.models import AlertConditionModel, BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.services.alert_engine import (
    build_feishu_card,
    build_feishu_sign,
    compute_drawing_price_at,
    evaluate_condition,
)


def _bars(closes: list[float], step: int = 3600) -> list[BarModel]:
    base = 1700000000
    return [
        BarModel(
            ts=base + i * step,
            open=c - 0.5,
            high=c + 1.0,
            low=c - 1.0,
            close=c,
            volume=1000.0,
            session="regular",
            trade_date="2024-01-01",
        )
        for i, c in enumerate(closes)
    ]


class DummyM5Provider(MarketDataProvider):
    def __init__(self, bars: list[BarModel]) -> None:
        self._bars = bars

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        return self._bars

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=self._bars[-1].close if self._bars else 100.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


def test_feishu_hmac_sha256_signature():
    ts = 1700000123
    secret = "my_secret_key"
    expected = base64.b64encode(
        hmac.new(f"{ts}\n{secret}".encode("utf-8"), digestmod=hashlib.sha256).digest()
    ).decode("utf-8")
    assert build_feishu_sign(ts, secret) == expected

    card = build_feishu_card("AAPL", "5m", 215.5, "Alerte de test", "cassant la résistance", ts)
    assert card["msg_type"] == "interactive"
    assert "AAPL" in card["card"]["elements"][0]["fields"][0]["text"]["content"]


def test_drawing_interpolation_and_indicator_conditions():
    # 1. Test de franchissement par interpolation linéaire de la ligne de tendance
    bars = _bars([98.0, 99.0, 102.0, 104.0, 103.5, 112.0])
    # Ligne de tendance de bar0(100) à bar5(110) : limite à bar4 = 108 (pas de cassure), à bar5 = 110 (clôture 112, cassure haussière)
    drawing = {
        "tool_type": "trend_line",
        "points": [
            {"time": bars[0].ts, "price": 100.0},
            {"time": bars[5].ts, "price": 110.0},
        ],
    }
    assert compute_drawing_price_at("trend_line", drawing["points"], bars[4].ts) == 108.0
    hit, msg, _ = evaluate_condition(AlertConditionModel(kind="drawing_cross_up", drawing_id="d1"), bars, drawing)
    assert hit is True
    assert "cassant le tracé" in msg

    # 2. Test prix franchit à la hausse & croisement haussier MM (séquence exacte : barre précédente au-dessus de la ligne lente, barre actuelle vient de la franchir)
    up_bars = _bars([100, 100, 100, 100, 98, 96, 95, 96, 106])
    hit_up, _, _ = evaluate_condition(AlertConditionModel(kind="price_cross_up", value=105.0), up_bars)
    assert hit_up is True

    ma_hit, ma_msg, _ = evaluate_condition(AlertConditionModel(kind="ma_cross_up", fast=2, slow=5), up_bars)
    assert ma_hit is True
    assert "Croisement haussier des moyennes" in ma_msg

    # 3. Test RSI surachat
    rsi_bars = _bars([100 + i * 2.0 for i in range(25)])
    rsi_hit, rsi_msg, _ = evaluate_condition(AlertConditionModel(kind="rsi_above", period=14, value=70.0), rsi_bars)
    assert rsi_hit is True
    assert "RSI" in rsi_msg


async def test_alert_crud_evaluate_once_and_ws_broadcast(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(settings, "openview_access_password", "")
    bars = _bars([100.0, 101.0, 106.0])
    app = create_app(db_path=str(tmp_path / "m5.db"), provider=DummyM5Provider(bars), enable_background_tasks=False)

    broadcasted: list[dict[str, Any]] = []

    async def fake_broadcast_all(payload: dict[str, Any]) -> None:
        broadcasted.append(payload)

    monkeypatch.setattr(app.state.streamer, "broadcast_all", fake_broadcast_all)

    with TestClient(app) as client:
        # Créer une ligne horizontale pour la liaison d'alerte de dessin
        d_resp = client.post(
            "/api/drawings",
            json={
                "symbol": "AAPL",
                "layout_id": "default",
                "tool_type": "horizontal_line",
                "points": [{"time": bars[0].ts, "price": 103.0}],
            },
        )
        assert d_resp.status_code == 200
        drawing_id = d_resp.json()["id"]

        # Créer une alerte de cassure de dessin à déclenchement unique (popup + son activés, feishu désactivé)
        a_resp = client.post(
            "/api/alerts",
            json={
                "symbol": "AAPL",
                "interval": "1h",
                "condition": {
                    "kind": "drawing_cross_up",
                    "drawing_id": drawing_id,
                    "once": True,
                    "cooldown_sec": 60,
                    "note": "Cassure de la ligne de cou",
                },
                "channels": {"popup": True, "sound": True, "feishu": False},
            },
        )
        assert a_resp.status_code == 200
        aid = a_resp.json()["id"]

        # Scan complet du moteur : doit se déclencher une fois, diffuser en WS et, comme once=True, passer automatiquement l'état à triggered
        logs = await app.state.alert_engine.evaluate_all_once()
        assert len(logs) == 1
        assert "Cassure de la ligne de cou" in logs[0].message
        assert len(broadcasted) == 1
        assert broadcasted[0]["type"] == "alert"
        assert broadcasted[0]["data"]["symbol"] == "AAPL"

        # Scan suivant : plus de déclenchement répété
        logs2 = await app.state.alert_engine.evaluate_all_once()
        assert len(logs2) == 0

        # Vérifier l'état de la liste d'alertes et l'interface des journaux
        all_alerts = client.get("/api/alerts").json()
        assert all_alerts[0]["status"] == "triggered"

        all_logs = client.get("/api/alerts/logs").json()
        assert len(all_logs) == 1

        # Réactiver et tester via l'interface d'évaluation manuelle
        upd = client.put(f"/api/alerts/{aid}", json={"status": "active"})
        assert upd.status_code == 200
        assert upd.json()["status"] == "active"

        ev_res = client.post(f"/api/alerts/{aid}/evaluate")
        assert ev_res.status_code == 200
        assert ev_res.json()["triggered"] is True

        # Supprimer l'alerte
        del_res = client.delete(f"/api/alerts/{aid}")
        assert del_res.status_code == 200
