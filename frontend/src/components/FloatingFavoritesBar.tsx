import { GripVertical, Star, X } from "lucide-react";
import { useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store/useAppStore";
import { DRAWING_TOOL_LABELS } from "../utils/drawingMath";

const SHORT_LABELS: Record<string, string> = {
  trend_line: "Ligne de tendance", ray: "Rayon", info_line: "Ligne d'information (avec spread/angle)", extended_line: "Ligne d'extension",
  horizontal_line: "Ligne horizontale", horizontal_ray: "Rayon horizontal", vertical_line: "Ligne verticale", parallel_channel: "Canal parallèle",
  pitchfork: "Pitchfork", fib_retracement: "Retracement de Fibonacci", fib_extension: "Extension de Fibonacci", fib_channel: "Canal de Fibonacci",
  fib_time_zone: "Time de Fibonacci", fib_speed_fan: "Éventail de Fibonacci", fib_trend_time: "Time de tendance", fib_circles: "Cercles de Fibonacci",
  fib_spiral: "Spirale de Fibonacci", fib_speed_arcs: "Arc de Fibonacci", fib_wedge: "Coin de Fibonacci", pitchfan: "Éventail incliné",
  gann_box: "Boîte de Gann", gann_square_fixed: "Square fixe", gann_square: "Square de Gann", gann_fan: "Éventail de Gann",
  brush: "Pinceau", highlighter: "Stylo fluo", rectangle: "Rectangle", ellipse: "Ellipse", triangle: "Triangle",
  path: "Polyligne", arrow_line: "Ligne fléchée", arrow_up: "Flèche vers le haut", arrow_down: "Baisse", text_note: "Texte",
  price_label: "Marché fermé", callout: "Bulle", long_position: "Short", short_position: "Période autorisée pour les alertes",
  price_range: "Zone prix-temporalité", date_range: "Heure", date_price_range: "Quelle importance l'accélération haussière/baissière et les indicateurs de momentum ont-ils dans le score global.", frvp: "FRVP",
  anchored_vwap: "VWAP", elliott_wave: "Vagues", harmonic_xabcd: "Harmonique", head_shoulders: "Épaule", abcd_pattern: "ABCD",
};

export function FloatingFavoritesBar() {
  const { activeTool, favoriteTools, showFavoritesBar, setActiveTool, toggleFavoritesBar } = useAppStore(
    useShallow((s) => ({
      activeTool: s.activeTool, favoriteTools: s.favoriteTools, showFavoritesBar: s.showFavoritesBar,
      setActiveTool: s.setActiveTool, toggleFavoritesBar: s.toggleFavoritesBar,
    }))
  );
  const [pos, setPos] = useState(() => ({ x: 240, y: typeof window !== "undefined" ? Math.max(60, window.innerHeight - 96) : 560 }));
  const dragRef = useRef<{ pid: number; sx: number; sy: number; ox: number; oy: number } | null>(null);

  if (!showFavoritesBar || !favoriteTools.length) return null;

  return (
    <div style={{ left: pos.x, top: pos.y }} onPointerDown={(e) => e.stopPropagation()} className="hidden sm:flex fixed z-30 items-center gap-1 px-1.5 py-1 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)]/95 backdrop-blur shadow-xl text-[11px] select-none">
      <div
        onPointerDown={(e) => {
          dragRef.current = { pid: e.pointerId, sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y };
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d || d.pid !== e.pointerId) return;
          setPos({ x: Math.max(48, Math.min(window.innerWidth - 260, d.ox + (e.clientX - d.sx))), y: Math.max(44, Math.min(window.innerHeight - 80, d.oy + (e.clientY - d.sy))) });
        }}
        onPointerUp={(e) => { if (dragRef.current?.pid === e.pointerId) dragRef.current = null; }}
        title="Glisser la barre de tracés flottante"
        className="flex items-center px-0.5 py-1 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-grab active:cursor-grabbing"
      >
        <GripVertical className="w-3.5 h-3.5" /><Star className="w-3 h-3 text-[#f59e0b] fill-current ml-0.5" />
      </div>
      <div className="flex items-center gap-0.5 max-w-[360px] overflow-x-auto no-scrollbar">
        {favoriteTools.map((t) => (
          <button key={t} type="button" onClick={() => setActiveTool(t)} title={DRAWING_TOOL_LABELS[t]} className={`px-2 py-1 rounded whitespace-nowrap cursor-pointer transition ${activeTool === t ? "bg-[var(--tv-accent)] text-white font-medium" : "text-[var(--tv-text)] hover:bg-[var(--tv-panel-hover)]"}`}>
            {SHORT_LABELS[t] ?? DRAWING_TOOL_LABELS[t]}
          </button>
        ))}
      </div>
      <button type="button" onClick={toggleFavoritesBar} title="Masquer la barre rapide des favoris" aria-label="Masquer la barre rapide des favoris" className="p-1 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer"><X className="w-3 h-3" /></button>
    </div>
  );
}
