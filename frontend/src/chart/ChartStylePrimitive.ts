import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive,
  PrimitivePaneViewZOrder, SeriesAttachedParameter, SeriesType, Time,
} from "lightweight-charts";
import type { Bar, ChartStyle } from "../types/market";
import { computeFRVP } from "../utils/drawingMath";
import type { PointFigureColumn } from "../utils/chartTransforms";

interface StyleOverlayState {
  style: ChartStyle;
  bars: Bar[];
  pfColumns: PointFigureColumn[];
  upColor: string;
  downColor: string;
}

class ChartStyleRenderer implements IPrimitivePaneRenderer {
  constructor(private st: StyleOverlayState, private chart: IChartApi, private series: ISeriesApi<SeriesType, Time>) {}

  draw(target: Parameters<IPrimitivePaneRenderer["draw"]>[0]): void {
    const { style, bars, pfColumns, upColor, downColor } = this.st;
    if (!bars.length) return;
    if (style !== "hlc_area" && style !== "volume_footprint" && style !== "tpo" && style !== "session_vp" && style !== "point_figure") return;

    target.useMediaCoordinateSpace(({ context: ctx }) => {
      const tsApi = this.chart.timeScale();
      const range = tsApi.getVisibleLogicalRange();
      const fromIdx = range ? Math.max(0, Math.floor(range.from) - 1) : 0;
      const toIdx = range ? Math.min(bars.length - 1, Math.ceil(range.to) + 1) : bars.length - 1;

      if (style === "hlc_area") {
        const pts: Array<{ x: number; yh: number; yl: number; yc: number }> = [];
        for (let i = fromIdx; i <= toIdx; i++) {
          const b = bars[i], x = tsApi.timeToCoordinate(b.ts as Time);
          const yh = this.series.priceToCoordinate(b.high), yl = this.series.priceToCoordinate(b.low), yc = this.series.priceToCoordinate(b.close);
          if (x !== null && yh !== null && yl !== null && yc !== null) pts.push({ x: Number(x), yh: Number(yh), yl: Number(yl), yc: Number(yc) });
        }
        if (pts.length < 2) return;
        ctx.save();
        ctx.fillStyle = "rgba(38, 166, 154, 0.2)";
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].yh);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yh);
        for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i].x, pts[i].yc);
        ctx.closePath(); ctx.fill();

        ctx.fillStyle = "rgba(239, 83, 80, 0.2)";
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].yc);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yc);
        for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i].x, pts[i].yl);
        ctx.closePath(); ctx.fill();

        ctx.strokeStyle = upColor; ctx.lineWidth = 1; ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.yh) : ctx.lineTo(p.x, p.yh)));
        ctx.stroke();
        ctx.strokeStyle = downColor; ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.yl) : ctx.lineTo(p.x, p.yl)));
        ctx.stroke();
        ctx.restore();
        return;
      }

      if (style === "point_figure" && pfColumns.length) {
        ctx.save();
        ctx.lineWidth = 1.6;
        for (const col of pfColumns) {
          const x = tsApi.timeToCoordinate(col.ts as Time);
          if (x === null) continue;
          const cx = Number(x), steps = Math.max(1, Math.min(36, Math.round((col.high - col.low) / Math.max(1e-6, col.boxSize))));
          for (let k = 0; k < steps; k++) {
            const pTop = col.low + (k + 1) * col.boxSize, pBot = col.low + k * col.boxSize;
            const y1 = this.series.priceToCoordinate(pTop), y2 = this.series.priceToCoordinate(pBot);
            if (y1 === null || y2 === null) continue;
            const cy = (Number(y1) + Number(y2)) / 2, r = Math.max(2.5, Math.min(5.5, Math.abs(Number(y2) - Number(y1)) * 0.38));
            ctx.strokeStyle = col.dir === "X" ? upColor : downColor;
            ctx.beginPath();
            if (col.dir === "X") {
              ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
              ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r);
            } else {
              ctx.arc(cx, cy, r, 0, Math.PI * 2);
            }
            ctx.stroke();
          }
        }
        ctx.restore();
        return;
      }

      if (style === "volume_footprint") {
        const count = toIdx - fromIdx + 1;
        if (count > 140) return;
        ctx.save();
        const barW = Math.max(8, Math.min(28, (tsApi.width() / Math.max(12, count)) * 0.72));
        for (let i = fromIdx; i <= toIdx; i++) {
          const b = bars[i], x = tsApi.timeToCoordinate(b.ts as Time);
          const yh = this.series.priceToCoordinate(b.high), yl = this.series.priceToCoordinate(b.low);
          if (x === null || yh === null || yl === null) continue;
          const cx = Number(x), topY = Number(yh), botY = Number(yl), h = Math.max(10, botY - topY), rows = Math.min(6, Math.max(3, Math.floor(h / 9)));
          const bodyRatio = b.high > b.low ? (b.close - b.open) / (b.high - b.low) : 0;
          const buyFrac = Math.max(0.15, Math.min(0.85, 0.5 + bodyRatio * 0.4));
          for (let r = 0; r < rows; r++) {
            const ry = topY + (r / rows) * h + 1, rh = Math.max(2, h / rows - 2);
            const rowWeight = 0.45 + Math.sin(((r + 0.5) / rows) * Math.PI) * 0.55;
            const bw = barW * 0.5 * buyFrac * rowWeight, sw = barW * 0.5 * (1 - buyFrac) * rowWeight;
            ctx.fillStyle = "rgba(38, 166, 154, 0.65)"; ctx.fillRect(cx + 1, ry, bw, rh);
            ctx.fillStyle = "rgba(239, 83, 80, 0.65)"; ctx.fillRect(cx - 1 - sw, ry, sw, rh);
          }
        }
        ctx.restore();
        return;
      }

      if (style === "session_vp" || style === "tpo") {
        const dayMap = new Map<string, Bar[]>();
        for (let i = fromIdx; i <= toIdx; i++) {
          const b = bars[i], dk = b.trade_date || new Date(b.ts * 1000).toISOString().slice(0, 10);
          let arr = dayMap.get(dk); if (!arr) { arr = []; dayMap.set(dk, arr); }
          arr.push(b);
        }
        ctx.save();
        for (const group of dayMap.values()) {
          if (group.length < 2) continue;
          const t1 = group[0].ts, t2 = group[group.length - 1].ts;
          const xL = tsApi.timeToCoordinate(t1 as Time), xR = tsApi.timeToCoordinate(t2 as Time);
          if (xL === null || xR === null) continue;
          const left = Number(xL), right = Math.max(left + 24, Number(xR)), wMax = Math.min(110, (right - left) * 0.72);
          const frvp = computeFRVP(group, t1, t2, 18);
          if (!frvp) continue;
          const maxV = Math.max(1, frvp.pocVolume);
          for (let bi = 0; bi < frvp.bins.length; bi++) {
            const bin = frvp.bins[bi], y1 = this.series.priceToCoordinate(bin.priceHigh), y2 = this.series.priceToCoordinate(bin.priceLow);
            if (y1 === null || y2 === null) continue;
            const bh = Math.max(2, Math.abs(Number(y2) - Number(y1)) - 1), yp = Math.min(Number(y1), Number(y2));
            const ratio = bin.totalVolume / maxV;
            ctx.fillStyle = style === "tpo" ? `rgba(56, 189, 248, ${0.22 + ratio * 0.45})` : (bin.priceMid >= frvp.valPrice && bin.priceMid <= frvp.vahPrice ? "rgba(41,98,255,0.48)" : "rgba(100,116,139,0.32)");
            ctx.fillRect(left, yp, Math.max(2, ratio * wMax), bh);
            if (style === "tpo" && wMax >= 24 && bh >= 9) {
              ctx.fillStyle = "#e2e8f0"; ctx.font = "9px monospace";
              ctx.fillText(String.fromCharCode(65 + (bi % 24)), left + 2, yp + bh - 1);
            }
          }
          const pocY = this.series.priceToCoordinate(frvp.pocPrice);
          if (pocY !== null) {
            ctx.strokeStyle = "#facc15"; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(left, Number(pocY)); ctx.lineTo(right, Number(pocY)); ctx.stroke();
          }
        }
        ctx.restore();
      }
    });
  }
}

class ChartStyleView implements IPrimitivePaneView {
  private st: StyleOverlayState = { style: "candles", bars: [], pfColumns: [], upColor: "#26a69a", downColor: "#ef5350" };
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  setContext(st: StyleOverlayState, chart: IChartApi | null, series: ISeriesApi<SeriesType, Time> | null) {
    this.st = st; this.chart = chart; this.series = series;
  }
  zOrder(): PrimitivePaneViewZOrder { return "normal"; }
  renderer(): IPrimitivePaneRenderer | null {
    return this.chart && this.series && this.st.bars.length ? new ChartStyleRenderer(this.st, this.chart, this.series) : null;
  }
}

export class ChartStylePrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private view = new ChartStyleView();
  private st: StyleOverlayState = { style: "candles", bars: [], pfColumns: [], upColor: "#26a69a", downColor: "#ef5350" };

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.chart = param.chart; this.series = param.series; this.requestUpdate = param.requestUpdate;
    this.view.setContext(this.st, this.chart, this.series);
  }
  detached(): void { this.chart = null; this.series = null; this.requestUpdate = null; }
  paneViews(): readonly IPrimitivePaneView[] { return [this.view]; }
  setData(st: StyleOverlayState): void {
    this.st = st;
    this.view.setContext(st, this.chart, this.series);
    this.requestUpdate?.();
  }
}
