"""Séances 23/5 US et classifieur multi-marchés (suffixes non-US + fenêtre de maintenance quotidienne CME)."""

from datetime import datetime, time, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo

ET_TZ = ZoneInfo("America/New_York")
SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
HK_TZ = ZoneInfo("Asia/Hong_Kong")
TAIPEI_TZ = ZoneInfo("Asia/Taipei")
TOKYO_TZ = ZoneInfo("Asia/Tokyo")
SEOUL_TZ = ZoneInfo("Asia/Seoul")

MarketType = Literal["us_equity", "futures", "forex", "crypto"]
SessionType = Literal["overnight", "pre", "regular", "post", "maintenance", "closed", "24x7", "futures"]

CRYPTO_SWAP_SUFFIXES = ("-USDT-SWAP", "-USD-SWAP", "-USDC-SWAP")
CRYPTO_SUFFIXES = ("-USD", "-USDT", "-USDC", "-BTC", "-ETH", "-EUR", *CRYPTO_SWAP_SUFFIXES)
TV_SPOT_SYMBOL_MAP: dict[str, tuple[str, str, str]] = {
    "XAUUSD": ("TVC:GOLD", "Or spot / prix international (GOLD)", "USD"),
    "XAUUSD=X": ("TVC:GOLD", "Or spot / prix international (GOLD)", "USD"),
    "XAGUSD": ("TVC:SILVER", "Argent spot / prix international (SILVER)", "USD"),
    "XAGUSD=X": ("TVC:SILVER", "Argent spot / prix international (SILVER)", "USD"),
    "XPTUSD": ("TVC:PLATINUM", "Platine spot (PLATINUM)", "USD"),
    "XPDUSD": ("TVC:PALLADIUM", "Palladium spot (PALLADIUM)", "USD"),
}
NON_US_EXCHANGE_SUFFIXES = (
    ".HK", ".SS", ".SZ", ".BJ", ".TW", ".TWO", ".KS", ".KQ", ".T",
    ".L", ".DE", ".F", ".PA", ".AS", ".BR", ".SW", ".MI", ".MC",
    ".TO", ".V", ".AX", ".NZ", ".SI", ".NS", ".BO", ".SA", ".MX",
)


def detect_market_type(symbol: str) -> MarketType:
    """Identifie la catégorie de marché par préfixe/suffixe du code d'actif."""
    upper = symbol.strip().upper()
    if upper in TV_SPOT_SYMBOL_MAP or upper.endswith("=F"):
        return "futures"
    if upper.endswith("=X"):
        return "forex"
    if any(upper.endswith(suffix) for suffix in CRYPTO_SUFFIXES):
        return "crypto"
    return "us_equity"


def is_tv_spot_symbol(symbol: str) -> bool:
    return symbol.strip().upper() in TV_SPOT_SYMBOL_MAP


def to_tv_spot_symbol(symbol: str) -> str:
    upper = symbol.strip().upper()
    entry = TV_SPOT_SYMBOL_MAP.get(upper)
    return entry[0] if entry else upper


def is_us_equity_symbol(symbol: str) -> bool:
    upper = symbol.strip().upper()
    if upper.startswith("^") or upper.endswith(NON_US_EXCHANGE_SUFFIXES):
        return False
    return detect_market_type(upper) == "us_equity"


def is_crypto_symbol(symbol: str) -> bool:
    return detect_market_type(symbol) == "crypto"


def is_crypto_swap_symbol(symbol: str) -> bool:
    return symbol.strip().upper().endswith(CRYPTO_SWAP_SUFFIXES)


def to_okx_inst_id(symbol: str) -> str:
    """Normalise les codes crypto OpenView en instId OKX (BTC-USD -> BTC-USDT ; BTC-USDT-SWAP conservé tel quel)."""
    upper = symbol.strip().upper()
    if upper.endswith(CRYPTO_SWAP_SUFFIXES) or upper.endswith(("-USDT", "-USDC", "-BTC", "-ETH", "-EUR")):
        return upper
    if upper.endswith("-USD"):
        return f"{upper[:-4]}-USDT"
    return upper


def classify_us_equity_session(ts_utc: int) -> tuple[SessionType, str]:
    """Mappe les horodatages Unix UTC aux séances 23/5 US et à l'appartenance du jour de trading."""
    dt_et = datetime.fromtimestamp(ts_utc, tz=timezone.utc).astimezone(ET_TZ)
    weekday = dt_et.weekday()
    t = dt_et.time()
    date_str = dt_et.date().isoformat()
    next_date_str = (dt_et.date() + timedelta(days=1)).isoformat()

    if weekday == 5:
        return "closed", date_str
    if weekday == 6:
        return ("overnight", next_date_str) if t >= time(20, 0) else ("closed", date_str)
    if weekday == 4 and t >= time(20, 0):
        return "closed", date_str
    if weekday in (0, 1, 2, 3) and t >= time(20, 0):
        return "overnight", next_date_str
    if t < time(4, 0):
        return "overnight", date_str
    if t < time(9, 30):
        return "pre", date_str
    if t < time(16, 0):
        return "regular", date_str
    return "post", date_str


def classify_non_us_session(symbol: str, ts_utc: int) -> tuple[SessionType, str]:
    """Détermine l'état ouvert/fermé et le jour de trading selon les horaires d'ouverture/fermeture des bourses locales APAC et indices majeurs."""
    upper = symbol.strip().upper()
    dt_utc = datetime.fromtimestamp(ts_utc, tz=timezone.utc)

    def _local_info(tz: ZoneInfo | timezone) -> tuple[int, time, str]:
        dt_local = dt_utc.astimezone(tz)
        return dt_local.weekday(), dt_local.time(), dt_local.date().isoformat()

    if upper.endswith((".SS", ".SZ", ".BJ")):
        wd, t, d_str = _local_info(SHANGHAI_TZ)
        is_open = wd < 5 and ((time(9, 15) <= t <= time(11, 30)) or (time(13, 0) <= t <= time(15, 0)))
        return ("regular" if is_open else "closed"), d_str

    if upper.endswith(".HK") or upper in ("^HSI", "^HSCE", "^HSTECH"):
        wd, t, d_str = _local_info(HK_TZ)
        is_open = wd < 5 and ((time(9, 0) <= t <= time(12, 0)) or (time(13, 0) <= t <= time(16, 10)))
        return ("regular" if is_open else "closed"), d_str

    if upper.endswith((".TW", ".TWO")) or upper == "^TWII":
        wd, t, d_str = _local_info(TAIPEI_TZ)
        is_open = wd < 5 and (time(9, 0) <= t <= time(13, 30))
        return ("regular" if is_open else "closed"), d_str

    if upper.endswith(".T") or upper in ("^N225", "^TOPX"):
        wd, t, d_str = _local_info(TOKYO_TZ)
        is_open = wd < 5 and ((time(9, 0) <= t <= time(11, 30)) or (time(12, 30) <= t <= time(15, 30)))
        return ("regular" if is_open else "closed"), d_str

    if upper.endswith((".KS", ".KQ")) or upper in ("^KS11", "^KS200"):
        wd, t, d_str = _local_info(SEOUL_TZ)
        is_open = wd < 5 and (time(9, 0) <= t <= time(15, 30))
        return ("regular" if is_open else "closed"), d_str

    if upper == "^VIX":
        wd, t, d_str = _local_info(ET_TZ)
        is_open = wd < 5 and (time(3, 0) <= t <= time(16, 15))
        return ("regular" if is_open else "closed"), d_str

    if upper.startswith("^"):
        wd, t, d_str = _local_info(ET_TZ)
        is_open = wd < 5 and (time(9, 30) <= t <= time(16, 15))
        return ("regular" if is_open else "closed"), d_str

    wd, _, d_str = _local_info(timezone.utc)
    return ("regular" if wd < 5 else "closed"), d_str


def classify_bar_session(symbol: str, ts_utc: int, interval: str = "5m") -> tuple[SessionType, str]:
    """Classifie les bougies par type d'actif et période. Daily et au-dessus : jour de trading par coupure horaire propre à chaque marché."""
    market_type = detect_market_type(symbol)
    dt_utc = datetime.fromtimestamp(ts_utc, tz=timezone.utc)
    if market_type == "crypto":
        return "24x7", dt_utc.date().isoformat()

    dt_et = dt_utc.astimezone(ET_TZ)
    et_date = dt_et.date().isoformat()

    if market_type in ("futures", "forex"):
        weekday = dt_et.weekday()
        t = dt_et.time()
        if interval in ("1d", "1wk", "1mo"):
            if weekday in (0, 1, 2, 3, 6) and t >= time(17, 0):
                trade_date = (dt_et.date() + timedelta(days=1)).isoformat()
            else:
                trade_date = et_date
            return "futures", trade_date
        # Samedi entièrement fermé ; dimanche avant 18:00 fermé ; vendredi après 17:00 fermé ; lun–jeu fenêtre de maintenance quotidienne 17:00-18:00 ET
        if (
            weekday == 5
            or (weekday == 6 and t < time(18, 0))
            or (weekday == 4 and t >= time(17, 0))
            or (market_type == "futures" and weekday in (0, 1, 2, 3) and time(17, 0) <= t < time(18, 0))
        ):
            return "closed", et_date
        return "futures", et_date

    if interval in ("1d", "1wk", "1mo"):
        # L'horodatage daily tombe souvent sur 00:00 UTC : utiliser directement le jour naturel UTC pour éviter un jour anticipé lors du passage en ET
        utc_date = dt_utc.date().isoformat() if dt_utc.hour < 4 else et_date
        return "regular", utc_date

    if not is_us_equity_symbol(symbol):
        return classify_non_us_session(symbol, ts_utc)

    return classify_us_equity_session(ts_utc)


SESSION_LABELS: dict[str, str] = {
    "overnight": "Nocturne",
    "pre": "Pré-ouverture",
    "regular": "Séance",
    "post": "Post-clôture",
    "maintenance": "Maintenance quotidienne",
    "closed": "Fermé",
    "24x7": "7×24",
    "futures": "Trading continu",
}


def get_current_market_status(symbol: str, now_ts: int | None = None) -> dict[str, str]:
    """Retourne l'état de marché courant et son étiquette."""
    ts = now_ts if now_ts is not None else int(datetime.now(timezone.utc).timestamp())
    market_type = detect_market_type(symbol)
    session, trade_date = classify_bar_session(symbol, ts, interval="1m")
    return {
        "market_type": market_type,
        "session": session,
        "session_label": SESSION_LABELS.get(session, session),
        "trade_date": trade_date,
    }
