import {
  Activity, BarChart3, Brush, ChevronRight, Crosshair, Eye, EyeOff, Infinity as InfinityIcon,
  Layers, Lock, Magnet, MessageSquare, PenTool, Ruler, SlidersHorizontal, Star, Target, Trash2,
  TrendingUp, Unlock, Waves, ZoomIn,
} from "lucide-react";
import { useState, type ComponentType } from "react";
import { useShallow } from "zustand/react/shallow";
import { useActivePane, useAppStore } from "../store/useAppStore";
import type { DrawingTool } from "../types/market";

export interface ToolItem { id: DrawingTool; label: string; section?: string; }
export interface ToolGroup { key: string; title: string; icon: ComponentType<{ className?: string }>; items: ToolItem[]; }

export const TOOL_GROUPS: ToolGroup[] = [
  {
    key: "lines", title: "Lignes de tendance et canaux", icon: TrendingUp,
    items: [
      { id: "trend_line", label: "Ligne de tendance" }, { id: "ray", label: "Rayon (extension vers la droite)" },
      { id: "info_line", label: "Spread de crédit" }, { id: "extended_line", label: "Ligne d'extension (bidirectionnelle)" },
      { id: "horizontal_line", label: "Ligne horizontale de support/résistance" }, { id: "horizontal_ray", label: "Rayon horizontal" },
      { id: "vertical_line", label: "Ligne de temps verticale" }, { id: "parallel_channel", label: "Canal parallèle" },
      { id: "pitchfork", label: "Pitchfork" },
    ],
  },
  {
    key: "fib_gann", title: "Fibonacci et Gann", icon: SlidersHorizontal,
    items: [
      { id: "fib_retracement", label: "Retracement de Fibonacci", section: "Fibonacci" }, { id: "fib_extension", label: "Extension de tendance de Fibonacci" },
      { id: "fib_channel", label: "Canal de Fibonacci" }, { id: "fib_time_zone", label: "Time zones de Fibonacci" },
      { id: "fib_speed_fan", label: "Éventail de résistance en vitesse de Fibonacci" }, { id: "fib_trend_time", label: "Time de tendance de Fibonacci" },
      { id: "fib_circles", label: "Cercles de Fibonacci" }, { id: "fib_spiral", label: "Spirale de Fibonacci" },
      { id: "fib_speed_arcs", label: "Arc de résistance en vitesse de Fibonacci" }, { id: "fib_wedge", label: "Coin de Fibonacci" },
      { id: "pitchfan", label: "Alerte de fausse cassure (stop balayé)" }, { id: "gann_box", label: "Boîte de Gann", section: "Gann" },
      { id: "gann_square_fixed", label: "Gann Square fixe" }, { id: "gann_square", label: "Gann Square" }, { id: "gann_fan", label: "Éventail de Gann" },
    ],
  },
  {
    key: "brush_shapes", title: "Pinceau et formes géométriques", icon: Brush,
    items: [
      { id: "brush", label: "Pinceau (dessin libre)" }, { id: "highlighter", label: "Stylo fluo (large translucide)" },
      { id: "rectangle", label: "Zone rectangulaire" }, { id: "ellipse", label: "Circle et ellipse" }, { id: "triangle", label: "Triangle" },
      { id: "path", label: "Chemin polyligne (double-clic pour terminer)" }, { id: "arrow_line", label: "Ligne fléchée" },
      { id: "arrow_up", label: "Marqueur flèche vers le haut" }, { id: "arrow_down", label: "Marqueur flèche vers le bas" },
    ],
  },
  {
    key: "annotations", title: "Annotations texte et prix", icon: MessageSquare,
    items: [{ id: "text_note", label: "Annotation texte" }, { id: "price_label", label: "Ligne de tendance d'énergie accumulant variation de prix et volume" }, { id: "callout", label: "Bulle (Callout)" }],
  },
  {
    key: "patterns", title: "Figures, vagues et cycles", icon: Waves,
    items: [
      { id: "harmonic_xabcd", label: "Formation XABCD", section: "Figures de graphique" },
      { id: "cypher_pattern", label: "Figure Cyphe" },
      { id: "head_shoulders", label: "Figure épaule-tête-épaule" },
      { id: "abcd_pattern", label: "Figure ABCD" },
      { id: "triangle_pattern", label: "Figure triangle" },
      { id: "three_drives", label: "Figure trois moteurs (Triple Drive)" },
      { id: "elliott_wave", label: "Vague impulse d'Elliott (1·2·3·4·5)", section: "Vagues d'Elliott" },
      { id: "elliott_correction", label: "Vague corrective d'Elliott (A·B·C)" },
      { id: "elliott_triangle", label: "Vague triangulaire d'Elliott (A·B·C·D·E)" },
      { id: "elliott_double_combo", label: "Vague composite double d'Elliott (W·X·Y)" },
      { id: "elliott_triple_combo", label: "Vague composite triple d'Elliott (W·X·Y·X·Z)" },
      { id: "cyclic_lines", label: "Ligne de cycle", section: "Cycle" },
      { id: "time_cycles", label: "Cycles de temps" },
      { id: "sine_line", label: "Ligne sinusoïdale" },
    ],
  },
  {
    key: "position_measure", title: "Prévisions, volume et mesures", icon: Target,
    items: [
      { id: "long_position", label: "Position longue", section: "Prévision" },
      { id: "short_position", label: "Position short" },
      { id: "forecast", label: "Édition de code" },
      { id: "bars_pattern", label: "Formation des bougies" },
      { id: "ghost_feed", label: "Bougies simulées" },
      { id: "projection", label: "Éventail" },
      { id: "anchored_vwap", label: "VWAP ancré", section: "Basé sur le volume" },
      { id: "frvp", label: "Profil de volume à plage fixe" },
      { id: "anchored_vp", label: "Profil de volume ancré" },
      { id: "price_range", label: "Prix supérieur au niveau indiqué", section: "Mesure" },
      { id: "date_range", label: "Plage de dates" },
      { id: "date_price_range", label: "Plage de dates et de prix" },
    ],
  },
];

const btnCls = (active: boolean, tone = "accent") =>
  `w-8 h-8 flex items-center justify-center rounded transition cursor-pointer ${
    active
      ? tone === "solid" ? "bg-[var(--tv-accent)] text-white"
      : tone === "warn" ? "bg-[#f59e0b1f] text-[#f59e0b] border border-[#f59e0b]/60"
      : "bg-[#2962ff24] text-[var(--tv-accent)] border border-[var(--tv-accent)]/60"
      : "text-[var(--tv-text-muted)] hover:bg-[var(--tv-panel-hover)] hover:text-[var(--tv-text)]"
  }`;

export function LeftDrawingBar() {
  const pane = useActivePane();
  const {
    activeTool, magnetMode, stayInDrawingMode, allDrawingsLocked, visibilityLayers, favoriteTools,
    showFavoritesBar, selectedDrawingId, setActiveTool, cycleMagnetMode, toggleStayInDrawingMode,
    toggleAllDrawingsLocked, setVisibilityLayer, toggleHideAllLayers, toggleFavoriteTool,
    toggleFavoritesBar, deleteDrawing, clearPaneDrawings, setRightPanelTab,
  } = useAppStore(
    useShallow((s) => ({
      activeTool: s.activeTool, magnetMode: s.magnetMode, stayInDrawingMode: s.stayInDrawingMode,
      allDrawingsLocked: s.allDrawingsLocked, visibilityLayers: s.visibilityLayers,
      favoriteTools: s.favoriteTools, showFavoritesBar: s.showFavoritesBar, selectedDrawingId: s.selectedDrawingId,
      setActiveTool: s.setActiveTool, cycleMagnetMode: s.cycleMagnetMode, toggleStayInDrawingMode: s.toggleStayInDrawingMode,
      toggleAllDrawingsLocked: s.toggleAllDrawingsLocked, setVisibilityLayer: s.setVisibilityLayer,
      toggleHideAllLayers: s.toggleHideAllLayers, toggleFavoriteTool: s.toggleFavoriteTool,
      toggleFavoritesBar: s.toggleFavoritesBar, deleteDrawing: s.deleteDrawing, clearPaneDrawings: s.clearPaneDrawings,
      setRightPanelTab: s.setRightPanelTab,
    }))
  );

  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [visOpen, setVisOpen] = useState(false);
  const [groupLast, setGroupLast] = useState<Record<string, DrawingTool>>({
    lines: "trend_line", fib_gann: "fib_retracement", brush_shapes: "brush",
    annotations: "text_note", patterns: "elliott_wave", position_measure: "long_position",
  });

  const selectTool = (k: string, id: DrawingTool) => { setGroupLast((p) => ({ ...p, [k]: id })); setActiveTool(id); setOpenGroup(null); };
  const magnetLabel = magnetMode === "off" ? "Aimantation : désactivée (clic = aimantation faible)" : magnetMode === "weak" ? "Aimantation faible : accroche auto à OHLC proche (clic = aimantation forte)" : "Aimantation forte : accroche forcée à OHLC de la bougie la plus proche (clic = désactiver)";
  const anyHidden = !visibilityLayers.drawings || !visibilityLayers.indicators || !visibilityLayers.scriptsAndPositions;

  return (
    <aside className="hidden lg:flex relative w-11 shrink-0 flex-col items-center py-2 gap-1 border-r border-[var(--tv-border)] bg-[var(--tv-panel)] z-40">
      <button onClick={() => { setActiveTool("crosshair"); setOpenGroup(null); setVisOpen(false); }} title="Curseur en croix (Esc)" className={btnCls(activeTool === "crosshair", "solid")}><Crosshair className="w-4 h-4" /></button>

      {TOOL_GROUPS.map((g) => {
        const Icon = g.icon;
        const cur = groupLast[g.key] ?? g.items[0].id;
        return (
          <div key={g.key} className="relative flex items-center">
            <button onClick={() => { setVisOpen(false); selectTool(g.key, cur); }} onContextMenu={(e) => { e.preventDefault(); setVisOpen(false); setOpenGroup(openGroup === g.key ? null : g.key); }} title={`${g.title} (clic : utiliser l'outil actuel ; flèche droite : ouvrir la liste)`} className={btnCls(g.items.some((i) => i.id === activeTool), "solid")}>
              <Icon className="w-4 h-4" />
            </button>
            <button onClick={() => { setVisOpen(false); setOpenGroup(openGroup === g.key ? null : g.key); }} aria-label={`Ouvrir${g.title}`} title={`Ouvrir${g.title}`} className="absolute -right-1 bottom-0.5 w-3 h-3 flex items-center justify-center text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer"><ChevronRight className="w-2.5 h-2.5" /></button>
            {openGroup === g.key && (
              <div className="absolute left-11 top-0 w-64 max-h-[76vh] overflow-y-auto rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl py-1.5 z-40" onMouseLeave={() => setOpenGroup(null)}>
                <div className="px-3 py-1 text-[10px] font-semibold text-[var(--tv-text-muted)] border-b border-[var(--tv-border)] mb-1">{g.title}</div>
                {g.items.map((it) => {
                  const fav = favoriteTools.includes(it.id);
                  return (
                    <div key={it.id}>
                      {it.section && <div className="px-3 pt-2 pb-1 text-[10px] font-semibold text-[var(--tv-accent)] uppercase tracking-wider border-t border-[var(--tv-border)]/50 first:border-t-0">{it.section}</div>}
                      <div className={`flex items-center justify-between px-2 py-1 text-xs transition ${activeTool === it.id ? "bg-[#2962ff28] text-[var(--tv-accent)] font-semibold" : "text-[var(--tv-text)] hover:bg-[var(--tv-panel-hover)]"}`}>
                        <button onClick={() => selectTool(g.key, it.id)} className="flex-1 text-left px-1 py-0.5 flex items-center gap-1.5 cursor-pointer truncate">
                          <span className="truncate">{it.label}</span>
                          {it.id === "frvp" && <BarChart3 className="w-3 h-3 opacity-60 shrink-0" />}
                          {it.id === "anchored_vwap" && <Activity className="w-3 h-3 opacity-60 shrink-0" />}
                          {it.id === "text_note" && <PenTool className="w-3 h-3 opacity-60 shrink-0" />}
                        </button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); toggleFavoriteTool(it.id); }} title={fav ? "Retirer des favoris" : "Ajouter à la barre flottante de favoris"} aria-label={`Favori ${it.label}`} className={`p-1 rounded cursor-pointer ${fav ? "text-[#f59e0b]" : "text-[var(--tv-text-muted)]/50 hover:text-[#f59e0b]"}`}><Star className={`w-3 h-3 ${fav ? "fill-current" : ""}`} /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      <button onClick={() => { setActiveTool("measure"); setOpenGroup(null); }} title="Règle de mesure (variation %, nombre de bougies et durée)" className={btnCls(activeTool === "measure", "solid")}><Ruler className="w-4 h-4" /></button>
      <button onClick={() => { setActiveTool("zoom_box"); setOpenGroup(null); }} title="Loupe (glisser pour zone agrandie)" className={btnCls(activeTool === "zoom_box", "solid")}><ZoomIn className="w-4 h-4" /></button>
      <div className="w-6 h-px bg-[var(--tv-border)] my-0.5" />

      <button onClick={cycleMagnetMode} title={magnetLabel} className={`relative ${btnCls(magnetMode !== "off")}`}>
        <Magnet className="w-4 h-4" />
        {magnetMode !== "off" && <span className={`absolute -top-0.5 -right-0.5 text-[8px] px-0.5 rounded text-white font-bold ${magnetMode === "strong" ? "bg-[var(--tv-accent)]" : "bg-[#f59e0b]"}`}>{magnetMode === "strong" ? "Forte" : "Faible"}</span>}
      </button>
      <button onClick={toggleStayInDrawingMode} title={stayInDrawingMode ? "Mode dessin continu : activé (l'outil courant est conservé après tracé)" : "Activer le mode dessin continu"} className={btnCls(stayInDrawingMode)}><InfinityIcon className="w-4 h-4" /></button>
      <button onClick={toggleAllDrawingsLocked} title={allDrawingsLocked ? "Déverrouiller tous les tracés" : "Verrouiller tous les tracés (anti-glissement accidentel)"} className={btnCls(allDrawingsLocked, "warn")}>{allDrawingsLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}</button>

      <div className="relative flex items-center">
        <button onClick={toggleHideAllLayers} title={anyHidden ? "Restaurer l'affichage de tous les calques" : "Masquer en un clic tous les tracés, indicateurs et scripts"} className={btnCls(anyHidden, "warn")}>{anyHidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
        <button onClick={() => { setOpenGroup(null); setVisOpen(!visOpen); }} aria-label="Options d'affichage par calque" title="Paramètres d'affichage par calque (tracés/indicateurs/scripts)" className="absolute -right-1 bottom-0.5 w-3 h-3 flex items-center justify-center text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer"><ChevronRight className="w-2.5 h-2.5" /></button>
        {visOpen && (
          <div className="absolute left-11 bottom-0 w-48 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl py-1.5 z-40 text-xs" onMouseLeave={() => setVisOpen(false)}>
            <div className="px-3 py-1 text-[10px] font-semibold text-[var(--tv-text-muted)] border-b border-[var(--tv-border)] mb-1">Contrôle d'affichage des calques</div>
            {([["drawings", "Afficher les tracés"], ["indicators", "Afficher les indicateurs techniques"], ["scriptsAndPositions", "Afficher scripts et positions"]] as const).map(([k, lbl]) => (
              <label key={k} className="flex items-center justify-between px-3 py-1.5 hover:bg-[var(--tv-panel-hover)] cursor-pointer">
                <span>{lbl}</span>
                <input type="checkbox" checked={visibilityLayers[k]} onChange={(e) => setVisibilityLayer(k, e.target.checked)} className="accent-[var(--tv-accent)]" />
              </label>
            ))}
          </div>
        )}
      </div>

      <button onClick={toggleFavoritesBar} title={showFavoritesBar ? "Masquer la barre flottante de favoris" : "Afficher la barre flottante de favoris"} className={`w-8 h-8 flex items-center justify-center rounded transition cursor-pointer ${showFavoritesBar && favoriteTools.length > 0 ? "text-[#f59e0b] bg-[#f59e0b1a]" : "text-[var(--tv-text-muted)] hover:bg-[var(--tv-panel-hover)] hover:text-[var(--tv-text)]"}`}><Star className={`w-4 h-4 ${showFavoritesBar && favoriteTools.length > 0 ? "fill-current" : ""}`} /></button>
      <button onClick={() => setRightPanelTab("objects")} title="Ouvrir le panneau arborescence des objets pour gérer tracés et indicateurs" className="w-8 h-8 flex items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-panel-hover)] hover:text-[var(--tv-text)] cursor-pointer transition"><Layers className="w-4 h-4" /></button>

      <div className="mt-auto flex flex-col items-center gap-1">
        {pane.drawings.length > 0 && <span className="text-[10px] text-[var(--tv-text-muted)]" title="Nombre de tracés de l'actif actuel">{pane.drawings.length} tracés</span>}
        <button
          disabled={!selectedDrawingId && !pane.drawings.length}
          onClick={() => { if (selectedDrawingId) void deleteDrawing(selectedDrawingId); else if (pane.drawings.length && window.confirm(`Effacer les ${pane.drawings.length} dessins de ${pane.symbol} ?`)) void clearPaneDrawings(pane.id); }}
          title={selectedDrawingId ? "Supprimer le tracé sélectionné (Delete)" : "Effacer les tracés de l'actif actuel"}
          className={`w-8 h-8 flex items-center justify-center rounded transition ${selectedDrawingId || pane.drawings.length ? "text-[#ef5350] hover:bg-[#ef535022] cursor-pointer" : "text-[var(--tv-text-muted)] opacity-35 cursor-not-allowed"}`}
        ><Trash2 className="w-4 h-4" /></button>
      </div>
    </aside>
  );
}
