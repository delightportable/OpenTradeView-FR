import type { IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, PrimitivePaneViewZOrder, SeriesAttachedParameter, SeriesType, Time } from "lightweight-charts";
import type { Bar } from "../types/market";

interface SessionStrip { x1: number; x2: number; color: string; }
const SESSION_COLORS: Record<string, string> = {
  overnight: "rgba(99, 102, 241, 0.11)", pre: "rgba(245, 158, 11, 0.09)", post: "rgba(139, 92, 246, 0.09)",
};

class SessionHighlightRenderer implements IPrimitivePaneRenderer {
  constructor(private strips: SessionStrip[]) {}
  draw(): void {}
  drawBackground(target: Parameters<NonNullable<IPrimitivePaneRenderer["drawBackground"]>>[0]): void {
    if (!this.strips.length) return;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      for (const s of this.strips) { context.fillStyle = s.color; context.fillRect(s.x1, 0, Math.max(1, s.x2 - s.x1), mediaSize.height); }
    });
  }
}

class SessionHighlightView implements IPrimitivePaneView {
  private strips: SessionStrip[] = [];
  setStrips(strips: SessionStrip[]) { this.strips = strips; }
  zOrder(): PrimitivePaneViewZOrder { return "bottom"; }
  renderer(): IPrimitivePaneRenderer | null { return this.strips.length ? new SessionHighlightRenderer(this.strips) : null; }
}

export class SessionHighlightPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private view = new SessionHighlightView();
  private bars: Bar[] = [];
  private enabled = true;

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void { this.chart = param.chart; this.series = param.series; this.requestUpdate = param.requestUpdate; this.updateAllViews(); }
  detached(): void { this.chart = null; this.series = null; this.requestUpdate = null; }
  setData(bars: Bar[], enabled: boolean): void { this.bars = bars; this.enabled = enabled; this.updateAllViews(); this.requestUpdate?.(); }
  paneViews(): readonly IPrimitivePaneView[] { return [this.view]; }

  updateAllViews(): void {
    if (!this.chart || !this.series || !this.enabled || !this.bars.length) { this.view.setStrips([]); return; }
    const tsApi = this.chart.timeScale(), strips: SessionStrip[] = [];
    let currentColor: string | null = null, startX = 0, lastX = 0, halfBarWidth = 3;
    if (this.bars.length >= 2) {
      const c1 = tsApi.timeToCoordinate(this.bars[this.bars.length - 2].ts as Time), c2 = tsApi.timeToCoordinate(this.bars[this.bars.length - 1].ts as Time);
      if (c1 !== null && c2 !== null && c2 > c1) halfBarWidth = Math.max(1, (c2 - c1) / 2);
    }
    for (const bar of this.bars) {
      const color = SESSION_COLORS[bar.session] ?? null, x = tsApi.timeToCoordinate(bar.ts as Time);
      if (x === null) continue;
      if (color === currentColor) { if (currentColor !== null) lastX = x + halfBarWidth; }
      else {
        if (currentColor !== null) strips.push({ x1: startX, x2: lastX, color: currentColor });
        currentColor = color;
        if (color !== null) { startX = x - halfBarWidth; lastX = x + halfBarWidth; }
      }
    }
    if (currentColor !== null) strips.push({ x1: startX, x2: lastX, color: currentColor });
    this.view.setStrips(strips);
  }
}
