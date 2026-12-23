import {
  Activity, AlertTriangle, ArrowLeft, Bot, CheckCircle2, Coins, Database, ExternalLink, FlaskConical,
  KeyRound, Lock, OctagonAlert, Pause, Play, RefreshCw, ShieldAlert, ShieldCheck,
  Sparkles, Trash2, TrendingUp, Unlock, Wallet, Wrench, X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../services/api";
import { useAppStore } from "../store/useAppStore";
import { isTabHidden } from "../utils/tabVisibility";
import type {
  BacktestEquityPoint,
  BacktestGate,
  Interval,
  MacroShieldResponse,
  QuantBacktestResponse,
  QuantBot,
  QuantDashboardSnapshot,
  QuantEnv,
  QuantEquityPoint,
  QuantExecutionMode,
  QuantHistorySyncStatus,
  QuantInstrumentMode,
  QuantInstrumentRule,
  QuantLeverageMode,
  QuantStrategyType,
  QuantWalkForwardResponse,
  ScriptTradeMarker,
} from "../types/market";
import { formatPrice, formatUnixTime } from "../utils/time";

type ConsoleTab = "bots" | "workshop" | "orders" | "settings";

const STRATEGY_CARDS: Array<{
  id: QuantStrategyType;
  title: string;
  subtitle: string;
  badge: string;
  desc: string;
  defaultInterval: Interval;
  defaultMode: QuantInstrumentMode;
}> = [
  {
    id: "trend_breakout",
    title: "Breakout tendanciel + TP/stop mobile",
    subtitle: "Suivi de tendance bidirectionnel · levier dynamique isolated 1–50x",
    badge: "Swing agressif",
    desc: "Ouvre une position dans le sens de la tendance quand moyennes alignées + cassure de haut/bas récent avec volume ; place un stop serveur dur sur OKX à l'ouverture, remonte le stop pour verrouiller le profit.",
    defaultInterval: "15m",
    defaultMode: "swap",
  },
  {
    id: "spot_grid",
    title: "Grille automatique en range",
    subtitle: "Achat bas/vente haut automatique 7×24 · aucun risque de liquidation",
    badge: "Arbitrage stable",
    desc: "Grille égale dans la plage prix : achat automatique à chaque cran de baisse, vente à chaque remonter — adapté au range ou aux swings longs sur valeurs tech.",
    defaultInterval: "15m",
    defaultMode: "spot",
  },
  {
    id: "momentum_rotation",
    title: "Rotation force actions US + crypto",
    subtitle: "Comparaison momentum actions US et crypto · passage automatique en neutre si tout baisse",
    badge: "Serein basse fréquence",
    desc: "Score périodiquement les actions US et crypto du panier ; ne garde que les plus forts au-dessus de leurs moyennes ; vente totale en USDT si faiblesse générale.",
    defaultInterval: "1h",
    defaultMode: "spot",
  },
];

const STRATEGY_LABEL: Record<QuantStrategyType, string> = {
  trend_breakout: "Breakout tendanciel",
  spot_grid: "Grille automatique",
  momentum_rotation: "Rotation force/faiblesse",
};

const ACTION_LABEL: Record<string, string> = {
  open_long: "Achat long / Buy",
  open_short: "Ouvrir short",
  close: "Clôture/vente",
  update_sl: "Déplacer le stop",
};

type BacktestDatePreset = "7d" | "30d" | "90d" | "1y" | "3y" | "10y" | "custom";

function toLocalDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftDaysDateInput(daysBack: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - daysBack);
  return toLocalDateInputValue(dt);
}

const INTERVAL_SEC_MAP: Record<string, number> = {
  "1m": 60,
  "2m": 120,
  "3m": 180,
  "5m": 300,
  "10m": 600,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "2h": 7200,
  "4h": 14400,
  "6h": 21600,
  "12h": 43200,
  "1d": 86400,
  "1wk": 604800,
  "1mo": 2592000,
};

function MiniEquitySparkline({ points, base }: { points: Array<QuantEquityPoint | BacktestEquityPoint>; base: number }) {
  if (!points || points.length < 2) {
    return <div className="h-14 flex items-center justify-center text-[11px] text-[var(--tv-text-muted)]">En attente de l'échantillonnage de la valeur nette...</div>;
  }
  const vals = points.map((p) => ("equity_usdt" in p ? p.equity_usdt : p.equity));
  const minV = Math.min(base, ...vals);
  const maxV = Math.max(base, ...vals);
  const span = Math.max(1e-6, maxV - minV);
  const W = 280;
  const H = 56;
  const P = 4;
  const toY = (v: number) => P + (1 - (v - minV) / span) * (H - P * 2);
  const pts = vals.map((v, i) => `${(P + (i / (vals.length - 1)) * (W - P * 2)).toFixed(1)},${toY(v).toFixed(1)}`).join(" ");
  const up = vals[vals.length - 1] >= base;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-14">
      <line x1={P} y1={toY(base)} x2={W - P} y2={toY(base)} stroke="var(--tv-border)" strokeDasharray="3 3" strokeWidth={1} />
      <polyline fill="none" stroke={up ? "#26a69a" : "#ef5350"} strokeWidth={2} points={pts} />
    </svg>
  );
}

function OverfitGateBanner({ gate }: { gate?: BacktestGate | null }) {
  if (!gate) return null;
  const badgeCls =
    gate.grade === "PASS"
      ? "bg-[#26a69a]/15 text-[#26a69a] border-[#26a69a]/40"
      : gate.grade === "WARN"
        ? "bg-[#f59e0b]/15 text-[#f59e0b] border-[#f59e0b]/40"
        : "bg-[#ef5350]/15 text-[#ef5350] border-[#ef5350]/40";
  const badgeText = gate.grade === "PASS" ? "Porte anti-surapprentissage franchie" : gate.grade === "WARN" ? "Risque marginal (observation en petite taille recommandée)" : "Non validé (interception anti-surapprentissage)";
  return (
    <div data-testid="quant-overfit-gate" className="p-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`px-2 py-0.5 rounded border text-[11px] font-bold ${badgeCls}`}>{badgeText}</span>
          <span className="text-[11px] text-[var(--tv-text-muted)]">{gate.summary}</span>
        </div>
        <span className="text-[10px] font-mono text-[var(--tv-text-muted)]">Essais cumulés N={gate.n_trials}</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
        {gate.checks.map((c) => {
          const cls = c.severity === "pass" ? "border-[#26a69a]/35 text-[#26a69a]" : c.severity === "warn" ? "border-[#f59e0b]/35 text-[#f59e0b]" : "border-[#ef5350]/35 text-[#ef5350]";
          return (
            <div key={c.name} className={`px-2 py-1 rounded border bg-[var(--tv-panel)]/60 ${cls}`}>
              <div className="text-[9.5px] text-[var(--tv-text-muted)] flex items-center justify-between">
                <span>{c.name}</span>
                <span>{c.threshold}</span>
              </div>
              <div className="text-xs font-mono font-bold mt-0.5">{c.value}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function QuantConsoleView() {
  const { timezone, quantUpdateSeq, setQuantFullscreen, setQuantRunningCount, jumpToChartWithMarkers, showToast } = useAppStore(
    useShallow((s) => ({
      timezone: s.timezone,
      quantUpdateSeq: s.quantUpdateSeq,
      setQuantFullscreen: s.setQuantFullscreen,
      setQuantRunningCount: s.setQuantRunningCount,
      jumpToChartWithMarkers: s.jumpToChartWithMarkers,
      showToast: s.showToast,
    }))
  );

  const [tab, setTab] = useState<ConsoleTab>("bots");
  const [snapshot, setSnapshot] = useState<QuantDashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Déverrouillage réel — boîte de dialogue de confirmation
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [unlockPhrase, setUnlockPhrase] = useState("");

  // État de l'atelier de strategies
  const [botName, setBotName] = useState("10 USD — breakout tendanciel n°1");
  const [botEnv, setBotEnv] = useState<QuantEnv>("simulated");
  const [strategyType, setStrategyType] = useState<QuantStrategyType>("trend_breakout");
  const [instMode, setInstMode] = useState<QuantInstrumentMode>("swap");
  const [basketId, setBasketId] = useState("balanced_allstar");
  const [selectedSymbols, setSelectedSymbols] = useState<string[]>(["NVDA-USDT-SWAP", "QQQ-USDT-SWAP", "SOL-USDT-SWAP"]);
  const [interval, setInterval] = useState<Interval>("15m");
  const [budgetUsdt, setBudgetUsdt] = useState("10");
  const [leverageMode, setLeverageMode] = useState<QuantLeverageMode>("volatility_target");
  const [maxLeverage, setMaxLeverage] = useState(20);
  const [riskPerTradePct, setRiskPerTradePct] = useState("3");
  const [maxDailyLossPct, setMaxDailyLossPct] = useState("8");
  const [maxDrawdownPct, setMaxDrawdownPct] = useState("15");
  const [gridLower, setGridLower] = useState("");
  const [gridUpper, setGridUpper] = useState("");
  const [gridCount, setGridCount] = useState("8");
  const [autoStartOnCreate, setAutoStartOnCreate] = useState(false);
  const [instruments, setInstruments] = useState<QuantInstrumentRule[]>([]);
  const [instLoading, setInstLoading] = useState(false);
  const [backtestRes, setBacktestRes] = useState<QuantBacktestResponse | null>(null);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [wfRes, setWfRes] = useState<QuantWalkForwardResponse | null>(null);
  const [wfLoading, setWfLoading] = useState(false);
  const [backtestPreset, setBacktestPreset] = useState<BacktestDatePreset>("30d");
  const [backtestStartDate, setBacktestStartDate] = useState(() => shiftDaysDateInput(30));
  const [backtestEndDate, setBacktestEndDate] = useState(() => toLocalDateInputValue(new Date()));
  const [executionMode, setExecutionMode] = useState<QuantExecutionMode>("taker_market");
  const [includeFunding, setIncludeFunding] = useState(true);
  const [regimeFilter, setRegimeFilter] = useState(true);
  const [historyStatus, setHistoryStatus] = useState<QuantHistorySyncStatus | null>(null);
  const [historySyncBusy, setHistorySyncBusy] = useState(false);

  // Formulaire de configuration Clés / Feishu / Telegram
  const [simKey, setSimKey] = useState({ apiKey: "", secretKey: "", passphrase: "" });
  const [liveKey, setLiveKey] = useState({ apiKey: "", secretKey: "", passphrase: "" });
  const [feishuEnabled, setFeishuEnabled] = useState(true);
  const [feishuUrl, setFeishuUrl] = useState("");
  const [feishuSecret, setFeishuSecret] = useState("");
  const [telegramEnabled, setTelegramEnabled] = useState(false);
  const [telegramToken, setTelegramToken] = useState("");
  const [telegramChatId, setTelegramChatId] = useState("");
  const [telegramApiBase, setTelegramApiBase] = useState("");
  const [dailyReportEnabled, setDailyReportEnabled] = useState(true);
  const [maxSpreadBps, setMaxSpreadBps] = useState("25");
  const [macroShieldEnabled, setMacroShieldEnabled] = useState(true);
  const [macroShield, setMacroShield] = useState<MacroShieldResponse | null>(null);

  const loadDashboard = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [data, shRes] = await Promise.all([
        api.getQuantDashboard(),
        api.getMacroShield(false).catch(() => null),
      ]);
      setSnapshot(data);
      if (shRes) setMacroShield(shRes);
      setQuantRunningCount(data.bots.filter((b) => b.status === "running").length);
      setFeishuEnabled(data.global_config.feishu_enabled);
      setFeishuUrl(data.global_config.feishu_webhook_url);
      setTelegramEnabled(data.global_config.telegram_enabled);
      setTelegramChatId(data.global_config.telegram_chat_id);
      setTelegramApiBase(data.global_config.telegram_api_base);
      setDailyReportEnabled(data.global_config.daily_report_enabled);
      setMaxSpreadBps(String(data.global_config.max_spread_bps));
      setMacroShieldEnabled(data.global_config.macro_shield_enabled ?? true);
      setErrMsg(null);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec du chargement des données de la console quant");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [setQuantRunningCount]);

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    if (quantUpdateSeq > 0) void loadDashboard(true);
  }, [quantUpdateSeq, loadDashboard]);

  const loadInstruments = useCallback(async (env: QuantEnv) => {
    setInstLoading(true);
    try {
      const list = await api.listQuantInstruments(env);
      setInstruments(list);
    } catch {
      setInstruments([]);
    } finally {
      setInstLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "workshop") void loadInstruments(botEnv);
  }, [tab, botEnv, loadInstruments]);

  const loadHistoryStatus = useCallback(async (syms: string[], iv: string) => {
    if (!syms.length) return;
    try {
      const st = await api.getQuantHistoryStatus(syms, iv);
      setHistoryStatus(st);
    } catch {
      // Ignorer les échecs de requêtes temporaires
    }
  }, []);

  useEffect(() => {
    if (tab !== "workshop") return;
    void loadHistoryStatus(selectedSymbols, interval);
  }, [tab, selectedSymbols, interval, loadHistoryStatus]);

  useEffect(() => {
    if (tab !== "workshop" || historyStatus?.status !== "running") return;
    const timer = window.setInterval(() => {
      if (isTabHidden()) return;
      void loadHistoryStatus(selectedSymbols, interval);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [tab, historyStatus?.status, selectedSymbols, interval, loadHistoryStatus]);

  const cfg = snapshot?.global_config;
  const creds = snapshot?.credentials;
  const baskets = snapshot?.baskets ?? [];
  const bots = snapshot?.bots ?? [];
  const orders = snapshot?.recent_orders ?? [];

  const activeBalance = useMemo(() => {
    if (!creds || !cfg) return null;
    return creds[cfg.active_env]?.last_balance_usdt ?? null;
  }, [creds, cfg]);

  const totalBotSummary = useMemo(() => {
    let budget = 0;
    let equity = 0;
    for (const b of bots) {
      budget += b.budget_usdt;
      equity += Number(b.state?.equity_usdt ?? b.budget_usdt);
    }
    const pnl = equity - budget;
    return { budget, equity, pnl, pct: budget > 0 ? (pnl / budget) * 100 : 0 };
  }, [bots]);

  const filteredInstruments = useMemo(() => {
    return instruments.filter((it) => (instMode === "swap" ? it.inst_type === "SWAP" : it.inst_type === "SPOT"));
  }, [instruments, instMode]);

  const estimatedBacktestBars = useMemo(() => {
    if (!backtestStartDate || !backtestEndDate) return 0;
    const startMs = new Date(`${backtestStartDate}T00:00:00`).getTime();
    const endMs = Math.min(Date.now(), new Date(`${backtestEndDate}T23:59:59`).getTime());
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;
    const stepSec = INTERVAL_SEC_MAP[interval] ?? 900;
    return Math.max(1, Math.round((endMs - startMs) / 1000 / stepSec));
  }, [backtestStartDate, backtestEndDate, interval]);

  const handleSelectBacktestPreset = (preset: Exclude<BacktestDatePreset, "custom">) => {
    const daysMap: Record<Exclude<BacktestDatePreset, "custom">, number> = {
      "7d": 7,
      "30d": 30,
      "90d": 90,
      "1y": 365,
      "3y": 1095,
      "10y": 3650,
    };
    setBacktestPreset(preset);
    setBacktestStartDate(shiftDaysDateInput(daysMap[preset]));
    setBacktestEndDate(toLocalDateInputValue(new Date()));
  };

  const applyBasket = (bid: string, targetMode: QuantInstrumentMode = instMode) => {
    setBasketId(bid);
    const b = baskets.find((x) => x.id === bid);
    if (!b) return;
    setSelectedSymbols(targetMode === "swap" ? [...b.swap_symbols] : [...b.spot_symbols]);
  };

  const selectStrategyPreset = (card: (typeof STRATEGY_CARDS)[number]) => {
    setStrategyType(card.id);
    setInstMode(card.defaultMode);
    setInterval(card.defaultInterval);
    setBotName(`10 $ - ${card.title.slice(0, 4)}`);
    setExecutionMode(card.id === "spot_grid" ? "maker_limit" : "taker_market");
    if (card.id === "spot_grid") {
      setSelectedSymbols(card.defaultMode === "spot" ? ["SOL-USDT"] : ["SOL-USDT-SWAP"]);
    } else {
      applyBasket(basketId, card.defaultMode);
    }
    setBacktestRes(null);
    setWfRes(null);
  };

  const toggleSymbol = (instId: string) => {
    setSelectedSymbols((prev) => {
      if (strategyType === "spot_grid") return [instId];
      if (prev.includes(instId)) return prev.length > 1 ? prev.filter((s) => s !== instId) : prev;
      return [...prev, instId];
    });
  };

  const handleRecommendGrid = async () => {
    const sym = selectedSymbols[0];
    if (!sym) return;
    setBusyAction("grid_rec");
    try {
      const rec = await api.recommendQuantGrid({ symbol: sym, interval, grid_count: Number(gridCount) || 8 });
      setGridLower(String(rec.lower_price));
      setGridUpper(String(rec.upper_price));
      showToast(`Plage recommandée selon la volatilité récente de ${sym} : ${rec.lower_price} ~ ${rec.upper_price} (gain d'environ ${rec.profit_per_grid_pct}% par cran)`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec de la recommandation intelligente de la zone de grille");
    } finally {
      setBusyAction(null);
    }
  };

  const buildParamsPayload = (): Record<string, unknown> => {
    const base: Record<string, unknown> = {
      execution_mode: executionMode,
      regime_filter: regimeFilter,
      include_funding: includeFunding,
    };
    if (strategyType !== "spot_grid") return base;
    return {
      ...base,
      grid_count: Math.max(3, Math.min(30, Number(gridCount) || 8)),
      ...(Number(gridLower) > 0 ? { lower_price: Number(gridLower) } : {}),
      ...(Number(gridUpper) > 0 ? { upper_price: Number(gridUpper) } : {}),
    };
  };

  const resolveBacktestTimestamps = (): { startSec: number; endSec: number } | null => {
    if (!backtestStartDate || !backtestEndDate) {
      setErrMsg("Sélectionner les dates de début et de fin du backtest");
      return null;
    }
    const startSec = Math.floor(new Date(`${backtestStartDate}T00:00:00`).getTime() / 1000);
    const rawEndSec = Math.floor(new Date(`${backtestEndDate}T23:59:59`).getTime() / 1000);
    const endSec = Math.min(Math.floor(Date.now() / 1000), rawEndSec);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
      setErrMsg("La date de fin de backtest doit être postérieure à la date de début");
      return null;
    }
    return { startSec, endSec };
  };

  const handleSyncHistory = async () => {
    const range = resolveBacktestTimestamps();
    if (!range) return;
    setHistorySyncBusy(true);
    setErrMsg(null);
    try {
      const st = await api.syncQuantHistory({
        symbols: selectedSymbols,
        interval,
        start_time: range.startSec,
        end_time: range.endSec,
        include_funding: includeFunding,
      });
      setHistoryStatus(st);
      showToast("Synchronisation en arrière-plan avec reprise lancée — progression en temps réel ci-dessous");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec du lancement de la synchronisation historique");
    } finally {
      setHistorySyncBusy(false);
    }
  };

  const handleCancelHistorySync = async () => {
    setHistorySyncBusy(true);
    try {
      const st = await api.cancelQuantHistorySync();
      setHistoryStatus(st);
      showToast("Synchronisation arrêtée — bougies récupérées conservées dans la base locale");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec de l'annulation de la synchronisation");
    } finally {
      setHistorySyncBusy(false);
    }
  };

  const handleRunBacktest = async () => {
    const range = resolveBacktestTimestamps();
    if (!range) return;
    setBacktestLoading(true);
    setErrMsg(null);
    try {
      const res = await api.runQuantBacktest({
        strategy_type: strategyType,
        instrument_mode: instMode,
        symbols: selectedSymbols,
        interval,
        budget_usdt: Math.max(1, Number(budgetUsdt) || 10),
        leverage_mode: leverageMode,
        max_leverage: instMode === "spot" ? 1 : maxLeverage,
        risk_per_trade_pct: Math.max(0.5, Number(riskPerTradePct) || 3),
        max_daily_loss_pct: Math.max(1, Number(maxDailyLossPct) || 8),
        max_drawdown_pct: Math.max(2, Number(maxDrawdownPct) || 15),
        execution_mode: executionMode,
        include_funding: includeFunding,
        regime_filter: regimeFilter,
        start_time: range.startSec,
        end_time: range.endSec,
        params: buildParamsPayload(),
      });
      setBacktestRes(res);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec d'exécution du backtest");
    } finally {
      setBacktestLoading(false);
    }
  };

  const handleRunWalkForward = async () => {
    const range = resolveBacktestTimestamps();
    if (!range) return;
    setWfLoading(true);
    setErrMsg(null);
    try {
      const res = await api.runQuantWalkForward({
        strategy_type: strategyType,
        instrument_mode: instMode,
        symbols: selectedSymbols,
        interval,
        budget_usdt: Math.max(1, Number(budgetUsdt) || 10),
        leverage_mode: leverageMode,
        max_leverage: instMode === "spot" ? 1 : maxLeverage,
        risk_per_trade_pct: Math.max(0.5, Number(riskPerTradePct) || 3),
        max_daily_loss_pct: Math.max(1, Number(maxDailyLossPct) || 8),
        max_drawdown_pct: Math.max(2, Number(maxDrawdownPct) || 15),
        execution_mode: executionMode,
        include_funding: includeFunding,
        regime_filter: regimeFilter,
        start_time: range.startSec,
        end_time: range.endSec,
        folds: 4,
        train_ratio: 0.7,
        params: buildParamsPayload(),
      });
      setWfRes(res);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec de la validation glissante out-of-sample");
    } finally {
      setWfLoading(false);
    }
  };

  const handleCreateBot = async () => {
    setBusyAction("create_bot");
    setErrMsg(null);
    try {
      await api.createQuantBot({
        name: botName.trim() || "Robot quant OKX",
        env: botEnv,
        strategy_type: strategyType,
        instrument_mode: instMode,
        basket_id: basketId,
        symbols: selectedSymbols,
        interval,
        budget_usdt: Math.max(1, Number(budgetUsdt) || 10),
        leverage_mode: leverageMode,
        max_leverage: instMode === "spot" ? 1 : maxLeverage,
        risk_per_trade_pct: Math.max(0.5, Number(riskPerTradePct) || 3),
        max_daily_loss_pct: Math.max(1, Number(maxDailyLossPct) || 8),
        max_drawdown_pct: Math.max(2, Number(maxDrawdownPct) || 15),
        params: buildParamsPayload(),
        auto_start: autoStartOnCreate,
      });
      await loadDashboard(true);
      setTab("bots");
      showToast(autoStartOnCreate ? "Robot créé et démarré" : "Robot enregistré sur le tableau de bord");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec de la création du robot");
    } finally {
      setBusyAction(null);
    }
  };

  const handleBotAction = async (bot: QuantBot, act: "start" | "pause" | "close" | "delete") => {
    if (act === "close" && !window.confirm(`Clôturer immédiatement au prix du marché toutes les positions de « ${bot.name} » ?`)) return;
    if (act === "delete" && !window.confirm(`Supprimer le robot « ${bot.name}» et ses enregistrements locaux ?`)) return;
    setBusyAction(`${act}:${bot.id}`);
    setErrMsg(null);
    try {
      if (act === "start") await api.startQuantBot(bot.id);
      else if (act === "pause") await api.pauseQuantBot(bot.id);
      else if (act === "close") await api.closeQuantBotAll(bot.id);
      else await api.deleteQuantBot(bot.id);
      await loadDashboard(true);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec de l'opération");
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmergencyStop = async () => {
    if (!window.confirm("⚠️ Confirmation d'urgence : clôturer immédiatement au marché toutes les positions des robots actifs, arrêter et verrouiller toutes les stratégies, et verrouiller l'interrupteur réel ! Confirmer ?")) return;
    setBusyAction("emergency_stop");
    setErrMsg(null);
    try {
      const res = await api.emergencyStopQuant();
      await loadDashboard(true);
      showToast(`Arrêt d'urgence effectué — ${res.stopped_count} robots traités`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec de l'arrêt d'urgence");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleEnv = async (target: QuantEnv) => {
    if (target === "live" && !cfg?.live_unlocked) {
      setUnlockPhrase("");
      setUnlockModalOpen(true);
      return;
    }
    setBusyAction("switch_env");
    try {
      await api.patchQuantConfig(target === "simulated" ? { lock_live: true } : { active_env: "live" });
      await loadDashboard(true);
      showToast(target === "simulated" ? "Retour en simulation et verrou de sécurité réel enclenché" : "Environnement d'affichage réel activé");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec du changement d'environnement");
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmLiveUnlock = async () => {
    setBusyAction("unlock_live");
    setErrMsg(null);
    try {
      await api.patchQuantConfig({ active_env: "live", unlock_confirm_phrase: unlockPhrase.trim() });
      setUnlockModalOpen(false);
      setBotEnv("live");
      await loadDashboard(true);
      showToast("Verrou de sécurité réel déverrouillé — vérifiez le budget et les seuils de risque");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec du déverrouillage");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveAndVerifyCred = async (env: QuantEnv) => {
    const form = env === "simulated" ? simKey : liveKey;
    setBusyAction(`cred:${env}`);
    setErrMsg(null);
    try {
      if (form.apiKey.trim() || form.secretKey.trim() || form.passphrase.trim()) {
        await api.saveQuantCredentials({
          env,
          api_key: form.apiKey.trim(),
          secret_key: form.secretKey.trim(),
          passphrase: form.passphrase.trim(),
        });
      }
      const status = await api.verifyQuantCredentials(env);
      if (env === "simulated") setSimKey({ apiKey: "", secretKey: "", passphrase: "" });
      else setLiveKey({ apiKey: "", secretKey: "", passphrase: "" });
      await loadDashboard(true);
      showToast(`${env === "simulated" ? "Simulation" : "Réel"} Test de connexion réussi — solde disponible ${status.last_balance_usdt ?? 0} USDT`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Échec de l'enregistrement des clés ou du test de connexion");
    } finally {
      setBusyAction(null);
    }
  };

  const handleJumpBotToChart = (bot: QuantBot) => {
    const targetSym = Object.keys((bot.state?.positions as Record<string, unknown>) || {})[0] || bot.symbols[0];
    if (!targetSym) return;
    const markers: ScriptTradeMarker[] = orders
      .filter((o) => o.bot_id === bot.id && o.symbol === targetSym && o.status === "filled")
      .map((o) => ({
        time: o.created_at,
        position: o.side === "buy" ? ("belowBar" as const) : ("aboveBar" as const),
        shape: o.side === "buy" ? ("arrowUp" as const) : ("arrowDown" as const),
        color: o.side === "buy" ? "#26a69a" : "#ef5350",
        text: ACTION_LABEL[o.action] || o.action,
      }))
      .sort((a, b) => a.time - b.time);
    jumpToChartWithMarkers(targetSym, bot.interval as Interval, {
      name: `Marqueur d'exécution Quant (${bot.name})`,
      visible: true,
      plots: [],
      markers,
    });
  };

  const handleJumpBacktestToChart = () => {
    if (!backtestRes || !backtestRes.symbols.length) return;
    const sym = backtestRes.symbols[0];
    const markers: ScriptTradeMarker[] = [];
    for (const tr of backtestRes.trades.filter((t) => t.symbol === sym)) {
      markers.push({
        time: tr.entry_time,
        position: tr.side === "long" ? "belowBar" : "aboveBar",
        shape: tr.side === "long" ? "arrowUp" : "arrowDown",
        color: tr.side === "long" ? "#26a69a" : "#ef5350",
        text: tr.side === "long" ? `Long ${tr.leverage}x` : `Short ${tr.leverage}x`,
      });
      markers.push({
        time: tr.exit_time,
        position: tr.side === "long" ? "aboveBar" : "belowBar",
        shape: tr.side === "long" ? "arrowDown" : "arrowUp",
        color: tr.pnl_usdt >= 0 ? "#26a69a" : "#f59e0b",
        text: `${tr.pnl_usdt >= 0 ? "+" : ""}${tr.pnl_usdt.toFixed(2)}`,
      });
    }
    markers.sort((a, b) => a.time - b.time);
    jumpToChartWithMarkers(sym, backtestRes.interval as Interval, {
      name: `Backtest Quant (${STRATEGY_LABEL[backtestRes.strategy_type]})`,
      visible: true,
      plots: [],
      markers,
    });
  };

  const hasAnyVerified = Boolean(creds?.simulated?.verified || creds?.live?.verified);

  return (
    <div className="fixed inset-0 z-50 bg-[var(--tv-bg)] text-[var(--tv-text)] flex flex-col overflow-hidden select-none">
      {/* Barre d'état de sécurité supérieure */}
      <header className="shrink-0 border-b border-[var(--tv-border)] bg-[var(--tv-panel)] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setQuantFullscreen(false)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] text-xs cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Retour au terminal</span>
          </button>
          <div className="flex items-center gap-2">
            <Bot className="w-5 h-5 text-[var(--tv-accent)]" />
            <div>
              <div className="text-sm font-bold leading-tight">Console quant automatisée OKX</div>
              <div className="text-[10px] text-[var(--tv-text-muted)]">Spot/perpétuel US + crypto · inspection automatique du risque 7×24</div>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-1 ml-2 p-0.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs">
            <button
              type="button"
              onClick={() => void handleToggleEnv("simulated")}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md cursor-pointer transition ${
                cfg?.active_env !== "live" ? "bg-[#26a69a] text-white font-semibold" : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Exercice en simulation (sécurisé)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleToggleEnv("live")}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md cursor-pointer transition ${
                cfg?.active_env === "live" && cfg?.live_unlocked
                  ? "bg-[#ef5350] text-white font-semibold"
                  : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
              }`}
            >
              {cfg?.live_unlocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              <span>{cfg?.live_unlocked ? "Réel (déverrouillé)" : "Passer en réel"}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {macroShield && (
            <div
              data-testid="quant-macro-shield-pill"
              className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium ${
                !macroShieldEnabled
                  ? "bg-[var(--tv-bg)] border-[var(--tv-border)] text-[var(--tv-text-muted)]"
                  : macroShield.regime === "OFFENSIVE"
                    ? "bg-[#26a69a]/12 border-[#26a69a]/40 text-[#26a69a]"
                    : macroShield.regime === "NEUTRAL"
                      ? "bg-[#f59e0b]/12 border-[#f59e0b]/40 text-[#f59e0b]"
                      : "bg-[#ef5350]/12 border-[#ef5350]/40 text-[#ef5350]"
              }`}
              title={macroShield.summary}
            >
              {macroShield.regime === "DEFENSIVE" ? <ShieldAlert className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              <span>{macroShieldEnabled ? `Bouclier macro : ${macroShield.label} (${macroShield.score.toFixed(0)} pts · ${macroShield.size_multiplier}x)` : "Bouclier macro désactivé"}</span>
            </div>
          )}
          <div className="hidden sm:flex items-center gap-3 px-3 py-1.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)]">
            <span className="flex items-center gap-1 text-[var(--tv-text-muted)]">
              <Wallet className="w-3.5 h-3.5 text-[var(--tv-accent)]" />
              <span>OKX disponible :</span>
              <strong className="font-mono text-[var(--tv-text)]">
                {activeBalance !== null ? `${activeBalance.toFixed(2)} USDT` : "Connexion non testée"}
              </strong>
            </span>
            <span className="h-3.5 w-px bg-[var(--tv-border)]" />
            <span className="text-[var(--tv-text-muted)]">
              Valeur nette totale des robots :
              <strong className="ml-1 font-mono text-[var(--tv-text)]">{totalBotSummary.equity.toFixed(2)}</strong>
              <span className={`ml-1 font-mono ${totalBotSummary.pnl >= 0 ? "text-[#26a69a]" : "text-[#ef5350]"}`}>
                ({totalBotSummary.pct >= 0 ? "+" : ""}{totalBotSummary.pct.toFixed(2)}%)
              </span>
            </span>
          </div>

          <button
            type="button"
            onClick={() => void loadDashboard(false)}
            className="p-2 rounded-lg border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] cursor-pointer"
            title="Rafraîchir le dernier état"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-[var(--tv-accent)]" : ""}`} />
          </button>

          <button
            type="button"
            disabled={busyAction === "emergency_stop"}
            onClick={() => void handleEmergencyStop()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ef5350] hover:bg-[#e53935] text-white font-semibold shadow-sm cursor-pointer disabled:opacity-60"
          >
            <OctagonAlert className="w-4 h-4" />
            <span>Tout clôturer en un clic / arrêt d'urgence</span>
          </button>
        </div>
      </header>

      {/* Barre d'onglets second niveau */}
      <nav className="shrink-0 border-b border-[var(--tv-border)] bg-[var(--tv-panel)]/70 px-3 sm:px-5 flex items-center gap-1 overflow-x-auto no-scrollbar text-xs">
        {([
          { id: "bots", icon: TrendingUp, label: `Tableau de bord des robots (${bots.length})` },
          { id: "workshop", icon: Wrench, label: "Atelier de stratégies · création et backtest" },
          { id: "orders", icon: Activity, label: `Journaux d'exécutions et de risque (${orders.length})` },
          { id: "settings", icon: KeyRound, label: "Clés et paramètres de notification" },
        ] as const).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 border-b-2 shrink-0 cursor-pointer transition ${
              tab === item.id
                ? "border-[var(--tv-accent)] text-[var(--tv-accent)] font-semibold"
                : "border-transparent text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
            }`}
          >
            <item.icon className="w-3.5 h-3.5" />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Bandeau d'erreur */}
      {errMsg && (
        <div className="shrink-0 mx-4 mt-3 px-3.5 py-2 rounded-lg border border-[#ef5350]/40 bg-[#ef5350]/12 text-[#ef5350] text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /><span>{errMsg}</span></span>
          <button type="button" onClick={() => setErrMsg(null)} className="p-0.5 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Zone de défilement principal */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 select-text">
        {/* ==================== TAB 1 : Tableau de bord des robots ==================== */}
        {tab === "bots" && (
          <div className="max-w-7xl mx-auto space-y-4">
            {!hasAnyVerified && (
              <div className="rounded-xl border border-[#2962ff]/40 bg-[#2962ff]/8 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[var(--tv-text)] flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[var(--tv-accent)]" />
                    <span>Démarrage rapide en 3 étapes pour débutant (commencer par la simulation, zéro risque)</span>
                  </div>
                  <div className="text-xs text-[var(--tv-text-muted)] leading-relaxed">
                    ① Sur le site OKX, passer en « trading simulé » et demander une paire de clés API démo (cocher uniquement « lecture + trading », jamais le retrait) →
                    ② cliquer sur le bouton à droite, remplir et tester la connexion → ③ aller dans « Atelier de stratégies », lancer un backtest historique avec 10 USD, puis démarrer les trois stratégies en comparaison !
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setTab("settings")}
                    className="px-3 py-1.5 rounded-lg bg-[var(--tv-accent)] text-white text-xs font-medium cursor-pointer"
                  >
                    Renseigner les clés démo
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("workshop")}
                    className="px-3 py-1.5 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] text-xs cursor-pointer"
                  >
                    Essayer d'abord le backtest historique
                  </button>
                </div>
              </div>
            )}

            {bots.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--tv-border)] bg-[var(--tv-panel)]/50 p-10 text-center space-y-3">
                <Bot className="w-10 h-10 text-[var(--tv-text-muted)] mx-auto opacity-60" />
                <div className="text-sm font-medium">Aucun robot quant créé pour le moment</div>
                <div className="text-xs text-[var(--tv-text-muted)]">
                  Vous pouvez aller dans « Atelier de stratégies », choisir un modèle breakout tendanciel, grille automatique ou rotation de force, allouer 10 USDT à chaque robot et comparer les résultats.
                </div>
                <button
                  type="button"
                  onClick={() => setTab("workshop")}
                  className="px-4 py-2 rounded-lg bg-[var(--tv-accent)] text-white text-xs font-medium cursor-pointer"
                >
                  Aller à l'atelier de stratégies pour créer le premier robot
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {bots.map((bot) => {
                  const eq = Number(bot.state?.equity_usdt ?? bot.budget_usdt);
                  const pnl = eq - bot.budget_usdt;
                  const pct = bot.budget_usdt > 0 ? (pnl / bot.budget_usdt) * 100 : 0;
                  const positions = Object.entries((bot.state?.positions as Record<string, Record<string, unknown>>) || {});
                  const gridCountHolding = Object.keys((bot.state?.grid_lots as Record<string, unknown>) || {}).length;
                  const statusBadge =
                    bot.status === "running"
                      ? { txt: "En cours d'exécution", cls: "bg-[#26a69a]/20 text-[#26a69a]" }
                      : bot.status === "halted"
                        ? { txt: "Coupe-circuit risque", cls: "bg-[#ef5350]/20 text-[#ef5350]" }
                        : { txt: "En pause", cls: "bg-[var(--tv-bg)] text-[var(--tv-text-muted)]" };

                  return (
                    <div key={bot.id} className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 flex flex-col gap-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${bot.env === "live" ? "bg-[#ef5350]/20 text-[#ef5350]" : "bg-[#26a69a]/20 text-[#26a69a]"}`}>
                              {bot.env === "live" ? "Réel" : "Simulation"}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${statusBadge.cls}`}>
                              {statusBadge.txt}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--tv-bg)] border border-[var(--tv-border)]">
                              {STRATEGY_LABEL[bot.strategy_type]}
                            </span>
                          </div>
                          <h3 className="mt-1.5 text-sm font-bold truncate">{bot.name}</h3>
                          <div className="text-[11px] text-[var(--tv-text-muted)] truncate">
                            {bot.interval} · {bot.instrument_mode === "swap" ? `Perpétuel isolated (≤${bot.max_leverage}x)` : "Spot sans levier"} · {bot.symbols.join(", ")}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-base font-mono font-bold">{eq.toFixed(2)} <span className="text-[10px] font-normal text-[var(--tv-text-muted)]">USDT</span></div>
                          <div className={`text-xs font-mono font-medium ${pnl >= 0 ? "text-[#26a69a]" : "text-[#ef5350]"}`}>
                            {pnl >= 0 ? "+" : ""}{pnl.toFixed(2)} ({pct >= 0 ? "+" : ""}{pct.toFixed(2)}%)
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg bg-[var(--tv-bg)]/60 border border-[var(--tv-border)]/60 px-2 py-1">
                        <MiniEquitySparkline points={bot.equity_curve} base={bot.budget_usdt} />
                      </div>

                      <div className="text-[11px] space-y-1">
                        <div className="flex justify-between text-[var(--tv-text-muted)]">
                          <span>Capital budgétaire : {bot.budget_usdt.toFixed(2)} USDT</span>
                          <span>Risque : perte/jour {bot.max_daily_loss_pct}% / drawdown {bot.max_drawdown_pct}%</span>
                        </div>
                        {positions.length > 0 ? (
                          <div className="space-y-1 pt-1">
                            {positions.map(([sym, pos]) => (
                              <div key={sym} className="px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] flex items-center justify-between text-[11px]">
                                <span className="font-mono font-medium">
                                  {sym} <span className={pos.side === "long" ? "text-[#26a69a]" : "text-[#ef5350]"}>{pos.side === "long" ? "Long" : "Short"} {String(pos.leverage ?? 1)}x</span>
                                </span>
                                <span className="font-mono text-[var(--tv-text-muted)]">
                                  Prix moyen {formatPrice(Number(pos.entry_px ?? 0))} · stop {pos.stop_loss ? formatPrice(Number(pos.stop_loss)) : "--"}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : gridCountHolding > 0 ? (
                          <div className="px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-[11px] text-[var(--tv-text-muted)]">
                            La grille actuelle a déjà des chips d'achat <strong className="text-[var(--tv-text)]">{gridCountHolding}</strong> Chips spot par cran, attendre la cassure haussière du cran pour le TP
                          </div>
                        ) : (
                          <div className="text-[var(--tv-text-muted)] truncate">
                            Note d'état : {bot.halt_reason || String(bot.state?.last_note || "En attente, aucune position")}
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-[var(--tv-border)] flex flex-wrap items-center justify-between gap-1.5 text-xs">
                        <div className="flex items-center gap-1.5">
                          {bot.status === "running" ? (
                            <button
                              type="button"
                              disabled={busyAction === `pause:${bot.id}`}
                              onClick={() => void handleBotAction(bot, "pause")}
                              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#f59e0b]/18 text-[#f59e0b] hover:bg-[#f59e0b]/28 cursor-pointer"
                            >
                              <Pause className="w-3.5 h-3.5" /><span>Pause</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyAction === `start:${bot.id}`}
                              onClick={() => void handleBotAction(bot, "start")}
                              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#26a69a] text-white hover:opacity-90 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" /><span>Démarrer</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyAction === `close:${bot.id}`}
                            onClick={() => void handleBotAction(bot, "close")}
                            className="px-2.5 py-1 rounded border border-[#ef5350]/40 text-[#ef5350] hover:bg-[#ef5350]/12 cursor-pointer"
                          >
                            Clôturer la position
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleJumpBotToChart(bot)}
                            className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--tv-border)] hover:border-[var(--tv-accent)] text-[11px] cursor-pointer"
                            title="Aller au graphique en bougies pour voir la tendance temps réel et les points d'achat/vente"
                          >
                            <ExternalLink className="w-3 h-3" /><span>Voir les bougies</span>
                          </button>
                          {bot.status !== "running" && (
                            <button
                              type="button"
                              disabled={busyAction === `delete:${bot.id}`}
                              onClick={() => void handleBotAction(bot, "delete")}
                              className="p-1.5 rounded text-[var(--tv-text-muted)] hover:text-[#ef5350] cursor-pointer"
                              title="Supprimer le robot"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 2 : Atelier de strategies ==================== */}
        {tab === "workshop" && (
          <div className="max-w-7xl mx-auto space-y-5">
            {/* Étape 1 : carte de sélection de strategy */}
            <section className="space-y-2">
              <div className="text-xs font-semibold text-[var(--tv-text-muted)]">Étape 1 : choisir un modèle de stratégie sans code (chaque robot peut être créé séparément pour les comparer)</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {STRATEGY_CARDS.map((card) => {
                  const active = strategyType === card.id;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => selectStrategyPreset(card)}
                      className={`text-left rounded-xl border p-3.5 cursor-pointer transition ${
                        active
                          ? "border-[var(--tv-accent)] bg-[#2962ff]/10 shadow-sm"
                          : "border-[var(--tv-border)] bg-[var(--tv-panel)] hover:border-[var(--tv-accent)]/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm">{card.title}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[var(--tv-bg)] border border-[var(--tv-border)] text-[10px] text-[var(--tv-accent)] shrink-0">
                          {card.badge}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#26a69a] mt-1">{card.subtitle}</div>
                      <p className="text-[11px] text-[var(--tv-text-muted)] mt-2 leading-relaxed">{card.desc}</p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Étapes 2 & 3 : Paramètres et configuration du pack d'actifs */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Gauche : Paramètres */}
              <div className="lg:col-span-5 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 space-y-3.5 text-xs">
                <div className="font-bold text-sm">Étape 2 : définir le capital, le levier dynamique et les seuils de risque</div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] text-[var(--tv-text-muted)]">Nom du robot</label>
                    <input
                      value={botName}
                      onChange={(e) => setBotName(e.target.value)}
                      className="mt-1 w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none focus:border-[var(--tv-accent)]"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[var(--tv-text-muted)]">Environnement d'exécution</label>
                    <div className="mt-1 grid grid-cols-2 gap-1 p-0.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)]">
                      <button
                        type="button"
                        onClick={() => setBotEnv("simulated")}
                        className={`py-1 rounded cursor-pointer ${botEnv === "simulated" ? "bg-[#26a69a] text-white font-medium" : "text-[var(--tv-text-muted)]"}`}
                      >
                        Simulation
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!cfg?.live_unlocked) {
                            setUnlockPhrase("");
                            setUnlockModalOpen(true);
                          } else {
                            setBotEnv("live");
                          }
                        }}
                        className={`py-1 rounded cursor-pointer ${botEnv === "live" ? "bg-[#ef5350] text-white font-medium" : "text-[var(--tv-text-muted)]"}`}
                      >
                        Réel
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[11px] text-[var(--tv-text-muted)]">Budget alloué (USDT)</label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={budgetUsdt}
                      onChange={(e) => setBudgetUsdt(e.target.value)}
                      className="mt-1 w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[var(--tv-text-muted)]">Type d'instrument</label>
                    <select
                      value={instMode}
                      onChange={(e) => {
                        const next = e.target.value as QuantInstrumentMode;
                        setInstMode(next);
                        applyBasket(basketId, next);
                      }}
                      className="mt-1 w-full px-2 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none"
                    >
                      <option value="swap">Contrat perpétuel (vente à découvert possible)</option>
                      <option value="spot">Spot (sans levier, pas de liquidation)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-[var(--tv-text-muted)]">Période des bougies</label>
                    <select
                      value={interval}
                      onChange={(e) => setInterval(e.target.value as Interval)}
                      className="mt-1 w-full px-2 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none"
                    >
                      <option value="5m">5 minutes</option>
                      <option value="15m">15 minutes (recommandé)</option>
                      <option value="1h">1 heure (recommandé)</option>
                      <option value="4h">4 heures</option>
                      <option value="1d">Daily</option>
                    </select>
                  </div>
                </div>

                {instMode === "swap" && (
                  <div className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)]/60 p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">Mode levier dynamique (isolated forcé)</span>
                      <span className="font-mono text-[var(--tv-accent)] font-bold">Maximum autorisé {maxLeverage}x</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setLeverageMode("volatility_target")}
                        className={`p-2 rounded border text-left cursor-pointer ${
                          leverageMode === "volatility_target" ? "border-[var(--tv-accent)] bg-[#2962ff]/12" : "border-[var(--tv-border)]"
                        }`}
                      >
                        <div className="font-semibold">Estimation robuste par la volatilité (défaut)</div>
                        <div className="text-[10px] text-[var(--tv-text-muted)]">Stop serré = levier élevé automatique ; range large = levier réduit pour protéger le capital</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setLeverageMode("signal_strength")}
                        className={`p-2 rounded border text-left cursor-pointer ${
                          leverageMode === "signal_strength" ? "border-[var(--tv-accent)] bg-[#2962ff]/12" : "border-[var(--tv-border)]"
                        }`}
                      >
                        <div className="font-semibold">Amplification agressive des signaux forts</div>
                        <div className="text-[10px] text-[var(--tv-text-muted)]">Augmente automatiquement le levier lors d'une cassure avec forte résonance moyennes + volume</div>
                      </button>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={50}
                      value={maxLeverage}
                      onChange={(e) => setMaxLeverage(Number(e.target.value))}
                      className="w-full accent-[#2962ff]"
                    />
                    <div className="flex justify-between text-[10px] text-[var(--tv-text-muted)]">
                      <span>1x conservateur</span>
                      <span>10x</span>
                      <span>25x</span>
                      <span>50x très rapide (plafonné automatiquement par actif unique OKX)</span>
                    </div>
                  </div>
                )}

                {strategyType === "spot_grid" && (
                  <div className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)]/60 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">Réglages de la zone de grille automatique (laisser vide pour calcul auto)</span>
                      <button
                        type="button"
                        disabled={busyAction === "grid_rec"}
                        onClick={() => void handleRecommendGrid()}
                        className="px-2 py-1 rounded bg-[var(--tv-accent)]/20 text-[var(--tv-accent)] hover:bg-[var(--tv-accent)]/30 text-[11px] cursor-pointer"
                      >
                        {busyAction === "grid_rec" ? "Calcul en cours..." : "Recommandation intelligente de la zone"}
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-[10px] text-[var(--tv-text-muted)]">Prix minimum</label>
                        <input value={gridLower} onChange={(e) => setGridLower(e.target.value)} placeholder="Auto" className="mt-0.5 w-full px-2 py-1 rounded bg-[var(--tv-panel)] border border-[var(--tv-border)] font-mono" />
                      </div>
                      <div>
                        <label className="text-[10px] text-[var(--tv-text-muted)]">Prix maximum</label>
                        <input value={gridUpper} onChange={(e) => setGridUpper(e.target.value)} placeholder="Auto" className="mt-0.5 w-full px-2 py-1 rounded bg-[var(--tv-panel)] border border-[var(--tv-border)] font-mono" />
                      </div>
                      <div>
                        <label className="text-[10px] text-[var(--tv-text-muted)]">Nombre de niveaux de grille</label>
                        <input type="number" min={3} max={30} value={gridCount} onChange={(e) => setGridCount(e.target.value)} className="mt-0.5 w-full px-2 py-1 rounded bg-[var(--tv-panel)] border border-[var(--tv-border)] font-mono" />
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] text-[var(--tv-text-muted)]">Risque par trade (%)</label>
                    <input type="number" step="0.5" value={riskPerTradePct} onChange={(e) => setRiskPerTradePct(e.target.value)} className="mt-0.5 w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono" />
                  </div>
                  <div>
                    <label className="text-[10px] text-[var(--tv-text-muted)]">Seuil de perte journalière (%)</label>
                    <input type="number" step="1" value={maxDailyLossPct} onChange={(e) => setMaxDailyLossPct(e.target.value)} className="mt-0.5 w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono" />
                  </div>
                  <div>
                    <label className="text-[10px] text-[var(--tv-text-muted)]">Coupe-circuit drawdown max (%)</label>
                    <input type="number" step="1" value={maxDrawdownPct} onChange={(e) => setMaxDrawdownPct(e.target.value)} className="mt-0.5 w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono" />
                  </div>
                </div>

                <div className="text-[11px] text-[var(--tv-text-muted)] bg-[var(--tv-bg)]/50 px-2.5 py-2 rounded border border-[var(--tv-border)]/70">
                  Description de la protection du risque : {instMode === "swap" ? "Le contrat perpétuel atingera la ligne rouge de perte → clôture totale automatique et arrêt pour éviter la liquidation." : "Le spot sans levier atingera la ligne rouge → seuls les nouveaux achats sont suspendus, le spot existant est conservé (jamais de vente au point bas)."}
                </div>

                {/* Options Quant professionnelles d'exécution et de risque */}
                <div className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)]/60 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">Options avancées de niveau institutionnel (actives en backtest comme en réel)</span>
                    <div className="flex items-center gap-1 p-0.5 rounded bg-[var(--tv-panel)] border border-[var(--tv-border)] text-[10px]">
                      <button
                        type="button"
                        onClick={() => setExecutionMode("maker_limit")}
                        className={`px-2 py-0.5 rounded cursor-pointer ${executionMode === "maker_limit" ? "bg-[#26a69a] text-white font-semibold" : "text-[var(--tv-text-muted)]"}`}
                      >
                        Maker limite (frais bas 0,02 %)
                      </button>
                      <button
                        type="button"
                        onClick={() => setExecutionMode("taker_market")}
                        className={`px-2 py-0.5 rounded cursor-pointer ${executionMode === "taker_market" ? "bg-[var(--tv-accent)] text-white font-semibold" : "text-[var(--tv-text-muted)]"}`}
                      >
                        Exécution au marché (Taker)
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[11px]">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={includeFunding} onChange={(e) => setIncludeFunding(e.target.checked)} />
                      <span>Simulation du funding perpétuel 8 h</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={regimeFilter} onChange={(e) => setRegimeFilter(e.target.checked)} />
                      <span>Protection anti-tendance unique du state machine de marché (ADX+EMA)</span>
                    </label>
                  </div>
                </div>

                {/* Configuration des périodes de backtest et des archives historiques locales */}
                <div className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)]/60 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">Période de backtest (supports 5m, 1 à 10 ans avec dépôt local)</span>
                    <div className="flex flex-wrap items-center gap-1">
                      {([
                        { id: "7d", label: "7 jours" },
                        { id: "30d", label: "30 jours" },
                        { id: "90d", label: "90 jours" },
                        { id: "1y", label: "1 an" },
                        { id: "3y", label: "3 ans" },
                        { id: "10y", label: "10 ans" },
                      ] as const).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectBacktestPreset(item.id)}
                          className={`px-2 py-0.5 rounded text-[10px] border cursor-pointer transition ${
                            backtestPreset === item.id
                              ? "border-[var(--tv-accent)] bg-[#2962ff]/15 text-[var(--tv-accent)] font-semibold"
                              : "border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setBacktestPreset("custom")}
                        className={`px-2 py-0.5 rounded text-[10px] border cursor-pointer transition ${
                          backtestPreset === "custom"
                            ? "border-[var(--tv-accent)] bg-[#2962ff]/15 text-[var(--tv-accent)] font-semibold"
                            : "border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
                        }`}
                      >
                        Personnalisé
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] text-[var(--tv-text-muted)]">Date de début</label>
                      <input
                        type="date"
                        max={toLocalDateInputValue(new Date())}
                        value={backtestStartDate}
                        onChange={(e) => {
                          setBacktestStartDate(e.target.value);
                          setBacktestPreset("custom");
                        }}
                        className="mt-0.5 w-full px-2 py-1 rounded bg-[var(--tv-panel)] border border-[var(--tv-border)] font-mono text-[11px] outline-none focus:border-[var(--tv-accent)]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--tv-text-muted)]">Date de fin</label>
                      <input
                        type="date"
                        max={toLocalDateInputValue(new Date())}
                        value={backtestEndDate}
                        onChange={(e) => {
                          setBacktestEndDate(e.target.value);
                          setBacktestPreset("custom");
                        }}
                        className="mt-0.5 w-full px-2 py-1 rounded bg-[var(--tv-panel)] border border-[var(--tv-border)] font-mono text-[11px] outline-none focus:border-[var(--tv-accent)]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--tv-text-muted)]">
                    <span>
                      Estimation d'environ <strong className="font-mono text-[var(--tv-text)]">{estimatedBacktestBars.toLocaleString("fr-FR")}</strong>  bougies {interval}
                      {estimatedBacktestBars > 3500 ? " · au-delà de 3500 barres, synchroniser d'abord vers le dépôt local" : " · backtest immédiat disponible"}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {historyStatus?.status === "running" ? (
                        <button
                          type="button"
                          disabled={historySyncBusy}
                          onClick={() => void handleCancelHistorySync()}
                          className="px-2 py-1 rounded border border-[#f59e0b]/50 text-[#f59e0b] hover:bg-[#f59e0b]/10 cursor-pointer"
                        >
                          Suspendre la synchronisation (reprise au point d'arrêt)
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={historySyncBusy}
                          onClick={() => void handleSyncHistory()}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-[var(--tv-panel)] border border-[var(--tv-border)] hover:border-[var(--tv-accent)] text-[var(--tv-text)] cursor-pointer"
                        >
                          <Database className="w-3 h-3 text-[var(--tv-accent)]" />
                          <span>Synchroniser en arrière-plan les données de la période choisie</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {historyStatus && (historyStatus.status === "running" || historyStatus.message || historyStatus.coverage.length > 0) && (
                    <div className="rounded bg-[var(--tv-panel)]/80 border border-[var(--tv-border)]/70 p-2 space-y-1.5 text-[10px]">
                      {historyStatus.status === "running" && (
                        <div className="space-y-1">
                          <div className="flex justify-between text-[var(--tv-accent)] font-medium">
                            <span>{historyStatus.message || "Synchronisation des données historiques..."}</span>
                            <span className="font-mono">{historyStatus.progress_pct.toFixed(1)}%</span>
                          </div>
                          <div className="w-full h-1.5 rounded bg-[var(--tv-bg)] overflow-hidden">
                            <div className="h-full bg-[var(--tv-accent)] transition-all" style={{ width: `${Math.min(100, historyStatus.progress_pct)}%` }} />
                          </div>
                        </div>
                      )}
                      {historyStatus.status !== "running" && historyStatus.message && (
                        <div className={historyStatus.status === "error" ? "text-[#ef5350]" : "text-[#26a69a]"}>
                          {historyStatus.message}
                        </div>
                      )}
                      {historyStatus.coverage.length > 0 && (
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[var(--tv-text-muted)]">
                          {historyStatus.coverage.slice(0, 4).map((cov) => (
                            <span key={cov.symbol} className="font-mono">
                              {cov.symbol}: <strong className="text-[var(--tv-text)]">{cov.bar_count.toLocaleString("fr-FR")}</strong> bougies
                              {cov.min_ts && cov.max_ts ? ` (${formatUnixTime(cov.min_ts, timezone).split(" ")[0]}~${formatUnixTime(cov.max_ts, timezone).split(" ")[0]})` : " (non synchronisé)"}
                              {cov.funding_count > 0 ? ` · funding ×${cov.funding_count}` : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input type="checkbox" checked={autoStartOnCreate} onChange={(e) => setAutoStartOnCreate(e.target.checked)} />
                    <span>Démarrer immédiatement après la création</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={backtestLoading}
                      onClick={() => void handleRunBacktest()}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--tv-accent)] text-[var(--tv-accent)] hover:bg-[#2962ff]/10 font-medium cursor-pointer disabled:opacity-50"
                    >
                      <FlaskConical className="w-3.5 h-3.5" />
                      <span>{backtestLoading ? "Calcul rapide en cours..." : `Backtest avec ${budgetUsdt || 10} $ d'abord`}</span>
                    </button>
                    <button
                      type="button"
                      disabled={wfLoading}
                      onClick={() => void handleRunWalkForward()}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#26a69a] text-[#26a69a] hover:bg-[#26a69a]/10 font-medium cursor-pointer disabled:opacity-50"
                      title="Découpage automatique multi-plis : optimisation in-sample + test en aveugle out-of-sample, détecte le surapprentissage"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{wfLoading ? "Validation glissante..." : "Validation anti-surapprentissage hors échantillon"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction === "create_bot"}
                      onClick={() => void handleCreateBot()}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--tv-accent)] text-white font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
                    >
                      <Coins className="w-3.5 h-3.5" />
                      <span>Enregistrer et créer le robot</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Droite : pack d'actifs en un clic + sélecteur de seuils temps réel */}
              <div className="lg:col-span-7 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 flex flex-col gap-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-sm">Étape 3 : appliquer un pool d'actifs en un clic ou ajouter/retirer librement ({selectedSymbols.length} sélectionnés)</div>
                  <span className="text-[11px] text-[var(--tv-text-muted)]">
                    {instLoading ? "Synchronisation des seuils temps réel OKX..." : `Liste ${botEnv === "simulated" ? "simulation" : "réelle"} des instruments ${instMode === "swap" ? "perpétuels" : "spot"} affichée`}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {baskets.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => applyBasket(b.id, instMode)}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer transition ${
                        basketId === b.id ? "border-[var(--tv-accent)] bg-[#2962ff]/10" : "border-[var(--tv-border)] bg-[var(--tv-bg)] hover:border-[var(--tv-accent)]/50"
                      }`}
                    >
                      <div className="font-semibold">{b.name}</div>
                      <div className="text-[10px] text-[var(--tv-text-muted)] mt-0.5 line-clamp-2">{b.description}</div>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {selectedSymbols.map((sym) => (
                    <span key={sym} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--tv-accent)]/15 text-[var(--tv-accent)] font-mono text-[11px]">
                      <span>{sym}</span>
                      <button type="button" onClick={() => toggleSymbol(sym)} className="hover:text-[#ef5350] cursor-pointer"><X className="w-3 h-3" /></button>
                    </span>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
                  {filteredInstruments.map((rule) => {
                    const checked = selectedSymbols.includes(rule.inst_id);
                    const budgetNum = Math.max(1, Number(budgetUsdt) || 10);
                    const maxNotional = budgetNum * (rule.inst_type === "SWAP" ? Math.min(maxLeverage, rule.max_lever) : 1);
                    const overBudget = rule.min_notional_usdt !== null && rule.min_notional_usdt > maxNotional;
                    return (
                      <button
                        key={rule.inst_id}
                        type="button"
                        onClick={() => toggleSymbol(rule.inst_id)}
                        className={`p-2 rounded-lg border text-left cursor-pointer transition ${
                          checked ? "border-[var(--tv-accent)] bg-[#2962ff]/12" : "border-[var(--tv-border)] bg-[var(--tv-bg)]/60 hover:bg-[var(--tv-panel-hover)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono font-semibold truncate">{rule.inst_id}</span>
                          {rule.inst_type === "SWAP" && <span className="text-[10px] text-[var(--tv-text-muted)]">≤{rule.max_lever}x</span>}
                        </div>
                        <div className="text-[10px] text-[var(--tv-text-muted)] truncate mt-0.5">{rule.display_name}</div>
                        <div className="flex items-center justify-between mt-1 text-[10px] font-mono">
                          <span>{rule.last_price ? `$${formatPrice(rule.last_price)}` : "--"}</span>
                          <span className={overBudget ? "text-[#f59e0b]" : "text-[#26a69a]"}>
                            Seuil {rule.min_notional_usdt !== null ? `${rule.min_notional_usdt.toFixed(2)}U` : "--"}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Panneau de rapport de validation Walk-Forward (hors échantillon) */}
            {wfRes && (
              <div className="rounded-xl border border-[#26a69a]/40 bg-[var(--tv-panel)] p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm flex items-center gap-2">
                      <span>Rapport de validation anti-surapprentissage Walk-Forward hors échantillon · {STRATEGY_LABEL[wfRes.strategy_type]}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        wfRes.overfit_risk === "low"
                          ? "bg-[#26a69a]/20 text-[#26a69a]"
                          : wfRes.overfit_risk === "medium"
                            ? "bg-[#f59e0b]/20 text-[#f59e0b]"
                            : "bg-[#ef5350]/20 text-[#ef5350]"
                      }`}>
                        Risque de sur-apprentissage : {wfRes.overfit_risk === "low" ? "faible (robuste)" : wfRes.overfit_risk === "medium" ? "moyen (surveiller)" : "élevé (prudence)"}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--tv-text-muted)] mt-0.5">{wfRes.summary}</div>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--tv-text-muted)]">
                    Total {(wfRes.bar_count ?? 0).toLocaleString("fr-FR")} bougies {wfRes.interval} · {wfRes.folds.length} plis en aveugle
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {[
                    { k: "Rendement total composé out-of-sample", v: `${wfRes.oos_metrics.total_return_pct >= 0 ? "+" : ""}${wfRes.oos_metrics.total_return_pct.toFixed(2)}%`, cls: wfRes.oos_metrics.total_return_pct >= 0 ? "text-[#26a69a]" : "text-[#ef5350]" },
                    { k: "Rendement moyen out-of-sample", v: `${wfRes.avg_out_sample_return_pct >= 0 ? "+" : ""}${wfRes.avg_out_sample_return_pct.toFixed(2)}%`, cls: "" },
                    { k: "Rendement moyen in-sample", v: `${wfRes.avg_in_sample_return_pct >= 0 ? "+" : ""}${wfRes.avg_in_sample_return_pct.toFixed(2)}%`, cls: "" },
                    { k: "Efficacité WFE", v: wfRes.wfe_ratio.toFixed(2), cls: wfRes.wfe_ratio >= 0.5 ? "text-[#26a69a]" : "text-[#f59e0b]" },
                    { k: "Drawdown max out-of-sample", v: `-${wfRes.oos_metrics.max_drawdown_pct.toFixed(2)}%`, cls: "text-[#ef5350]" },
                  ].map((item) => (
                    <div key={item.k} className="p-2 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)]">
                      <div className="text-[10px] text-[var(--tv-text-muted)]">{item.k}</div>
                      <div className={`text-sm font-mono font-bold mt-0.5 ${item.cls}`}>{item.v}</div>
                    </div>
                  ))}
                </div>

                <OverfitGateBanner gate={wfRes.oos_metrics.overfit_gate} />

                <div className="rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] p-2">
                  <MiniEquitySparkline points={wfRes.oos_equity_curve} base={wfRes.budget_usdt} />
                </div>

                <div className="overflow-x-auto border border-[var(--tv-border)] rounded-lg">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="bg-[var(--tv-bg)] text-[var(--tv-text-muted)]">
                      <tr>
                        <th className="p-2">Nombre de plis</th>
                        <th className="p-2">Période d'entraînement in-sample</th>
                        <th className="p-2">Période de test en aveugle hors échantillon</th>
                        <th className="p-2">Meilleurs paramètres in-sample</th>
                        <th className="p-2">Rendement in-sample</th>
                        <th className="p-2">Rendement hors échantillon</th>
                        <th className="p-2">Drawdown / trades hors échantillon</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wfRes.folds.map((f) => (
                        <tr key={f.fold_index} className="border-t border-[var(--tv-border)]/60">
                          <td className="p-2 font-mono font-semibold">Pli n° {f.fold_index}</td>
                          <td className="p-2 font-mono text-[var(--tv-text-muted)]">{formatUnixTime(f.train_start, timezone).split(" ")[0]} ~ {formatUnixTime(f.train_end, timezone).split(" ")[0]}</td>
                          <td className="p-2 font-mono text-[var(--tv-text-muted)]">{formatUnixTime(f.test_start, timezone).split(" ")[0]} ~ {formatUnixTime(f.test_end, timezone).split(" ")[0]}</td>
                          <td className="p-2 font-mono text-[10px] text-[var(--tv-text-muted)] max-w-xs truncate">{JSON.stringify(f.best_params)}</td>
                          <td className={`p-2 font-mono ${f.in_sample_return_pct >= 0 ? "text-[#26a69a]" : "text-[#ef5350]"}`}>{f.in_sample_return_pct >= 0 ? "+" : ""}{f.in_sample_return_pct.toFixed(2)}%</td>
                          <td className={`p-2 font-mono font-semibold ${f.out_sample_return_pct >= 0 ? "text-[#26a69a]" : "text-[#ef5350]"}`}>{f.out_sample_return_pct >= 0 ? "+" : ""}{f.out_sample_return_pct.toFixed(2)}%</td>
                          <td className="p-2 font-mono">-{f.out_sample_max_dd_pct.toFixed(2)}% / {f.out_sample_trades} trades</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Panneau de résultats du backtest */}
            {backtestRes && (
              <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm">
                      Résultats de backtest sur historique réel · {STRATEGY_LABEL[backtestRes.strategy_type]} (capital initial {backtestRes.budget_usdt} USDT · frais et slippage réels inclus)
                    </div>
                    {backtestRes.start_time && backtestRes.end_time && (
                      <div className="text-[11px] text-[var(--tv-text-muted)] mt-0.5">
                        Période réelle de backtest : {formatUnixTime(backtestRes.start_time, timezone)} ~ {formatUnixTime(backtestRes.end_time, timezone)} · total {(backtestRes.bar_count ?? 0).toLocaleString("fr-FR")} bougies {backtestRes.interval}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleJumpBacktestToChart}
                    className="flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--tv-accent)] text-[var(--tv-accent)] hover:bg-[#2962ff]/10 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Dessiner les points d'achat/vente sur le graphique en bougies</span>
                  </button>
                </div>

                {backtestRes.warnings.length > 0 && (
                  <div className="p-2.5 rounded-lg bg-[#f59e0b]/12 border border-[#f59e0b]/35 text-[#f59e0b] space-y-1">
                    {backtestRes.warnings.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                  {[
                    { k: "Rendement total", v: `${backtestRes.metrics.total_return_pct >= 0 ? "+" : ""}${backtestRes.metrics.total_return_pct.toFixed(2)}%`, cls: backtestRes.metrics.total_return_pct >= 0 ? "text-[#26a69a]" : "text-[#ef5350]" },
                    { k: "Valeur nette finale", v: `${backtestRes.metrics.final_equity.toFixed(2)} U`, cls: "text-[var(--tv-accent)]" },
                    { k: "Taux de réussite", v: `${backtestRes.metrics.win_rate_pct.toFixed(1)}%`, cls: "" },
                    { k: "Ratio gain/perte", v: backtestRes.metrics.profit_factor.toFixed(2), cls: "" },
                    { k: "Drawdown max", v: `-${backtestRes.metrics.max_drawdown_pct.toFixed(2)}%`, cls: "text-[#ef5350]" },
                    { k: "Ratio de Sharpe", v: backtestRes.metrics.sharpe_ratio.toFixed(2), cls: "" },
                    { k: "Référence annualisée", v: `${backtestRes.metrics.annual_return_pct.toFixed(1)}%`, cls: "" },
                    { k: "Nombre d'exécutions", v: String(backtestRes.metrics.total_trades), cls: "" },
                    { k: "Mode d'appairage", v: backtestRes.execution_mode === "maker_limit" ? "Maker limite" : "Taker marché", cls: "" },
                    { k: "Frais cumulés", v: `-${(backtestRes.total_fee_usdt ?? 0).toFixed(4)} U`, cls: "text-[#f59e0b]" },
                    { k: "Valeur nette du funding 8 h", v: `${(backtestRes.total_funding_usdt ?? 0) >= 0 ? "+" : ""}${(backtestRes.total_funding_usdt ?? 0).toFixed(4)} U`, cls: (backtestRes.total_funding_usdt ?? 0) >= 0 ? "text-[#26a69a]" : "text-[#ef5350]" },
                    { k: "Interception machine à états", v: `${backtestRes.regime_skips ?? 0} fois`, cls: "" },
                  ].map((item) => (
                    <div key={item.k} className="p-2 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)]">
                      <div className="text-[10px] text-[var(--tv-text-muted)]">{item.k}</div>
                      <div className={`text-sm font-mono font-bold mt-0.5 ${item.cls}`}>{item.v}</div>
                    </div>
                  ))}
                </div>

                <OverfitGateBanner gate={backtestRes.metrics.overfit_gate} />

                <div className="rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] p-2">
                  <MiniEquitySparkline points={backtestRes.equity_curve} base={backtestRes.budget_usdt} />
                </div>

                {backtestRes.trades.length > 0 && (
                  <div className="max-h-52 overflow-y-auto border border-[var(--tv-border)] rounded-lg">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead className="bg-[var(--tv-bg)] text-[var(--tv-text-muted)] sticky top-0">
                        <tr>
                          <th className="p-2">Actif</th>
                          <th className="p-2">Heure de clôture</th>
                          <th className="p-2">Direction/levier</th>
                          <th className="p-2">Prix d'ouverture</th>
                          <th className="p-2">Prix de clôture</th>
                          <th className="p-2">Commission</th>
                          <th className="p-2">Taux de financement</th>
                          <th className="p-2">Résultat net</th>
                          <th className="p-2">Raison de clôture</th>
                        </tr>
                      </thead>
                      <tbody>
                        {backtestRes.trades.slice(-20).reverse().map((tr, i) => (
                          <tr key={i} className="border-t border-[var(--tv-border)]/60">
                            <td className="p-2 font-mono font-medium">{tr.symbol}</td>
                            <td className="p-2 font-mono text-[var(--tv-text-muted)] whitespace-nowrap">{formatUnixTime(tr.exit_time, timezone)}</td>
                            <td className={`p-2 ${tr.side === "long" ? "text-[#26a69a]" : "text-[#ef5350]"}`}>{tr.side === "long" ? "Long" : "Short"} {tr.leverage}x</td>
                            <td className="p-2 font-mono">{formatPrice(tr.entry_price)}</td>
                            <td className="p-2 font-mono">{formatPrice(tr.exit_price)}</td>
                            <td className="p-2 font-mono text-[var(--tv-text-muted)]">{tr.fee_usdt.toFixed(4)}</td>
                            <td className={`p-2 font-mono ${(tr.funding_usdt ?? 0) >= 0 ? "text-[#26a69a]" : "text-[#ef5350]"}`}>
                              {(tr.funding_usdt ?? 0) >= 0 ? "+" : ""}{(tr.funding_usdt ?? 0).toFixed(4)}
                            </td>
                            <td className={`p-2 font-mono font-medium ${tr.pnl_usdt >= 0 ? "text-[#26a69a]" : "text-[#ef5350]"}`}>
                              {tr.pnl_usdt >= 0 ? "+" : ""}{tr.pnl_usdt.toFixed(3)} ({tr.return_pct >= 0 ? "+" : ""}{tr.return_pct.toFixed(1)}%)
                            </td>
                            <td className="p-2 text-[var(--tv-text-muted)]">{tr.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 3 : Journaux d'exécutions et de risque ==================== */}
        {tab === "orders" && (
          <div className="max-w-7xl mx-auto rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] overflow-hidden text-xs">
            {orders.length === 0 ? (
              <div className="p-10 text-center text-[var(--tv-text-muted)]">Aucun ordre de trading automatique enregistré</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-[var(--tv-bg)] text-[var(--tv-text-muted)]">
                    <tr>
                      <th className="p-2.5">Heure</th>
                      <th className="p-2.5">Environnement</th>
                      <th className="p-2.5">Actif</th>
                      <th className="p-2.5">Action</th>
                      <th className="p-2.5">Quantité / levier</th>
                      <th className="p-2.5">Prix moyen d'exécution</th>
                      <th className="p-2.5">P&L (USDT)</th>
                      <th className="p-2.5">Numéro d'ordre OKX</th>
                      <th className="p-2.5">État / détail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => (
                      <tr key={o.id} className="border-t border-[var(--tv-border)]/60 hover:bg-[var(--tv-panel-hover)]/40">
                        <td className="p-2.5 font-mono text-[var(--tv-text-muted)] whitespace-nowrap">{formatUnixTime(o.created_at, timezone)}</td>
                        <td className="p-2.5">{o.env === "live" ? <span className="text-[#ef5350] font-medium">Réel</span> : <span className="text-[#26a69a]">Simulation</span>}</td>
                        <td className="p-2.5 font-mono font-medium">{o.symbol}</td>
                        <td className="p-2.5">{ACTION_LABEL[o.action] || o.action}</td>
                        <td className="p-2.5 font-mono">{o.sz} ({o.leverage}x)</td>
                        <td className="p-2.5 font-mono">{o.fill_price ? formatPrice(o.fill_price) : "--"}</td>
                        <td className={`p-2.5 font-mono ${o.realized_pnl_usdt === null ? "" : o.realized_pnl_usdt >= 0 ? "text-[#26a69a]" : "text-[#ef5350]"}`}>
                          {o.realized_pnl_usdt === null ? "--" : `${o.realized_pnl_usdt >= 0 ? "+" : ""}${o.realized_pnl_usdt.toFixed(4)}`}
                        </td>
                        <td className="p-2.5 font-mono text-[var(--tv-text-muted)]">{o.okx_ord_id || "--"}</td>
                        <td className="p-2.5 max-w-xs truncate" title={o.error_msg || o.reason}>
                          {o.status === "error" ? <span className="text-[#ef5350]">{o.error_msg || "Échec"}</span> : <span className="text-[var(--tv-text-muted)]">{o.reason}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 4: Clés et paramètres de notification ==================== */}
        {tab === "settings" && (
          <div className="max-w-5xl mx-auto space-y-5 text-xs">
            <div className="rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/8 p-3.5 text-[#f59e0b] flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <strong>Rappel de sécurité pour la demande d'API OKX :</strong>① Les clés « démo » et « réel » OKX se demandent séparément, non interchangeables ; ② permissions lors de la demande<strong>Cocher uniquement « lecture » et « trading »</strong>，<strong>Ne surtout pas cocher « retrait »</strong>；③ il est recommandé de lier la clé réelle à l'IP fixe de votre connexion box ; ④ ce système stocke les clés chiffrées dans la base de données en arrière-plan, le web n'affiche jamais en clair.
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {([
                { env: "simulated" as const, title: "Clés API simulation (entraînement sans risque)", form: simKey, setForm: setSimKey },
                { env: "live" as const, title: "Clés API réel (argent réel)", form: liveKey, setForm: setLiveKey },
              ]).map(({ env, title, form, setForm }) => {
                const st = creds?.[env];
                return (
                  <div key={env} className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm">{title}</span>
                      {st?.verified ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#26a69a]/20 text-[#26a69a] text-[10px] font-medium">
                          <CheckCircle2 className="w-3 h-3" /><span>Connecté</span>
                        </span>
                      ) : st?.has_credentials ? (
                        <span className="px-2 py-0.5 rounded-full bg-[#f59e0b]/20 text-[#f59e0b] text-[10px]">Connexion à tester</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--tv-bg)] text-[var(--tv-text-muted)] text-[10px]">Non configuré</span>
                      )}
                    </div>

                    {st?.has_credentials && (
                      <div className="px-2.5 py-2 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] flex items-center justify-between text-[11px]">
                        <span>Clé enregistrée : <strong className="font-mono">{st.api_key_mask}</strong></span>
                        <span>Solde : <strong className="font-mono">{st.last_balance_usdt !== null ? `${st.last_balance_usdt.toFixed(2)} USDT` : "--"}</strong></span>
                      </div>
                    )}

                    <div className="space-y-2">
                      <input
                        value={form.apiKey}
                        onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                        placeholder={st?.has_credentials ? "Pour changer, saisissez une nouvelle clé API (laisser vide pour tester la clé existante)" : "Coller la clé API OKX"}
                        className="w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                      />
                      <input
                        type="password"
                        value={form.secretKey}
                        onChange={(e) => setForm({ ...form, secretKey: e.target.value })}
                        placeholder="Coller la Secret Key"
                        className="w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                      />
                      <input
                        type="password"
                        value={form.passphrase}
                        onChange={(e) => setForm({ ...form, passphrase: e.target.value })}
                        placeholder="Saisir le Passphrase (phrase secrète) personnalisé défini lors de la demande"
                        className="w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyAction === `cred:${env}`}
                        onClick={() => void handleSaveAndVerifyCred(env)}
                        className="px-3 py-1.5 rounded-lg bg-[var(--tv-accent)] text-white font-medium hover:opacity-90 cursor-pointer disabled:opacity-50"
                      >
                        {busyAction === `cred:${env}` ? "Connexion à OKX..." : "Enregistrer et tester la connexion"}
                      </button>
                      {st?.has_credentials && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`Supprimer la clé ${env === "simulated" ? "Simulation" : "Réel"} ?`)) return;
                            await api.deleteQuantCredentials(env);
                            await loadDashboard(true);
                          }}
                          className="px-2.5 py-1.5 rounded border border-[#ef5350]/40 text-[#ef5350] hover:bg-[#ef5350]/10 cursor-pointer"
                        >
                          Effacer les clés
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Feishu et protection antidérapante */}
            <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 space-y-3">
              <div className="font-bold text-sm">Notification Feishu du robot + protection anti-slippage</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-[var(--tv-text-muted)]">Adresse Webhook du robot personnalisé Feishu (laisser vide pour utiliser la configuration système par défaut)</label>
                  <input
                    value={feishuUrl}
                    onChange={(e) => setFeishuUrl(e.target.value)}
                    placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                    className="mt-1 w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[var(--tv-text-muted)]">Secret de signature Feishu ({cfg?.has_feishu_secret ? "chiffré et enregistré, laisser vide pour ne pas modifier" : "optionnel"})</label>
                  <input
                    type="password"
                    value={feishuSecret}
                    onChange={(e) => setFeishuSecret(e.target.value)}
                    placeholder="Secret de signature des paramètres de sécurité Feishu"
                    className="mt-1 w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={feishuEnabled} onChange={(e) => setFeishuEnabled(e.target.checked)} />
                  <span>Activer les notifications Feishu ouverture/clôture et coupe-circuit de risque</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={dailyReportEnabled} onChange={(e) => setDailyReportEnabled(e.target.checked)} />
                  <span>Notification automatique chaque matin à 08h00 du rapport de P&L de la veille</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={macroShieldEnabled} onChange={(e) => setMacroShieldEnabled(e.target.checked)} />
                  <span>Bouclier macro 5 dimensions (zone défensive : arrêt automatique des nouvelles positions long)</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-[var(--tv-text-muted)]">Ligne de protection anti-slippage (bps) :</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={maxSpreadBps}
                    onChange={(e) => setMaxSpreadBps(e.target.value)}
                    className="w-16 px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await api.patchQuantConfig({
                        feishu_enabled: feishuEnabled,
                        feishu_webhook_url: feishuUrl,
                        ...(feishuSecret.trim() ? { feishu_webhook_secret: feishuSecret.trim() } : {}),
                        daily_report_enabled: dailyReportEnabled,
                        max_spread_bps: Math.max(1, Number(maxSpreadBps) || 25),
                        macro_shield_enabled: macroShieldEnabled,
                      });
                      setFeishuSecret("");
                      await loadDashboard(true);
                      showToast("Configuration de notification et de risque enregistrée");
                    } catch (err) {
                      setErrMsg(err instanceof Error ? err.message : "Enregistrer et tester la connexion");
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[var(--tv-accent)] text-white font-medium cursor-pointer"
                >
                  Enregistrer la configuration des notifications et du risque
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await api.testQuantFeishu();
                      showToast(r.detail);
                    } catch (err) {
                      setErrMsg(err instanceof Error ? err.message : "Échec du test Feishu");
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] cursor-pointer"
                >
                  Envoyer une carte test à Feishu
                </button>
              </div>
            </div>

            {/* Push robots Telegram */}
            <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-sm">Rapports du robot Telegram</div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                    cfg?.has_telegram_token && cfg?.telegram_chat_id
                      ? cfg.telegram_enabled
                        ? "bg-[#26a69a]/15 text-[#26a69a]"
                        : "bg-amber-500/15 text-amber-300"
                      : "bg-white/5 text-[var(--tv-text-muted)]"
                  }`}
                >
                  {cfg?.has_telegram_token && cfg?.telegram_chat_id
                    ? cfg.telegram_enabled
                      ? "Configuré et push activé"
                      : "Configuré (push désactivé)"
                    : "Non configuré"}
                </span>
              </div>
              <p className="text-[11px] text-[var(--tv-text-muted)] leading-relaxed">
                Dans Telegram, vers <span className="font-mono text-[var(--tv-text)]">@BotFather</span> Envoyer <span className="font-mono text-[var(--tv-text)]">/newbot</span> Créer un robot pour obtenir le Bot Token ; puis lui envoyer un premier message <span className="font-mono text-[var(--tv-text)]">/start</span>, et via <span className="font-mono text-[var(--tv-text)]">@userinfobot</span>(personnel) ou outil de groupe pour obtenir le Chat ID (les groupes ont généralement un <span className="font-mono text-[var(--tv-text)]">-100...</span>）。
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] text-[var(--tv-text-muted)]">
                    Bot Token ({cfg?.has_telegram_token ? "chiffré et enregistré, laisser vide pour ne pas modifier" : "requis"})
                  </label>
                  <input
                    type="password"
                    value={telegramToken}
                    onChange={(e) => setTelegramToken(e.target.value)}
                    placeholder={cfg?.has_telegram_token ? "Laisser vide pour conserver le token actuel, ou saisir un nouveau" : "Exemple : leaders de la puissance de calcul IA"}
                    className="mt-1 w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[var(--tv-text-muted)]">Chat ID (ID de conversation personnelle ou de groupe)</label>
                  <input
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    placeholder="Histogramme rouge/vert de la différence entre moyennes rapide/lente au prix médian"
                    className="mt-1 w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[var(--tv-text-muted)]">Adresse proxy API personnalisée (optionnel — connexion directe officielle par défaut)</label>
                  <input
                    value={telegramApiBase}
                    onChange={(e) => setTelegramApiBase(e.target.value)}
                    placeholder="https://api.telegram.org"
                    className="mt-1 w-full px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none focus:border-[var(--tv-accent)]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={telegramEnabled}
                    onChange={(e) => setTelegramEnabled(e.target.checked)}
                  />
                  <span>Activer ouverture/clôture, coupe-circuit de risque et rapport quotidien Telegram</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyAction === "tg:save" || busyAction === "tg:test"}
                  onClick={async () => {
                    setBusyAction("tg:save");
                    try {
                      await api.patchQuantConfig({
                        telegram_enabled: telegramEnabled,
                        telegram_chat_id: telegramChatId.trim(),
                        telegram_api_base: telegramApiBase.trim(),
                        ...(telegramToken.trim() ? { telegram_bot_token: telegramToken.trim() } : {}),
                      });
                      setTelegramToken("");
                      await loadDashboard(true);
                      showToast("Configuration du push Telegram enregistrée");
                    } catch (err) {
                      setErrMsg(err instanceof Error ? err.message : "Échec de l'enregistrement du tri de la watchlist — ordre d'origine restauré");
                    } finally {
                      setBusyAction(null);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[var(--tv-accent)] text-white font-medium cursor-pointer disabled:opacity-50"
                >
                  {busyAction === "tg:save" ? "Enregistrement..." : "Enregistrer la configuration Telegram"}
                </button>
                <button
                  type="button"
                  disabled={busyAction === "tg:test" || busyAction === "tg:save"}
                  onClick={async () => {
                    setBusyAction("tg:test");
                    try {
                      const hasUnsavedChanges =
                        telegramToken.trim() !== "" ||
                        telegramChatId.trim() !== (cfg?.telegram_chat_id ?? "") ||
                        telegramApiBase.trim() !== (cfg?.telegram_api_base ?? "") ||
                        telegramEnabled !== (cfg?.telegram_enabled ?? false);
                      if (hasUnsavedChanges) {
                        await api.patchQuantConfig({
                          telegram_enabled: telegramEnabled,
                          telegram_chat_id: telegramChatId.trim(),
                          telegram_api_base: telegramApiBase.trim(),
                          ...(telegramToken.trim() ? { telegram_bot_token: telegramToken.trim() } : {}),
                        });
                        setTelegramToken("");
                        await loadDashboard(true);
                      }
                      const r = await api.testQuantTelegram();
                      showToast(r.detail);
                    } catch (err) {
                      setErrMsg(err instanceof Error ? err.message : "Échec de l'envoi du test Telegram");
                    } finally {
                      setBusyAction(null);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] cursor-pointer disabled:opacity-50"
                >
                  {busyAction === "tg:test" ? "Envoi du test..." : "Envoyer un message test à Telegram"}
                </button>
                {cfg?.has_telegram_token && (
                  <button
                    type="button"
                    disabled={busyAction === "tg:clear"}
                    onClick={async () => {
                      if (!window.confirm("Confirmer l'effacement du token Bot Telegram enregistré ?")) return;
                      setBusyAction("tg:clear");
                      try {
                        await api.patchQuantConfig({ telegram_bot_token: "" });
                        setTelegramToken("");
                        await loadDashboard(true);
                        showToast("Token Bot Telegram effacé");
                      } catch (err) {
                        setErrMsg(err instanceof Error ? err.message : "Échec de l'effacement");
                      } finally {
                        setBusyAction(null);
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-[#ef5350]/40 text-[#ef5350] hover:bg-[#ef5350]/10 cursor-pointer disabled:opacity-50"
                  >
                    Effacer le token
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Déverrouillage réel — boîte de confirmation */}
      {unlockModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[1px] flex items-center justify-center p-4" onClick={() => setUnlockModalOpen(false)}>
          <div className="w-full max-w-md rounded-xl border border-[#ef5350]/50 bg-[var(--tv-panel)] p-5 space-y-3.5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 text-[#ef5350] font-bold text-sm">
              <ShieldAlert className="w-5 h-5" />
              <span>Déverrouiller le mode de trading réel (confirmation argent réel)</span>
            </div>
            <p className="text-xs text-[var(--tv-text-muted)] leading-relaxed">
              Après déverrouillage, les robots créés en environnement réel passeront des ordres automatiques avec les fonds réels OKX. Recommandation : observer 1 à 2 semaines en simulation d'abord, et démarrer avec un petit capital de 10 USDT.
            </p>
            <div>
              <label className="text-[11px] text-[var(--tv-text-muted)]">Veuillez saisir <strong className="text-[var(--tv-text)]">Confirmer le réel</strong> Saisissez les quatre caractères pour continuer :</label>
              <input
                value={unlockPhrase}
                onChange={(e) => setUnlockPhrase(e.target.value)}
                placeholder="Saisir : Confirmer le réel"
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs outline-none focus:border-[#ef5350]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1 text-xs">
              <button type="button" onClick={() => setUnlockModalOpen(false)} className="px-3 py-1.5 rounded-lg border border-[var(--tv-border)] cursor-pointer">Annuler</button>
              <button
                type="button"
                disabled={busyAction === "unlock_live"}
                onClick={() => void handleConfirmLiveUnlock()}
                className="px-3.5 py-1.5 rounded-lg bg-[#ef5350] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                Confirmer le déverrouillage du réel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
