import { Bell, Pause, Play, Plus, Send, Trash2, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../services/api";
import { useActivePane, useAppStore } from "../store/useAppStore";
import type { AlertConditionKind, Interval } from "../types/market";
import { DRAWING_TOOL_LABELS } from "../utils/drawingMath";
import { formatUnixTime } from "../utils/time";

const CONDITION_OPTIONS: Array<{ kind: AlertConditionKind; label: string }> = [
  { kind: "price_cross_up", label: "Prix cassant à la baisse {cond.value:.2f} (clôture préc. {prev.close:.2f} → actuel {cur_p:.2f})" }, { kind: "price_cross_down", label: "Prix inférieur au niveau indicado" },
  { kind: "price_above", label: "Étiquette de prix" }, { kind: "price_below", label: "Prix cassant le tracé à la hausse" },
  { kind: "pct_change_above", label: "Hausse d'une bougie atteinte (%)" }, { kind: "pct_change_below", label: "Baisse d'une bougie atteinte (%)" },
  { kind: "drawing_cross_up", label: "Prix cassant à la hausse la frontière du tracé {cur_l:.2f} (actuel {cur_p:.2f})" }, { kind: "drawing_cross_down", label: "Prix cassant à la baisse la frontière du tracé {cur_l:.2f} (actuel {cur_p:.2f})" },
  { kind: "rsi_above", label: "RSI au-dessus du seuil de surachat" }, { kind: "rsi_below", label: "RSI sous le seuil de survente" },
  { kind: "ma_cross_up", label: "Croisement haussier des moyennes mobiles rapides/lentes SMA" }, { kind: "ma_cross_down", label: "Croisement baissier des moyennes mobiles rapides/lentes SMA" },
  { kind: "macd_cross_up", label: "MACD croisement haussier → rouge" }, { kind: "macd_cross_down", label: "MACD croisement baissier → vert" },
];

export function AlertCenterPanel() {
  const pane = useActivePane();
  const { alerts, alertLogs, alertDraft, timezone, loadAlerts, createAlert, updateAlert, deleteAlert, evaluateAlertNow } = useAppStore(
    useShallow((s) => ({
      alerts: s.alerts, alertLogs: s.alertLogs, alertDraft: s.alertDraft, timezone: s.timezone,
      loadAlerts: s.loadAlerts, createAlert: s.createAlert, updateAlert: s.updateAlert,
      deleteAlert: s.deleteAlert, evaluateAlertNow: s.evaluateAlertNow,
    }))
  );

  const [symbol, setSymbol] = useState(pane.symbol);
  const [interval, setIntervalVal] = useState<Interval>(pane.interval);
  const [kind, setKind] = useState<AlertConditionKind>("price_cross_up");
  const [value, setValue] = useState("200");
  const [drawingId, setDrawingId] = useState("");
  const [period, setPeriod] = useState("14");
  const [fast, setFast] = useState("5");
  const [slow, setSlow] = useState("20");
  const [once, setOnce] = useState(false);
  const [cooldownSec, setCooldownSec] = useState("60");
  const [note, setNote] = useState("");
  const [popup, setPopup] = useState(true);
  const [sound, setSound] = useState(true);
  const [feishu, setFeishu] = useState(false);
  const [feishuUrl, setFeishuUrl] = useState("");
  const [feishuSecret, setFeishuSecret] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [mobileSection, setMobileSection] = useState<"create" | "rules" | "logs">("create");

  const lineDrawings = pane.drawings.filter((d) => ["horizontal_line", "trend_line", "ray"].includes(d.tool_type));
  useEffect(() => { void loadAlerts(); }, [loadAlerts]);

  useEffect(() => {
    if (alertDraft) {
      setSymbol(alertDraft.symbol); setIntervalVal(alertDraft.interval); setKind(alertDraft.kind);
      setValue(String(alertDraft.value)); setDrawingId(alertDraft.drawingId ?? "");
    } else if (pane.bars.length > 0) {
      setSymbol(pane.symbol); setIntervalVal(pane.interval);
      setValue(pane.bars[pane.bars.length - 1].close.toFixed(2));
    }
  }, [alertDraft, pane.symbol, pane.interval]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCreate = async () => {
    setFeedback(null);
    if ((kind === "drawing_cross_up" || kind === "drawing_cross_down") && !drawingId) { setFeedback("Sélectionner une ligne horizontale ou de tendance à associer"); return; }
    try {
      await createAlert({
        symbol: symbol.trim().toUpperCase() || pane.symbol, interval,
        condition: { kind, value: Number(value) || 0, drawing_id: kind.startsWith("drawing_") ? drawingId || null : null, period: Math.max(2, Number(period) || 14), fast: Math.max(2, Number(fast) || 5), slow: Math.max(3, Number(slow) || 20), signal: 9, once, cooldown_sec: Math.max(5, Number(cooldownSec) || 60), note: note.trim() },
        channels: { popup, sound, feishu, feishu_webhook_url: feishuUrl.trim(), feishu_webhook_secret: feishuSecret.trim() },
      });
      setNote(""); setFeedback("Règle de surveillance 24/7 créée");
    } catch (e) { setFeedback(e instanceof Error ? e.message : "Échec de la création de l'alerte"); }
  };

  const handleTestFeishu = async () => {
    setFeedback(null);
    try {
      const r = await api.testFeishu({ webhook_url: feishuUrl.trim(), secret: feishuSecret.trim(), message: `Notification test carte signée Webhook Feishu d'OpenTradeView (${symbol})` });
      setFeedback(r.ok ? "Carte test Feishu envoyée" : `Échec de l'envoi Feishu : ${r.detail}`);
    } catch (e) { setFeedback(e instanceof Error ? e.message : "Échec de la requête test Feishu"); }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2 text-xs overflow-hidden">
      <div className="flex lg:hidden items-center gap-1 shrink-0 bg-[var(--tv-panel)] p-1 rounded border border-[var(--tv-border)]">
        {([["create", "Nouvelle alerte"], ["rules", `Règles (${alerts.length})`], ["logs", `Journaux (${alertLogs.length})`]] as const).map(([id, lbl]) => (
          <button key={id} onClick={() => setMobileSection(id)} className={`flex-1 py-1.5 rounded text-[11px] cursor-pointer transition ${mobileSection === id ? "bg-[var(--tv-accent)] text-white font-medium" : "text-[var(--tv-text-muted)]"}`}>{lbl}</button>
        ))}
      </div>

      <div className={`${mobileSection === "rules" ? "flex flex-1" : "hidden"} lg:flex lg:flex-none lg:w-72 shrink-0 border border-[var(--tv-border)] rounded bg-[var(--tv-panel)] flex-col overflow-hidden`}>
        <div className="px-2.5 py-1.5 border-b border-[var(--tv-border)] flex items-center justify-between">
          <span className="font-semibold text-[11px] flex items-center gap-1"><Bell className="w-3.5 h-3.5 text-[var(--tv-accent)]" />Règles de surveillance ({alerts.length})</span>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1.5">
          {!alerts.length ? <div className="p-3 text-center text-[11px] text-[var(--tv-text-muted)]">Aucune règle d'alerte — ajouter via le formulaire central</div> : alerts.map((al) => {
            const condLabel = CONDITION_OPTIONS.find((o) => o.kind === al.condition.kind)?.label ?? al.condition.kind;
            return (
              <div key={al.id} className="p-2 rounded border border-[var(--tv-border)]/70 bg-[var(--tv-bg)] space-y-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-[var(--tv-text)]">{al.symbol} · {al.interval}</span>
                    <span className={`px-1 rounded text-[10px] ${al.status === "active" ? "bg-[#26a69a]/20 text-[#26a69a]" : al.status === "triggered" ? "bg-[#f59e0b]/20 text-[#f59e0b]" : "bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)]"}`}>
                      {al.status === "active" ? "Surveillance" : al.status === "triggered" ? "Déclenchée" : "En pause"}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button onClick={() => void evaluateAlertNow(al.id).then((r) => setFeedback(r.triggered ? `Déclenché immédiatement : ${r.detail}` : `Résultat de l'évaluation : ${r.detail}`))} className="p-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-accent)] cursor-pointer" title="Évaluation immédiate unique"><Zap className="w-3 h-3" /></button>
                    <button onClick={() => void updateAlert(al.id, { status: al.status === "active" ? "paused" : "active" })} className="p-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] cursor-pointer" title={al.status === "active" ? "Pause" : "Reprendre la surveillance"}>{al.status === "active" ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}</button>
                    <button onClick={() => void deleteAlert(al.id)} className="p-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] hover:text-[#ef5350] cursor-pointer" title="Supprimer la règle"><Trash2 className="w-3 h-3" /></button>
                  </div>
                </div>
                <div className="text-[11px] text-[var(--tv-text-muted)]">
                  {condLabel}{!al.condition.kind.startsWith("drawing_") && !al.condition.kind.startsWith("ma_") && !al.condition.kind.startsWith("macd_") ? ` (${al.condition.value})` : ""}{al.condition.note ? ` · ${al.condition.note}` : ""}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className={`${mobileSection === "create" ? "flex" : "hidden"} lg:flex flex-1 min-w-0 min-h-0 border border-[var(--tv-border)] rounded bg-[var(--tv-panel)] p-2.5 flex-col justify-between overflow-y-auto gap-2`}>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[11px]">Nouvelle règle d'alerte 24/7</span>
            {feedback && <span className="text-[11px] text-[var(--tv-accent)]">{feedback}</span>}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
            <label className="space-y-0.5"><span className="text-[var(--tv-text-muted)]">Actif</span><input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none" /></label>
            <label className="space-y-0.5"><span className="text-[var(--tv-text-muted)]">Période des bougies</span>
              <select value={interval} onChange={(e) => setIntervalVal(e.target.value as Interval)} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none">
                {["1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((iv) => <option key={iv} value={iv}>{iv}</option>)}
              </select>
            </label>
            <label className="space-y-0.5 col-span-2"><span className="text-[var(--tv-text-muted)]">Type de condition de déclenchement</span>
              <select value={kind} onChange={(e) => setKind(e.target.value as AlertConditionKind)} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none">
                {CONDITION_OPTIONS.map((op) => <option key={op.kind} value={op.kind}>{op.label}</option>)}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
            {kind.startsWith("drawing_") ? (
              <label className="space-y-0.5 col-span-2"><span className="text-[var(--tv-text-muted)]">Associer les objets de dessin du graphique actuel</span>
                <select value={drawingId} onChange={(e) => setDrawingId(e.target.value)} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none">
                  <option value="">-- Sélectionner une ligne horizontale / de tendance --</option>
                  {lineDrawings.map((d) => <option key={d.id} value={d.id}>{DRAWING_TOOL_LABELS[d.tool_type]} ({d.points[0]?.price?.toFixed(2) ?? "--"})</option>)}
                </select>
              </label>
            ) : kind.startsWith("ma_") || kind.startsWith("macd_") ? (
              <>
                <label className="space-y-0.5"><span className="text-[var(--tv-text-muted)]">Période ligne rapide</span><input type="number" value={fast} onChange={(e) => setFast(e.target.value)} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none" /></label>
                <label className="space-y-0.5"><span className="text-[var(--tv-text-muted)]">Période ligne lente</span><input type="number" value={slow} onChange={(e) => setSlow(e.target.value)} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none" /></label>
              </>
            ) : (
              <label className="space-y-0.5">
                <span className="text-[var(--tv-text-muted)]">{kind.startsWith("rsi_") ? "Seuil RSI" : kind.startsWith("pct_") ? "Variation %" : "Prix cible"}</span>
                <input type="number" step="any" value={value} onChange={(e) => setValue(e.target.value)} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none" />
              </label>
            )}
            {kind.startsWith("rsi_") && <label className="space-y-0.5"><span className="text-[var(--tv-text-muted)]">Période RSI</span><input type="number" value={period} onChange={(e) => setPeriod(e.target.value)} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none" /></label>}
            <label className="space-y-0.5"><span className="text-[var(--tv-text-muted)]">Intervalle de refroidissement (s)</span><input type="number" value={cooldownSec} onChange={(e) => setCooldownSec(e.target.value)} className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono outline-none" /></label>
            <label className="space-y-0.5"><span className="text-[var(--tv-text-muted)]">Remarque</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex. : cassure de la résistance au-dessus du haut précédent" className="w-full px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none" /></label>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] pt-1">
            {([["Notification toast", popup, setPopup], ["Alerte sonore", sound, setSound], ["Carte robot Feishu", feishu, setFeishu], ["Aujourd'hui 1J", once, setOnce]] as const).map(([lbl, chk, setFn]) => (
              <label key={lbl} className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={chk} onChange={(e) => setFn(e.target.checked)} className="accent-[var(--tv-accent)]" />{lbl}</label>
            ))}
          </div>
          {feishu && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 text-[11px]">
              <input value={feishuUrl} onChange={(e) => setFeishuUrl(e.target.value)} placeholder="URL Webhook Feishu (laisser vide pour utiliser FEISHU_WEBHOOK_URL serveur)" className="px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none" />
              <input type="password" value={feishuSecret} onChange={(e) => setFeishuSecret(e.target.value)} placeholder="Secret de signature (laisser vide pour utiliser FEISHU_WEBHOOK_SECRET serveur)" className="px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] outline-none" />
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2">
          <button onClick={() => void handleTestFeishu()} className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] cursor-pointer"><Send className="w-3.5 h-3.5" /><span>Tester la carte Feishu</span></button>
          <button onClick={() => void handleCreate()} className="flex items-center gap-1 px-3 py-1.5 rounded bg-[var(--tv-accent)] text-white font-medium hover:opacity-90 cursor-pointer"><Plus className="w-3.5 h-3.5" /><span>Créer une règle d'alerte</span></button>
        </div>
      </div>

      <div className={`${mobileSection === "logs" ? "flex flex-1" : "hidden"} lg:flex lg:flex-none lg:w-64 shrink-0 border border-[var(--tv-border)] rounded bg-[var(--tv-panel)] flex-col overflow-hidden`}>
        <div className="px-2.5 py-1.5 border-b border-[var(--tv-border)] font-semibold text-[11px]">Journal des déclenchements ({alertLogs.length})</div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1.5">
          {!alertLogs.length ? <div className="p-3 text-center text-[11px] text-[var(--tv-text-muted)]">Aucune alerte déclenchée pour le moment</div> : alertLogs.map((lg) => (
            <div key={lg.id} className="p-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)]/60 space-y-0.5">
              <div className="flex items-center justify-between text-[10px]"><span className="font-semibold text-[var(--tv-accent)]">{lg.symbol}</span><span className="font-mono text-[var(--tv-text-muted)]">{formatUnixTime(lg.triggered_at, timezone, true)}</span></div>
              <div className="text-[11px] text-[var(--tv-text)] leading-snug">{lg.message}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
