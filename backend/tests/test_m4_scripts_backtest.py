"""Tests unitaires M4 : persistance des scripts strategy et moteur de backtest Python Backtesting.py."""

import math
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider


class DummyM4Provider(MarketDataProvider):
    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        base = 1700000000
        bars: list[BarModel] = []
        for i in range(120):
            close = 100.0 + math.sin(i / 5.0) * 12.0 + i * 0.25
            bars.append(
                BarModel(
                    ts=base + i * 86400,
                    open=close - 0.6,
                    high=close + 1.5,
                    low=close - 1.5,
                    close=close,
                    volume=10000.0 + i * 50,
                    session="regular",
                    trade_date="2024-01-01",
                )
            )
        return bars

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=130.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


def test_scripts_crud_and_default_seed(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(settings, "openview_access_password", "")
    app = create_app(db_path=str(tmp_path / "m4_scripts.db"), provider=DummyM4Provider(), enable_background_tasks=False)

    with TestClient(app) as client:
        # Premier GET : écrit automatiquement les 6 scripts par défaut sélectionnés
        r = client.get("/api/scripts")
        assert r.status_code == 200
        scripts = r.json()
        assert len(scripts) == 6
        assert any(s["engine"] == "pine" for s in scripts)
        assert any(s["engine"] == "python" for s in scripts)

        # Créer un script personnalisé
        created = client.post(
            "/api/scripts",
            json={
                "name": "Test moyenne personnalisée",
                "engine": "pine",
                "code": '//@version=5\nindicator("Test")\nplot(close)',
                "params": {"len": 10},
            },
        )
        assert created.status_code == 200
        sid = created.json()["id"]

        # Mettre à jour le script
        updated = client.put(f"/api/scripts/{sid}", json={"name": "Test moyenne personnalisée-v2"})
        assert updated.status_code == 200
        assert updated.json()["name"] == "Test moyenne personnalisée-v2"

        # Supprimer le script
        deleted = client.delete(f"/api/scripts/{sid}")
        assert deleted.status_code == 200


def test_python_backtest_execution_and_sandbox_security(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(settings, "openview_access_password", "")
    app = create_app(db_path=str(tmp_path / "m4_bt.db"), provider=DummyM4Provider(), enable_background_tasks=False)

    with TestClient(app) as client:
        # 1. Exécuter le backtest du script modèle
        r = client.post(
            "/api/backtest/run",
            json={
                "symbol": "AAPL",
                "interval": "1d",
                "session_mode": "eth",
                "script_id": "tpl-py-sma-cross",
                "initial_cash": 100000,
                "commission": 0.001,
                "slippage_bps": 2.0,
            },
        )
        # La première requête fait un seed automatique, mais si script_id est passé directement sans list d'abord, déclencher un list préalable
        if r.status_code == 404:
            client.get("/api/scripts")
            r = client.post(
                "/api/backtest/run",
                json={
                    "symbol": "AAPL",
                    "interval": "1d",
                    "session_mode": "eth",
                    "script_id": "tpl-py-sma-cross",
                    "initial_cash": 100000,
                    "commission": 0.001,
                    "slippage_bps": 2.0,
                },
            )
        assert r.status_code == 200
        run_data = r.json()
        assert run_data["symbol"] == "AAPL"
        assert run_data["metrics"]["total_trades"] >= 1
        assert len(run_data["trades"]) >= 1
        assert len(run_data["equity_curve"]) >= 10

        # 2. Backtest direct du code personnalisé
        custom_code = """
class CustomRsi(Strategy):
    def init(self):
        self.fast = self.I(EMA, self.data.Close, 5)
        self.slow = self.I(EMA, self.data.Close, 18)
    def next(self):
        if crossover(self.fast, self.slow) and not self.position:
            self.buy()
        elif crossover(self.slow, self.fast) and self.position:
            self.position.close()
"""
        r2 = client.post(
            "/api/backtest/run",
            json={
                "symbol": "NVDA",
                "interval": "1d",
                "code": custom_code,
                "initial_cash": 50000,
            },
        )
        assert r2.status_code == 200
        assert r2.json()["metrics"]["total_trades"] >= 1

        # 3. Liste et suppression de l'historique
        runs = client.get("/api/backtest/runs")
        assert runs.status_code == 200
        assert len(runs.json()) == 2
        del_r = client.delete(f"/api/backtest/runs/{runs.json()[0]['id']}")
        assert del_r.status_code == 200

        # 4. L'import malveillant doit être rejeté par le sandbox
        bad = client.post(
            "/api/backtest/run",
            json={
                "symbol": "AAPL",
                "interval": "1d",
                "code": "import os\nclass Evil(Strategy):\n    def init(self): pass\n    def next(self): os.system('ls')",
            },
        )
        assert bad.status_code == 400
        assert "interdit" in bad.json()["detail"]
