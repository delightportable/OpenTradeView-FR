"""Moteur d'ordonnancement quant entièrement automatique OKX 7×24 (positions crypto + levier dynamique + coupe-circuits risque étagés + rapports Feishu)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import html
import json
import logging
import time
from typing import Any, Literal
import uuid

from app.config import settings
from app.core.crypto_vault import decrypt_secret, encrypt_secret, mask_secret
from app.core.http_safe import validate_safe_url
from app.core.periodic import PeriodicTask
from app.core.repo import loads_json
from app.core.timeframes import interval_to_seconds
from app.db import get_db
from app.models import (
    BarModel,
    QuantBacktestRequest,
    QuantBacktestResponse,
    QuantBotCreateRequest,
    QuantBotModel,
    QuantBotUpdateRequest,
    QuantCredentialSaveRequest,
    QuantCredentialStatusModel,
    QuantDashboardSnapshotModel,
    QuantEnv,
    QuantEquityPointModel,
    QuantGlobalConfigModel,
    QuantGlobalConfigPatchRequest,
    QuantHistorySyncRequest,
    QuantHistorySyncStatusModel,
    QuantOrderModel,
    QuantWalkForwardRequest,
    QuantWalkForwardResponse,
)
from app.services.alert_engine import clean_telegram_bot_token, send_feishu_notification, send_telegram_notification
from app.services.bar_store import BarStoreService
from app.services.okx_trader import OkxApiError, OkxCredentials, OkxTrader, US_STOCK_BASES, quantize_size
from app.services.quant_history import QuantHistorySyncService
from app.services.quant_strategies import (
    PRESET_BASKETS,
    _candidate_params_for_strategy,
    bars_to_arrays,
    classify_market_regime,
    compute_dynamic_sizing,
    evaluate_momentum_rotation,
    evaluate_trend_breakout_signal,
    recommend_grid_range,
    run_quant_backtest_arrays,
    run_walk_forward_arrays,
)
from app.services.streamer import QuoteStreamer

logger = logging.getLogger("openview.quant")

_GLOBAL_CONFIG_KEY = "quant_global_config"
_TRIAL_COUNTS_META_KEY = "quant_trial_counts"
_DAILY_REPORT_META_KEY = "quant_daily_report_last_date"
_LIVE_UNLOCK_PHRASE = "Confirmer le réel"
_US_STOCK_SET = set(US_STOCK_BASES)


def _default_global_config() -> dict[str, Any]:
    return {
        "active_env": "simulated",
        "live_unlocked": False,
        "feishu_enabled": True,
        "feishu_webhook_url": "",
        "feishu_webhook_secret_enc": "",
        "telegram_enabled": False,
        "telegram_bot_token_enc": "",
        "telegram_chat_id": "",
        "telegram_api_base": "",
        "daily_report_enabled": True,
        "max_spread_bps": 25.0,
        "macro_shield_enabled": True,
    }


_TELEGRAM_TEMPLATE_EMOJI = {
    "green": "🟢",
    "red": "🔴",
    "orange": "🟠",
    "blue": "🔵",
}


def _build_quant_telegram_message(
    title: str,
    *,
    env: QuantEnv,
    bot_name: str,
    symbol: str,
    detail: str,
    template: str = "blue",
    now_ts: int | None = None,
) -> str:
    ts = now_ts or int(time.time())
    ts_str = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    env_label = "Simulation" if env == "simulated" else "Argent réel"
    icon = _TELEGRAM_TEMPLATE_EMOJI.get(template, "🔵")
    return "\n".join(
        [
            f"{icon} <b>{html.escape(title)}</b>",
            f"<b>Environnement :</b>{html.escape(env_label)}",
            f"<b>Robot :</b>{html.escape(bot_name)}",
            f"<b>Actif :</b><code>{html.escape(symbol)}</code>",
            f"<b>Heure :</b>{html.escape(ts_str)}",
            f"<b>Détail :</b>\n{html.escape(detail)}",
        ]
    )


def _build_quant_feishu_card(
    title: str,
    *,
    env: QuantEnv,
    bot_name: str,
    symbol: str,
    detail: str,
    template: str = "blue",
    now_ts: int | None = None,
) -> dict[str, Any]:
    ts = now_ts or int(time.time())
    ts_str = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    env_label = "Simulation" if env == "simulated" else "Argent réel"
    fields = [
        {"is_short": True, "text": {"tag": "lark_md", "content": f"**Environnement** : {env_label}"}},
        {"is_short": True, "text": {"tag": "lark_md", "content": f"**Robot** : {bot_name}"}},
        {"is_short": True, "text": {"tag": "lark_md", "content": f"**Actif** : {symbol}"}},
        {"is_short": True, "text": {"tag": "lark_md", "content": f"**Heure** : {ts_str}"}},
    ]
    return {
        "msg_type": "interactive",
        "card": {
            "header": {"title": {"tag": "plain_text", "content": title}, "template": template},
            "elements": [
                {"tag": "div", "fields": fields},
                {"tag": "div", "text": {"tag": "lark_md", "content": f"**Détail** : {detail}"}},
            ],
        },
    }


class QuantEngine(PeriodicTask):
    """Service quant central : coffre de clés, cycle de vie des robots, inspection et ordres 7×24, protection du risque."""

    task_name = "openview-quant-engine"

    def __init__(
        self,
        *,
        bar_store: BarStoreService,
        streamer: QuoteStreamer,
        trader: OkxTrader | None = None,
        market_hub: Any = None,
        db_path: str | None = None,
        interval_sec: int = 10,
    ) -> None:
        super().__init__()
        self.bar_store = bar_store
        self.streamer = streamer
        self.trader = trader or OkxTrader()
        self.market_hub = market_hub
        self.db_path = db_path or bar_store.db_path
        self.interval_sec = max(3, int(interval_sec))
        self._tick_lock = asyncio.Lock()
        self.history_sync = QuantHistorySyncService(
            bar_store=self.bar_store,
            trader=self.trader,
            db_path=self.db_path or "",
        )

    async def stop(self) -> None:
        await self.history_sync.stop()
        await super().stop()

    # ------------------------------------------------------------------
    # Configuration globale et coffre de clés chiffrées
    # ------------------------------------------------------------------

    def _read_raw_global_config(self) -> dict[str, Any]:
        cfg = _default_global_config()
        with get_db(self.db_path) as conn:
            row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (_GLOBAL_CONFIG_KEY,)).fetchone()
            if row:
                loaded = loads_json(row["value"], dict)
                if isinstance(loaded, dict):
                    cfg.update(loaded)
        return cfg

    def get_global_config(self) -> QuantGlobalConfigModel:
        raw = self._read_raw_global_config()
        has_secret = bool(raw.get("feishu_webhook_secret_enc")) or bool(settings.feishu_webhook_secret.strip())
        has_tg_token = bool(raw.get("telegram_bot_token_enc")) or bool(settings.telegram_bot_token.strip())
        return QuantGlobalConfigModel(
            active_env="live" if raw.get("active_env") == "live" else "simulated",
            live_unlocked=bool(raw.get("live_unlocked", False)),
            feishu_enabled=bool(raw.get("feishu_enabled", True)),
            feishu_webhook_url=str(raw.get("feishu_webhook_url") or ""),
            has_feishu_secret=has_secret,
            telegram_enabled=bool(raw.get("telegram_enabled", False)),
            telegram_chat_id=str(raw.get("telegram_chat_id") or ""),
            has_telegram_token=has_tg_token,
            telegram_api_base=str(raw.get("telegram_api_base") or ""),
            daily_report_enabled=bool(raw.get("daily_report_enabled", True)),
            max_spread_bps=float(raw.get("max_spread_bps", 25.0)),
            macro_shield_enabled=bool(raw.get("macro_shield_enabled", True)),
        )

    def _resolve_feishu_channel(self) -> tuple[bool, str, str]:
        raw = self._read_raw_global_config()
        enabled = bool(raw.get("feishu_enabled", True))
        url = str(raw.get("feishu_webhook_url") or "").strip() or settings.feishu_webhook_url.strip()
        secret = ""
        if (enc := str(raw.get("feishu_webhook_secret_enc") or "")):
            try:
                secret = decrypt_secret(enc, self.db_path)
            except ValueError:
                secret = ""
        if not secret:
            secret = settings.feishu_webhook_secret.strip()
        return enabled, url, secret

    def _resolve_telegram_channel(self) -> tuple[bool, str, str, str]:
        raw = self._read_raw_global_config()
        enabled = bool(raw.get("telegram_enabled", False))
        token = ""
        if (enc := str(raw.get("telegram_bot_token_enc") or "")):
            try:
                token = decrypt_secret(enc, self.db_path)
            except ValueError:
                token = ""
        if not token:
            token = settings.telegram_bot_token.strip()
        chat_id = str(raw.get("telegram_chat_id") or "").strip() or settings.telegram_chat_id.strip()
        api_base = (
            str(raw.get("telegram_api_base") or "").strip()
            or settings.telegram_api_base.strip()
            or "https://api.telegram.org"
        )
        return enabled, token, chat_id, api_base

    def update_global_config(self, patch: QuantGlobalConfigPatchRequest) -> QuantGlobalConfigModel:
        raw = self._read_raw_global_config()
        if patch.lock_live:
            raw["live_unlocked"] = False
            raw["active_env"] = "simulated"
            now_ts = int(time.time())
            with get_db(self.db_path, write=True) as conn:
                conn.execute(
                    "UPDATE quant_bots SET status = 'paused', halt_reason = 'Sécurité réelle verrouillée, pause automatique', updated_at = ? "
                    "WHERE env = 'live' AND status = 'running'",
                    (now_ts,),
                )
        else:
            if patch.active_env == "live" and not raw.get("live_unlocked", False):
                if (patch.unlock_confirm_phrase or "").strip() != _LIVE_UNLOCK_PHRASE:
                    raise ValueError(f"Le passage au mode réel exige la phrase de confirmation « {_LIVE_UNLOCK_PHRASE} »")
                creds = self.get_credentials_status().get("live")
                if not creds or not creds.has_credentials:
                    raise ValueError("Clés API réel non configurées — déverrouillage du mode réel impossible")
                raw["live_unlocked"] = True
            if patch.active_env is not None:
                raw["active_env"] = patch.active_env
            elif (patch.unlock_confirm_phrase or "").strip() == _LIVE_UNLOCK_PHRASE:
                creds = self.get_credentials_status().get("live")
                if not creds or not creds.has_credentials:
                    raise ValueError("Clés API réel non configurées — déverrouillage du mode réel impossible")
                raw["live_unlocked"] = True

        if patch.feishu_enabled is not None:
            raw["feishu_enabled"] = bool(patch.feishu_enabled)
        if patch.feishu_webhook_url is not None:
            raw["feishu_webhook_url"] = patch.feishu_webhook_url.strip()
        if patch.feishu_webhook_secret is not None:
            clean_sec = patch.feishu_webhook_secret.strip()
            raw["feishu_webhook_secret_enc"] = encrypt_secret(clean_sec, self.db_path) if clean_sec else ""
        if patch.telegram_enabled is not None:
            raw["telegram_enabled"] = bool(patch.telegram_enabled)
        if patch.telegram_chat_id is not None:
            raw["telegram_chat_id"] = patch.telegram_chat_id.strip()
        if patch.telegram_api_base is not None:
            clean_base = patch.telegram_api_base.strip().rstrip("/")
            if clean_base:
                try:
                    validate_safe_url(clean_base, require_https=True)
                except Exception as exc:
                    raise ValueError(f"Adresse API Telegram invalide : {getattr(exc, 'detail', str(exc))}") from exc
            raw["telegram_api_base"] = clean_base
        if patch.telegram_bot_token is not None:
            clean_token = clean_telegram_bot_token(patch.telegram_bot_token)
            raw["telegram_bot_token_enc"] = encrypt_secret(clean_token, self.db_path) if clean_token else ""
        if patch.daily_report_enabled is not None:
            raw["daily_report_enabled"] = bool(patch.daily_report_enabled)
        if patch.max_spread_bps is not None:
            raw["max_spread_bps"] = float(patch.max_spread_bps)
        if patch.macro_shield_enabled is not None:
            raw["macro_shield_enabled"] = bool(patch.macro_shield_enabled)

        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (_GLOBAL_CONFIG_KEY, json.dumps(raw, ensure_ascii=False)),
            )
        return self.get_global_config()

    async def send_feishu_test(self) -> tuple[bool, str]:
        enabled, url, secret = self._resolve_feishu_channel()
        if not enabled:
            return False, "L'interrupteur de notification Feishu est actuellement désactivé"
        if not url:
            return False, "Renseigner d'abord l'adresse Webhook du robot personnalisé Feishu"
        card = _build_quant_feishu_card(
            "OpenView quant OKX : carte test envoyée avec succès",
            env=self.get_global_config().active_env,
            bot_name="Auto-test système",
            symbol="NVDA-USDT-SWAP",
            detail="Canal de push signé Feishu connecté — ouvertures/clôtures, stops et coupe-circuits poussés en temps réel dans ce groupe.",
            template="green",
        )
        return await send_feishu_notification(url, secret, card)

    async def send_telegram_test(self) -> tuple[bool, str]:
        _enabled, token, chat_id, api_base = self._resolve_telegram_channel()
        if not token:
            return False, "Renseigner d'abord le token Bot Telegram"
        if not chat_id:
            return False, "Renseigner d'abord le Chat ID Telegram"
        msg = _build_quant_telegram_message(
            "OpenView quant OKX : message test envoyé avec succès",
            env=self.get_global_config().active_env,
            bot_name="Auto-test système",
            symbol="NVDA-USDT-SWAP",
            detail="Canal de push du bot Telegram connecté — ouvertures/clôtures, stops et coupe-circuits seront poussés en temps réel dans cette conversation.",
            template="green",
        )
        return await send_telegram_notification(token, chat_id, msg, api_base=api_base)

    def get_credentials_status(self) -> dict[QuantEnv, QuantCredentialStatusModel]:
        out: dict[QuantEnv, QuantCredentialStatusModel] = {
            "simulated": QuantCredentialStatusModel(env="simulated"),
            "live": QuantCredentialStatusModel(env="live"),
        }
        with get_db(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM quant_credentials").fetchall()
        for r in rows:
            env: QuantEnv = "live" if r["env"] == "live" else "simulated"
            out[env] = QuantCredentialStatusModel(
                env=env,
                has_credentials=bool(r["api_key_enc"] and r["secret_key_enc"] and r["passphrase_enc"]),
                api_key_mask=str(r["api_key_mask"] or ""),
                verified=bool(r["verified"]),
                last_verified_at=r["last_verified_at"],
                last_balance_usdt=r["last_balance_usdt"],
                updated_at=int(r["updated_at"] or 0),
            )
        return out

    def save_credentials(self, req: QuantCredentialSaveRequest) -> QuantCredentialStatusModel:
        now_ts = int(time.time())
        ak_enc = encrypt_secret(req.api_key, self.db_path)
        sk_enc = encrypt_secret(req.secret_key, self.db_path)
        pp_enc = encrypt_secret(req.passphrase, self.db_path)
        mask = mask_secret(req.api_key)
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                """
                INSERT INTO quant_credentials
                    (env, api_key_enc, secret_key_enc, passphrase_enc, api_key_mask, verified, last_verified_at, last_balance_usdt, updated_at)
                VALUES (?, ?, ?, ?, ?, 0, NULL, NULL, ?)
                ON CONFLICT(env) DO UPDATE SET
                    api_key_enc = excluded.api_key_enc,
                    secret_key_enc = excluded.secret_key_enc,
                    passphrase_enc = excluded.passphrase_enc,
                    api_key_mask = excluded.api_key_mask,
                    verified = 0,
                    last_verified_at = NULL,
                    last_balance_usdt = NULL,
                    updated_at = excluded.updated_at
                """,
                (req.env, ak_enc, sk_enc, pp_enc, mask, now_ts),
            )
        return self.get_credentials_status()[req.env]

    def delete_credentials(self, env: QuantEnv) -> QuantCredentialStatusModel:
        now_ts = int(time.time())
        with get_db(self.db_path, write=True) as conn:
            conn.execute("DELETE FROM quant_credentials WHERE env = ?", (env,))
            conn.execute(
                "UPDATE quant_bots SET status = 'paused', halt_reason = 'Clés API supprimées', updated_at = ? WHERE env = ? AND status = 'running'",
                (now_ts, env),
            )
        if env == "live":
            raw = self._read_raw_global_config()
            raw["live_unlocked"] = False
            raw["active_env"] = "simulated"
            with get_db(self.db_path, write=True) as conn:
                conn.execute(
                    "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (_GLOBAL_CONFIG_KEY, json.dumps(raw, ensure_ascii=False)),
                )
        return self.get_credentials_status()[env]

    def _load_decrypted_credentials(self, env: QuantEnv) -> OkxCredentials | None:
        with get_db(self.db_path) as conn:
            row = conn.execute("SELECT * FROM quant_credentials WHERE env = ?", (env,)).fetchone()
        if row is None or not (row["api_key_enc"] and row["secret_key_enc"] and row["passphrase_enc"]):
            return None
        return OkxCredentials(
            api_key=decrypt_secret(row["api_key_enc"], self.db_path),
            secret_key=decrypt_secret(row["secret_key_enc"], self.db_path),
            passphrase=decrypt_secret(row["passphrase_enc"], self.db_path),
            env=env,
        )

    async def verify_credentials(self, env: QuantEnv) -> QuantCredentialStatusModel:
        creds = self._load_decrypted_credentials(env)
        if creds is None:
            raise ValueError(f"Clés API {'Simulation' if env == 'simulated' else 'Réel'} non encore enregistrées")
        bal = await self.trader.test_connection_and_balance(creds)
        now_ts = int(time.time())
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                "UPDATE quant_credentials SET verified = 1, last_verified_at = ?, last_balance_usdt = ?, updated_at = ? WHERE env = ?",
                (now_ts, bal["usdt_available"], now_ts, env),
            )
        return self.get_credentials_status()[env]

    # ------------------------------------------------------------------
    # CRUD robots, démarrage/arrêt, clôture de position et agrégation du tableau de bord
    # ------------------------------------------------------------------

    def _row_to_bot(self, row: Any, equity_curve: list[QuantEquityPointModel] | None = None) -> QuantBotModel:
        return QuantBotModel(
            id=str(row["id"]),
            name=str(row["name"]),
            env="live" if row["env"] == "live" else "simulated",
            strategy_type=row["strategy_type"],
            instrument_mode=row["instrument_mode"],
            basket_id=str(row["basket_id"] or "custom"),
            symbols=loads_json(row["symbols_json"], list),
            interval=str(row["interval"]),
            budget_usdt=float(row["budget_usdt"]),
            leverage_mode=row["leverage_mode"],
            max_leverage=int(row["max_leverage"]),
            risk_per_trade_pct=float(row["risk_per_trade_pct"]),
            max_daily_loss_pct=float(row["max_daily_loss_pct"]),
            max_drawdown_pct=float(row["max_drawdown_pct"]),
            params=loads_json(row["params_json"], dict),
            status=row["status"],
            halt_reason=str(row["halt_reason"] or ""),
            state=loads_json(row["state_json"], dict),
            equity_curve=equity_curve or [],
            created_at=int(row["created_at"]),
            updated_at=int(row["updated_at"]),
        )

    def _row_to_order(self, row: Any) -> QuantOrderModel:
        return QuantOrderModel(
            id=str(row["id"]),
            bot_id=str(row["bot_id"]),
            env="live" if row["env"] == "live" else "simulated",
            symbol=str(row["symbol"]),
            inst_type=str(row["inst_type"]),
            side=str(row["side"]),
            pos_side=str(row["pos_side"] or "net"),
            action=str(row["action"]),
            ord_type=str(row["ord_type"]),
            leverage=int(row["leverage"] or 1),
            sz=float(row["sz"]),
            notional_usdt=float(row["notional_usdt"] or 0.0),
            req_price=row["req_price"],
            fill_price=row["fill_price"],
            fee_usdt=float(row["fee_usdt"] or 0.0),
            realized_pnl_usdt=row["realized_pnl_usdt"],
            okx_ord_id=str(row["okx_ord_id"] or ""),
            okx_algo_id=str(row["okx_algo_id"] or ""),
            status=str(row["status"]),
            reason=str(row["reason"] or ""),
            error_msg=str(row["error_msg"] or ""),
            created_at=int(row["created_at"]),
        )

    def _normalize_symbols(self, symbols: list[str], mode: Literal["spot", "swap"]) -> list[str]:
        out: list[str] = []
        seen: set[str] = set()
        for raw in symbols:
            s = raw.strip().upper()
            if not s:
                continue
            if mode == "swap":
                if not s.endswith("-SWAP"):
                    if "-" in s:
                        parts = s.split("-")
                        base = parts[0]
                        if base.startswith("X") and base[1:] in _US_STOCK_SET:
                            base = base[1:]
                        s = f"{base}-{'-'.join(parts[1:])}-SWAP"
                    else:
                        base = s[1:] if (s.startswith("X") and s[1:] in _US_STOCK_SET) else s
                        s = f"{base}-USDT-SWAP"
            elif mode == "spot":
                if s.endswith("-SWAP"):
                    core = s[:-5]
                    parts = core.split("-")
                    base = parts[0]
                    if base in _US_STOCK_SET:
                        s = f"X{base}-{'-'.join(parts[1:])}"
                    else:
                        s = core
                elif "-" not in s:
                    s = f"X{s}-USDT" if s in _US_STOCK_SET else f"{s}-USDT"
            if s not in seen:
                seen.add(s)
                out.append(s)
        if not out:
            raise ValueError("Sélectionner au moins un actif de trading valide")
        return out

    def get_dashboard(self) -> QuantDashboardSnapshotModel:
        with get_db(self.db_path) as conn:
            bot_rows = conn.execute("SELECT * FROM quant_bots ORDER BY created_at DESC").fetchall()
            order_rows = conn.execute("SELECT * FROM quant_orders ORDER BY created_at DESC LIMIT 120").fetchall()
            eq_rows = conn.execute(
                "SELECT bot_id, ts, equity_usdt, realized_pnl_usdt, unrealized_pnl_usdt FROM quant_equity_points ORDER BY ts ASC"
            ).fetchall()
        eq_map: dict[str, list[QuantEquityPointModel]] = {}
        for er in eq_rows:
            eq_map.setdefault(str(er["bot_id"]), []).append(
                QuantEquityPointModel(
                    ts=int(er["ts"]),
                    equity_usdt=float(er["equity_usdt"]),
                    realized_pnl_usdt=float(er["realized_pnl_usdt"]),
                    unrealized_pnl_usdt=float(er["unrealized_pnl_usdt"]),
                )
            )
        bots = [self._row_to_bot(r, eq_map.get(str(r["id"]), [])[-120:]) for r in bot_rows]
        orders = [self._row_to_order(r) for r in order_rows]
        return QuantDashboardSnapshotModel(
            global_config=self.get_global_config(),
            credentials=self.get_credentials_status(),
            baskets=PRESET_BASKETS,
            bots=bots,
            recent_orders=orders,
        )

    def _validate_start_preconditions(self, bot: QuantBotModel) -> None:
        creds_status = self.get_credentials_status().get(bot.env)
        if not creds_status or not creds_status.has_credentials or not creds_status.verified:
            env_cn = "Simulation" if bot.env == "simulated" else "Réel"
            raise ValueError(f"Configurer et valider d'abord la connexion aux clés API OKX {env_cn} dans « Clés et paramètres de notification »")

        cfg = self.get_global_config()
        if bot.env == "live" and not cfg.live_unlocked:
            raise ValueError("Le mode réel est verrouillé — saisissez « Confirmer le réel » pour déverrouiller avant de démarrer les robots réels")

        with get_db(self.db_path) as conn:
            others = [
                self._row_to_bot(r)
                for r in conn.execute(
                    "SELECT * FROM quant_bots WHERE env = ? AND status = 'running' AND id != ?",
                    (bot.env, bot.id),
                ).fetchall()
            ]

        sym_set = set(bot.symbols)
        for other in others:
            overlap = sym_set & set(other.symbols)
            if overlap:
                raise ValueError(f"Actifs {', '.join(sorted(overlap))} déjà utilisés par le robot « {other.name} » du même environnement — mettre en pause ou changer d'actif pour éviter les conflits de positions")

        if bot.env == "live" and creds_status.last_balance_usdt is not None:
            total_budget = bot.budget_usdt + sum(o.budget_usdt for o in others)
            if total_budget > creds_status.last_balance_usdt + 0.05:
                raise ValueError(
                    f"Budget total des robots réels en cours ({total_budget:.2f} USDT) supérieur au solde disponible du compte ({creds_status.last_balance_usdt:.2f} USDT)"
                )

    def create_bot(self, req: QuantBotCreateRequest) -> QuantBotModel:
        now_ts = int(time.time())
        bot_id = str(uuid.uuid4())
        symbols = self._normalize_symbols(req.symbols, req.instrument_mode)
        day_str = datetime.fromtimestamp(now_ts, tz=timezone.utc).date().isoformat()
        init_state = {
            "cash_usdt": round(req.budget_usdt, 4),
            "equity_usdt": round(req.budget_usdt, 4),
            "realized_pnl_usdt": 0.0,
            "unrealized_pnl_usdt": 0.0,
            "day_str": day_str,
            "day_start_equity": round(req.budget_usdt, 4),
            "peak_equity": round(req.budget_usdt, 4),
            "buy_paused": False,
            "positions": {},
            "grid_lots": {},
            "last_equity_point_ts": now_ts,
            "last_note": "Robot prêt — en attente de démarrage ou de déclenchement marché",
        }
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                """
                INSERT INTO quant_bots
                    (id, name, env, strategy_type, instrument_mode, basket_id, symbols_json, interval,
                     budget_usdt, leverage_mode, max_leverage, risk_per_trade_pct, max_daily_loss_pct,
                     max_drawdown_pct, params_json, status, halt_reason, state_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paused', '', ?, ?, ?)
                """,
                (
                    bot_id,
                    req.name.strip(),
                    req.env,
                    req.strategy_type,
                    req.instrument_mode,
                    req.basket_id,
                    json.dumps(symbols, ensure_ascii=False),
                    req.interval,
                    float(req.budget_usdt),
                    req.leverage_mode,
                    int(req.max_leverage),
                    float(req.risk_per_trade_pct),
                    float(req.max_daily_loss_pct),
                    float(req.max_drawdown_pct),
                    json.dumps(req.params, ensure_ascii=False),
                    json.dumps(init_state, ensure_ascii=False),
                    now_ts,
                    now_ts,
                ),
            )
            conn.execute(
                "INSERT OR IGNORE INTO quant_equity_points (bot_id, ts, equity_usdt, realized_pnl_usdt, unrealized_pnl_usdt) VALUES (?, ?, ?, 0, 0)",
                (bot_id, now_ts, float(req.budget_usdt)),
            )
        if req.auto_start:
            return self.start_bot(bot_id)
        return self.get_bot(bot_id)

    def get_bot(self, bot_id: str) -> QuantBotModel:
        with get_db(self.db_path) as conn:
            row = conn.execute("SELECT * FROM quant_bots WHERE id = ?", (bot_id,)).fetchone()
            if row is None:
                raise KeyError(bot_id)
            eq_rows = conn.execute(
                "SELECT ts, equity_usdt, realized_pnl_usdt, unrealized_pnl_usdt FROM quant_equity_points WHERE bot_id = ? ORDER BY ts ASC LIMIT 180",
                (bot_id,),
            ).fetchall()
        curve = [
            QuantEquityPointModel(
                ts=int(er["ts"]),
                equity_usdt=float(er["equity_usdt"]),
                realized_pnl_usdt=float(er["realized_pnl_usdt"]),
                unrealized_pnl_usdt=float(er["unrealized_pnl_usdt"]),
            )
            for er in eq_rows
        ]
        return self._row_to_bot(row, curve)

    def update_bot(self, bot_id: str, patch: QuantBotUpdateRequest) -> QuantBotModel:
        bot = self.get_bot(bot_id)
        if bot.status == "running":
            raise ValueError("Mettre d'abord le robot en pause avant de modifier les paramètres core")
        now_ts = int(time.time())
        symbols = self._normalize_symbols(patch.symbols, bot.instrument_mode) if patch.symbols is not None else bot.symbols
        new_budget = float(patch.budget_usdt) if patch.budget_usdt is not None else bot.budget_usdt
        state = dict(bot.state)
        if patch.params is not None or patch.symbols is not None:
            state.pop("grid_lower", None)
            state.pop("grid_upper", None)
        if patch.budget_usdt is not None and not state.get("positions") and not state.get("grid_lots"):
            state["cash_usdt"] = round(new_budget, 4)
            state["equity_usdt"] = round(new_budget, 4)
            state["day_start_equity"] = round(new_budget, 4)
            state["peak_equity"] = round(new_budget, 4)

        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                """
                UPDATE quant_bots SET
                    name = ?, symbols_json = ?, interval = ?, budget_usdt = ?, leverage_mode = ?,
                    max_leverage = ?, risk_per_trade_pct = ?, max_daily_loss_pct = ?,
                    max_drawdown_pct = ?, params_json = ?, state_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    patch.name.strip() if patch.name is not None else bot.name,
                    json.dumps(symbols, ensure_ascii=False),
                    patch.interval or bot.interval,
                    new_budget,
                    patch.leverage_mode or bot.leverage_mode,
                    int(patch.max_leverage) if patch.max_leverage is not None else bot.max_leverage,
                    float(patch.risk_per_trade_pct) if patch.risk_per_trade_pct is not None else bot.risk_per_trade_pct,
                    float(patch.max_daily_loss_pct) if patch.max_daily_loss_pct is not None else bot.max_daily_loss_pct,
                    float(patch.max_drawdown_pct) if patch.max_drawdown_pct is not None else bot.max_drawdown_pct,
                    json.dumps(patch.params if patch.params is not None else bot.params, ensure_ascii=False),
                    json.dumps(state, ensure_ascii=False),
                    now_ts,
                    bot_id,
                ),
            )
        return self.get_bot(bot_id)

    def delete_bot(self, bot_id: str) -> None:
        bot = self.get_bot(bot_id)
        if bot.status == "running":
            raise ValueError("Mettre en pause ou clôturer les robots en cours avant suppression")
        with get_db(self.db_path, write=True) as conn:
            conn.execute("DELETE FROM quant_equity_points WHERE bot_id = ?", (bot_id,))
            conn.execute("DELETE FROM quant_orders WHERE bot_id = ?", (bot_id,))
            conn.execute("DELETE FROM quant_bots WHERE id = ?", (bot_id,))

    def start_bot(self, bot_id: str) -> QuantBotModel:
        bot = self.get_bot(bot_id)
        self._validate_start_preconditions(bot)
        now_ts = int(time.time())
        state = dict(bot.state)
        state["buy_paused"] = False
        state["last_note"] = "Robot démarré — inspection automatique du marché et des signaux"
        day_str = datetime.fromtimestamp(now_ts, tz=timezone.utc).date().isoformat()
        if state.get("day_str") != day_str:
            state["day_str"] = day_str
            state["day_start_equity"] = float(state.get("equity_usdt", bot.budget_usdt))
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                "UPDATE quant_bots SET status = 'running', halt_reason = '', state_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(state, ensure_ascii=False), now_ts, bot_id),
            )
        return self.get_bot(bot_id)

    def pause_bot(self, bot_id: str) -> QuantBotModel:
        bot = self.get_bot(bot_id)
        now_ts = int(time.time())
        state = dict(bot.state)
        state["last_note"] = "Trading automatique en pause manuelle"
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                "UPDATE quant_bots SET status = 'paused', state_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(state, ensure_ascii=False), now_ts, bot_id),
            )
        return self.get_bot(bot_id)

    def _record_order(
        self,
        *,
        bot: QuantBotModel,
        symbol: str,
        inst_type: str,
        side: str,
        action: str,
        leverage: int,
        sz: float,
        notional_usdt: float,
        req_price: float | None,
        fill_price: float | None,
        fee_usdt: float,
        realized_pnl_usdt: float | None,
        okx_ord_id: str,
        okx_algo_id: str,
        status: str,
        reason: str,
        error_msg: str = "",
    ) -> QuantOrderModel:
        oid = str(uuid.uuid4())
        now_ts = int(time.time())
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                """
                INSERT INTO quant_orders
                    (id, bot_id, env, symbol, inst_type, side, pos_side, action, ord_type,
                     leverage, sz, notional_usdt, req_price, fill_price, fee_usdt, realized_pnl_usdt,
                     okx_ord_id, okx_algo_id, status, reason, error_msg, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'net', ?, 'market', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    oid, bot.id, bot.env, symbol, inst_type, side, action, leverage, sz,
                    round(notional_usdt, 4), req_price, fill_price, round(fee_usdt, 6),
                    realized_pnl_usdt, okx_ord_id, okx_algo_id, status, reason, error_msg, now_ts,
                ),
            )
        return QuantOrderModel(
            id=oid, bot_id=bot.id, env=bot.env, symbol=symbol, inst_type=inst_type, side=side,
            action=action, leverage=leverage, sz=sz, notional_usdt=round(notional_usdt, 4),
            req_price=req_price, fill_price=fill_price, fee_usdt=round(fee_usdt, 6),
            realized_pnl_usdt=realized_pnl_usdt, okx_ord_id=okx_ord_id, okx_algo_id=okx_algo_id,
            status=status, reason=reason, error_msg=error_msg, created_at=now_ts,
        )

    async def _push_notifications(
        self,
        title: str,
        *,
        env: QuantEnv,
        bot_name: str,
        symbol: str,
        detail: str,
        template: str = "blue",
    ) -> None:
        enabled, url, secret = self._resolve_feishu_channel()
        if enabled and url:
            card = _build_quant_feishu_card(
                title, env=env, bot_name=bot_name, symbol=symbol, detail=detail, template=template
            )
            try:
                await send_feishu_notification(url, secret, card)
            except Exception as exc:
                logger.warning("Échec du push quant Feishu : %s", exc)

        tg_enabled, tg_token, tg_chat_id, tg_api_base = self._resolve_telegram_channel()
        if tg_enabled and tg_token and tg_chat_id:
            msg = _build_quant_telegram_message(
                title, env=env, bot_name=bot_name, symbol=symbol, detail=detail, template=template
            )
            try:
                ok, tg_detail = await send_telegram_notification(
                    tg_token, tg_chat_id, msg, api_base=tg_api_base
                )
                if not ok:
                    logger.warning("Échec du push quant Telegram : %s", tg_detail)
            except Exception as exc:
                logger.warning("Exception push quant Telegram : %s", str(exc).replace(tg_token, "***"))

    async def _push_feishu(
        self,
        title: str,
        *,
        env: QuantEnv,
        bot_name: str,
        symbol: str,
        detail: str,
        template: str = "blue",
    ) -> None:
        await self._push_notifications(
            title, env=env, bot_name=bot_name, symbol=symbol, detail=detail, template=template
        )

    async def _broadcast_update(self, event: str, bot: QuantBotModel | None = None, message: str = "") -> None:
        try:
            await self.streamer.broadcast_all(
                {
                    "type": "quant_update",
                    "data": {
                        "event": event,
                        "bot_id": bot.id if bot else "",
                        "bot_name": bot.name if bot else "",
                        "status": bot.status if bot else "",
                        "message": message,
                        "ts": int(time.time()),
                    },
                }
            )
        except Exception:
            pass

    async def _close_single_position(
        self,
        bot: QuantBotModel,
        creds: OkxCredentials,
        state: dict[str, Any],
        symbol: str,
        pos: dict[str, Any],
        reason: str,
    ) -> float:
        inst_type = str(pos.get("inst_type") or ("SWAP" if symbol.endswith("-SWAP") else "SPOT"))
        qty = float(pos.get("qty") or 0.0)
        entry_px = float(pos.get("entry_px") or 0.0)
        ct_val = float(pos.get("ct_val") or 1.0)
        side = str(pos.get("side") or "long")
        algo_id = str(pos.get("algo_id") or "")
        okx_ord_id = ""
        fill_px = float(pos.get("mark_px") or entry_px)

        try:
            tick = await self.trader.fetch_ticker_spread(creds.env, symbol)
            if tick.get("last"):
                fill_px = float(tick["last"])
        except Exception:
            pass

        if inst_type == "SWAP":
            try:
                await self.trader.cancel_pending_algos_for_inst(creds, symbol)
            except Exception:
                pass
            if algo_id:
                try:
                    await self.trader.cancel_algo_orders(creds, symbol, [algo_id])
                except Exception:
                    pass
            res = await self.trader.close_swap_position(creds, symbol)
            okx_ord_id = str(res.get("ordId") or "")
        else:
            base_ccy = symbol.split("-")[0]
            res = await self.trader.sell_spot_balance(creds, base_ccy, symbol, qty)
            if res is None:
                self._record_order(
                    bot=bot,
                    symbol=symbol,
                    inst_type=inst_type,
                    side="sell",
                    action="close",
                    leverage=1,
                    sz=0.0,
                    notional_usdt=0.0,
                    req_price=fill_px,
                    fill_price=None,
                    fee_usdt=0.0,
                    realized_pnl_usdt=0.0,
                    okx_ord_id="",
                    okx_algo_id="",
                    status="skipped",
                    reason=f"{reason} (solde OKX insuffisant pour la quantité minimale de vente — seul le registre local est nettoyé)",
                )
                return 0.0
            okx_ord_id = str(res.get("ord_id") or "")

        if okx_ord_id:
            try:
                od = await self.trader.get_order(creds, symbol, okx_ord_id)
                if od.get("avg_px"):
                    fill_px = float(od["avg_px"])
            except Exception:
                pass

        notional = qty * ct_val * fill_px
        fee = notional * 0.001
        raw_pnl = (fill_px - entry_px) * qty * ct_val if side == "long" else (entry_px - fill_px) * qty * ct_val
        net_pnl = round(raw_pnl - fee, 4)

        if inst_type == "SPOT":
            state["cash_usdt"] = round(float(state.get("cash_usdt", 0.0)) + max(0.0, notional - fee), 4)
        else:
            margin = float(pos.get("margin_usdt") or 0.0)
            state["cash_usdt"] = round(float(state.get("cash_usdt", 0.0)) + max(0.0, margin + raw_pnl - fee), 4)

        state["realized_pnl_usdt"] = round(float(state.get("realized_pnl_usdt", 0.0)) + net_pnl, 4)
        self._record_order(
            bot=bot,
            symbol=symbol,
            inst_type=inst_type,
            side="sell" if side == "long" else "buy",
            action="close",
            leverage=int(pos.get("leverage") or 1),
            sz=qty,
            notional_usdt=notional,
            req_price=fill_px,
            fill_price=fill_px,
            fee_usdt=fee,
            realized_pnl_usdt=net_pnl,
            okx_ord_id=okx_ord_id,
            okx_algo_id="",
            status="filled",
            reason=reason,
        )
        await self._push_feishu(
            f"Clôture quant OKX : {'profit' if net_pnl >= 0 else 'stop'} {net_pnl:+.2f} USDT",
            env=bot.env,
            bot_name=bot.name,
            symbol=symbol,
            detail=f"Action : {reason}\nPrix d'exécution : {fill_px:.4f} | Quantité : {qty} | Résultat net du trade : {net_pnl:+.4f} USDT",
            template="green" if net_pnl >= 0 else "orange",
        )
        return net_pnl

    async def close_bot_positions(
        self,
        bot_id: str,
        *,
        halt: bool = False,
        reason: str = "Réordonnancement par glisser-déposer limité au sous-ensemble du groupe actuel ; les autres groupes conservent leur position relative",
        only_inst_type: Literal["SWAP", "SPOT"] | None = None,
    ) -> QuantBotModel:
        bot = self.get_bot(bot_id)
        creds = self._load_decrypted_credentials(bot.env)
        state = dict(bot.state)
        positions: dict[str, Any] = dict(state.get("positions") or {})
        grid_lots: dict[str, Any] = dict(state.get("grid_lots") or {})

        if creds is not None:
            grid_open_orders: dict[str, Any] = dict(state.get("grid_open_orders") or {})
            if grid_open_orders and (only_inst_type is None or only_inst_type == "SPOT") and bot.symbols:
                primary = bot.symbols[0]
                for key, info in list(grid_open_orders.items()):
                    oid = str(info.get("ord_id") or "")
                    if oid:
                        try:
                            await self.trader.cancel_order(creds, primary, oid)
                        except Exception:
                            pass
                    if info.get("side") == "buy" and info.get("reserved_usdt"):
                        state["cash_usdt"] = round(float(state.get("cash_usdt", 0.0)) + float(info["reserved_usdt"]), 4)
                    grid_open_orders.pop(key, None)
            state["grid_open_orders"] = grid_open_orders

            for sym in list(positions.keys()):
                pos = positions[sym]
                it = str(pos.get("inst_type") or ("SWAP" if sym.endswith("-SWAP") else "SPOT"))
                if only_inst_type and it != only_inst_type:
                    continue
                await self._close_single_position(bot, creds, state, sym, pos, reason)
                positions.pop(sym, None)

            if grid_lots and (only_inst_type is None or only_inst_type == "SPOT"):
                primary = bot.symbols[0]
                total_qty = sum(float(l.get("qty") or 0.0) for l in grid_lots.values())
                if total_qty > 0:
                    avg_cost = sum(float(l.get("qty") or 0.0) * float(l.get("entry_px") or 0.0) for l in grid_lots.values()) / total_qty
                    await self._close_single_position(
                        bot,
                        creds,
                        state,
                        primary,
                        {"inst_type": "SPOT", "side": "long", "qty": total_qty, "entry_px": avg_cost, "ct_val": 1.0, "leverage": 1},
                        reason,
                    )
                grid_lots.clear()

        state["positions"] = positions
        state["grid_lots"] = grid_lots
        state["unrealized_pnl_usdt"] = 0.0 if not positions and not grid_lots else state.get("unrealized_pnl_usdt", 0.0)
        state["equity_usdt"] = round(float(state.get("cash_usdt", bot.budget_usdt)), 4)
        state["last_note"] = reason
        now_ts = int(time.time())
        new_status = "halted" if halt else ("paused" if bot.status == "running" else bot.status)
        halt_reason = reason if halt else bot.halt_reason
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                "UPDATE quant_bots SET status = ?, halt_reason = ?, state_json = ?, updated_at = ? WHERE id = ?",
                (new_status, halt_reason, json.dumps(state, ensure_ascii=False), now_ts, bot_id),
            )
        updated = self.get_bot(bot_id)
        await self._broadcast_update("close_all", updated, reason)
        return updated

    async def emergency_stop_all(self) -> dict[str, Any]:
        """Arrêt d'urgence risque global"""
        with get_db(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM quant_bots").fetchall()
        stopped_count = 0
        errors: list[str] = []
        for r in rows:
            bot = self._row_to_bot(r)
            has_pos = bool(bot.state.get("positions")) or bool(bot.state.get("grid_lots"))
            if bot.status == "running" or has_pos:
                try:
                    await self.close_bot_positions(bot.id, halt=True, reason="Bouton rouge d'arrêt global : clôt immédiatement toutes les positions, verrouille les robots et recharge l'état déverrouillé réel.")
                    stopped_count += 1
                except Exception as exc:
                    errors.append(f"{bot.name}: {exc}")
                    with get_db(self.db_path, write=True) as conn:
                        conn.execute(
                            "UPDATE quant_bots SET status = 'halted', halt_reason = ?, updated_at = ? WHERE id = ?",
                            (f"Anomalie partielle à l'arrêt d'urgence : {exc}", int(time.time()), bot.id),
                        )
        # Sécurité : tous les verrous refermés
        raw = self._read_raw_global_config()
        raw["live_unlocked"] = False
        raw["active_env"] = "simulated"
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (_GLOBAL_CONFIG_KEY, json.dumps(raw, ensure_ascii=False)),
            )
        await self._push_feishu(
            "Arrêt d'urgence quant OKX : clôture totale globale exécutée",
            env="simulated",
            bot_name="Plein écran",
            symbol="ALL",
            detail=f"{stopped_count} robots arrêtés/nettoyés au total — interrupteur réel verrouillé automatiquement." + (f"\nNotification d'exception : {'. '.join(errors)}" if errors else ""),
            template="red",
        )
        await self._broadcast_update("emergency_stop", None, f"Arrêt d'urgence effectué — {stopped_count} robots nettoyés")
        return {"stopped_count": stopped_count, "errors": errors}

    # ------------------------------------------------------------------
    # Backtest, validation Walk-Forward hors échantillon, coffre de données historiques et encapsulation de recommandations de grille
    # ------------------------------------------------------------------

    def start_history_sync(self, req: QuantHistorySyncRequest) -> QuantHistorySyncStatusModel:
        mode: Literal["spot", "swap"] = "swap" if any(s.strip().upper().endswith("-SWAP") for s in req.symbols) else "spot"
        symbols = self._normalize_symbols(req.symbols, mode)
        return self.history_sync.start_sync(req, symbols)

    def get_history_status(self, symbols: list[str] | None = None, interval: str = "5m") -> QuantHistorySyncStatusModel:
        norm: list[str] | None = None
        if symbols:
            clean = [s.strip().upper() for s in symbols if s.strip()]
            norm = clean or None
        return self.history_sync.get_status(norm, interval)

    async def cancel_history_sync(self) -> QuantHistorySyncStatusModel:
        return await self.history_sync.cancel_sync()

    async def recommend_grid(self, symbol: str, interval: str = "15m", grid_count: int = 8) -> dict[str, Any]:
        sym = symbol.strip().upper()
        bars_resp = await self.bar_store.get_bars(symbol=sym, interval=interval, session_mode="eth", limit=240, refresh=True)
        return recommend_grid_range(bars_resp.bars, grid_count=grid_count)

    async def _prepare_backtest_inputs(
        self, req: QuantBacktestRequest
    ) -> tuple[
        list[str],
        dict[str, dict[str, Any]],
        dict[str, Any],
        dict[str, dict[int, float]],
        list[str],
        int | None,
        int | None,
    ]:
        symbols = self._normalize_symbols(req.symbols, req.instrument_mode)
        arrays_map: dict[str, dict[str, Any]] = {}
        rules_map: dict[str, Any] = {}
        funding_map: dict[str, dict[int, float]] = {}
        pre_warnings: list[str] = []

        if req.start_time is not None or req.end_time is not None:
            now_ts = int(time.time())
            eff_end = min(req.end_time, now_ts) if req.end_time is not None else now_ts
            eff_start = req.start_time if req.start_time is not None else max(0, eff_end - 30 * 86400)
            if eff_end <= eff_start:
                raise ValueError("L'heure de fin de backtest doit être postérieure à l'heure de début")

            sem = asyncio.Semaphore(3)
            step_sec = max(60, interval_to_seconds(req.interval))
            warmup_start = max(0, eff_start - 60 * step_sec)
            expected_bars = max(1, (eff_end - eff_start) // step_sec)

            async def _load_range(sym: str) -> None:
                async with sem:
                    min_ts, max_ts, cnt = await asyncio.to_thread(self.bar_store.get_range_coverage, sym, req.interval)
                    local_covers = (
                        cnt > 0
                        and min_ts is not None
                        and max_ts is not None
                        and min_ts <= eff_start + step_sec * 4
                        and max_ts >= eff_end - step_sec * 4
                    )

                    if req.use_local_only or local_covers:
                        arrays_map[sym] = await asyncio.to_thread(
                            self.bar_store.read_ohlcv_arrays, sym, req.interval, warmup_start, eff_end, "eth"
                        )
                    elif expected_bars <= 3500:
                        bars = await self.bar_store.get_bars_in_range(
                            sym, req.interval, eff_start, eff_end, warmup_bars=60, max_pages=35
                        )
                        arrays_map[sym] = (
                            await asyncio.to_thread(
                                self.bar_store.read_ohlcv_arrays, sym, req.interval, warmup_start, eff_end, "eth"
                            )
                            if bars
                            else bars_to_arrays([])
                        )
                        if not len(arrays_map[sym]["ts"]) and bars:
                            arrays_map[sym] = bars_to_arrays(bars)
                        if len(arrays_map[sym]["ts"]) > 0 and int(arrays_map[sym]["ts"][0]) > eff_start + step_sec * 4:
                            earliest_str = datetime.fromtimestamp(int(arrays_map[sym]["ts"][0]), tz=timezone.utc).strftime("%Y-%m-%d")
                            pre_warnings.append(f"{sym} — historique OKX le plus ancien disponible dès {earliest_str}, backtest sur la plage disponible")
                    else:
                        arrays_map[sym] = await asyncio.to_thread(
                            self.bar_store.read_ohlcv_arrays, sym, req.interval, warmup_start, eff_end, "eth"
                        )
                        cur_len = len(arrays_map[sym]["ts"])
                        if cur_len < 30:
                            bars = await self.bar_store.get_bars_in_range(
                                sym, req.interval, eff_start, eff_end, warmup_bars=60, max_pages=35
                            )
                            arrays_map[sym] = (
                                await asyncio.to_thread(
                                    self.bar_store.read_ohlcv_arrays, sym, req.interval, warmup_start, eff_end, "eth"
                                )
                                if bars
                                else bars_to_arrays([])
                            )
                            if not len(arrays_map[sym]["ts"]) and bars:
                                arrays_map[sym] = bars_to_arrays(bars)
                            cur_len = len(arrays_map[sym]["ts"])
                        if cur_len > 0 and int(arrays_map[sym]["ts"][0]) > eff_start + step_sec * 4:
                            earliest_str = datetime.fromtimestamp(int(arrays_map[sym]["ts"][0]), tz=timezone.utc).strftime("%Y-%m-%d")
                            pre_warnings.append(
                                f"{sym} — la période {req.interval} sélectionnée nécessite ~{expected_bars:,} bougies, {cur_len:,} disponibles localement (depuis {earliest_str}) ;"
                                f"Pour un historique 5m complet sur 1 à 10 ans, cliquer d'abord « Synchroniser en arrière-plan les données de la période choisie »"
                            )

                    if req.include_funding and sym.endswith("-SWAP"):
                        f_map = await asyncio.to_thread(
                            self.bar_store.read_funding_rates, sym, eff_start - 28800, eff_end + 28800
                        )
                        if not f_map and expected_bars <= 3500 and not req.use_local_only:
                            try:
                                rates = await self.trader.fetch_funding_rate_history("live", sym, eff_start, eff_end, max_pages=12)
                                if rates:
                                    await asyncio.to_thread(self.bar_store.save_funding_rates, sym, rates)
                                    f_map = {ts_k: r_v for ts_k, r_v in rates}
                            except Exception:
                                pass
                        funding_map[sym] = f_map

                    try:
                        rules_map[sym] = await self.trader.get_instrument_rule("live", sym)
                    except Exception:
                        pass

            await asyncio.gather(*(_load_range(s) for s in symbols))
            return symbols, arrays_map, rules_map, funding_map, pre_warnings, eff_start, eff_end

        sem = asyncio.Semaphore(4)

        async def _load(sym: str) -> None:
            async with sem:
                resp = await self.bar_store.get_bars(symbol=sym, interval=req.interval, session_mode="eth", limit=1200, refresh=True)
                arrays_map[sym] = bars_to_arrays(resp.bars)
                if req.include_funding and sym.endswith("-SWAP") and resp.bars:
                    funding_map[sym] = await asyncio.to_thread(
                        self.bar_store.read_funding_rates, sym, resp.bars[0].ts - 28800, resp.bars[-1].ts + 28800
                    )
                try:
                    rules_map[sym] = await self.trader.get_instrument_rule("live", sym)
                except Exception:
                    pass

        await asyncio.gather(*(_load(s) for s in symbols))
        return symbols, arrays_map, rules_map, funding_map, pre_warnings, None, None

    def _bump_trial_count(self, strategy_type: str, interval: str, delta: int = 1) -> int:
        """Persiste le nombre cumulé d'essais backtest/tuning pour même stratégie+période — utilisé par le DSR anti-surapprentissage multiple."""
        key = f"{strategy_type}:{interval}"
        counts: dict[str, int] = {}
        try:
            with get_db(self.db_path, write=True) as conn:
                row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (_TRIAL_COUNTS_META_KEY,)).fetchone()
                if row:
                    loaded = loads_json(row["value"], dict)
                    if isinstance(loaded, dict):
                        counts = {str(k): int(v) for k, v in loaded.items() if isinstance(v, (int, float))}
                new_val = max(1, counts.get(key, 0) + max(1, int(delta)))
                counts[key] = new_val
                conn.execute(
                    "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (_TRIAL_COUNTS_META_KEY, json.dumps(counts, ensure_ascii=False)),
                )
                return new_val
        except Exception:
            return max(1, int(delta))

    async def run_backtest(self, req: QuantBacktestRequest) -> QuantBacktestResponse:
        symbols, arrays_map, rules_map, funding_map, pre_warnings, eff_start, eff_end = await self._prepare_backtest_inputs(req)
        req_norm = req.model_copy(
            update={"symbols": symbols, **({"start_time": eff_start, "end_time": eff_end} if eff_start is not None else {})}
        )
        n_trials = self._bump_trial_count(req.strategy_type, req.interval, delta=1)
        res = await asyncio.to_thread(
            run_quant_backtest_arrays,
            req_norm,
            arrays_map,
            rules_by_symbol=rules_map,
            funding_by_symbol=funding_map,
            n_trials=n_trials,
        )
        if pre_warnings:
            return res.model_copy(update={"warnings": list(dict.fromkeys([*pre_warnings, *res.warnings]))})
        return res

    async def run_walk_forward(self, req: QuantWalkForwardRequest) -> QuantWalkForwardResponse:
        symbols, arrays_map, rules_map, funding_map, pre_warnings, eff_start, eff_end = await self._prepare_backtest_inputs(req)
        req_norm = req.model_copy(
            update={"symbols": symbols, **({"start_time": eff_start, "end_time": eff_end} if eff_start is not None else {})}
        )
        cand_cnt = len(_candidate_params_for_strategy(req.strategy_type, req.params))
        n_trials = self._bump_trial_count(req.strategy_type, req.interval, delta=max(1, cand_cnt * req.folds))
        res = await asyncio.to_thread(
            run_walk_forward_arrays,
            req_norm,
            arrays_map,
            rules_by_symbol=rules_map,
            funding_by_symbol=funding_map,
            n_trials=n_trials,
        )
        if pre_warnings:
            return res.model_copy(update={"warnings": list(dict.fromkeys([*pre_warnings, *res.warnings]))})
        return res

    # ------------------------------------------------------------------
    # Inspection 7×24 et coupes-circuits risque graduelles
    # ------------------------------------------------------------------

    async def _get_latest_bars_and_price(self, env: QuantEnv, symbol: str, interval: str) -> tuple[list[BarModel], float | None]:
        resp = await self.bar_store.get_bars(symbol=symbol, interval=interval, session_mode="eth", limit=160, refresh=False)
        bars = list(resp.bars)
        if not bars:
            resp = await self.bar_store.get_bars(symbol=symbol, interval=interval, session_mode="eth", limit=160, refresh=True)
            bars = list(resp.bars)
        live_q = self.streamer._latest_quotes.get(symbol)
        price = float(live_q.price) if (live_q and live_q.price and live_q.price > 0) else (float(bars[-1].close) if bars else None)
        if price and bars:
            last = bars[-1]
            bars[-1] = last.model_copy(update={"high": max(last.high, price), "low": min(last.low, price), "close": price})
        return bars, price

    async def _evaluate_bot_once(self, bot: QuantBotModel, max_spread_bps: float) -> None:
        creds = self._load_decrypted_credentials(bot.env)
        if creds is None:
            return
        now_ts = int(time.time())
        state = dict(bot.state)
        positions: dict[str, Any] = dict(state.get("positions") or {})
        grid_lots: dict[str, Any] = dict(state.get("grid_lots") or {})

        # 1. Récupérer les cotations et calculer la valeur nette actuelle
        bars_map: dict[str, list[BarModel]] = {}
        prices_map: dict[str, float] = {}
        for sym in bot.symbols:
            try:
                bars, px = await self._get_latest_bars_and_price(bot.env, sym, bot.interval)
                bars_map[sym] = bars
                if px and px > 0:
                    prices_map[sym] = px
            except Exception as exc:
                logger.debug("Échec de récupération des bougies quant %s : %s", sym, exc)

        unrealized = 0.0
        locked_value = 0.0
        for sym, pos in positions.items():
            px = prices_map.get(sym, float(pos.get("entry_px") or 0.0))
            pos["mark_px"] = px
            qty = float(pos.get("qty") or 0.0)
            ct = float(pos.get("ct_val") or 1.0)
            entry_px = float(pos.get("entry_px") or px)
            upnl = (px - entry_px) * qty * ct if pos.get("side") == "long" else (entry_px - px) * qty * ct
            unrealized += upnl
            if pos.get("inst_type") == "SPOT":
                locked_value += qty * px
            else:
                locked_value += max(0.0, float(pos.get("margin_usdt") or 0.0) + upnl)

        if grid_lots and bot.symbols:
            p_sym = bot.symbols[0]
            px = prices_map.get(p_sym, 0.0)
            for lot in grid_lots.values():
                q = float(lot.get("qty") or 0.0)
                ep = float(lot.get("entry_px") or px)
                upnl = (px - ep) * q if px > 0 else 0.0
                unrealized += upnl
                locked_value += q * (px if px > 0 else ep)

        cash_usdt = float(state.get("cash_usdt", bot.budget_usdt))
        equity_usdt = round(cash_usdt + locked_value, 4)
        state["equity_usdt"] = equity_usdt
        state["unrealized_pnl_usdt"] = round(unrealized, 4)

        day_str = datetime.fromtimestamp(now_ts, tz=timezone.utc).date().isoformat()
        if state.get("day_str") != day_str:
            state["day_str"] = day_str
            state["day_start_equity"] = equity_usdt
        day_start = float(state.get("day_start_equity") or bot.budget_usdt)
        peak_eq = max(float(state.get("peak_equity") or bot.budget_usdt), equity_usdt)
        state["peak_equity"] = peak_eq

        # Enregistrer les points d'échantillonnage de la valeur nette (throttling >=60s)
        if now_ts - int(state.get("last_equity_point_ts") or 0) >= 60:
            state["last_equity_point_ts"] = now_ts
            with get_db(self.db_path, write=True) as conn:
                conn.execute(
                    "INSERT OR REPLACE INTO quant_equity_points (bot_id, ts, equity_usdt, realized_pnl_usdt, unrealized_pnl_usdt) VALUES (?, ?, ?, ?, ?)",
                    (bot.id, now_ts, equity_usdt, float(state.get("realized_pnl_usdt", 0.0)), round(unrealized, 4)),
                )

        # 2. Vérification des coupes-circuits risque graduelles
        daily_loss_pct = ((day_start - equity_usdt) / day_start * 100.0) if day_start > 0 else 0.0
        dd_pct = ((peak_eq - equity_usdt) / peak_eq * 100.0) if peak_eq > 0 else 0.0
        if daily_loss_pct >= bot.max_daily_loss_pct or dd_pct >= bot.max_drawdown_pct:
            has_swap = any(p.get("inst_type") == "SWAP" for p in positions.values()) or bot.instrument_mode == "swap"
            if has_swap:
                for sym in list(positions.keys()):
                    if positions[sym].get("inst_type") == "SWAP":
                        await self._close_single_position(
                            bot, creds, state, sym, positions.pop(sym),
                            f"Coupe-circuit risque contrat déclenché (perte/jour {daily_loss_pct:.1f}% / drawdown {dd_pct:.1f}%)",
                        )
                state["positions"] = positions
                state["last_note"] = f"Coupe-circuit risque contrat déclenché (perte/jour {daily_loss_pct:.1f}% / drawdown {dd_pct:.1f}%) — tout clôturé et arrêté"
                with get_db(self.db_path, write=True) as conn:
                    conn.execute(
                        "UPDATE quant_bots SET status = 'halted', halt_reason = ?, state_json = ?, updated_at = ? WHERE id = ?",
                        (state["last_note"], json.dumps(state, ensure_ascii=False), now_ts, bot.id),
                    )
                await self._push_feishu(
                    "Coupe-circuit risque contrat OKX : clôture totale et arrêt automatique",
                    env=bot.env,
                    bot_name=bot.name,
                    symbol=", ".join(bot.symbols),
                    detail=state["last_note"],
                    template="red",
                )
                await self._broadcast_update("risk_halt", bot, state["last_note"])
                return
            else:
                # Spot : sans vente à la perte — arrêter uniquement les nouveaux ordres d'achat et verrouiller
                state["buy_paused"] = True
                state["positions"] = positions
                state["grid_lots"] = grid_lots
                state["last_note"] = f"Ligne rouge risque spot déclenchée (perte/jour {daily_loss_pct:.1f}% / drawdown {dd_pct:.1f}%) — nouveaux achats suspendus, spot conservé en attendant le rebond"
                with get_db(self.db_path, write=True) as conn:
                    conn.execute(
                        "UPDATE quant_bots SET status = 'halted', halt_reason = ?, state_json = ?, updated_at = ? WHERE id = ?",
                        (state["last_note"], json.dumps(state, ensure_ascii=False), now_ts, bot.id),
                    )
                await self._push_feishu(
                    "Risque spot quant OKX déclenché : nouveaux achats suspendus (spot conservé)",
                    env=bot.env,
                    bot_name=bot.name,
                    symbol=", ".join(bot.symbols),
                    detail=state["last_note"],
                    template="orange",
                )
                await self._broadcast_update("risk_halt", bot, state["last_note"])
                return

        buy_paused = bool(state.get("buy_paused", False))

        # 3. Exécution de la logique de strategy
        if bot.strategy_type == "trend_breakout":
            max_open = max(1, min(len(bot.symbols), int(bot.params.get("max_positions", 2 if bot.budget_usdt >= 15 else 1))))
            for sym in bot.symbols:
                bars = bars_map.get(sym) or []
                if len(bars) < 25:
                    continue
                cur_pos = positions.get(sym)
                is_swap = sym.endswith("-SWAP")
                sig = evaluate_trend_breakout_signal(
                    bars,
                    allow_short=is_swap,
                    current_side=cur_pos.get("side") if cur_pos else None,
                    current_stop_loss=cur_pos.get("stop_loss") if cur_pos else None,
                    peak_price=cur_pos.get("peak_px") if cur_pos else None,
                    params=bot.params,
                    regime_filter=bool(bot.params.get("regime_filter", True)),
                )
                if cur_pos is not None:
                    cur_px = prices_map.get(sym, float(bars[-1].close))
                    cur_pos["peak_px"] = (
                        max(float(cur_pos.get("peak_px") or cur_px), cur_px)
                        if cur_pos.get("side") == "long"
                        else min(float(cur_pos.get("peak_px") or cur_px), cur_px)
                    )
                    if sig.action == "close":
                        await self._close_single_position(bot, creds, state, sym, positions.pop(sym), sig.reason)
                    elif sig.action == "update_sl" and sig.stop_loss:
                        if is_swap:
                            try:
                                await self.trader.cancel_pending_algos_for_inst(creds, sym)
                            except Exception:
                                pass
                            old_algo = str(cur_pos.get("algo_id") or "")
                            if old_algo:
                                try:
                                    await self.trader.cancel_algo_orders(creds, sym, [old_algo])
                                except Exception:
                                    pass
                            close_side: Literal["buy", "sell"] = "sell" if cur_pos.get("side") == "long" else "buy"
                            try:
                                new_algo = await self.trader.place_algo_sl(creds, sym, close_side, float(cur_pos["qty"]), sig.stop_loss)
                                cur_pos["algo_id"] = new_algo
                            except Exception as exc:
                                logger.warning("Échec de la mise à jour du stop mobile %s : %s", sym, exc)
                        cur_pos["stop_loss"] = sig.stop_loss
                        state["last_note"] = sig.reason
                elif not buy_paused and len(positions) < max_open and sig.action in ("open_long", "open_short"):
                    await self._try_open_position(
                        bot=bot,
                        creds=creds,
                        state=state,
                        positions=positions,
                        symbol=sym,
                        side="long" if sig.action == "open_long" else "short",
                        stop_loss=sig.stop_loss,
                        take_profit=sig.take_profit,
                        stop_distance_pct=sig.stop_distance_pct,
                        signal_strength=sig.signal_strength,
                        max_spread_bps=max_spread_bps,
                        slots_left=max(1, max_open - len(positions)),
                        reason=sig.reason,
                    )

        elif bot.strategy_type == "spot_grid" and bot.symbols:
            primary = bot.symbols[0]
            bars = bars_map.get(primary) or []
            px = prices_map.get(primary)
            if px and px > 0:
                grid_count = max(3, min(30, int(bot.params.get("grid_count", 8))))
                lower = float(bot.params.get("lower_price") or state.get("grid_lower") or 0.0)
                upper = float(bot.params.get("upper_price") or state.get("grid_upper") or 0.0)
                if lower <= 0 or upper <= lower:
                    rec = recommend_grid_range(bars, grid_count)
                    lower, upper = float(rec["lower_price"]), float(rec["upper_price"])
                    state["grid_lower"] = lower
                    state["grid_upper"] = upper
                else:
                    state["grid_lower"] = lower
                    state["grid_upper"] = upper
                levels = [lower + i * (upper - lower) / grid_count for i in range(grid_count + 1)]
                rule = await self.trader.get_instrument_rule(bot.env, primary)
                use_regime = bool(bot.params.get("regime_filter", True))
                regime_name, adx_val = classify_market_regime(bars) if use_regime else ("ranging", 20.0)
                bad_grid_regime = use_regime and regime_name in ("trend_down", "volatile_shock")
                exec_mode = str(bot.params.get("execution_mode") or "taker_market")

                if exec_mode == "maker_limit":
                    open_orders: dict[str, Any] = dict(state.get("grid_open_orders") or {})
                    # 1. Poller synchroniser l'état d'exécution/annulation des ordres limites Maker existants
                    for key, info in list(open_orders.items()):
                        oid = str(info.get("ord_id") or "")
                        if not oid:
                            open_orders.pop(key, None)
                            continue
                        try:
                            od = await self.trader.get_order(creds, primary, oid)
                        except Exception:
                            continue
                        od_state = str(od.get("state") or "")
                        g_idx_str = str(info.get("g_idx") or "0")
                        if od_state == "filled":
                            fill_px = float(od.get("avg_px") or info.get("px") or px)
                            qty = float(od.get("acc_fill_sz") or info.get("sz") or 0.0)
                            notional = qty * rule.ct_val * fill_px
                            fee = float(od.get("fee") or notional * 0.0002)
                            if info.get("side") == "buy" and qty > 0:
                                reserved = float(info.get("reserved_usdt") or (notional + fee))
                                actual_cost = notional + fee
                                if reserved > actual_cost:
                                    state["cash_usdt"] = round(float(state.get("cash_usdt", 0.0)) + (reserved - actual_cost), 4)
                                grid_lots[g_idx_str] = {"qty": qty, "entry_px": fill_px, "ts": now_ts}
                                self._record_order(
                                    bot=bot, symbol=primary, inst_type=rule.inst_type, side="buy",
                                    action="open_long", leverage=1, sz=qty, notional_usdt=notional,
                                    req_price=float(info.get("px") or fill_px), fill_price=fill_px,
                                    fee_usdt=fee, realized_pnl_usdt=None, okx_ord_id=oid, okx_algo_id="",
                                    status="filled", reason=f"Cran de grille n° {int(g_idx_str) + 1} — ordre limite Maker acheteur exécuté",
                                )
                            elif info.get("side") == "sell" and qty > 0:
                                entry_px = float(info.get("entry_px") or fill_px)
                                net_pnl = round((fill_px - entry_px) * qty * rule.ct_val - fee, 4)
                                state["cash_usdt"] = round(float(state.get("cash_usdt", 0.0)) + max(0.0, notional - fee), 4)
                                state["realized_pnl_usdt"] = round(float(state.get("realized_pnl_usdt", 0.0)) + net_pnl, 4)
                                grid_lots.pop(g_idx_str, None)
                                self._record_order(
                                    bot=bot, symbol=primary, inst_type=rule.inst_type, side="sell",
                                    action="close", leverage=1, sz=qty, notional_usdt=notional,
                                    req_price=float(info.get("px") or fill_px), fill_price=fill_px,
                                    fee_usdt=fee, realized_pnl_usdt=net_pnl, okx_ord_id=oid, okx_algo_id="",
                                    status="filled", reason=f"Cran de grille n° {int(g_idx_str) + 1} — TP Maker en haut exécuté",
                                )
                            open_orders.pop(key, None)
                        elif od_state in ("canceled", "mmp_canceled"):
                            if info.get("side") == "buy" and info.get("reserved_usdt"):
                                state["cash_usdt"] = round(float(state.get("cash_usdt", 0.0)) + float(info["reserved_usdt"]), 4)
                            open_orders.pop(key, None)

                    # 2. Pour les positions détenues sans ordre de vente, poser en complément des ordres de vente take profit post_only de grille
                    for g_idx_str, lot in list(grid_lots.items()):
                        sell_key = f"sell:{g_idx_str}"
                        if sell_key in open_orders:
                            continue
                        sell_px = levels[min(grid_count, int(g_idx_str) + 1)]
                        if sell_px > px * 1.0005:
                            try:
                                ord_res = await self.trader.place_order(
                                    creds, primary, "sell", float(lot["qty"]), ord_type="post_only", px=sell_px
                                )
                                open_orders[sell_key] = {
                                    "ord_id": str(ord_res.get("ord_id") or ""),
                                    "side": "sell",
                                    "g_idx": int(g_idx_str),
                                    "px": sell_px,
                                    "sz": float(lot["qty"]),
                                    "entry_px": float(lot["entry_px"]),
                                }
                            except OkxApiError:
                                pass

                    # 3. Lorsque le marché est sain, poser des ordres post_only d'achat aux 2 meilleurs niveaux sous le cours
                    if buy_paused or bad_grid_regime:
                        if bad_grid_regime:
                            state["last_note"] = f"Protection machine à états : régime courant {'tendance baissière' if regime_name == 'trend_down' else 'afflux extrême'} (ADX={adx_val:.1f}) — ordres d'achat grille suspendus"
                    else:
                        per_grid_budget = bot.budget_usdt / max(2, grid_count // 2)
                        avail_cash = float(state.get("cash_usdt", bot.budget_usdt))
                        placed_cnt = 0
                        for g_idx in range(grid_count - 1, -1, -1):
                            if placed_cnt >= 2:
                                break
                            buy_key = f"buy:{g_idx}"
                            if str(g_idx) in grid_lots or buy_key in open_orders:
                                continue
                            buy_px = levels[g_idx]
                            if buy_px < px * 0.9995 and avail_cash >= min(per_grid_budget, 1.0):
                                raw_sz = min(per_grid_budget, avail_cash * 0.92) / (buy_px * rule.ct_val)
                                q_sz = quantize_size(raw_sz, rule.lot_sz, rule.min_sz)
                                if q_sz > 0:
                                    reserved = round(q_sz * rule.ct_val * buy_px * 1.0005, 4)
                                    if avail_cash >= reserved:
                                        try:
                                            if rule.inst_type == "SWAP":
                                                await self.trader.set_isolated_leverage(creds, primary, 1)
                                            ord_res = await self.trader.place_order(
                                                creds, primary, "buy", q_sz, ord_type="post_only", px=buy_px
                                            )
                                            state["cash_usdt"] = round(max(0.0, avail_cash - reserved), 4)
                                            avail_cash = float(state["cash_usdt"])
                                            open_orders[buy_key] = {
                                                "ord_id": str(ord_res.get("ord_id") or ""),
                                                "side": "buy",
                                                "g_idx": g_idx,
                                                "px": buy_px,
                                                "sz": q_sz,
                                                "reserved_usdt": reserved,
                                            }
                                            placed_cnt += 1
                                        except OkxApiError as exc:
                                            state["last_note"] = str(exc)
                    state["grid_open_orders"] = open_orders
                else:
                    # Mode Taker marché : d'abord vendre la grille haute
                    for g_idx_str in sorted(list(grid_lots.keys()), key=lambda x: int(x)):
                        g_idx = int(g_idx_str)
                        sell_px = levels[min(grid_count, g_idx + 1)]
                        if px >= sell_px:
                            lot = grid_lots.pop(g_idx_str)
                            await self._close_single_position(
                                bot,
                                creds,
                                state,
                                primary,
                                {
                                    "inst_type": rule.inst_type,
                                    "side": "long",
                                    "qty": float(lot["qty"]),
                                    "entry_px": float(lot["entry_px"]),
                                    "ct_val": rule.ct_val,
                                    "leverage": 1,
                                },
                                f"Cran de grille n° {g_idx + 1} touché à {sell_px:.4f} — TP en haut",
                            )

                    # Puis acheter la grille faible absorbante (protégée par la machine à états du marché)
                    if not buy_paused:
                        if bad_grid_regime:
                            state["last_note"] = f"Protection machine à états : régime courant {'tendance baissière' if regime_name == 'trend_down' else 'afflux extrême'} (ADX={adx_val:.1f}) — achat creux grille suspendu anti-enlisement"
                        else:
                            tick = await self.trader.fetch_ticker_spread(bot.env, primary)
                            spread = tick.get("spread_bps")
                            if spread is not None and spread > max_spread_bps:
                                state["last_note"] = f"{primary} spread actuel {spread:.1f} bps au-dessus de la ligne de protection {max_spread_bps:.1f} bps — achat grille suspendu"
                            else:
                                per_grid_budget = bot.budget_usdt / max(2, grid_count // 2)
                                avail_cash = float(state.get("cash_usdt", bot.budget_usdt))
                                for g_idx in range(grid_count):
                                    if str(g_idx) in grid_lots:
                                        continue
                                    buy_px = levels[g_idx]
                                    if px <= buy_px and avail_cash >= min(per_grid_budget, 1.0):
                                        raw_sz = min(per_grid_budget, avail_cash * 0.92) / (px * rule.ct_val)
                                        q_sz = quantize_size(raw_sz, rule.lot_sz, rule.min_sz)
                                        if q_sz > 0:
                                            try:
                                                if rule.inst_type == "SWAP":
                                                    await self.trader.set_isolated_leverage(creds, primary, 1)
                                                ord_res = await self.trader.place_order(creds, primary, "buy", q_sz, ord_type="market")
                                                notional = q_sz * rule.ct_val * px
                                                fee = notional * 0.001
                                                state["cash_usdt"] = round(max(0.0, avail_cash - notional - fee), 4)
                                                avail_cash = float(state["cash_usdt"])
                                                grid_lots[str(g_idx)] = {"qty": q_sz, "entry_px": px, "ts": now_ts}
                                                self._record_order(
                                                    bot=bot, symbol=primary, inst_type=rule.inst_type, side="buy",
                                                    action="open_long", leverage=1, sz=q_sz, notional_usdt=notional,
                                                    req_price=px, fill_price=px, fee_usdt=fee, realized_pnl_usdt=None,
                                                    okx_ord_id=str(ord_res.get("ord_id") or ""), okx_algo_id="",
                                                    status="filled", reason=f"Cran de grille n° {g_idx + 1} touché à {buy_px:.4f} — achat creux",
                                                )
                                                await self._push_feishu(
                                                    f"Achat creux grille OKX {primary}",
                                                    env=bot.env, bot_name=bot.name, symbol=primary,
                                                    detail=f"Cran n° {g_idx + 1} déclenché ({buy_px:.4f}) — prix actuel {px:.4f}, achat {q_sz}",
                                                )
                                                break
                                            except OkxApiError as exc:
                                                state["last_note"] = str(exc)

        elif bot.strategy_type == "momentum_rotation":
            rot_interval_sec = max(60, int(bot.params.get("rebalance_minutes", 60)) * 60)
            last_rot_ts = int(state.get("last_rotation_ts") or 0)
            if now_ts - last_rot_ts >= rot_interval_sec:
                state["last_rotation_ts"] = now_ts
                rot = evaluate_momentum_rotation(bars_map, params=bot.params)
                target_set = set(rot.target_symbols)
                for sym in list(positions.keys()):
                    if sym not in target_set:
                        await self._close_single_position(bot, creds, state, sym, positions.pop(sym), "Vente de rotation force/faiblesse")
                if not buy_paused and not rot.cash_hedge:
                    for sym in rot.target_symbols:
                        if sym in positions:
                            continue
                        await self._try_open_position(
                            bot=bot,
                            creds=creds,
                            state=state,
                            positions=positions,
                            symbol=sym,
                            side="long",
                            stop_loss=round(prices_map[sym] * 0.92, 6) if sym in prices_map else None,
                            take_profit=None,
                            stop_distance_pct=0.04,
                            signal_strength=0.65,
                            max_spread_bps=max_spread_bps,
                            slots_left=max(1, len(rot.target_symbols) - len(positions)),
                            reason=rot.reason,
                        )
                else:
                    state["last_note"] = rot.reason

        state["positions"] = positions
        state["grid_lots"] = grid_lots
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                "UPDATE quant_bots SET state_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(state, ensure_ascii=False), now_ts, bot.id),
            )

    async def _try_open_position(
        self,
        *,
        bot: QuantBotModel,
        creds: OkxCredentials,
        state: dict[str, Any],
        positions: dict[str, Any],
        symbol: str,
        side: Literal["long", "short"],
        stop_loss: float | None,
        take_profit: float | None,
        stop_distance_pct: float,
        signal_strength: float,
        max_spread_bps: float,
        slots_left: int,
        reason: str,
    ) -> None:
        try:
            tick = await self.trader.fetch_ticker_spread(bot.env, symbol)
            spread = tick.get("spread_bps")
            cur_px = tick.get("last")
            if not cur_px or cur_px <= 0:
                return
            if spread is not None and spread > max_spread_bps:
                state["last_note"] = f"{symbol} spread {spread:.1f} bps au-dessus du seuil de protection {max_spread_bps:.1f} bps — ouverture suspendue"
                return
            macro_mult = 1.0
            if side == "long" and self.market_hub is not None:
                try:
                    gcfg = self.get_global_config()
                    if gcfg.macro_shield_enabled:
                        shield = await self.market_hub.get_macro_shield(refresh=False)
                        if shield.regime == "DEFENSIVE" and not shield.allow_new_long:
                            state["last_note"] = f"Bouclier macro risque — alerte défensive (score {shield.score:.0f}), achat long {symbol} suspendu"
                            return
                        macro_mult = max(0.25, min(1.0, float(shield.size_multiplier)))
                except Exception as shield_exc:
                    logger.debug("macro shield check skipped: %s", shield_exc)
            rule = await self.trader.get_instrument_rule(bot.env, symbol)
            avail_cash = float(state.get("cash_usdt", bot.budget_usdt))
            sizing = compute_dynamic_sizing(
                budget_usdt=avail_cash / max(1, slots_left),
                price=float(cur_px),
                inst_type=rule.inst_type,
                leverage_mode=bot.leverage_mode,
                max_leverage=bot.max_leverage,
                inst_max_lever=rule.max_lever,
                risk_per_trade_pct=bot.risk_per_trade_pct,
                stop_distance_pct=stop_distance_pct,
                signal_strength=signal_strength,
                lot_sz=rule.lot_sz,
                min_sz=rule.min_sz,
                ct_val=rule.ct_val,
                alloc_fraction=0.90 * macro_mult,
            )
            if sizing.qty <= 0:
                state["last_note"] = sizing.rejected_reason or f"{symbol} — quantité minimale d'ordre non atteinte"
                return

            eff_lever = sizing.leverage
            if rule.inst_type == "SWAP":
                eff_lever = await self.trader.set_isolated_leverage(creds, symbol, sizing.leverage)

            order_side: Literal["buy", "sell"] = "buy" if side == "long" else "sell"
            ord_res = await self.trader.place_order(
                creds,
                symbol,
                order_side,
                sizing.qty,
                ord_type="market",
                sl_trigger_px=stop_loss if rule.inst_type == "SWAP" else None,
                tp_trigger_px=take_profit if rule.inst_type == "SWAP" else None,
            )
            fill_px = float(cur_px)
            ord_id = str(ord_res.get("ord_id") or "")
            if ord_id:
                try:
                    od = await self.trader.get_order(creds, symbol, ord_id)
                    if od.get("avg_px"):
                        fill_px = float(od["avg_px"])
                except Exception:
                    pass

            notional = sizing.qty * rule.ct_val * fill_px
            margin_used = notional if rule.inst_type == "SPOT" else notional / max(1, eff_lever)
            fee = notional * 0.001
            state["cash_usdt"] = round(max(0.0, avail_cash - margin_used - fee), 4)
            positions[symbol] = {
                "inst_type": rule.inst_type,
                "side": side,
                "qty": sizing.qty,
                "entry_px": fill_px,
                "mark_px": fill_px,
                "peak_px": fill_px,
                "ct_val": rule.ct_val,
                "leverage": eff_lever,
                "margin_usdt": round(margin_used, 4),
                "stop_loss": stop_loss,
                "take_profit": take_profit,
                "algo_id": "",
                "opened_at": int(time.time()),
            }
            state["last_note"] = f"Position ouverte {symbol} ({'Long' if side == 'long' else 'Short'} {eff_lever}x)"
            self._record_order(
                bot=bot,
                symbol=symbol,
                inst_type=rule.inst_type,
                side=order_side,
                action="open_long" if side == "long" else "open_short",
                leverage=eff_lever,
                sz=sizing.qty,
                notional_usdt=notional,
                req_price=float(cur_px),
                fill_price=fill_px,
                fee_usdt=fee,
                realized_pnl_usdt=None,
                okx_ord_id=ord_id,
                okx_algo_id="",
                status="filled",
                reason=reason,
            )
            await self._push_feishu(
                f"Ouverture quant OKX : {'Long' if side == 'long' else 'Short'} {symbol}",
                env=bot.env,
                bot_name=bot.name,
                symbol=symbol,
                detail=f"Signal stratégie : {reason}\nLevier : {eff_lever}x isolated | Quantité : {sizing.qty} | Prix d'exécution : {fill_px:.4f} | Stop : {stop_loss or '--'}",
                template="blue",
            )
            await self._broadcast_update("order_filled", bot, state["last_note"])
        except Exception as exc:
            logger.warning("Robot %s — échec d'ouverture de position %s : %s", bot.name, symbol, exc)
            state["last_note"] = f"Échec d'ouverture de position {symbol} : {exc}"
            self._record_order(
                bot=bot,
                symbol=symbol,
                inst_type="SWAP" if symbol.endswith("-SWAP") else "SPOT",
                side="buy" if side == "long" else "sell",
                action="open_long" if side == "long" else "open_short",
                leverage=1,
                sz=0.0,
                notional_usdt=0.0,
                req_price=None,
                fill_price=None,
                fee_usdt=0.0,
                realized_pnl_usdt=None,
                okx_ord_id="",
                okx_algo_id="",
                status="error",
                reason=reason,
                error_msg=str(exc),
            )

    async def _maybe_send_daily_report(self) -> None:
        cfg = self.get_global_config()
        if not cfg.daily_report_enabled or (not cfg.feishu_enabled and not cfg.telegram_enabled):
            return
        now_utc = datetime.now(timezone.utc)
        today_str = now_utc.date().isoformat()
        if now_utc.hour != 0 or now_utc.minute > 20:
            return
        with get_db(self.db_path) as conn:
            row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (_DAILY_REPORT_META_KEY,)).fetchone()
            if row and row["value"] == today_str:
                return
            bots = [self._row_to_bot(r) for r in conn.execute("SELECT * FROM quant_bots").fetchall()]
        if not bots:
            return
        lines = []
        for b in bots:
            eq = float(b.state.get("equity_usdt", b.budget_usdt))
            pnl = eq - b.budget_usdt
            pct = (pnl / b.budget_usdt * 100.0) if b.budget_usdt > 0 else 0.0
            lines.append(f"• {b.name} [{'simulation' if b.env == 'simulated' else 'réel'}]: valeur nette {eq:.2f} USDT ({pct:+.2f}%)")
        await self._push_feishu(
            "Rapport quotidien consolidé du quant OKX",
            env=cfg.active_env,
            bot_name="Rapport complet de toutes les stratégies",
            symbol="PORTFOLIO",
            detail="\n".join(lines),
            template="blue",
        )
        with get_db(self.db_path, write=True) as conn:
            conn.execute(
                "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (_DAILY_REPORT_META_KEY, today_str),
            )

    async def tick_once(self) -> None:
        """Exécute un cycle d'inspection, risque et décisions de trading pour tous les robots actifs."""
        if self._tick_lock.locked():
            return
        async with self._tick_lock:
            cfg = self.get_global_config()
            with get_db(self.db_path) as conn:
                running_bots = [
                    self._row_to_bot(r)
                    for r in conn.execute("SELECT * FROM quant_bots WHERE status = 'running'").fetchall()
                ]
            for bot in running_bots:
                if bot.env == "live" and not cfg.live_unlocked:
                    with get_db(self.db_path, write=True) as conn:
                        conn.execute(
                            "UPDATE quant_bots SET status = 'paused', halt_reason = 'Réel non déverrouillé, pause automatique', updated_at = ? WHERE id = ?",
                            (int(time.time()), bot.id),
                        )
                    continue
                try:
                    await self._evaluate_bot_once(bot, cfg.max_spread_bps)
                except Exception as exc:
                    logger.warning("Anomalie d'inspection quant (%s) : %s", bot.name, exc)
            await self._maybe_send_daily_report()

    async def _run_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await self.tick_once()
            except Exception as exc:
                logger.warning("Anomalie dans la boucle d'ordonnancement quant en arrière-plan : %s", exc)
            if await self._sleep_or_stop(self.interval_sec):
                break
