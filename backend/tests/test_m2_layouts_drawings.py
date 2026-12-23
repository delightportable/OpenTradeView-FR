"""Tests unitaires M2 : 17 outils de dessin, effacement groupé et CRUD de dispositions multi-graphiques."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider


class DummyM2Provider(MarketDataProvider):
    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        return []

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=100.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


ALL_M2_TOOLS = [
    "trend_line",
    "ray",
    "horizontal_line",
    "vertical_line",
    "parallel_channel",
    "fib_retracement",
    "fib_extension",
    "gann_box",
    "rectangle",
    "path",
    "text_note",
    "long_position",
    "short_position",
    "frvp",
    "anchored_vwap",
    "elliott_wave",
    "harmonic_xabcd",
]


def test_m2_all_drawing_tools_and_bulk_clear(tmp_path: Path, monkeypatch):
    db_file = str(tmp_path / "m2_drawings.db")
    monkeypatch.setattr(settings, "openview_access_password", "")
    app = create_app(db_path=db_file, provider=DummyM2Provider(), enable_background_tasks=False)

    with TestClient(app) as client:
        created_ids: list[str] = []
        for idx, tool in enumerate(ALL_M2_TOOLS):
            resp = client.post(
                "/api/drawings",
                json={
                    "symbol": "NVDA",
                    "layout_id": "default",
                    "tool_type": tool,
                    "points": [
                        {"time": 1700000000 + idx * 300, "price": 120.0 + idx},
                        {"time": 1700000600 + idx * 300, "price": 130.0 + idx},
                    ],
                    "style": {"color": "#f59e0b", "lineWidth": 2, "lineStyle": "dashed", "text": f"Annotation-{tool}"},
                },
            )
            assert resp.status_code == 200, f"tool {tool} failed: {resp.text}"
            created_ids.append(resp.json()["id"])

        listed = client.get("/api/drawings?symbol=NVDA&layout_id=default").json()
        assert len(listed) == len(ALL_M2_TOOLS)

        # Tester la modification style / locked / visible
        first_id = created_ids[0]
        upd = client.put(
            f"/api/drawings/{first_id}",
            json={"locked": True, "visible": False, "style": {"color": "#ef5350", "text": "Verrouillé"}},
        )
        assert upd.status_code == 200
        body = upd.json()
        assert body["locked"] is True
        assert body["visible"] is False
        assert body["style"]["text"] == "Verrouillé"

        # Tester l'effacement groupé
        clr = client.delete("/api/drawings?symbol=NVDA&layout_id=default")
        assert clr.status_code == 200
        assert clr.json()["deleted_count"] == len(ALL_M2_TOOLS)
        assert client.get("/api/drawings?symbol=NVDA&layout_id=default").json() == []


def test_m2_layouts_crud(tmp_path: Path, monkeypatch):
    db_file = str(tmp_path / "m2_layouts.db")
    monkeypatch.setattr(settings, "openview_access_password", "")
    app = create_app(db_path=db_file, provider=DummyM2Provider(), enable_background_tasks=False)

    with TestClient(app) as client:
        assert client.get("/api/layouts").json() == []
        assert client.get("/api/layouts/missing").status_code == 404

        config = {
            "splitMode": "4",
            "syncOptions": {"symbol": False, "interval": True, "crosshair": True, "timeRange": True},
            "activePaneId": "pane-1",
            "panes": [
                {"id": "pane-1", "symbol": "AAPL", "interval": "5m", "sessionMode": "eth", "chartStyle": "candles"},
                {"id": "pane-2", "symbol": "NVDA", "interval": "5m", "sessionMode": "eth", "chartStyle": "candles"},
            ],
        }
        put_default = client.put("/api/layouts/default", json={"name": "Espace de travail par défaut", "config": config})
        assert put_default.status_code == 200
        assert put_default.json()["id"] == "default"
        assert put_default.json()["config"]["splitMode"] == "4"

        put_custom = client.put("/api/layouts/swing-grid", json={"name": "Swing quatre graphiques", "config": config})
        assert put_custom.status_code == 200

        all_layouts = client.get("/api/layouts").json()
        assert len(all_layouts) == 2

        got = client.get("/api/layouts/swing-grid")
        assert got.status_code == 200
        assert got.json()["name"] == "Swing quatre graphiques"

        # Le groupe par défaut n'est pas supprimable
        assert client.delete("/api/layouts/default").status_code == 400
        # La disposition personnalisée est supprimable
        assert client.delete("/api/layouts/swing-grid").status_code == 200
        assert client.get("/api/layouts/swing-grid").status_code == 404
