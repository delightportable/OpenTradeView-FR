"""Tests de routage FastAPI, d'interrupteur d'authentification et d'interfaces CRUD."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider


class DummyProvider(MarketDataProvider):
    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        return [
            BarModel(ts=1700000600, open=200, high=205, low=198, close=203, volume=1000, session="regular", trade_date="2026-12-07")
        ]

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=203.0, prev_close=200.0, change=3.0, change_percent=1.5)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return [SearchResultModel(symbol="NVDA", name="NVIDIA Corporation", exchange="NASDAQ", quote_type="EQUITY", market_type="us_equity")]

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol, "name": symbol, "price": 203.0}


def test_api_crud_and_auth_gate(tmp_path: Path, monkeypatch):
    db_file = str(tmp_path / "api.db")
    monkeypatch.setattr(settings, "openview_access_password", "")

    app = create_app(db_path=db_file, provider=DummyProvider(), enable_background_tasks=False)
    with TestClient(app) as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/auth/status").json() == {"auth_required": False, "authenticated": True}

        # La watchlist par défaut est initialisée ; supporte ajout/suppression
        wl = client.get("/api/watchlist").json()
        assert len(wl) >= 10
        add_resp = client.post("/api/watchlist", json={"symbol": "AMD", "name": "AMD Inc."})
        assert add_resp.status_code == 200
        assert client.delete("/api/watchlist/AMD").status_code == 200

        # Lecture des bougies
        bars_resp = client.get("/api/bars?symbol=AAPL&interval=5m&session_mode=eth")
        assert bars_resp.status_code == 200
        assert len(bars_resp.json()["bars"]) == 1

        # Persistance CRUD des dessins
        create_res = client.post(
            "/api/drawings",
            json={
                "symbol": "AAPL",
                "layout_id": "default",
                "tool_type": "horizontal_line",
                "points": [{"time": 1700000600, "price": 201.5}],
                "style": {"color": "#2962FF"},
            },
        )
        assert create_res.status_code == 200
        drawing_id = create_res.json()["id"]

        listed = client.get("/api/drawings?symbol=AAPL&layout_id=default").json()
        assert len(listed) == 1 and listed[0]["id"] == drawing_id

        upd = client.put(f"/api/drawings/{drawing_id}", json={"points": [{"time": 1700000600, "price": 204.0}]})
        assert upd.status_code == 200
        assert upd.json()["points"][0]["price"] == 204.0

        assert client.delete(f"/api/drawings/{drawing_id}").status_code == 200
        assert client.get("/api/drawings?symbol=AAPL&layout_id=default").json() == []

    # Activer la vérification de la porte mot de passe d'accès
    monkeypatch.setattr(settings, "openview_access_password", "secret123")
    with TestClient(app) as client:
        assert client.get("/api/auth/status").json() == {"auth_required": True, "authenticated": False}
        assert client.get("/api/watchlist").status_code == 401
        login_bad = client.post("/api/auth/login", json={"password": "wrong"})
        assert login_bad.status_code == 401
        login_ok = client.post("/api/auth/login", json={"password": "secret123"})
        assert login_ok.status_code == 200
        assert client.get("/api/watchlist").status_code == 200
