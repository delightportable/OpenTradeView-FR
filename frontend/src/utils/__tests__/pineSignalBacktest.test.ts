import { describe, expect, it } from "vitest";
import type { Bar, PineLabelDrawing, PineShapePoint } from "../../types/market";
import { simulateIndicatorSignalBacktest } from "../pineSignalBacktest";

function makeBars(closes: number[], stepSec = 300): Bar[] {
  const baseTs = 1796000000;
  return closes.map((close, idx) => ({
    ts: baseTs + idx * stepSec,
    open: close,
    high: close + 0.5,
    low: close - 0.5,
    close,
    volume: 10000,
    session: "regular",
    trade_date: "2026-12-03",
  }));
}

function makeShape(time: number, title: string, text: string): PineShapePoint {
  return {
    title,
    time,
    location: "BelowBar",
    shape: "shape_triangle_up",
    color: "#0FBF9F",
    text,
    textcolor: "#ffffff",
    size: "small",
  };
}

describe("pineSignalBacktest", () => {
  it("Peut appairer les signaux style ASM Pro BUY / EXIT / SELL+ en exécutions complètes, performances et courbe de valeur nette", () => {
    const bars = makeBars([100, 102, 108, 110, 106, 98, 95, 97]);
    const shapes: PineShapePoint[] = [
      // Le point de stop « S » ne doit pas être mal interprété comme un signal short
      makeShape(bars[0].ts, "Sweep Low", "S"),
      // Trade 1 : Short 102 -> 110, clôturer Long (profit)
      makeShape(bars[1].ts, "Long Entry", "BUY"),
      makeShape(bars[3].ts, "Exit Long", "EXIT L"),
      // Trade 2 : forte période autorisée pour les alertes 106 -> 98, clôturer Short (profit)
      makeShape(bars[4].ts, "Strong Short", "SELL+"),
      makeShape(bars[5].ts, "Exit Short", "EXIT S"),
    ];

    const res = simulateIndicatorSignalBacktest({
      bars,
      shapes,
      labels: [],
      code: 'indicator("Apex Signal Matrix Pro")',
      initialCash: 100_000,
      commissionRate: 0.001,
      slippageBps: 2,
    });

    expect(res).not.toBeNull();
    expect(res!.trades).toHaveLength(2);
    expect(res!.trades[0].side).toBe("long");
    expect(res!.trades[0].pnl).toBeGreaterThan(0);
    expect(res!.trades[1].side).toBe("short");
    expect(res!.trades[1].pnl).toBeGreaterThan(0);
    expect(res!.metrics.total_trades).toBe(2);
    expect(res!.metrics.win_rate_pct).toBe(100);
    expect(res!.metrics.final_equity).toBeGreaterThan(100_000);
    expect(res!.equityCurve).toHaveLength(bars.length);
    expect(res!.markers).toHaveLength(4);
  });

  it("Prend en charge les signaux de renversement (position longue encounterant SELL → clôture du long et ouverture du short) et l'analyse complémentaire des étiquettes", () => {
    const bars = makeBars([100, 110, 100, 90]);
    const labels: PineLabelDrawing[] = [
      { id: 1, x: 0, y: 99, text: "BUY 75%\nRR 2 | C 72%", color: "#0fbf9f", textcolor: "#fff", xloc: "bar_index", yloc: "price", style: "style_label_up", size: "small" },
      { id: 2, x: 1, y: 111, text: "SELL 78%\nRR 2 | C 74%", color: "#ff5d73", textcolor: "#fff", xloc: "bar_index", yloc: "price", style: "style_label_down", size: "small" },
      { id: 3, x: 2, y: 99, text: "EXIT SHORT\nTrail/edge break", color: "#f7b801", textcolor: "#000", xloc: "bar_index", yloc: "price", style: "style_label_up", size: "tiny" },
    ];

    const res = simulateIndicatorSignalBacktest({
      bars,
      shapes: [],
      labels,
      initialCash: 100_000,
      commissionRate: 0,
      slippageBps: 0,
    });

    expect(res).not.toBeNull();
    expect(res!.trades).toHaveLength(2);
    expect(res!.trades[0].side).toBe("long");
    expect(res!.trades[0].entry_price).toBe(100);
    expect(res!.trades[0].exit_price).toBe(110);
    expect(res!.trades[1].side).toBe("short");
    expect(res!.trades[1].entry_price).toBe(110);
    expect(res!.trades[1].exit_price).toBe(100);
  });

  it("Les indicateurs de dessin pur retournent null sans signal achat/vente ; les indicateurs de signal à 0 déclenchement sur la période courante retournent 0 trades (résultat valide)", () => {
    const bars = makeBars([100, 101, 102]);
    expect(
      simulateIndicatorSignalBacktest({
        bars,
        shapes: [],
        labels: [],
        code: 'indicator("EMA Ribbon")\nplot(ta.ema(close, 20))',
        initialCash: 100_000,
        commissionRate: 0.001,
        slippageBps: 2,
      })
    ).toBeNull();

    const zeroTradeRes = simulateIndicatorSignalBacktest({
      bars,
      shapes: [],
      labels: [],
      code: 'indicator("Signal")\nplotshape(false, text="BUY")',
      initialCash: 100_000,
      commissionRate: 0.001,
      slippageBps: 2,
    });
    expect(zeroTradeRes).not.toBeNull();
    expect(zeroTradeRes!.metrics.total_trades).toBe(0);
    expect(zeroTradeRes!.metrics.final_equity).toBe(100_000);
  });
});
