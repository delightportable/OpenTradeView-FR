import type { IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, PrimitivePaneViewZOrder, SeriesAttachedParameter, SeriesType, Time } from "lightweight-charts";
import type { Bar, DrawingObject, DrawingPoint, DrawingTool } from "../types/market";
import { projectDrawing, renderDrawingItem, type RenderedDrawing } from "./drawingRenderers";

const BOUNDS_HIT_TOOLS = new Set<DrawingTool>([
  "rectangle", "ellipse", "triangle", "gann_box", "gann_square", "gann_square_fixed", "gann_fan",
  "fib_speed_fan", "fib_speed_arcs", "fib_time_zone", "fib_channel", "frvp", "fib_retracement",
  "price_range", "date_range", "date_price_range", "forecast", "bars_pattern", "ghost_feed", "projection",
  "triangle_pattern", "cyclic_lines", "time_cycles", "sine_line",
]);
const BADGE_HIT_TOOLS = new Set<DrawingTool>(["text_note", "anchored_vwap", "anchored_vp", "price_label"]);
const SKIP_ANCHOR_TOOLS = new Set<DrawingTool>(["horizontal_line", "vertical_line", "brush", "highlighter"]);

class DrawingPaneRenderer implements IPrimitivePaneRenderer {
  constructor(private items: RenderedDrawing[], private chart: IChartApi, private series: ISeriesApi<SeriesType, Time>, private bars: Bar[]) {}
  draw(target: Parameters<IPrimitivePaneRenderer["draw"]>[0]): void {
    if (!this.items.length) return;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      for (const item of this.items) renderDrawingItem(context, item, mediaSize.width, mediaSize.height, this.chart, this.series, this.bars);
    });
  }
}

class DrawingPaneView implements IPrimitivePaneView {
  private items: RenderedDrawing[] = [];
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private bars: Bar[] = [];
  setContext(items: RenderedDrawing[], chart: IChartApi | null, series: ISeriesApi<SeriesType, Time> | null, bars: Bar[]) { this.items = items; this.chart = chart; this.series = series; this.bars = bars; }
  zOrder(): PrimitivePaneViewZOrder { return "top"; }
  renderer(): IPrimitivePaneRenderer | null { return this.items.length && this.chart && this.series ? new DrawingPaneRenderer(this.items, this.chart, this.series, this.bars) : null; }
}

function pointToSegDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export class DrawingPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private view = new DrawingPaneView();
  private drawings: DrawingObject[] = [];
  private bars: Bar[] = [];
  private selectedId: string | null = null;
  private allVisible = true;
  private draftTool: DrawingTool = "crosshair";
  private draftPoints: DrawingPoint[] = [];
  private measurePoints: DrawingPoint[] = [];
  private renderedItems: RenderedDrawing[] = [];

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void { this.chart = param.chart; this.series = param.series; this.requestUpdate = param.requestUpdate; this.updateAllViews(); }
  detached(): void { this.chart = null; this.series = null; this.requestUpdate = null; }
  paneViews(): readonly IPrimitivePaneView[] { return [this.view]; }

  setState(p: { drawings: DrawingObject[]; bars: Bar[]; selectedId: string | null; allVisible: boolean; draftTool?: DrawingTool; draftPoints?: DrawingPoint[]; measurePoints?: DrawingPoint[] }): void {
    this.drawings = p.drawings; this.bars = p.bars; this.selectedId = p.selectedId; this.allVisible = p.allVisible;
    this.draftTool = p.draftTool ?? "crosshair"; this.draftPoints = p.draftPoints ?? []; this.measurePoints = p.measurePoints ?? [];
    this.updateAllViews(); this.requestUpdate?.();
  }

  updateAllViews(): void {
    if (!this.chart || !this.series) { this.renderedItems = []; this.view.setContext([], null, null, []); return; }
    const items: RenderedDrawing[] = [];
    if (this.allVisible) for (const d of this.drawings) if (d.visible) { const proj = projectDrawing(d, this.chart, this.series, d.id === this.selectedId); if (proj) items.push(proj); }
    if (this.draftPoints.length > 0 && this.draftTool !== "crosshair" && this.draftTool !== "measure") {
      const proj = projectDrawing({ id: "__draft__", tool_type: this.draftTool, points: this.draftPoints, style: { color: "#2962ff", lineWidth: 2 }, locked: false, isDraft: true }, this.chart, this.series, true);
      if (proj) items.push(proj);
    }
    if (this.measurePoints.length === 2) {
      const proj = projectDrawing({ id: "__measure__", tool_type: "measure", points: this.measurePoints, style: { color: "#2962ff", lineWidth: 1.5 }, locked: false, isDraft: true }, this.chart, this.series, false);
      if (proj) items.push(proj);
    }
    this.renderedItems = items; this.view.setContext(items, this.chart, this.series, this.bars);
  }

  hitTestDrawing(x: number, y: number, tolerance = 8): { id: string; anchorIndex: number | null } | null {
    if (!this.allVisible) return null;
    const body = Math.max(7, tolerance - 1), pad = Math.max(6, body);
    for (let i = this.renderedItems.length - 1; i >= 0; i--) {
      const item = this.renderedItems[i];
      if (item.isDraft) continue;
      const pts = item.screenPoints, p0 = pts[0], t = item.tool_type;
      if (!SKIP_ANCHOR_TOOLS.has(t)) for (let idx = 0; idx < pts.length; idx++) if (Math.hypot(x - pts[idx].x, y - pts[idx].y) <= tolerance) return { id: item.id, anchorIndex: idx };
      if (t === "horizontal_line" && Math.abs(y - p0.y) <= body) return { id: item.id, anchorIndex: 0 };
      if (t === "horizontal_ray" && x >= p0.x - pad && Math.abs(y - p0.y) <= body) return { id: item.id, anchorIndex: 0 };
      if (t === "vertical_line" && Math.abs(x - p0.x) <= body) return { id: item.id, anchorIndex: 0 };
      if ((t === "arrow_up" || t === "arrow_down") && Math.hypot(x - p0.x, y - p0.y) <= Math.max(14, tolerance)) return { id: item.id, anchorIndex: 0 };
      if (BADGE_HIT_TOOLS.has(t) && x >= p0.x - 10 && x <= p0.x + 150 && Math.abs(y - p0.y) <= 16) return { id: item.id, anchorIndex: 0 };
      if ((t === "fib_circles" || t === "fib_spiral") && pts.length >= 2) {
        if (Math.hypot(x - p0.x, y - p0.y) <= Math.max(16, Math.hypot(pts[1].x - p0.x, pts[1].y - p0.y)) + pad) return { id: item.id, anchorIndex: null };
      } else if (BOUNDS_HIT_TOOLS.has(t) && item.bounds) {
        const { x1, y1, x2, y2 } = item.bounds, right = t === "fib_retracement" ? Math.max(x2, x1 + 180) : x2;
        if (x >= x1 - pad && x <= right + pad && y >= y1 - pad && y <= y2 + pad) return { id: item.id, anchorIndex: null };
      } else if ((t === "long_position" || t === "short_position") && pts.length >= 3) {
        const left = Math.min(p0.x, pts[1].x), right = left + Math.max(90, Math.abs(pts[1].x - p0.x));
        if (x >= left - pad && x <= right + pad && y >= Math.min(p0.y, pts[1].y, pts[2].y) - pad && y <= Math.max(p0.y, pts[1].y, pts[2].y) + pad) return { id: item.id, anchorIndex: null };
      } else if (pts.length >= 2) {
        const distLim = t === "highlighter" ? Math.max(12, body) : body;
        for (let k = 0; k < pts.length - 1; k++) if (pointToSegDist(x, y, pts[k].x, pts[k].y, pts[k + 1].x, pts[k + 1].y) <= distLim) return { id: item.id, anchorIndex: null };
        const dx = pts[1].x - p0.x, dy = pts[1].y - p0.y;
        if (t === "ray" && pointToSegDist(x, y, p0.x, p0.y, p0.x + dx * 20, p0.y + dy * 20) <= body) return { id: item.id, anchorIndex: null };
        if (t === "extended_line" && pointToSegDist(x, y, p0.x - dx * 20, p0.y - dy * 20, p0.x + dx * 20, p0.y + dy * 20) <= body) return { id: item.id, anchorIndex: null };
      }
    }
    return null;
  }
}
