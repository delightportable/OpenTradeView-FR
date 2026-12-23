import { describe, expect, it } from "vitest";
import type { Bar } from "../../types/market";
import { calcATR, calcBollinger, calcEMA, calcKDJ, calcMACD, calcRSI, calcSMA, calcVWAP, toHeikinAshi } from "../indicators";

function makeBars(count: number): Bar[] {
  return Array.from({ length: count }, (_, i) => ({
    ts: 1700000000 + i * 300,
    open: 100 + i,
    high: 103 + i,
    low: 98 + i,
    close: 101 + i,
    volume: 1000 + i * 10,
    session: "regular",
    trade_date: i < 15 ? "2026-12-07" : "2026-12-08",
  }));
}

describe("technical indicators", () => {
  it("computes SMA and EMA accurately", () => {
    const bars = makeBars(10);
    const sma = calcSMA(bars, 5);
    expect(sma).toHaveLength(6);
    expect(sma[0].value).toBeCloseTo((101 + 102 + 103 + 104 + 105) / 5, 5);

    const ema = calcEMA(bars, 5);
    expect(ema).toHaveLength(6);
    expect(ema[ema.length - 1].value).toBeGreaterThan(ema[0].value);
  });

  it("computes Bollinger Bands, VWAP, MACD, RSI, KDJ, ATR, and Heikin Ashi", () => {
    const bars = makeBars(40);
    const boll = calcBollinger(bars, 20, 2);
    expect(boll.upper).toHaveLength(21);
    expect(boll.upper[0].value).toBeGreaterThan(boll.middle[0].value);
    expect(boll.lower[0].value).toBeLessThan(boll.middle[0].value);

    const vwap = calcVWAP(bars);
    expect(vwap).toHaveLength(40);

    const macd = calcMACD(bars);
    expect(macd.dif).toHaveLength(40);
    expect(macd.hist).toHaveLength(40);

    const rsi = calcRSI(bars, 14);
    expect(rsi.length).toBeGreaterThan(20);
    expect(rsi[rsi.length - 1].value).toBeCloseTo(100, 1);

    const kdj = calcKDJ(bars);
    expect(kdj.k).toHaveLength(40);

    const atr = calcATR(bars, 14);
    expect(atr.length).toBeGreaterThan(20);
    expect(atr[0].value).toBeGreaterThan(0);

    const ha = toHeikinAshi(bars);
    expect(ha).toHaveLength(40);
  });
});
