import {
  Activity, AlignEndHorizontal, AreaChart, ArrowUpDown, BarChart3, Bell, Bookmark, Bot, Calendar, Camera,
  CandlestickChart, ChevronDown, CirclePlus, FileCode2, GitCommitHorizontal, Grid3x3, Layers, LayoutGrid,
  Map as MapIcon, Maximize, Minimize, Moon, Redo2, RefreshCw, Rewind, Save, Search, Settings, SlidersHorizontal,
  Star, Sun, Trash2, TrendingUp, Undo2, X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useActivePane, useAppStore } from "../store/useAppStore";
import type { ChartStyle, Interval, SplitMode, TimezoneMode } from "../types/market";
import { formatPrice } from "../utils/time";

export const ALL_INTERVALS: Array<{ value: Interval; label: string; group: string }> = [
  { value: "1m", label: "1 min", group: "Minutes" }, { value: "2m", label: "2 min", group: "Minutes" },
  { value: "3m", label: "3 min", group: "Minutes" }, { value: "5m", label: "5 min", group: "Minutes" },
  { value: "10m", label: "10 min", group: "Minutes" }, { value: "15m", label: "15 min", group: "Minutes" },
  { value: "30m", label: "30 min", group: "Minutes" }, { value: "1h", label: "1 h", group: "Heures" },
  { value: "2h", label: "2 h", group: "Heures" }, { value: "4h", label: "4 h", group: "Heures" },
  { value: "6h", label: "6 h", group: "Heures" }, { value: "12h", label: "12 h", group: "Heures" },
  { value: "1d", label: "Daily", group: "Jour/semaine/mois" }, { value: "1wk", label: "Hebdomadaire", group: "Jour/semaine/mois" },
  { value: "1mo", label: "Mensuel", group: "Jour/semaine/mois" },
];
const CHART_STYLE_GROUPS: Array<Array<{ value: ChartStyle; label: string; badge?: string }>> = [
  [
    { value: "bars", label: "Barres OHLC" },
    { value: "candles", label: "Bougies japonaises" },
    { value: "hollow", label: "Bougies creuses" },
    { value: "volume_candles", label: "Bougies de volume" },
  ],
  [
    { value: "line", label: "Ligne" },
    { value: "line_markers", label: "Ligne avec marqueurs" },
    { value: "step_line", label: "Ligne en escalier" },
  ],
  [
    { value: "area", label: "Aire" },
    { value: "hlc_area", label: "Zone HLC" },
    { value: "baseline", label: "Ligne de base" },
  ],
  [
    { value: "columns", label: "Colonnes" },
    { value: "high_low", label: "Haut-bas" },
  ],
  [
    { value: "volume_footprint", label: "Empreinte de volume (Footprint)" },
    { value: "tpo", label: "TPO (temps-prix)" },
    { value: "session_vp", label: "Taille de l'échantillon de trades" },
  ],
  [
    { value: "heikin_ashi", label: "Heikin Ashi" },
    { value: "renko", label: "Renko" },
    { value: "line_break", label: "Line Break" },
    { value: "kagi", label: "Kagi" },
    { value: "point_figure", label: "Point & Figure" },
    { value: "range_bars", label: "Range Bars" },
  ],
];
const CHART_STYLES = CHART_STYLE_GROUPS.flat();

function StyleIcon({ style }: { style: ChartStyle }) {
  if (style === "area" || style === "hlc_area") return <AreaChart className="w-3.5 h-3.5 shrink-0" />;
  if (style === "line" || style === "step_line") return <TrendingUp className="w-3.5 h-3.5 shrink-0" />;
  if (style === "line_markers") return <GitCommitHorizontal className="w-3.5 h-3.5 shrink-0" />;
  if (style === "baseline" || style === "kagi") return <Activity className="w-3.5 h-3.5 shrink-0" />;
  if (style === "columns" || style === "high_low" || style === "bars") return <BarChart3 className="w-3.5 h-3.5 shrink-0" />;
  if (style === "volume_footprint" || style === "tpo" || style === "session_vp") return <AlignEndHorizontal className="w-3.5 h-3.5 shrink-0" />;
  if (style === "point_figure" || style === "renko") return <Grid3x3 className="w-3.5 h-3.5 shrink-0" />;
  return <CandlestickChart className="w-3.5 h-3.5 shrink-0" />;
}
const SPLIT_PRESETS: Array<{ mode: SplitMode; label: string }> = [
  { mode: "1", label: "Panneau unique" }, { mode: "2h", label: "2 graphiques côte à côte" }, { mode: "2v", label: "2 graphiques empilés" },
  { mode: "3", label: "1 à gauche, 2 à droite" }, { mode: "4", label: "4 panneaux" }, { mode: "6", label: "6 panneaux" }, { mode: "8", label: "8 panneaux" },
];
const SYNC_ITEMS = [["symbol", "Actifs à synchroniser"], ["interval", "Période de synchronisation"], ["crosshair", "Synchroniser la croix"], ["timeRange", "Plage de synchronisation"]] as const;

export function TopToolbar() {
  const pane = useActivePane();
  const activeQuote = useAppStore((s) => s.quotes[pane.symbol]);
  const {
    splitMode, syncOptions, layoutId, layoutName, savedLayouts, layoutToast, showSessionHighlight, timezone,
    theme, colorScheme, showEventMarkers, replay, alerts, drawingUndoStack, drawingRedoStack, favoriteIntervals,
    compareSymbols, indicatorTemplates, bottomDrawerOpen, bottomTab, marketOverviewOpen, heatmapFullscreen, quantFullscreen, quantRunningCount,
    setInterval, setMarketOverviewOpen, setHeatmapFullscreen, setQuantFullscreen, toggleFavoriteInterval, setSessionMode, toggleSessionHighlight,
    toggleEventMarkers, startReplaySelection, exitReplay, openAlertCreator, undoDrawing, redoDrawing,
    setChartStyle, setTimezone, toggleTheme, toggleColorScheme, setSearchModalOpen, setIndicatorModalOpen,
    setPineImportModalOpen, setChartSettingsModalOpen, setCompareModalOpen, setBottomDrawer, loadPaneData,
    setSplitMode, setSyncOption, saveCurrentLayout, applyLayoutById, deleteLayoutById,
    saveIndicatorTemplate, applyIndicatorTemplate, deleteIndicatorTemplate, requestChartScreenshot,
  } = useAppStore(
    useShallow((s) => ({
      splitMode: s.splitMode, syncOptions: s.syncOptions, layoutId: s.layoutId, layoutName: s.layoutName,
      savedLayouts: s.savedLayouts, layoutToast: s.layoutToast, showSessionHighlight: s.showSessionHighlight,
      timezone: s.timezone, theme: s.theme, colorScheme: s.colorScheme, showEventMarkers: s.showEventMarkers,
      replay: s.replay, alerts: s.alerts, drawingUndoStack: s.drawingUndoStack, drawingRedoStack: s.drawingRedoStack,
      favoriteIntervals: s.favoriteIntervals, compareSymbols: s.compareSymbols, indicatorTemplates: s.indicatorTemplates,
      bottomDrawerOpen: s.bottomDrawerOpen, bottomTab: s.bottomTab, marketOverviewOpen: s.marketOverviewOpen, heatmapFullscreen: s.heatmapFullscreen,
      quantFullscreen: s.quantFullscreen, quantRunningCount: s.quantRunningCount,
      setInterval: s.setInterval, setMarketOverviewOpen: s.setMarketOverviewOpen, setHeatmapFullscreen: s.setHeatmapFullscreen, setQuantFullscreen: s.setQuantFullscreen, toggleFavoriteInterval: s.toggleFavoriteInterval,
      setSessionMode: s.setSessionMode, toggleSessionHighlight: s.toggleSessionHighlight, toggleEventMarkers: s.toggleEventMarkers,
      startReplaySelection: s.startReplaySelection, exitReplay: s.exitReplay, openAlertCreator: s.openAlertCreator,
      undoDrawing: s.undoDrawing, redoDrawing: s.redoDrawing, setChartStyle: s.setChartStyle, setTimezone: s.setTimezone,
      toggleTheme: s.toggleTheme, toggleColorScheme: s.toggleColorScheme, setSearchModalOpen: s.setSearchModalOpen,
      setIndicatorModalOpen: s.setIndicatorModalOpen, setPineImportModalOpen: s.setPineImportModalOpen,
      setChartSettingsModalOpen: s.setChartSettingsModalOpen, setCompareModalOpen: s.setCompareModalOpen,
      setBottomDrawer: s.setBottomDrawer, loadPaneData: s.loadPaneData, setSplitMode: s.setSplitMode,
      setSyncOption: s.setSyncOption, saveCurrentLayout: s.saveCurrentLayout, applyLayoutById: s.applyLayoutById,
      deleteLayoutById: s.deleteLayoutById, saveIndicatorTemplate: s.saveIndicatorTemplate,
      applyIndicatorTemplate: s.applyIndicatorTemplate, deleteIndicatorTemplate: s.deleteIndicatorTemplate,
      requestChartScreenshot: s.requestChartScreenshot,
    }))
  );

  const [openMenu, setOpenMenu] = useState<null | "interval" | "chartStyle" | "template" | "split" | "layout" | "camera">(null);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
  const [newLayoutName, setNewLayoutName] = useState("");
  const [newTemplateName, setNewTemplateName] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = async () => {
    try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); else await document.exitFullscreen(); }
    catch { /* ignore */ }
  };

  const { symbol, interval, sessionMode, chartStyle, barsLoading, marketType, bars } = pane;
  const displayPrice = activeQuote?.price ?? bars[bars.length - 1]?.close ?? null;
  const pct = activeQuote?.change_percent ?? null;
  const isUp = (pct ?? 0) >= 0;
  const activeAlertsCount = alerts.filter((a) => a.status === "active").length;
  const upCls = colorScheme === "intl" ? "text-[#26a69a]" : "text-[#ef5350]";
  const downCls = colorScheme === "intl" ? "text-[#ef5350]" : "text-[#26a69a]";
  const isPaperOpen = bottomDrawerOpen && bottomTab === "paper";
  const visibleIntervals = ALL_INTERVALS.filter((i) => favoriteIntervals.includes(i.value) || i.value === interval);

  const toggleReplay = () => (replay.active || replay.selectingCutPoint ? exitReplay() : startReplaySelection());

  const renderSplitSync = (mobile = false) => (
    <div className={mobile ? "space-y-2 border-t border-[var(--tv-border)] pt-3" : "space-y-3"}>
      <div>
        <div className="text-[11px] font-semibold text-[var(--tv-text-muted)] mb-1.5">{mobile ? "Multi-graphiques et synchronisation" : "Disposition multi-panneaux"}</div>
        <div className={`grid grid-cols-4 ${mobile ? "gap-1.5" : "gap-1"}`}>
          {SPLIT_PRESETS.map((p) => (
            <button key={p.mode} onClick={() => setSplitMode(p.mode)} className={`${mobile ? "py-2" : "py-1.5"} rounded text-[11px] border cursor-pointer ${splitMode === p.mode ? "bg-[var(--tv-accent)] text-white border-[var(--tv-accent)]" : "border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)]"}`}>{p.label}</button>
          ))}
        </div>
      </div>
      <div className={mobile ? "grid grid-cols-2 gap-1.5 pt-1" : "border-t border-[var(--tv-border)] pt-2 space-y-1.5"}>
        {!mobile && <div className="text-[11px] font-semibold text-[var(--tv-text-muted)]">Synchronisation multi-graphiques</div>}
        {SYNC_ITEMS.map(([k, label]) => (
          <label key={k} className={`flex items-center justify-between cursor-pointer ${mobile ? "px-2.5 py-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)]" : "py-0.5"}`}>
            <span>{label}</span>
            <input type="checkbox" checked={syncOptions[k]} onChange={(e) => setSyncOption(k, e.target.checked)} className="accent-[var(--tv-accent)]" />
          </label>
        ))}
      </div>
    </div>
  );

  const renderLayoutMgr = (mobile = false) => (
    <div className={mobile ? "space-y-2 border-t border-[var(--tv-border)] pt-3" : "space-y-2.5"}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-[var(--tv-text-muted)]">{mobile ? `Disposition de l'espace de travail (actuel : ${layoutName})` : "Disposition de l'espace de travail"}</span>
        <button onClick={() => { void saveCurrentLayout(); if (!mobile) setOpenMenu(null); }} className="flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tv-accent)] text-white text-[11px] cursor-pointer"><Save className="w-3 h-3" /> Enregistrer l'actuel</button>
      </div>
      <div className="flex gap-1">
        <input value={newLayoutName} onChange={(e) => setNewLayoutName(e.target.value)} placeholder="Nom de la nouvelle disposition..." className="flex-1 px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs outline-none focus:border-[var(--tv-accent)]" />
        <button onClick={() => { const c = newLayoutName.trim(); if (!c) return; setNewLayoutName(""); void saveCurrentLayout(`layout-${Date.now()}`, c); }} className="px-2 py-1 rounded border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] cursor-pointer">Enregistrer sous</button>
      </div>
      <div className={mobile ? "space-y-1" : "max-h-40 overflow-y-auto space-y-1 border-t border-[var(--tv-border)] pt-2"}>
        {savedLayouts.map((ly) => (
          <div key={ly.id} className={`flex items-center justify-between px-2 py-1 rounded ${ly.id === layoutId ? "bg-[#2962ff24] text-[var(--tv-accent)]" : "hover:bg-[var(--tv-panel-hover)]"}`}>
            <button onClick={() => { setOpenMenu(null); setMobileSettingsOpen(false); void applyLayoutById(ly.id); }} className="flex-1 text-left truncate cursor-pointer">{ly.name} ({ly.config.splitMode})</button>
            {ly.id !== "default" && <button onClick={() => void deleteLayoutById(ly.id)} aria-label="Supprimer la disposition" className="p-0.5 text-[var(--tv-text-muted)] hover:text-[#ef5350] cursor-pointer" title="Supprimer la disposition"><Trash2 className="w-3 h-3" /></button>}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <>
      {openMenu && <div className="fixed inset-0 z-40" onClick={() => setOpenMenu(null)} />}

      <header className="hidden lg:flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--tv-border)] bg-[var(--tv-panel)] px-2 text-xs select-none relative z-40">
        <div className="flex items-center gap-0.5 min-w-0">
          <button onClick={() => setSearchModalOpen(true)} className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[var(--tv-panel-hover)] font-semibold text-sm text-[var(--tv-text)] cursor-pointer shrink-0" title="Changer d'instrument de trading (raccourci / ou ⌘K)">
            <Search className="w-3.5 h-3.5 text-[var(--tv-accent)]" /><span>{symbol}</span>
          </button>
          <button onClick={() => setCompareModalOpen(true)} className={`relative p-1 rounded hover:bg-[var(--tv-panel-hover)] cursor-pointer shrink-0 ${compareSymbols.length > 0 ? "text-[var(--tv-accent)]" : "text-[var(--tv-text-muted)]"}`} title="Comparer ou superposer un actif (+)" aria-label="Comparer ou superposer un actif">
            <CirclePlus className="w-4 h-4" />
            {compareSymbols.length > 0 && <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-[var(--tv-accent)] text-white text-[9px] flex items-center justify-center">{compareSymbols.length}</span>}
          </button>
          <div className="h-4 w-px bg-[var(--tv-border)] mx-0.5 shrink-0" />

          <div className="relative flex items-center gap-0.5 shrink-0">
            {visibleIntervals.map((it) => (
              <button key={it.value} onClick={() => setInterval(it.value)} className={`px-1.5 py-1 rounded cursor-pointer transition whitespace-nowrap ${interval === it.value ? "bg-[var(--tv-accent)] text-white font-medium" : "text-[var(--tv-text-muted)] hover:bg-[var(--tv-panel-hover)] hover:text-[var(--tv-text)]"}`}>{it.label}</button>
            ))}
            <button onClick={() => setOpenMenu(openMenu === "interval" ? null : "interval")} className="p-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title="Déplier toutes les sous-périodes et favoris personnalisés" aria-label="Déplier toutes les sous-périodes"><ChevronDown className="w-3.5 h-3.5" /></button>
            {openMenu === "interval" && (
              <div className="absolute left-0 top-9 w-64 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl p-2 z-50 space-y-2">
                {(["Minutes", "Heures", "Jour/semaine/mois"] as const).map((grp) => (
                  <div key={grp} className="space-y-1">
                    <div className="px-1 text-[10px] font-semibold text-[var(--tv-text-muted)]">{grp}</div>
                    <div className="grid grid-cols-3 gap-1">
                      {ALL_INTERVALS.filter((i) => i.group === grp).map((it) => {
                        const isFav = favoriteIntervals.includes(it.value);
                        return (
                          <div key={it.value} className={`flex items-center justify-between px-1.5 py-1 rounded border text-[11px] ${interval === it.value ? "border-[var(--tv-accent)] bg-[#2962ff24] text-[var(--tv-accent)] font-medium" : "border-[var(--tv-border)]/70 bg-[var(--tv-bg)] hover:border-[var(--tv-accent)]"}`}>
                            <button onClick={() => { setInterval(it.value); setOpenMenu(null); }} className="flex-1 text-left cursor-pointer">{it.label}</button>
                            <button onClick={(e) => { e.stopPropagation(); toggleFavoriteInterval(it.value); }} title={isFav ? "Retirer de la barre rapide affichée" : "Ajouter aux favoris de la barre supérieure"} className={`p-0.5 cursor-pointer ${isFav ? "text-[#f59e0b]" : "text-[var(--tv-text-muted)]/40 hover:text-[#f59e0b]"}`}><Star className={`w-2.5 h-2.5 ${isFav ? "fill-current" : ""}`} /></button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="h-4 w-px bg-[var(--tv-border)] mx-0.5 shrink-0" />
          <div className="relative shrink-0">
            <button onClick={() => setOpenMenu(openMenu === "chartStyle" ? null : "chartStyle")} className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] cursor-pointer whitespace-nowrap" title="Choisir un style de graphique (21 styles)" aria-label="Style du graphique">
              <StyleIcon style={chartStyle} />
              <span className="hidden xl:inline text-[11px]">{CHART_STYLES.find((s) => s.value === chartStyle)?.label ?? "Bougies japonaises"}</span>
              <ChevronDown className="w-3 h-3 text-[var(--tv-text-muted)]" />
            </button>
            {openMenu === "chartStyle" && (
              <div className="absolute left-0 top-9 w-56 max-h-[calc(100vh-56px)] overflow-y-auto rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl py-1 z-50">
                {CHART_STYLE_GROUPS.map((grp, gIdx) => (
                  <div key={gIdx} className={gIdx > 0 ? "mt-0.5 pt-0.5 border-t border-[var(--tv-border)]/70" : ""}>
                    {grp.map((st) => (
                      <button
                        key={st.value}
                        onClick={() => { setChartStyle(st.value); setOpenMenu(null); }}
                        className={`w-full flex items-center gap-2.5 px-3 py-1 text-xs text-left cursor-pointer transition ${chartStyle === st.value ? "bg-[#2962ff26] text-[var(--tv-accent)] font-semibold" : "text-[var(--tv-text)] hover:bg-[var(--tv-panel-hover)]"}`}
                      >
                        <StyleIcon style={st.value} />
                        <span className="truncate">{st.label}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
          <button onClick={() => setIndicatorModalOpen(true)} className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] cursor-pointer shrink-0 whitespace-nowrap"><Activity className="w-3.5 h-3.5 text-[var(--tv-accent)]" /><span>Indicateur</span></button>
          <div className="relative shrink-0">
            <button onClick={() => setOpenMenu(openMenu === "template" ? null : "template")} className="flex items-center gap-0.5 px-1.5 py-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title="Modèle de combinaison d'indicateurs" aria-label="Modèle d'indicateur"><Layers className="w-3.5 h-3.5" /><ChevronDown className="w-3 h-3" /></button>
            {openMenu === "template" && (
              <div className="absolute left-0 top-9 w-64 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl p-2.5 z-50 space-y-2">
                <div className="text-[11px] font-semibold text-[var(--tv-text-muted)]">Enregistrer la combinaison d'indicateurs actuelle comme modèle</div>
                <div className="flex gap-1">
                  <input
                    value={newTemplateName}
                    onChange={(e) => setNewTemplateName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      const c = newTemplateName.trim();
                      if (!c) return;
                      setNewTemplateName("");
                      void saveIndicatorTemplate(c);
                    }}
                    placeholder="Saisir le nom du modèle..."
                    className="flex-1 px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs outline-none focus:border-[var(--tv-accent)]"
                  />
                  <button onClick={() => { const c = newTemplateName.trim(); if (!c) return; setNewTemplateName(""); void saveIndicatorTemplate(c); }} className="px-2 py-1 rounded bg-[var(--tv-accent)] text-white text-[11px] cursor-pointer">Enregistrer</button>
                </div>
                <div className="border-t border-[var(--tv-border)] pt-1.5 space-y-1 max-h-48 overflow-y-auto">
                  {indicatorTemplates.length === 0 ? (
                    <div className="px-2 py-2 text-center text-[11px] text-[var(--tv-text-muted)]">Aucun modèle d'indicateurs enregistré</div>
                  ) : (
                    indicatorTemplates.map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-1 px-2 py-1 rounded hover:bg-[var(--tv-panel-hover)]">
                        <button onClick={() => { applyIndicatorTemplate(t.id); setOpenMenu(null); }} className="flex-1 text-left truncate cursor-pointer text-[var(--tv-text)]">{t.name}</button>
                        <button onClick={(e) => { e.stopPropagation(); void deleteIndicatorTemplate(t.id); }} aria-label={`Supprimer le modèle ${t.name}`} className="p-0.5 shrink-0 text-[var(--tv-text-muted)] hover:text-[#ef5350] cursor-pointer" title="Supprimer le modèle"><Trash2 className="w-3 h-3" /></button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <button onClick={() => setPineImportModalOpen(true)} className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] cursor-pointer shrink-0 whitespace-nowrap" title="Recharger depuis la watchlist tous les actifs nécessitant un enregistrement temps réel en arrière-plan (actions/ETF/matières premières/FX/crypto)."><FileCode2 className="w-3.5 h-3.5 text-[#26a69a]" /><span>Pine</span></button>
          <button onClick={toggleReplay} className={`flex items-center gap-1 px-1.5 py-1 rounded cursor-pointer shrink-0 whitespace-nowrap transition ${replay.active || replay.selectingCutPoint ? "bg-[var(--tv-accent)] text-white font-medium" : "hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)]"}`} title="Bar Replay — relecture des bougies et simulation de trading"><Rewind className="w-3.5 h-3.5" /><span>Relecture</span></button>
          <button onClick={toggleEventMarkers} className={`flex items-center gap-1 px-1.5 py-1 rounded border cursor-pointer shrink-0 whitespace-nowrap transition ${showEventMarkers ? "border-[var(--tv-accent)] text-[var(--tv-accent)] bg-[#2962ff1a]" : "border-[var(--tv-border)] text-[var(--tv-text-muted)]"}`} title="Afficher les badges d'événements Résultats (E) / Dividende (D) / Split (S) en bas du graphique"><Calendar className="w-3.5 h-3.5" /><span>Événements</span></button>
          <button onClick={() => openAlertCreator()} className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] cursor-pointer shrink-0 whitespace-nowrap" title="Créer ou gérer des alertes de marché 24/7">
            <Bell className="w-3.5 h-3.5 text-[#f59e0b]" /><span>Alerte</span>
            {activeAlertsCount > 0 && <span className="px-1 rounded-full bg-[#f59e0b]/25 text-[#f59e0b] text-[10px] font-mono">{activeAlertsCount}</span>}
          </button>
          <div className="h-4 w-px bg-[var(--tv-border)] mx-0.5 shrink-0" />
          <button onClick={() => void undoDrawing()} disabled={!drawingUndoStack.length} className="p-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed shrink-0" title="Annuler le tracé (⌘Z / Ctrl+Z)" aria-label="Annuler le tracé"><Undo2 className="w-3.5 h-3.5" /></button>
          <button onClick={() => void redoDrawing()} disabled={!drawingRedoStack.length} className="p-1 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed shrink-0" title="Rétablir le tracé (⇧⌘Z / Ctrl+Y)" aria-label="Rétablir le tracé"><Redo2 className="w-3.5 h-3.5" /></button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {layoutToast && (
            <div className="pointer-events-none fixed bottom-10 right-6 z-50 px-3 py-1.5 rounded-lg border border-[#26a69a]/40 bg-[var(--tv-panel)]/95 backdrop-blur text-[#26a69a] text-xs shadow-xl">
              {layoutToast}
            </div>
          )}
          <div className="relative">
            <button onClick={() => setOpenMenu(openMenu === "split" ? null : "split")} className={`flex items-center gap-1 px-1.5 py-1 rounded border cursor-pointer transition ${splitMode !== "1" ? "border-[var(--tv-accent)] text-[var(--tv-accent)] bg-[#2962ff1a]" : "border-[var(--tv-border)] text-[var(--tv-text)] hover:bg-[var(--tv-panel-hover)]"}`} title="Paramètres multi-graphiques et synchronisation">
              <LayoutGrid className="w-3.5 h-3.5" /><span className="hidden 2xl:inline">{SPLIT_PRESETS.find((p) => p.mode === splitMode)?.label}</span>
            </button>
            {openMenu === "split" && <div className="absolute right-0 top-9 w-64 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl p-3 z-50">{renderSplitSync(false)}</div>}
          </div>
          <div className="relative">
            <button onClick={() => setOpenMenu(openMenu === "layout" ? null : "layout")} className="flex items-center gap-1 px-1.5 py-1 rounded border border-[var(--tv-border)] text-[var(--tv-text)] hover:bg-[var(--tv-panel-hover)] cursor-pointer" title={`Layout actuel : ${layoutName}`}>
              <Bookmark className="w-3.5 h-3.5 text-[var(--tv-accent)]" /><span className="max-w-[70px] truncate hidden 2xl:inline">{layoutName}</span>
            </button>
            {openMenu === "layout" && <div className="absolute right-0 top-9 w-64 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl p-3 z-50">{renderLayoutMgr(false)}</div>}
          </div>
          {marketType === "us_equity" && (
            <div className="flex items-center bg-[var(--tv-bg)] rounded p-0.5 border border-[var(--tv-border)]">
              {(["eth", "rth"] as const).map((m) => (
                <button key={m} onClick={() => setSessionMode(m)} title={m === "eth" ? "Actions US 23×5 — toutes séances nocturne/pré/post" : "Seuls les ordres limites en attente peuvent être annulés"} className={`px-1.5 py-0.5 rounded cursor-pointer transition ${sessionMode === m ? "bg-[var(--tv-accent)] text-white" : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"}`}>{m.toUpperCase()}</button>
              ))}
            </div>
          )}
          <button onClick={() => setChartSettingsModalOpen(true)} className="p-1.5 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title="Paramètres avancés du graphique (log/pourcentage/échelle inversée, compte à rebours, couleurs)" aria-label="Paramètres du graphique"><Settings className="w-3.5 h-3.5" /></button>
          <button onClick={() => void toggleFullscreen()} className="p-1.5 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title={isFullscreen ? "Quitter le plein écran" : "Observation en plein écran"} aria-label="Observation en plein écran">{isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}</button>
          <div className="relative">
            <button onClick={() => setOpenMenu(openMenu === "camera" ? null : "camera")} className="p-1.5 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title="Capture instantané haute définition" aria-label="Capture du graphique"><Camera className="w-3.5 h-3.5" /></button>
            {openMenu === "camera" && (
              <div className="absolute right-0 top-9 w-40 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl py-1 z-50 text-xs">
                <button onClick={() => { requestChartScreenshot("download"); setOpenMenu(null); }} className="w-full text-left px-3 py-1.5 hover:bg-[var(--tv-panel-hover)] cursor-pointer">Télécharger la capture PNG</button>
                <button onClick={() => { requestChartScreenshot("copy"); setOpenMenu(null); }} className="w-full text-left px-3 py-1.5 hover:bg-[var(--tv-panel-hover)] cursor-pointer">Copier dans le presse-papiers</button>
              </div>
            )}
          </div>
          <button onClick={() => setMarketOverviewOpen(!marketOverviewOpen)} className={`flex items-center gap-1 px-1.5 py-1 rounded border cursor-pointer transition whitespace-nowrap ${marketOverviewOpen ? "bg-[#0ea5e9] text-white border-[#0ea5e9] font-medium" : "border-[var(--tv-border)] text-[#38bdf8] hover:border-[#38bdf8]"}`} title="Déplier ou replier le tableau de bord des quatre indices US et de la largeur du marché" aria-label="Marché actions US"><BarChart3 className="w-3.5 h-3.5" /><span>Marché</span></button>
          <button onClick={() => setHeatmapFullscreen(!heatmapFullscreen)} className={`p-1.5 rounded cursor-pointer transition ${heatmapFullscreen ? "bg-[var(--tv-accent)] text-white" : "hover:bg-[var(--tv-panel-hover)] text-[#26a69a]"}`} title="Heatmap marché plein écran (Market Heatmap)" aria-label="Heatmap marché"><MapIcon className="w-3.5 h-3.5" /></button>
          <button onClick={() => setQuantFullscreen(!quantFullscreen)} className={`flex items-center gap-1 px-1.5 py-1 rounded border cursor-pointer transition whitespace-nowrap ${quantFullscreen ? "bg-[var(--tv-accent)] text-white border-[var(--tv-accent)] font-medium" : "border-[#26a69a]/50 text-[#26a69a] hover:bg-[#26a69a]/12"}`} title="Ouvrir la console quant entièrement automatique OKX"><Bot className="w-3.5 h-3.5" /><span>Quant<span className="hidden 2xl:inline">Console</span></span>{quantRunningCount > 0 && <span className="px-1 rounded-full bg-[#26a69a] text-white text-[10px] font-mono">{quantRunningCount}</span>}</button>
          <button onClick={() => setBottomDrawer(!isPaperOpen, "paper")} className={`flex items-center gap-1 px-1.5 py-1 rounded border cursor-pointer transition whitespace-nowrap ${isPaperOpen ? "bg-[var(--tv-accent)] text-white border-[var(--tv-accent)] font-medium" : "border-[var(--tv-border)] text-[var(--tv-text)] hover:border-[var(--tv-accent)]"}`} title="Ouvrir le panneau de paper trading temps réel"><TrendingUp className="w-3.5 h-3.5" /><span>Trading</span></button>
          <button onClick={() => void loadPaneData(pane.id, true)} className="p-1.5 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title="Rafraîchir les dernières données du panneau actuel"><RefreshCw className={`w-3.5 h-3.5 ${barsLoading ? "animate-spin text-[var(--tv-accent)]" : ""}`} /></button>
          <button onClick={toggleTheme} className="p-1.5 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title="Thème sombre/clair">{theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}</button>
        </div>
      </header>

      <header className="lg:hidden shrink-0 border-b border-[var(--tv-border)] bg-[var(--tv-panel)] safe-pt select-none">
        <div className="h-11 px-2 flex items-center justify-between gap-1.5">
          <button onClick={() => setSearchModalOpen(true)} className="flex items-center gap-1.5 min-w-0 px-2 py-1 rounded bg-[var(--tv-bg)]/80 border border-[var(--tv-border)] cursor-pointer">
            <Search className="w-3.5 h-3.5 text-[var(--tv-accent)] shrink-0" /><span className="font-bold text-sm text-[var(--tv-text)] truncate">{symbol}</span>
            {displayPrice !== null && <span className="font-mono text-xs text-[var(--tv-text)] shrink-0">{formatPrice(displayPrice)}</span>}
            {pct !== null && <span className={`font-mono text-[11px] shrink-0 ${isUp ? upCls : downCls}`}>{isUp ? "+" : ""}{pct.toFixed(2)}%</span>}
          </button>
          <div className="flex items-center gap-0.5 shrink-0">
            <button onClick={() => setQuantFullscreen(true)} aria-label="Console quant" title="Console quant OKX" className="touch-target relative w-8 h-9 flex items-center justify-center rounded hover:bg-[var(--tv-panel-hover)] text-[#26a69a] cursor-pointer">
              <Bot className="w-4 h-4" />
              {quantRunningCount > 0 && <span className="absolute top-1 right-1 min-w-3.5 h-3.5 px-1 rounded-full bg-[#26a69a] text-white text-[9px] font-bold flex items-center justify-center">{quantRunningCount}</span>}
            </button>
            <button onClick={() => setMarketOverviewOpen(!marketOverviewOpen)} aria-label="Marché actions US" title="Marché actions US" className={`touch-target w-8 h-9 flex items-center justify-center rounded hover:bg-[var(--tv-panel-hover)] cursor-pointer ${marketOverviewOpen ? "text-white bg-[#0ea5e9]" : "text-[#38bdf8]"}`}><BarChart3 className="w-4 h-4" /></button>
            <button onClick={() => { useAppStore.getState().setRightPanelTab("heatmap"); useAppStore.getState().setMobileSheet("market"); }} aria-label="Heatmap marché" title="Heatmap marché" className="touch-target w-8 h-9 flex items-center justify-center rounded hover:bg-[var(--tv-panel-hover)] text-[#26a69a] cursor-pointer"><MapIcon className="w-4 h-4" /></button>
            <button onClick={() => setIndicatorModalOpen(true)} aria-label="Indicateurs techniques" title="Indicateurs techniques" className="touch-target w-9 h-9 flex items-center justify-center rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] cursor-pointer"><Activity className="w-4 h-4 text-[var(--tv-accent)]" /></button>
            <button onClick={() => setPineImportModalOpen(true)} aria-label="Importer un script Pine" title="Importer .pine" className="touch-target w-9 h-9 flex items-center justify-center rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] cursor-pointer"><FileCode2 className="w-4 h-4 text-[#26a69a]" /></button>
            <button onClick={() => openAlertCreator()} aria-label="Centre d'alertes" title="Centre d'alertes" className="touch-target relative w-9 h-9 flex items-center justify-center rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] cursor-pointer">
              <Bell className="w-4 h-4 text-[#f59e0b]" />
              {activeAlertsCount > 0 && <span className="absolute top-1 right-1 min-w-3.5 h-3.5 px-1 rounded-full bg-[#f59e0b] text-black text-[9px] font-bold flex items-center justify-center">{activeAlertsCount}</span>}
            </button>
            <button onClick={() => void loadPaneData(pane.id, true)} aria-label="Rafraîchir les données de marché" title="Rafraîchir les cotations" className="touch-target w-9 h-9 flex items-center justify-center rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] cursor-pointer"><RefreshCw className={`w-4 h-4 ${barsLoading ? "animate-spin text-[var(--tv-accent)]" : ""}`} /></button>
            <button onClick={() => setMobileSettingsOpen(true)} aria-label="Plus de paramètres graphique" title="Plus de paramètres" className="touch-target w-9 h-9 flex items-center justify-center rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)] cursor-pointer"><SlidersHorizontal className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="h-9 px-2 border-t border-[var(--tv-border)]/70 flex items-center gap-1 overflow-x-auto no-scrollbar text-xs">
          {ALL_INTERVALS.map((it) => (
            <button key={it.value} onClick={() => setInterval(it.value)} className={`px-2.5 py-1 rounded shrink-0 cursor-pointer transition ${interval === it.value ? "bg-[var(--tv-accent)] text-white font-medium" : "text-[var(--tv-text-muted)] active:bg-[var(--tv-panel-hover)]"}`}>{it.label}</button>
          ))}
          <div className="h-4 w-px bg-[var(--tv-border)] mx-0.5 shrink-0" />
          <button onClick={toggleReplay} className={`flex items-center gap-1 px-2.5 py-1 rounded shrink-0 cursor-pointer transition ${replay.active || replay.selectingCutPoint ? "bg-[var(--tv-accent)] text-white font-medium" : "text-[var(--tv-text-muted)] border border-[var(--tv-border)]"}`}><Rewind className="w-3 h-3" /><span>Relecture</span></button>
        </div>
      </header>

      {mobileSettingsOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end bg-black/60 backdrop-blur-[1px]" onClick={() => setMobileSettingsOpen(false)}>
          <div className="w-full max-h-[85dvh] rounded-t-2xl border-t border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl flex flex-col overflow-hidden safe-pb" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-[var(--tv-border)] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[var(--tv-text)]">Paramètres du graphique et du terminal</span>
                {layoutToast && <span className="px-2 py-0.5 rounded bg-[#26a69a]/20 text-[#26a69a] text-[11px]">{layoutToast}</span>}
              </div>
              <button onClick={() => setMobileSettingsOpen(false)} aria-label="Fermer les paramètres" className="p-1.5 rounded hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text-muted)] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-1.5">
                <button onClick={() => { setMobileSettingsOpen(false); setCompareModalOpen(true); }} className="flex items-center justify-center gap-1.5 py-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)] cursor-pointer"><CirclePlus className="w-3.5 h-3.5 text-[var(--tv-accent)]" /><span>Comparaison/superposition d'actifs</span></button>
                <button onClick={() => { setMobileSettingsOpen(false); setChartSettingsModalOpen(true); }} className="flex items-center justify-center gap-1.5 py-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)] cursor-pointer"><Settings className="w-3.5 h-3.5 text-[var(--tv-accent)]" /><span>Réglages logarithme/compte à rebours</span></button>
                <button onClick={() => { requestChartScreenshot("download"); setMobileSettingsOpen(false); }} className="flex items-center justify-center gap-1.5 py-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)] cursor-pointer"><Camera className="w-3.5 h-3.5 text-[#26a69a]" /><span>Exporter la capture PNG</span></button>
                <button onClick={() => { setMobileSettingsOpen(false); setBottomDrawer(true, "paper"); }} className="flex items-center justify-center gap-1.5 py-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)] cursor-pointer"><TrendingUp className="w-3.5 h-3.5 text-[#f59e0b]" /><span>Simulation paper trading temps réel</span></button>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--tv-text-muted)]">Style du graphique</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {CHART_STYLES.map((st) => <button key={st.value} onClick={() => setChartStyle(st.value)} className={`py-2 px-2 rounded border text-center cursor-pointer transition ${chartStyle === st.value ? "bg-[var(--tv-accent)] text-white border-[var(--tv-accent)] font-medium" : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)]"}`}>{st.label}</button>)}
                </div>
              </div>
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-[var(--tv-text-muted)]">Superpositions et règles de séance</div>
                {marketType === "us_equity" && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button onClick={() => setSessionMode("eth")} className={`py-2 rounded border cursor-pointer ${sessionMode === "eth" ? "bg-[var(--tv-accent)] text-white border-[var(--tv-accent)]" : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)]"}`}>ETH 23×5 en continu</button>
                    <button onClick={() => setSessionMode("rth")} className={`py-2 rounded border cursor-pointer ${sessionMode === "rth" ? "bg-[var(--tv-accent)] text-white border-[var(--tv-accent)]" : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)]"}`}>RTH — séance normale</button>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  {marketType === "us_equity" && <button onClick={toggleSessionHighlight} className={`py-2 px-2 rounded border cursor-pointer ${showSessionHighlight ? "border-[var(--tv-accent)] text-[var(--tv-accent)] bg-[#2962ff1a]" : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)]"}`}>{showSessionHighlight ? "✓ Coloration des séances activée" : "Coloration du fond par séance"}</button>}
                  <button onClick={toggleEventMarkers} className={`py-2 px-2 rounded border cursor-pointer ${showEventMarkers ? "border-[var(--tv-accent)] text-[var(--tv-accent)] bg-[#2962ff1a]" : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)]"}`}>{showEventMarkers ? "✓ Badges résultats/dividendes activés" : "Badges d'événements E/D/S"}</button>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--tv-text-muted)]">Apparence et fuseau horaire</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button onClick={toggleTheme} className="flex items-center justify-center gap-1.5 py-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)] cursor-pointer">{theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}<span>{theme === "dark" ? "Thème clair" : "Thème sombre"}</span></button>
                  <button onClick={toggleColorScheme} className="flex items-center justify-center gap-1.5 py-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)] cursor-pointer"><ArrowUpDown className="w-3.5 h-3.5" /><span>{colorScheme === "intl" ? "Vert = hausse, rouge = baisse" : "Rouge = hausse, vert = baisse"}</span></button>
                </div>
                <select value={timezone} onChange={(e) => setTimezone(e.target.value as TimezoneMode)} className="w-full px-3 py-2 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-base sm:text-xs text-[var(--tv-text)] outline-none">
                  <option value="America/New_York">Heure de New York (America/New_York)</option>
                  <option value="Asia/Shanghai">Heure de Pékin (UTC+8)</option>
                  <option value="local">Heure locale de l'appareil</option>
                </select>
              </div>
              {renderSplitSync(true)}
              {renderLayoutMgr(true)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
