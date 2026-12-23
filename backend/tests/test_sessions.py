"""Tests unitaires de classification des séances US 23/5, d'appartenance au jour de trading et d'heures d'été/hiver."""

from datetime import datetime
from zoneinfo import ZoneInfo

from app.sessions import classify_bar_session, classify_us_equity_session, detect_market_type

ET = ZoneInfo("America/New_York")


def _ts_et(year: int, month: int, day: int, hour: int, minute: int = 0) -> int:
    return int(datetime(year, month, day, hour, minute, tzinfo=ET).timestamp())


def test_detect_market_type():
    assert detect_market_type("AAPL") == "us_equity"
    assert detect_market_type("ES=F") == "futures"
    assert detect_market_type("GC=F") == "futures"
    assert detect_market_type("EURUSD=X") == "forex"
    assert detect_market_type("BTC-USD") == "crypto"


def test_us_equity_23_5_overnight_and_trade_date_winter_est():
    # 2026-12-06 est dimanche (EST hiver) ; nocturne dès 20:00 ET ; trade_date attribué au lundi 2026-12-07
    assert classify_us_equity_session(_ts_et(2026, 12, 6, 19, 59)) == ("closed", "2026-12-06")
    assert classify_us_equity_session(_ts_et(2026, 12, 6, 20, 0)) == ("overnight", "2026-12-07")
    assert classify_us_equity_session(_ts_et(2026, 12, 6, 23, 30)) == ("overnight", "2026-12-07")

    # Lundi 00:00-04:00 ET toujours nocturne, attribué au lundi 2026-12-07
    assert classify_us_equity_session(_ts_et(2026, 12, 7, 1, 15)) == ("overnight", "2026-12-07")
    assert classify_us_equity_session(_ts_et(2026, 12, 7, 4, 0)) == ("pre", "2026-12-07")
    assert classify_us_equity_session(_ts_et(2026, 12, 7, 9, 30)) == ("regular", "2026-12-07")
    assert classify_us_equity_session(_ts_et(2026, 12, 7, 16, 0)) == ("post", "2026-12-07")
    # Lundi 20:00 ET enchaîne directement le nocturne du mardi (nocturne 24/5 sans couture)
    assert classify_us_equity_session(_ts_et(2026, 12, 7, 19, 59)) == ("post", "2026-12-07")
    assert classify_us_equity_session(_ts_et(2026, 12, 7, 20, 0)) == ("overnight", "2026-12-08")
    assert classify_us_equity_session(_ts_et(2026, 12, 7, 21, 0)) == ("overnight", "2026-12-08")


def test_us_equity_weekend_close_and_summer_edt():
    # Vendredi dès 20:00 ET : fermeture de week-end (2026-12-11 est vendredi)
    assert classify_us_equity_session(_ts_et(2026, 12, 11, 19, 55)) == ("post", "2026-12-11")
    assert classify_us_equity_session(_ts_et(2026, 12, 11, 20, 0)) == ("closed", "2026-12-11")
    assert classify_us_equity_session(_ts_et(2026, 12, 12, 12, 0)) == ("closed", "2026-12-12")

    # Heure d'été EDT (2026-07-08 mercredi) : vérifier le basculement automatique ZoneInfo
    assert classify_us_equity_session(_ts_et(2026, 7, 8, 9, 30)) == ("regular", "2026-07-08")
    assert classify_us_equity_session(_ts_et(2026, 7, 8, 20, 5)) == ("overnight", "2026-07-09")


def test_non_equity_sessions():
    ts = _ts_et(2026, 12, 6, 12, 0)
    assert classify_bar_session("BTC-USD", ts, "5m")[0] == "24x7"
    # Dimanche 12:00 ET futures pas encore ouverts ; ouverture après 18:00 ET
    assert classify_bar_session("GC=F", _ts_et(2026, 12, 6, 12, 0), "5m")[0] == "closed"
    assert classify_bar_session("GC=F", _ts_et(2026, 12, 6, 18, 30), "5m")[0] == "futures"


def test_non_us_exchange_and_index_sessions():
    def _ts(tz_name: str, y: int, m: int, d: int, hh: int, mm: int) -> int:
        return int(datetime(y, m, d, hh, mm, tzinfo=ZoneInfo(tz_name)).timestamp())

    # Actions A (2026-12-07 lundi) : ouverture morning/afternoon, pause du midi et post-clôture ainsi que week-end fermés
    assert classify_bar_session("510300.SS", _ts("Asia/Shanghai", 2026, 12, 7, 10, 0), "5m") == ("regular", "2026-12-07")
    assert classify_bar_session("510300.SS", _ts("Asia/Shanghai", 2026, 12, 7, 12, 0), "5m") == ("closed", "2026-12-07")
    assert classify_bar_session("159915.SZ", _ts("Asia/Shanghai", 2026, 12, 7, 15, 5), "5m") == ("closed", "2026-12-07")
    assert classify_bar_session("510300.SS", _ts("Asia/Shanghai", 2026, 12, 6, 10, 0), "5m")[0] == "closed"

    # Hong Kong et indices HK
    assert classify_bar_session("2800.HK", _ts("Asia/Hong_Kong", 2026, 12, 7, 10, 30), "5m")[0] == "regular"
    assert classify_bar_session("^HSI", _ts("Asia/Hong_Kong", 2026, 12, 7, 12, 30), "5m")[0] == "closed"
    assert classify_bar_session("HSTECH.HK", _ts("Asia/Hong_Kong", 2026, 12, 7, 16, 15), "5m")[0] == "closed"

    # Taïwan / Nikkei / Corée KOSPI 200
    assert classify_bar_session("006204.TW", _ts("Asia/Taipei", 2026, 12, 7, 10, 0), "5m")[0] == "regular"
    assert classify_bar_session("006204.TW", _ts("Asia/Taipei", 2026, 12, 7, 14, 0), "5m")[0] == "closed"
    assert classify_bar_session("^N225", _ts("Asia/Tokyo", 2026, 12, 7, 10, 0), "5m")[0] == "regular"
    assert classify_bar_session("^N225", _ts("Asia/Tokyo", 2026, 12, 7, 12, 0), "5m")[0] == "closed"
    assert classify_bar_session("^N225", _ts("Asia/Tokyo", 2026, 12, 7, 14, 0), "5m")[0] == "regular"
    assert classify_bar_session("^N225", _ts("Asia/Tokyo", 2026, 12, 7, 15, 35), "5m")[0] == "closed"
    assert classify_bar_session("^KS200", _ts("Asia/Seoul", 2026, 12, 7, 10, 0), "5m")[0] == "regular"
    assert classify_bar_session("^KS200", _ts("Asia/Seoul", 2026, 12, 7, 15, 35), "5m")[0] == "closed"

    # VIX et VXN (heure ET)
    assert classify_bar_session("^VIX", _ts_et(2026, 12, 7, 3, 30), "5m")[0] == "regular"
    assert classify_bar_session("^VIX", _ts_et(2026, 12, 7, 17, 0), "5m")[0] == "closed"
    assert classify_bar_session("^VXN", _ts_et(2026, 12, 7, 9, 30), "5m")[0] == "regular"
    assert classify_bar_session("^VXN", _ts_et(2026, 12, 7, 8, 30), "5m")[0] == "closed"
    assert classify_bar_session("^VXN", _ts_et(2026, 12, 6, 11, 0), "5m")[0] == "closed"
