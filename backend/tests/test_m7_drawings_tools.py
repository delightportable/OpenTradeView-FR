"""Tests M7 : persistance des 47 outils de dessin (15 Fibonacci/Guppy + dessin étendu)."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider


class DummyM7Provider(MarketDataProvider):
    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        return [
            BarModel(
                ts=1700000000,
                open=100.0,
                high=102.0,
                low=99.0,
                close=101.0,
                volume=1000.0,
                session="regular",
                trade_date="2024-01-01",
            )
        ]

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=101.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


M7_NEW_TOOLS = [
    "info_line",
    "extended_line",
    "horizontal_ray",
    "pitchfork",
    "fib_channel",
    "fib_time_zone",
    "fib_speed_fan",
    "fib_trend_time",
    "fib_circles",
    "fib_spiral",
    "fib_speed_arcs",
    "fib_wedge",
    "pitchfan",
    "gann_square_fixed",
    "gann_square",
    "gann_fan",
    "brush",
    "highlighter",
    "ellipse",
    "triangle",
    "arrow_line",
    "arrow_up",
    "arrow_down",
    "price_label",
    "callout",
    "price_range",
    "date_range",
    "date_price_range",
    "head_shoulders",
    "abcd_pattern",
    "cypher_pattern",
    "triangle_pattern",
    "three_drives",
    "elliott_correction",
    "elliott_triangle",
    "elliott_double_combo",
    "elliott_triple_combo",
    "cyclic_lines",
    "time_cycles",
    "sine_line",
    "forecast",
    "bars_pattern",
    "ghost_feed",
    "projection",
    "anchored_vp",
]


def test_m7_all_new_drawing_tools_crud(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(settings, "openview_access_password", "")
    app = create_app(db_path=str(tmp_path / "m7_drawings.db"), provider=DummyM7Provider(), enable_background_tasks=False)

    with TestClient(app) as client:
        created_ids: list[str] = []
        for idx, tool in enumerate(M7_NEW_TOOLS):
            resp = client.post(
                "/api/drawings",
                json={
                    "symbol": "NVDA",
                    "layout_id": "default",
                    "tool_type": tool,
                    "points": [
                        {"time": 1700000000 + idx * 60, "price": 100.0 + idx},
                        {"time": 1700003600 + idx * 60, "price": 105.0 + idx},
                    ],
                    "style": {"color": "#2962ff", "lineWidth": 2},
                },
            )
            assert resp.status_code == 200, f"failed on {tool}: {resp.text}"
            created_ids.append(resp.json()["id"])

        listed = client.get("/api/drawings?symbol=NVDA&layout_id=default")
        assert listed.status_code == 200
        rows = listed.json()
        assert len(rows) == len(M7_NEW_TOOLS)
        assert {r["tool_type"] for r in rows} == set(M7_NEW_TOOLS)

        # Mise à jour (tester la restauration Undo/Redo même ID ou la modification de point)
        first_id = created_ids[0]
        upd = client.put(
            f"/api/drawings/{first_id}",
            json={"points": [{"time": 1700000000, "price": 111.0}, {"time": 1700003600, "price": 115.0}]},
        )
        assert upd.status_code == 200
        assert upd.json()["points"][0]["price"] == 111.0

        # Supprimer et confirmer que le compte diminue de 1
        d = client.delete(f"/api/drawings/{first_id}")
        assert d.status_code == 200
        assert len(client.get("/api/drawings?symbol=NVDA&layout_id=default").json()) == len(M7_NEW_TOOLS) - 1
