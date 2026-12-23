"""Tests unitaires de pagination historique, de backfill profond, de nettoyage d'index redondants, de rétention glissante, d'archivage rotatif et d'import de 106 actifs."""

from pathlib import Path
import sys
from typing import Any

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from fastapi.testclient import TestClient

from app.db import get_db, init_db
from app.main import create_app
from app.models import BarModel, QuoteModel, SearchResultModel
from app.providers.base import MarketDataProvider
from app.services.archiver import BackgroundArchiver
from app.services.bar_store import BarStoreService
from scripts.import_user_watchlist import import_user_watchlist


class DummyHistoryProvider(MarketDataProvider):
    def __init__(self) -> None:
        self.deep_calls: list[tuple[str, str]] = []
        self.fetch_calls: list[tuple[str, str, str | None]] = []

    async def fetch_bars(self, symbol: str, interval: str, period: str | None = None) -> list[BarModel]:
        self.fetch_calls.append((symbol, interval, period))
        base = 1764600000
        # Si l'actif est asiatique ou un index, générer des données avec des horodatages hors séance US pour vérifier qu'elles ne sont pas filtrées à tort par le RTH US
        return [
            BarModel(
                ts=base + i * 3600,
                open=100.0 + i,
                high=101.0 + i,
                low=99.0 + i,
                close=100.5 + i,
                volume=1000.0,
                session="overnight" if symbol.startswith("^") or symbol.endswith(".HK") else "regular",
                trade_date="2025-12-01",
            )
            for i in range(5)
        ]

    async def fetch_bars_deep_history(self, symbol: str, interval: str) -> list[BarModel]:
        self.deep_calls.append((symbol, interval))
        base = 1764000000
        return [
            BarModel(
                ts=base + i * 3600,
                open=80.0 + i,
                high=81.0 + i,
                low=79.0 + i,
                close=80.5 + i,
                volume=900.0,
                session="regular",
                trade_date="2025-11-24",
            )
            for i in range(15)
        ]

    async def fetch_quote(self, symbol: str) -> QuoteModel:
        return QuoteModel(symbol=symbol, price=100.0)

    async def search_symbols(self, query: str) -> list[SearchResultModel]:
        return []

    async def fetch_summary(self, symbol: str) -> dict[str, Any]:
        return {"symbol": symbol}


def test_redundant_index_dropped_on_init_and_migration(tmp_path: Path):
    db_file = str(tmp_path / "idx.db")
    init_db(db_file)
    with get_db(db_file) as conn:
        rows = conn.execute("PRAGMA index_list(bars)").fetchall()
        names = [r["name"] for r in rows]
        assert "idx_bars_symbol_interval_ts" not in names
        # Créer artificiellement des index redondants sur l'ancienne base puis appeler init_db pour vérifier le nettoyage automatique
        conn.execute("CREATE INDEX idx_bars_symbol_interval_ts ON bars(symbol, interval, ts)")
    init_db(db_file)
    with get_db(db_file) as conn:
        names_after = [r["name"] for r in conn.execute("PRAGMA index_list(bars)").fetchall()]
        assert "idx_bars_symbol_interval_ts" not in names_after


def test_prune_old_bars_respects_retention_policy(tmp_path: Path):
    db_file = str(tmp_path / "prune.db")
    init_db(db_file)
    store = BarStoreService(provider=DummyHistoryProvider(), db_path=db_file)
    now_ts = 1_800_000_000

    # 1m : au-delà de 180 jours doit être supprimé ; 100 jours avant doit être conservé
    store.save_bars(
        "NVDA",
        "1m",
        [
            BarModel(ts=now_ts - 200 * 86400, open=10, high=11, low=9, close=10, volume=1),
            BarModel(ts=now_ts - 100 * 86400, open=11, high=12, low=10, close=11, volume=1),
        ],
    )
    # 5m : conservation permanente pour supporter les backtests quant 1 à 10 ans ; 800 et 365 jours avant doivent être conservés
    store.save_bars(
        "NVDA",
        "5m",
        [
            BarModel(ts=now_ts - 800 * 86400, open=10, high=11, low=9, close=10, volume=1),
            BarModel(ts=now_ts - 365 * 86400, open=11, high=12, low=10, close=11, volume=1),
        ],
    )
    # 1d : 10 ans (3650 jours) doit être conservé permanentment
    store.save_bars(
        "NVDA",
        "1d",
        [
            BarModel(ts=now_ts - 3650 * 86400, open=1, high=2, low=1, close=1.5, volume=10),
        ],
    )

    deleted = store.prune_old_bars(now_ts=now_ts)
    assert deleted == 1

    b_1m, _ = store.read_cached_bars("NVDA", "1m", limit=100)
    b_5m, _ = store.read_cached_bars("NVDA", "5m", limit=100)
    b_1d, _ = store.read_cached_bars("NVDA", "1d", limit=100)
    assert len(b_1m) == 1 and b_1m[0].ts == now_ts - 100 * 86400
    assert len(b_5m) == 2 and b_5m[0].ts == now_ts - 800 * 86400
    assert len(b_1d) == 1 and b_1d[0].ts == now_ts - 3650 * 86400


def test_bars_pagination_deep_backfill_and_non_us_rth(tmp_path: Path):
    db_file = str(tmp_path / "page.db")
    provider = DummyHistoryProvider()
    app = create_app(db_path=db_file, provider=provider, enable_background_tasks=False)

    with TestClient(app) as client:
        # 1. Premier tirage de la page la plus récente : doit retourner has_more=True (backfill profond pas encore fait)
        r1 = client.get("/api/bars?symbol=NVDA&interval=1h&limit=10")
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["has_more"] is True
        assert len(d1["bars"]) == 5
        first_ts = d1["bars"][0]["ts"]

        # 2. Pagination vers la gauche avec before_ts : doit déclencher automatiquement fetch_bars_deep_history et retourner 10 des 15 bougies plus anciennes avec has_more=True
        r2 = client.get(f"/api/bars?symbol=NVDA&interval=1h&limit=10&before_ts={first_ts}")
        assert r2.status_code == 200
        d2 = r2.json()
        assert len(provider.deep_calls) == 1
        assert len(d2["bars"]) == 10
        assert d2["bars"][-1]["ts"] < first_ts
        assert d2["has_more"] is True

        # 3. Page suivante pour récupérer les 5 restantes : après la limite has_more=False et deep_history rappelé une seule fois
        r3 = client.get(f"/api/bars?symbol=NVDA&interval=1h&limit=10&before_ts={d2['bars'][0]['ts']}")
        assert r3.status_code == 200
        d3 = r3.json()
        assert len(d3["bars"]) == 5
        assert d3["has_more"] is False
        assert len(provider.deep_calls) == 1

        # 4. Asiatique/index non filtré par la séance régulière US en session_mode=rth
        r_hk = client.get("/api/bars?symbol=2800.HK&interval=1h&session_mode=rth&limit=10")
        assert r_hk.status_code == 200
        assert len(r_hk.json()["bars"]) == 5
        r_idx = client.get("/api/bars?symbol=^N225&interval=1h&session_mode=rth&limit=10")
        assert r_idx.status_code == 200
        assert len(r_idx.json()["bars"]) == 5


async def test_archiver_rotating_batches_and_prunes(tmp_path: Path):
    db_file = str(tmp_path / "arch.db")
    init_db(db_file)
    provider = DummyHistoryProvider()
    store = BarStoreService(provider=provider, db_path=db_file)

    # Insérer d'abord un enregistrement 1m expiré pour vérifier le nettoyage après chaque cycle d'archivage
    old_ts = 1_000_000_000
    store.save_bars("AAPL", "1m", [BarModel(ts=old_ts, open=1, high=1, low=1, close=1, volume=1)])

    archiver = BackgroundArchiver(bar_store=store, interval_sec=300, db_path=db_file, batch_size=3)
    await archiver.run_once()
    syms_round1 = {c[0] for c in provider.fetch_calls}
    assert len(syms_round1) == 3
    assert archiver.last_pruned_bars >= 1

    provider.fetch_calls.clear()
    await archiver.run_once()
    syms_round2 = {c[0] for c in provider.fetch_calls}
    assert len(syms_round2) == 3
    assert syms_round1 != syms_round2


def test_import_user_watchlist_6_groups_106_symbols(tmp_path: Path):
    db_file = str(tmp_path / "wl.db")
    summary = import_user_watchlist(db_file)
    assert summary["total"] == 106
    # Vérifier que l'import dupliqué idempotent ne produit pas de doublons
    summary2 = import_user_watchlist(db_file)
    assert summary2["total"] == 106

    with get_db(db_file) as conn:
        groups = conn.execute("SELECT id, name FROM watchlist_groups ORDER BY sort_order ASC").fetchall()
        g_ids = [r["id"] for r in groups]
        assert "grp-01-long-etf" in g_ids
        assert "grp-06-macro" in g_ids
        wl = {r["symbol"]: r["group_id"] for r in conn.execute("SELECT symbol, group_id FROM watchlist").fetchall()}
        imported_in_6_groups = [s for s, gid in wl.items() if gid.startswith("grp-0")]
        assert len(imported_in_6_groups) == 106
        assert len(wl) >= 106
        assert wl["HSTECH.HK"] == "grp-04-asia"
        assert wl["BRK-B"] == "grp-03-us-stocks"
        assert wl["^VIX"] == "grp-06-macro"
        assert wl["EURUSD=X"] == "grp-06-macro"
        assert wl["GC=F"] == "grp-06-macro"
        assert wl["SI=F"] == "grp-06-macro"
        assert wl["SCHG"] == "grp-01-long-etf"
