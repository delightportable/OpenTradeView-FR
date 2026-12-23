"""Importation idempotente des 6 groupes de watchlist utilisateur et des 106 actifs suivis (avec mapping codes Yahoo)."""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

APP_ROOT = Path(__file__).resolve().parents[1]
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

from app.config import settings
from app.db import get_db, init_db

USER_WATCHLIST_GROUPS: list[tuple[str, str, int, list[tuple[str, str]]]] = [
    (
        "grp-01-long-etf",
        "01 Long | ETF & Matières premières",
        1,
        [
            ("QQQ", "ETF Nasdaq 100 (Invesco QQQ)"),
            ("QQQM", "ETF Nasdaq 100 mini (Invesco QQQM)"),
            ("VTI", "ETF actions US totales (Vanguard Total Stock)"),
            ("VOO", "ETF S&P 500 (Vanguard S&P 500)"),
            ("VUG", "ETF croissance large capitalisation (Vanguard Growth)"),
            ("SCHG", "ETF croissance large capitalisation (Schwab Large-Cap Growth)"),
            ("VOOG", "ETF croissance S&P 500 (Vanguard S&P 500 Growth)"),
            ("VT", "ETF actions monde (Vanguard Total World)"),
            ("SPGM", "ETF actions monde ACWI (SPDR MSCI)"),
            ("SPY", "ETF index S&P 500 (SPDR S&P 500)"),
            ("IWY", "ETF croissance Russell Top 200 (iShares)"),
            ("AVUV", "ETF small caps valeur US (Avantis)"),
            ("VGT", "ETF technologies de l'information (Vanguard Info Tech)"),
            ("SMH", "ETF semi-conducteurs (VanEck Semiconductor)"),
            ("SOXX", "ETF semi-conducteurs (iShares Semiconductor)"),
            ("TQQQ", "Nasdaq 100 long x3 (ProShares UltraPro QQQ)"),
            ("SOXL", "Semi-conducteurs long x3 (Direxion Daily Semi Bull)"),
            ("NVDL", "NVIDIA long x2 (GraniteShares 2x NVDA)"),
            ("AAPU", "Apple long x2 (Direxion Daily AAPL Bull 2X)"),
            ("GLD", "ETF or physique SPDR"),
            ("GLDM", "ETF or mini à faibles frais SPDR"),
            ("SLV", "ETF trust argent iShares"),
            ("USO", "ETF pétrole brut US"),
            ("BNO", "ETF pétrole Brent"),
            ("UNG", "ETF gaz naturel US"),
            ("CPER", "ETF index cuivre US"),
            ("DBC", "ETF index matières premières diversifiées"),
            ("QLD", "Nasdaq 100 long x2 (ProShares Ultra QQQ)"),
            ("SNXX", "Semi-conducteurs long x3 produit de suivi (SNXX)"),
            ("EWZ", "ETF iShares MSCI Brésil"),
        ],
    ),
    (
        "grp-02-short-etf",
        "02 Short | ETF inversés",
        2,
        [
            ("SQQQ", "Nasdaq 100 short x3 (ProShares UltraPro Short QQQ)"),
            ("SOXS", "Semi-conducteurs short x3 (Direxion Daily Semi Bear)"),
            ("GLL", "Or short x2 (ProShares UltraShort Gold)"),
            ("ZSL", "Argent short x2 (ProShares UltraShort Silver)"),
            ("YANG", "FTSE Chine 50 short x3 (Direxion FTSE China Bear)"),
            ("DAMD", "AMD short x2 (Direxion Daily AMD Bear)"),
            ("ANDD", "Amazon short x2 (ANDD Bear ETF)"),
            ("MUZ", "Micron Technology short (Direxion/inversé mono-titre MUZ)"),
            ("SNDQ", "Nasdaq inversé / produit de suivi short (SNDQ)"),
            ("SKDD", "ETF short mono-titre inversé (SKDD)"),
        ],
    ),
    (
        "grp-03-us-stocks",
        "03 Observation | Actions US",
        3,
        [
            ("TEM", "Tempus AI (IA médecine de précision)"),
            ("VST", "Vistra Corp. (électricité data centers IA)"),
            ("STX", "Seagate Technology"),
            ("V", "Visa Inc."),
            ("KO", "Coca-Cola"),
            ("WMT", "Walmart"),
            ("AMZN", "Amazon.com"),
            ("MU", "Micron Technology"),
            ("CL", "Colgate-Palmolive"),
            ("WDC", "Western Digital"),
            ("WM", "Waste Management"),
            ("COST", "Costco Wholesale"),
            ("SPCX", "Space Exploration / SPAC ETF (SPCX)"),
            ("PG", "Procter & Gamble"),
            ("META", "Meta Platforms"),
            ("AMD", "Advanced Micro Devices"),
            ("AAPL", "Apple Inc."),
            ("SKHY", "SK Hynix concept / ADR US (SKHY)"),
            ("BRK-B", "Berkshire Hathaway Class B"),
            ("MSFT", "Microsoft Corp."),
            ("PANW", "Palo Alto Networks"),
            ("ANT", "ANT (code US ANT)"),
            ("NFLX", "Netflix Inc."),
            ("FTNT", "Fortinet Inc."),
            ("AVGO", "Broadcom Inc."),
            ("TSLA", "Tesla, Inc."),
            ("TTWO", "Take-Two Interactive"),
            ("DUOL", "Duolingo"),
            ("GOOGL", "Alphabet Class A"),
            ("QCOM", "Qualcomm Inc."),
            ("GOOG", "Alphabet Class C"),
            ("TSM", "TSMC ADR"),
            ("U", "Unity Software"),
            ("CRWD", "CrowdStrike Holdings"),
            ("NVDA", "NVIDIA Corp."),
            ("INTC", "Intel Corp."),
            ("SNDK", "SanDisk Corp."),
        ],
    ),
    (
        "grp-04-asia",
        "04 Observation | Marchés asiatiques",
        4,
        [
            ("^N225", "Index Nikkei 225"),
            ("^KS200", "Index Corée KOSPI 200"),
            ("006204.TW", "ETF Taïwan pondéré (006204.TW)"),
            ("EWJ", "ETF iShares MSCI Japon"),
            ("EWY", "ETF iShares MSCI Corée du Sud"),
            ("EWT", "ETF iShares MSCI Taïwan"),
            ("510210.SS", "ETF Fullgoal Shanghai Composite (510210.SS)"),
            ("^HSI", "Index Hang Seng (Hong Kong)"),
            ("HSTECH.HK", "Index Hang Seng Tech (HSTECH.HK)"),
            ("510300.SS", "ETF CSI 300 (Huatai-PineBridge, 510300.SS)"),
            ("159915.SZ", "ETF ChiNext (E Fund, 159915.SZ)"),
            ("2800.HK", "Tracker Fund of Hong Kong (2800.HK)"),
            ("ASHR", "ETF Xtrackers CSI 300 actions Chine A"),
            ("FXI", "ETF iShares large caps Chine"),
            ("KWEB", "ETF KraneShares internet Chine (offshore)"),
        ],
    ),
    (
        "grp-05-dividend-cash",
        "05 Observation | Dividendes & liquidités",
        5,
        [
            ("HDV", "ETF iShares Core High Dividend"),
            ("SCHD", "ETF actions dividendes US Schwab"),
            ("XLP", "ETF secteur biens de consommation courante (SPDR Consumer Staples)"),
            ("VDC", "ETF Vanguard biens de consommation essentiels"),
            ("QQQX", "Fonds Nuveen Nasdaq 100 call couvert"),
            ("SGOV", "ETF iShares bons du Trésor court terme 0-3 mois"),
            ("BOXX", "ETF Alpha Architect bons du Trésor + options 1-3 mois"),
        ],
    ),
    (
        "grp-06-macro",
        "06 Observation | Macro & marchés",
        6,
        [
            ("^VIX", "Indice de peur CBOE S&P 500 (VIX)"),
            ("^VXN", "Indice de volatilité CBOE Nasdaq 100 (VXN)"),
            ("EURUSD=X", "Euro/Dollar (EUR/USD)"),
            ("GBPUSD=X", "Livre/Dollar (GBP/USD)"),
            ("USDJPY=X", "Dollar/Yen (USD/JPY)"),
            ("GC=F", "Futures Or COMEX / prix international (USGOLD)"),
            ("SI=F", "Futures Argent COMEX / prix international (XAGUSD)"),
        ],
    ),
]


def import_user_watchlist(db_path: str | None = None) -> dict[str, int]:
    """Écriture idempotente des 6 groupes de watchlist utilisateur et des 106 actifs uniques."""
    target_db = db_path or settings.openview_db_path
    init_db(target_db)
    now_ts = int(time.time())
    counts: dict[str, int] = {}
    total_symbols = 0

    with get_db(target_db) as conn:
        for group_id, group_name, group_order, items in USER_WATCHLIST_GROUPS:
            conn.execute(
                """
                INSERT INTO watchlist_groups (id, name, sort_order, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    sort_order = excluded.sort_order
                """,
                (group_id, group_name, group_order, now_ts),
            )
            for idx, (symbol, display_name) in enumerate(items):
                global_order = group_order * 100 + idx
                conn.execute(
                    """
                    INSERT INTO watchlist (symbol, name, category, sort_order, added_at, group_id)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(symbol) DO UPDATE SET
                        name = excluded.name,
                        category = excluded.category,
                        sort_order = excluded.sort_order,
                        group_id = excluded.group_id
                    """,
                    (symbol, display_name, group_name, global_order, now_ts, group_id),
                )
            counts[group_name] = len(items)
            total_symbols += len(items)

    counts["total"] = total_symbols
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="Importer les 6 listes de watchlist utilisateur OpenView")
    parser.add_argument("--db-path", default=None, help="Chemin de la base SQLite à utiliser")
    args = parser.parse_args()
    summary = import_user_watchlist(args.db_path)
    for k, v in summary.items():
        print(f"{k}: {v}")


if __name__ == "__main__":
    main()
