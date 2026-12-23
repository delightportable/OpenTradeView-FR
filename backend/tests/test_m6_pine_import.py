"""Tests M6 : import externe .pine, migration des tables historiques et persistance du montage multi-scripts."""

import sqlite3
from pathlib import Path
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.config import settings
from app.db import init_db
from app.main import create_app
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.routers.scripts import normalize_pine_source_url


class DummyM6Provider(MarketDataProvider):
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


def test_legacy_scripts_table_migration(tmp_path: Path):
    db_file = tmp_path / "legacy_scripts.db"
    conn = sqlite3.connect(str(db_file))
    conn.execute(
        """
        CREATE TABLE scripts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            engine TEXT NOT NULL,
            code TEXT NOT NULL,
            params_json TEXT NOT NULL DEFAULT '{}',
            updated_at INTEGER NOT NULL
        );
        """
    )
    conn.execute(
        "INSERT INTO scripts (id, name, engine, code, params_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        ("old-1", "Script ancienne version", "pine", '//@version=5\nindicator("Old")\nplot(close)', "{}", 1700000000),
    )
    conn.commit()
    conn.close()

    init_db(str(db_file))

    conn2 = sqlite3.connect(str(db_file))
    conn2.row_factory = sqlite3.Row
    cols = {row["name"] for row in conn2.execute("PRAGMA table_info(scripts)").fetchall()}
    assert {"source_url", "inputs_json", "mounted", "mount_order"}.issubset(cols)
    old_row = conn2.execute("SELECT * FROM scripts WHERE id = 'old-1'").fetchone()
    assert old_row is not None
    assert old_row["name"] == "Script ancienne version"
    assert old_row["source_url"] == ""
    assert old_row["inputs_json"] == "{}"
    assert old_row["mounted"] == 0
    assert old_row["mount_order"] == 0
    conn2.close()


def test_normalize_pine_source_url_and_ssrf_guard():
    blob_url = "https://github.com/farbodghasemlu/apex-signal-matrix-pro/blob/main/src/asmPro.pine"
    assert (
        normalize_pine_source_url(blob_url)
        == "https://raw.githubusercontent.com/farbodghasemlu/apex-signal-matrix-pro/main/src/asmPro.pine"
    )
    raw_url = "https://raw.githubusercontent.com/farbodghasemlu/apex-signal-matrix-pro/main/src/asmPro.pine"
    assert normalize_pine_source_url(raw_url) == raw_url

    for bad_url in [
        "file:///etc/passwd",
        "http://127.0.0.1:8000/secret.pine",
        "http://localhost/test.pine",
        "http://192.168.1.1/internal.pine",
        "https://10.0.0.5/a.pine",
        "https://github.com/owner/repo",
    ]:
        with pytest.raises(HTTPException) as exc_info:
            normalize_pine_source_url(bad_url)
        assert exc_info.value.status_code == 400


def test_import_url_endpoint_and_large_script_persistence(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(settings, "openview_access_password", "")

    sample_pine = (
        '//@version=6\n'
        'indicator("Apex Signal Matrix Pro", shorttitle="ASM Pro", overlay=true)\n'
        'int len = input.int(21, "Fast EMA", group="Engine")\n'
        'plot(ta.ema(close, len), "EMA")\n'
        + ("// padding\n" * 4000)
    )

    class MockResponse:
        def __init__(self, status_code: int, content: bytes, url: str):
            self.status_code = status_code
            self.content = content
            self.url = type("URL", (), {"host": "raw.githubusercontent.com"})()

    class MockAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url: str):
            if "html-page" in url:
                return MockResponse(200, b"<!DOCTYPE html><html><body>Not raw</body></html>", url)
            if "too-big" in url:
                return MockResponse(200, b"a" * 210_000, url)
            return MockResponse(200, sample_pine.encode("utf-8"), url)

    monkeypatch.setattr("app.routers.scripts.httpx.AsyncClient", MockAsyncClient)

    app = create_app(db_path=str(tmp_path / "m6_import.db"), provider=DummyM6Provider(), enable_background_tasks=False)
    with TestClient(app) as client:
        # 1. Tester la conversion automatique du blob GitHub et l'import réussi
        r = client.post(
            "/api/scripts/import-url",
            json={"url": "https://github.com/farbodghasemlu/apex-signal-matrix-pro/blob/main/src/asmPro.pine"},
        )
        assert r.status_code == 200
        data = r.json()
        assert data["name"] == "Apex Signal Matrix Pro"
        assert data["raw_url"].startswith("https://raw.githubusercontent.com/")
        assert data["line_count"] > 4000

        # 2. Rejeter les pages HTML et le contenu trop long
        r_html = client.post("/api/scripts/import-url", json={"url": "https://example.com/html-page.pine"})
        assert r_html.status_code == 400
        r_big = client.post("/api/scripts/import-url", json={"url": "https://example.com/too-big.pine"})
        assert r_big.status_code == 400

        # 3. Enregistrer le code au-delà de 50 Ko et les champs inputs/mounted/mount_order
        created = client.post(
            "/api/scripts",
            json={
                "name": data["name"],
                "engine": "pine",
                "code": data["code"],
                "source_url": data["source_url"],
                "inputs": {"Fast EMA": 34, "Dashboard Mode": "Both"},
                "mounted": True,
                "mount_order": 2,
            },
        )
        assert created.status_code == 200
        script_obj = created.json()
        assert script_obj["mounted"] is True
        assert script_obj["mount_order"] == 2
        assert script_obj["inputs"]["Dashboard Mode"] == "Both"
        assert script_obj["source_url"].endswith("asmPro.pine")

        # 4. Mettre à jour inputs et l'état de démontage
        updated = client.put(
            f"/api/scripts/{script_obj['id']}",
            json={"inputs": {"Fast EMA": 55}, "mounted": False},
        )
        assert updated.status_code == 200
        assert updated.json()["mounted"] is False
        assert updated.json()["inputs"] == {"Fast EMA": 55}
