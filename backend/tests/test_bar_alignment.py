"""Tests unitaires d'alignement des horodatages de bougies sur cycle complet, de déduplication des instantanés en cours, de nettoyage de migration et d'alignement des ticks temps réel."""

from pathlib import Path

import pandas as pd

from app.db import get_db, init_db
from app.models import BarModel
from app.providers.yahoo import YahooProvider
from app.services.bar_store import BarStoreService
from app.services.streamer import apply_tick_to_bar


def test_df_to_bars_aligns_intraday_in_progress_snapshot_and_deduplicates():
    provider = YahooProvider()
    idx = pd.to_datetime(
        [
            "2026-12-03 09:30:00-05:00",
            "2026-12-03 09:31:00-05:00",
            "2026-12-03 09:31:26-05:00",
        ]
    )
    df = pd.DataFrame(
        {
            "Open": [42.0, 42.5, 42.6],
            "High": [42.6, 42.7, 43.1],
            "Low": [41.9, 42.4, 42.5],
            "Close": [42.5, 42.6, 43.05],
            "Volume": [100000, 50000, 72000],
        },
        index=idx,
    )

    bars = provider._df_to_bars("SOXL", df, "1m")
    assert len(bars) == 2
    assert all(b.ts % 60 == 0 for b in bars)
    assert bars[0].ts < bars[1].ts
    assert bars[1].close == 43.05


def test_df_to_bars_drops_misaligned_1h_in_progress_bar():
    provider = YahooProvider()
    idx = pd.to_datetime(
        [
            "2026-12-03 09:30:00-05:00",
            "2026-12-03 10:30:00-05:00",
            "2026-12-03 10:47:26-05:00",
        ]
    )
    df = pd.DataFrame(
        {
            "Open": [42.0, 43.0, 43.2],
            "High": [43.1, 43.5, 43.6],
            "Low": [41.8, 42.9, 43.1],
            "Close": [43.0, 43.2, 43.4],
            "Volume": [1000000, 800000, 120000],
        },
        index=idx,
    )

    bars = provider._df_to_bars("SOXL", df, "1h")
    assert len(bars) == 2
    assert all(b.ts % 1800 == 0 for b in bars)
    assert bars[-1].close == 43.2


def test_apply_tick_to_bar_normalizes_misaligned_last_bar():
    base_ts = 1796308200  # % 60 == 0
    misaligned_last = BarModel(
        ts=base_ts + 26,
        open=42.1,
        high=42.3,
        low=42.0,
        close=42.2,
        volume=0.0,
        session="pre",
        trade_date="2026-12-03",
    )

    updated = apply_tick_to_bar(
        last_bar=misaligned_last,
        symbol="SOXL",
        interval="1m",
        price=42.45,
        tick_ts=base_ts + 45,
        volume_delta=0.0,
    )
    assert updated is not None
    assert updated.ts == base_ts
    assert updated.ts % 60 == 0
    assert updated.close == 42.45
    assert updated.high == 42.45


def test_init_db_migration_deletes_misaligned_bars_and_keeps_aligned(tmp_path: Path):
    db_file = str(tmp_path / "align_test.db")
    init_db(db_file)

    aligned_ts = 1796308200
    misaligned_ts = aligned_ts + 17
    store = BarStoreService(YahooProvider(), db_path=db_file)
    store.save_bars(
        "SOXL",
        "1m",
        [
            BarModel(
                ts=aligned_ts,
                open=42.0,
                high=42.2,
                low=41.9,
                close=42.1,
                volume=100.0,
                session="regular",
                trade_date="2026-12-03",
            ),
            BarModel(
                ts=misaligned_ts,
                open=42.1,
                high=42.3,
                low=42.0,
                close=42.2,
                volume=0.0,
                session="pre",
                trade_date="2026-12-03",
            ),
        ],
    )

    init_db(db_file)
    with get_db(db_file) as conn:
        rows = conn.execute(
            "SELECT ts FROM bars WHERE symbol = 'SOXL' AND interval = '1m' ORDER BY ts ASC"
        ).fetchall()
    assert [r["ts"] for r in rows] == [aligned_ts]
