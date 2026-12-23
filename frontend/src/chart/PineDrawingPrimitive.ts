import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi,
  ISeriesPrimitive, PrimitivePaneViewZOrder, SeriesAttachedParameter, SeriesType, Time,
} from "lightweight-charts";
import type { Bar, MountedScriptOverlay, PineBoxDrawing, PineLabelDrawing, PineLineDrawing, PineShapePoint } from "../types/market";

interface ResolvedBgStrip { x1: number; x2: number; color: string; }
interface ResolvedFillStrip { pts: Array<{ x: number; topY: number; bottomY: number }>; color: string; }
interface ResolvedBox {
  x1: number; y1: number; x2: number; y2: number; bgcolor: string; borderColor: string;
  borderWidth: number; borderStyle: string; text: string; textColor: string;
  fontSize: number; halign: string; valign: string;
}
interface ResolvedLine { x1: number; y1: number; x2: number; y2: number; color: string; width: number; style: string; }
interface ResolvedShape {
  x: number; y: number; location: string; shape: string; char?: string;
  color: string; text: string; textcolor: string; sizePx: number;
}
interface ResolvedLabel { x: number; y: number; text: string; color: string; textcolor: string; style: string; fontSize: number; }
interface RenderBundle {
  bgStrips: ResolvedBgStrip[]; fills: ResolvedFillStrip[]; boxes: ResolvedBox[];
  lines: ResolvedLine[]; shapes: ResolvedShape[]; labels: ResolvedLabel[];
}

const EMPTY_BUNDLE = (): RenderBundle => ({ bgStrips: [], fills: [], boxes: [], lines: [], shapes: [], labels: [] });
const SIZE_MAP: Record<string, number> = { tiny: 10, small: 11, normal: 12, large: 14, huge: 16 };
const resolveSizePx = (sz?: string) => (sz && SIZE_MAP[sz]) || 11;
const toSecSafe = (v: number) => (v > 1e12 ? Math.floor(v / 1000) : Math.floor(v));

function setCanvasDash(ctx: CanvasRenderingContext2D, style?: string) {
  ctx.setLineDash(style?.includes("dashed") ? [6, 4] : style?.includes("dotted") ? [2, 3] : []);
}

export function computeLabelDrawRect(
  lb: Pick<ResolvedLabel, "x" | "y" | "style">, bw: number, bh: number, width: number, height: number
): { bx: number; by: number } | null {
  let bx = lb.style.includes("label_left") ? lb.x + 8 : lb.style.includes("label_right") ? lb.x - bw - 8 : lb.x - bw / 2;
  let by = lb.style.includes("label_up") ? lb.y + 6 : lb.style.includes("label_down") ? lb.y - bh - 6 : lb.y - bh / 2;

  if (lb.style.includes("label_left") && lb.x >= 0 && lb.x <= width + 60 && lb.y >= -bh && lb.y <= height + bh) {
    return {
      bx: Math.max(6, Math.min(width - bw - 6, bx)),
      by: Math.max(6, Math.min(height - bh - 6, by)),
    };
  }
  return bx + bw <= 0 || bx >= width || by + bh <= 0 || by >= height ? null : { bx, by };
}

class PineBottomRenderer implements IPrimitivePaneRenderer {
  constructor(private bundle: RenderBundle) {}
  draw(): void {}
  drawBackground(target: Parameters<NonNullable<IPrimitivePaneRenderer["drawBackground"]>>[0]): void {
    const { bgStrips, fills, boxes } = this.bundle;
    if (!bgStrips.length && !fills.length && !boxes.length) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width, height } }) => {
      for (const s of bgStrips) {
        if (s.x2 >= 0 && s.x1 <= width) { ctx.fillStyle = s.color; ctx.fillRect(s.x1, 0, Math.max(1, s.x2 - s.x1), height); }
      }
      for (const f of fills) {
        if (f.pts.length < 2) continue;
        ctx.save(); ctx.beginPath();
        ctx.moveTo(f.pts[0].x, f.pts[0].topY);
        for (let i = 1; i < f.pts.length; i++) ctx.lineTo(f.pts[i].x, f.pts[i].topY);
        for (let i = f.pts.length - 1; i >= 0; i--) ctx.lineTo(f.pts[i].x, f.pts[i].bottomY);
        ctx.closePath(); ctx.fillStyle = f.color; ctx.fill(); ctx.restore();
      }
      for (const b of boxes) {
        const l = Math.min(b.x1, b.x2), r = Math.max(b.x1, b.x2), t = Math.min(b.y1, b.y2), bt = Math.max(b.y1, b.y2);
        const w = Math.max(2, r - l), h = Math.max(2, bt - t);
        if (r < -40 || l > width + 40) continue;
        ctx.save();
        if (b.bgcolor && b.bgcolor !== "na") { ctx.fillStyle = b.bgcolor; ctx.fillRect(l, t, w, h); }
        if (b.borderWidth > 0 && b.borderColor && b.borderColor !== "na") {
          ctx.strokeStyle = b.borderColor; ctx.lineWidth = b.borderWidth; setCanvasDash(ctx, b.borderStyle); ctx.strokeRect(l, t, w, h);
        }
        if (b.text) {
          ctx.fillStyle = b.textColor || "#ffffff";
          ctx.font = `${b.fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.textAlign = b.halign === "left" ? "left" : b.halign === "right" ? "right" : "center";
          ctx.textBaseline = b.valign === "top" ? "top" : b.valign === "bottom" ? "bottom" : "middle";
          ctx.fillText(
            b.text,
            b.halign === "left" ? l + 4 : b.halign === "right" ? r - 4 : (l + r) / 2,
            b.valign === "top" ? t + 4 : b.valign === "bottom" ? bt - 4 : (t + bt) / 2
          );
        }
        ctx.restore();
      }
    });
  }
}

class PineTopRenderer implements IPrimitivePaneRenderer {
  constructor(private bundle: RenderBundle) {}
  draw(target: Parameters<IPrimitivePaneRenderer["draw"]>[0]): void {
    const { lines, shapes, labels } = this.bundle;
    if (!lines.length && !shapes.length && !labels.length) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width, height } }) => {
      for (const ln of lines) {
        if (Math.max(ln.x1, ln.x2) < -40 || Math.min(ln.x1, ln.x2) > width + 40) continue;
        ctx.save(); ctx.strokeStyle = ln.color || "#2962ff"; ctx.lineWidth = Math.max(1, ln.width || 1);
        setCanvasDash(ctx, ln.style); ctx.beginPath(); ctx.moveTo(ln.x1, ln.y1); ctx.lineTo(ln.x2, ln.y2); ctx.stroke(); ctx.restore();
      }
      for (const sh of shapes) {
        const { x: cx, y: cy } = sh;
        if (cx < -48 || cx > width + 48 || cy < -48 || cy > height + 48) continue;
        ctx.save();
        const r = Math.max(4, sh.sizePx * 0.45);
        ctx.fillStyle = sh.color; ctx.strokeStyle = sh.color;
        if (sh.char) {
          ctx.font = `bold ${Math.max(11, sh.sizePx + 2)}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(sh.char, cx, cy);
        } else if (sh.shape.includes("triangle_up") || sh.shape.includes("arrow_up")) {
          ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx - r, cy + r); ctx.lineTo(cx + r, cy + r); ctx.closePath(); ctx.fill();
        } else if (sh.shape.includes("triangle_down") || sh.shape.includes("arrow_down")) {
          ctx.beginPath(); ctx.moveTo(cx, cy + r); ctx.lineTo(cx - r, cy - r); ctx.lineTo(cx + r, cy - r); ctx.closePath(); ctx.fill();
        } else if (sh.shape.includes("diamond")) {
          ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath(); ctx.fill();
        } else if (sh.shape.includes("xcross") || sh.shape.includes("cross")) {
          const d = sh.shape.includes("xcross") ? r * 0.75 : r;
          ctx.lineWidth = 1.8; ctx.beginPath();
          if (sh.shape.includes("xcross")) { ctx.moveTo(cx - d, cy - d); ctx.lineTo(cx + d, cy + d); ctx.moveTo(cx + d, cy - d); ctx.lineTo(cx - d, cy + d); }
          else { ctx.moveTo(cx - d, cy); ctx.lineTo(cx + d, cy); ctx.moveTo(cx, cy - d); ctx.lineTo(cx, cy + d); }
          ctx.stroke();
        } else if (sh.shape.includes("label_up") || sh.shape.includes("label_down")) {
          const isUp = sh.shape.includes("label_up"), lbl = sh.text || (isUp ? "▲" : "▼");
          ctx.font = `600 ${Math.max(9, sh.sizePx - 1)}px -apple-system, BlinkMacSystemFont, sans-serif`;
          const bw = ctx.measureText(lbl).width + 8, bh = 15, by = isUp ? cy - 2 : cy - bh + 2;
          ctx.beginPath(); ctx.roundRect(cx - bw / 2, by, bw, bh, 3); ctx.fill();
          ctx.fillStyle = sh.textcolor || "#ffffff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(lbl, cx, by + bh / 2); ctx.restore(); continue;
        } else {
          ctx.beginPath(); ctx.arc(cx, cy, r * 0.85, 0, Math.PI * 2); ctx.fill();
        }
        if (sh.text) {
          ctx.font = `600 ${Math.max(9, sh.sizePx - 1)}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.fillStyle = sh.textcolor || sh.color || "#e2e8f0"; ctx.textAlign = "center";
          const above = sh.location === "AboveBar" || sh.location === "Top";
          ctx.textBaseline = above ? "bottom" : "top";
          ctx.fillText(sh.text, cx, above ? cy - r - 2 : cy + r + 2);
        }
        ctx.restore();
      }
      for (const lb of labels) {
        if (!lb.text) continue;
        ctx.save();
        ctx.font = `500 ${lb.fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        const linesArr = lb.text.split("\n"), lineH = lb.fontSize + 4;
        const maxW = Math.max(0, ...linesArr.map((l) => ctx.measureText(l).width));
        const bw = maxW + 16, bh = linesArr.length * lineH + 10;
        const rect = computeLabelDrawRect(lb, bw, bh, width, height);
        if (!rect) { ctx.restore(); continue; }
        if (!lb.style.includes("none")) {
          ctx.fillStyle = lb.color || "#0f172ae6"; ctx.strokeStyle = "rgba(148, 163, 184, 0.35)"; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.roundRect(rect.bx, rect.by, bw, bh, 5); ctx.fill(); ctx.stroke();
        }
        ctx.fillStyle = lb.textcolor || "#e2e8f0"; ctx.textAlign = "left"; ctx.textBaseline = "top";
        linesArr.forEach((txt, idx) => ctx.fillText(txt, rect.bx + 8, rect.by + 5 + idx * lineH));
        ctx.restore();
      }
    });
  }
}

class PineView<T extends "bottom" | "top"> implements IPrimitivePaneView {
  private bundle: RenderBundle = EMPTY_BUNDLE();
  constructor(private layer: T) {}
  setBundle(b: RenderBundle) { this.bundle = b; }
  zOrder(): PrimitivePaneViewZOrder { return this.layer; }
  renderer(): IPrimitivePaneRenderer | null {
    const b = this.bundle;
    if (this.layer === "bottom") return b.bgStrips.length || b.fills.length || b.boxes.length ? new PineBottomRenderer(b) : null;
    return b.lines.length || b.shapes.length || b.labels.length ? new PineTopRenderer(b) : null;
  }
}

export class PineDrawingPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private bottomView = new PineView("bottom");
  private topView = new PineView("top");
  private bars: Bar[] = [];
  private scripts: MountedScriptOverlay[] = [];

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.chart = param.chart; this.series = param.series; this.requestUpdate = param.requestUpdate;
    this.updateAllViews();
  }
  detached(): void { this.chart = null; this.series = null; this.requestUpdate = null; }
  setState(bars: Bar[], scripts: MountedScriptOverlay[]): void {
    this.bars = bars; this.scripts = scripts; this.updateAllViews(); this.requestUpdate?.();
  }

  updateAllViews(): void {
    const empty = EMPTY_BUNDLE();
    const visibleScripts = this.scripts.filter((s) => s.visible);
    if (!this.chart || !this.series || !this.bars.length || !visibleScripts.length) {
      this.bottomView.setBundle(empty); this.topView.setBundle(empty); return;
    }

    const tsApi = this.chart.timeScale();
    const chartWidth = this.chart.chartElement().clientWidth || 1200;
    const chartHeight = this.chart.chartElement().clientHeight || 500;
    const vr = tsApi.getVisibleRange();
    const visFrom = vr && typeof vr.from === "number" ? vr.from : -Infinity;
    const visTo = vr && typeof vr.to === "number" ? vr.to : Infinity;
    const padSec = Number.isFinite(visTo - visFrom) ? Math.max(300, (visTo - visFrom) * 0.25) : 0;
    const winFrom = visFrom - padSec, winTo = visTo + padSec;

    let barSpacing = 6;
    if (this.bars.length >= 2) {
      const xA = tsApi.timeToCoordinate(this.bars[this.bars.length - 2].ts as Time);
      const xB = tsApi.timeToCoordinate(this.bars[this.bars.length - 1].ts as Time);
      if (xA !== null && xB !== null && xB > xA) barSpacing = Math.max(2, xB - xA);
    }
    const halfSpacing = Math.max(1, barSpacing / 2);
    const barByTs = new Map<number, Bar>();
    for (const b of this.bars) barByTs.set(b.ts, b);

    const resolveX = (xVal: number, xloc?: string): number | null => {
      if (xloc === "bt" || xloc === "bar_time" || Math.abs(xVal) > 1e8) return tsApi.timeToCoordinate(toSecSafe(xVal) as Time);
      const idx = Math.round(xVal);
      if (idx >= 0 && idx < this.bars.length) return tsApi.timeToCoordinate(this.bars[idx].ts as Time);
      if (idx >= this.bars.length) {
        const lastX = tsApi.timeToCoordinate(this.bars[this.bars.length - 1].ts as Time);
        return lastX !== null ? lastX + (idx - (this.bars.length - 1)) * barSpacing : null;
      }
      const firstX = tsApi.timeToCoordinate(this.bars[0].ts as Time);
      return firstX !== null ? firstX + idx * barSpacing : null;
    };

    const bundle = EMPTY_BUNDLE();
    for (const sc of visibleScripts) {
      for (const bg of sc.bgcolors) {
        if (bg.time < winFrom || bg.time > winTo) continue;
        const x = tsApi.timeToCoordinate(bg.time as Time);
        if (x !== null) bundle.bgStrips.push({ x1: x - halfSpacing, x2: x + halfSpacing, color: bg.color });
      }
      for (const fl of sc.fills) {
        let curColor = "";
        let curPts: Array<{ x: number; topY: number; bottomY: number }> = [];
        for (const pt of fl.points) {
          if (pt.time < winFrom || pt.time > winTo) continue;
          const x = tsApi.timeToCoordinate(pt.time as Time);
          const topY = this.series.priceToCoordinate(pt.top), bottomY = this.series.priceToCoordinate(pt.bottom);
          if (x === null || topY === null || bottomY === null) {
            if (curPts.length >= 2) bundle.fills.push({ pts: curPts, color: curColor });
            curPts = []; curColor = ""; continue;
          }
          if (pt.color !== curColor && curPts.length >= 2) {
            curPts.push({ x, topY, bottomY });
            bundle.fills.push({ pts: curPts, color: curColor });
            curPts = [{ x, topY, bottomY }];
          } else curPts.push({ x, topY, bottomY });
          curColor = pt.color;
        }
        if (curPts.length >= 2) bundle.fills.push({ pts: curPts, color: curColor });
      }
      for (const bx of sc.boxes as PineBoxDrawing[]) {
        const x1 = resolveX(bx.left, bx.xloc);
        let x2 = resolveX(bx.right, bx.xloc);
        const y1 = this.series.priceToCoordinate(bx.top), y2 = this.series.priceToCoordinate(bx.bottom);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
        if (bx.extend === "right" || bx.extend === "r" || bx.extend === "both") x2 = Math.max(x2, chartWidth - 65);
        bundle.boxes.push({
          x1, y1, x2, y2, bgcolor: bx.bgcolor, borderColor: bx.border_color,
          borderWidth: bx.border_width ?? 1, borderStyle: bx.border_style ?? "solid",
          text: bx.text ?? "", textColor: bx.text_color ?? "#ffffff", fontSize: resolveSizePx(bx.text_size),
          halign: bx.text_halign ?? "center", valign: bx.text_valign ?? "center",
        });
      }
      for (const ln of sc.lines as PineLineDrawing[]) {
        let x1 = resolveX(ln.x1, ln.xloc), x2 = resolveX(ln.x2, ln.xloc);
        const rawY1 = this.series.priceToCoordinate(ln.y1), rawY2 = this.series.priceToCoordinate(ln.y2);
        if (x1 === null || x2 === null || rawY1 === null || rawY2 === null) continue;
        let y1: number = rawY1, y2: number = rawY2;
        const dx = x2 - x1, dy = y2 - y1;
        if (Math.abs(dx) > 0.5) {
          const slope = dy / dx;
          if (ln.extend === "r" || ln.extend === "right" || ln.extend === "b" || ln.extend === "both") {
            const targetX = chartWidth - 65;
            if (targetX > x2) { y2 = y1 + slope * (targetX - x1); x2 = targetX; }
          }
          if (ln.extend === "l" || ln.extend === "left" || ln.extend === "b" || ln.extend === "both") {
            y1 = y2 + slope * (0 - x2); x1 = 0;
          }
        }
        bundle.lines.push({ x1, y1, x2, y2, color: ln.color, width: ln.width ?? 1, style: ln.style ?? "solid" });
      }
      const slotAbove = new Map<number, number>(), slotBelow = new Map<number, number>();
      for (const sh of sc.shapes as PineShapePoint[]) {
        if (sh.time < winFrom || sh.time > winTo) continue;
        const bar = barByTs.get(sh.time), x = tsApi.timeToCoordinate(sh.time as Time);
        if (!bar || x === null) continue;
        let y: number | null = null;
        if (sh.location === "AboveBar") {
          const by = this.series.priceToCoordinate(bar.high);
          if (by !== null) { const c = slotAbove.get(sh.time) ?? 0; slotAbove.set(sh.time, c + 1); y = by - 12 - c * 20; }
        } else if (sh.location === "BelowBar") {
          const by = this.series.priceToCoordinate(bar.low);
          if (by !== null) { const c = slotBelow.get(sh.time) ?? 0; slotBelow.set(sh.time, c + 1); y = by + 12 + c * 20; }
        } else {
          y = sh.location === "Top" ? 26 : sh.location === "Bottom" ? chartHeight - 28 : this.series.priceToCoordinate(bar.close);
        }
        if (y !== null) {
          bundle.shapes.push({
            x, y, location: sh.location, shape: sh.shape, char: sh.char,
            color: sh.color, text: sh.text, textcolor: sh.textcolor, sizePx: resolveSizePx(sh.size),
          });
        }
      }
      for (const lb of sc.labels as PineLabelDrawing[]) {
        const x = resolveX(lb.x, lb.xloc);
        const idx = Math.min(this.bars.length - 1, Math.max(0, Math.round(lb.x)));
        const bar = lb.xloc === "bt" ? barByTs.get(toSecSafe(lb.x)) : this.bars[idx];
        let y: number | null = null;
        if (lb.yloc === "ab" || lb.yloc === "abovebar") y = bar ? ((p) => (p !== null ? p - 14 : null))(this.series.priceToCoordinate(bar.high)) : null;
        else if (lb.yloc === "bl" || lb.yloc === "belowbar") y = bar ? ((p) => (p !== null ? p + 14 : null))(this.series.priceToCoordinate(bar.low)) : null;
        else y = this.series.priceToCoordinate(lb.y);
        if (x === null || y === null) continue;
        bundle.labels.push({ x, y, text: lb.text, color: lb.color, textcolor: lb.textcolor, style: lb.style ?? "style_label_up", fontSize: resolveSizePx(lb.size) });
      }
    }
    this.bottomView.setBundle(bundle);
    this.topView.setBundle(bundle);
  }

  paneViews(): readonly IPrimitivePaneView[] { return [this.bottomView, this.topView]; }
}
