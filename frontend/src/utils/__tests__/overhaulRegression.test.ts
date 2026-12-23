import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../services/api";
import { useAppStore } from "../../store/useAppStore";
import type { Bar, IndicatorConfig } from "../../types/market";
import {
  IncrementalIndicatorSession,
  calcATR,
  calcBollinger,
  calcEMA,
  calcKDJ,
  calcMACD,
  calcRSI,
  calcSMA,
  calcVWAP,
} from "../indicators";
import {
  createInitialReplayAccount,
  evaluateBarStopTake,
  openReplayPosition,
} from "../replayEngine";

function makeBars(count: number, startTs = 1700000000): Bar[] {
  return Array.from({ length: count }, (_, i) => {
    const wave = Math.sin(i * 0.23) * 4 + (i % 5) * 0.4;
    const base = 120 + i * 0.15 + wave;
    return {
      ts: startTs + i * 300,
      open: Number((base - 0.5).toFixed(4)),
      high: Number((base + 1.8).toFixed(4)),
      low: Number((base - 1.6).toFixed(4)),
      close: Number((base + 0.35).toFixed(4)),
      volume: 1000 + (i % 17) * 125,
      session: "regular",
      trade_date: i < Math.floor(count / 2) ? "2026-12-07" : "2026-12-08",
    };
  });
}

function lastVal<T extends { value: number }>(arr: T[]): number {
  return arr[arr.length - 1].value;
}

describe("Tests de régression Top-Engineer Overhaul", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("calcRSI retourne strictement 50 sur une série de prix horizontale à volatilité nulle (pas de NaN division par zéro ni de 100 gonflé)", () => {
    const flatBars: Bar[] = Array.from({ length: 40 }, (_, i) => ({
      ts: 1700000000 + i * 300,
      open: 100,
      high: 100,
      low: 100,
      close: 100,
      volume: 500,
      session: "regular",
      trade_date: "2026-12-07",
    }));
    const rsi = calcRSI(flatBars, 14);
    expect(rsi.length).toBeGreaterThan(20);
    for (const pt of rsi) {
      expect(Number.isFinite(pt.value)).toBe(true);
      expect(pt.value).toBe(50);
    }
  });

  it("evaluateBarStopTake exécute au prix d'ouverture de gap pour long/short, et le SL déclenché en premier sur la même bougie est priorisé (conservateur)", () => {
    const entryBar: Bar = {
      ts: 1700000000, open: 100, high: 101, low: 99, close: 100,
      volume: 100, session: "regular", trade_date: "2026-12-07",
    };

    // 1. Position long : gap baissier traversant le SL (95) — exécution au prix d'ouverture 88 (et non au SL théorique 95)
    const longInit = openReplayPosition(createInitialReplayAccount(100000), "long", 10, entryBar, 5, 10);
    const longGapSl = evaluateBarStopTake(longInit, {
      ts: 1700000300, open: 88, high: 97, low: 87, close: 96,
      volume: 100, session: "regular", trade_date: "2026-12-07",
    });
    expect(longGapSl.position).toBeNull();
    expect(longGapSl.trades[0].reason).toBe("sl");
    expect(longGapSl.trades[0].exitPrice).toBe(88);

    // 2. Position long : gap haussier traversant le TP (110) sans toucher le SL — take profit au prix d'ouverture 114
    const longGapTp = evaluateBarStopTake(longInit, {
      ts: 1700000300, open: 114, high: 115, low: 112, close: 113,
      volume: 100, session: "regular", trade_date: "2026-12-07",
    });
    expect(longGapTp.trades[0].reason).toBe("tp");
    expect(longGapTp.trades[0].exitPrice).toBe(114);

    // 3. Position short : gap haussier traversant le SL (105) et balayant le TP (90) sur la même bougie — approche conservatrice : stop loss au prix d'ouverture 112
    const shortInit = openReplayPosition(createInitialReplayAccount(100000), "short", 10, entryBar, 5, 10);
    const shortBoth = evaluateBarStopTake(shortInit, {
      ts: 1700000300, open: 112, high: 113, low: 85, close: 89,
      volume: 100, session: "regular", trade_date: "2026-12-07",
    });
    expect(shortBoth.trades[0].reason).toBe("sl");
    expect(shortBoth.trades[0].exitPrice).toBe(112);

    // 4. Position short : gap baissier traversant le TP (90) — take profit au prix d'ouverture 84
    const shortGapTp = evaluateBarStopTake(shortInit, {
      ts: 1700000300, open: 84, high: 88, low: 83, close: 85,
      volume: 100, session: "regular", trade_date: "2026-12-07",
    });
    expect(shortGapTp.trades[0].reason).toBe("tp");
    expect(shortGapTp.trades[0].exitPrice).toBe(84);
  });

  it("Les indicateurs O(N) et IncrementalIndicatorSession maintiennent une erreur < 1e-9 vs recalcul complet lors des mises à jour in-place et de l'ajout de nouvelles bougies", () => {
    const baseBars = makeBars(120);
    const allIndicators: IndicatorConfig[] = [
      { id: "ma1", kind: "MA", name: "MA", pane: "main", visible: true, params: { p1: 5, p2: 20 } },
      { id: "ema1", kind: "EMA", name: "EMA", pane: "main", visible: true, params: { p1: 12, p2: 26 } },
      { id: "boll1", kind: "BOLL", name: "BOLL", pane: "main", visible: true, params: { period: 20, mult: 2 } },
      { id: "vwap1", kind: "VWAP", name: "VWAP", pane: "main", visible: true, params: {} },
      { id: "macd1", kind: "MACD", name: "MACD", pane: "sub", visible: true, params: { fast: 12, slow: 26, signal: 9 } },
      { id: "rsi1", kind: "RSI", name: "RSI", pane: "sub", visible: true, params: { period: 14 } },
      { id: "kdj1", kind: "KDJ", name: "KDJ", pane: "sub", visible: true, params: { n: 9, m1: 3, m2: 3 } },
      { id: "atr1", kind: "ATR", name: "ATR", pane: "sub", visible: true, params: { period: 14 } },
    ];

    const session = new IncrementalIndicatorSession(baseBars, allIndicators);

    const assertMatchesFull = (bars: Bar[], label: string) => {
      const snap = session.updateTail(bars[bars.length - 1]);
      expect(Math.abs(snap.ma.ma1[0].value - lastVal(calcSMA(bars, 5))), `${label} MA5`).toBeLessThan(1e-9);
      expect(Math.abs(snap.ma.ma1[1].value - lastVal(calcSMA(bars, 20))), `${label} MA20`).toBeLessThan(1e-9);
      expect(Math.abs(snap.ema.ema1[0].value - lastVal(calcEMA(bars, 12))), `${label} EMA12`).toBeLessThan(1e-9);
      expect(Math.abs(snap.ema.ema1[1].value - lastVal(calcEMA(bars, 26))), `${label} EMA26`).toBeLessThan(1e-9);

      const fullBoll = calcBollinger(bars, 20, 2);
      expect(Math.abs(snap.boll.boll1!.upper.value - lastVal(fullBoll.upper)), `${label} BOLL upper`).toBeLessThan(1e-9);
      expect(Math.abs(snap.boll.boll1!.middle.value - lastVal(fullBoll.middle)), `${label} BOLL mid`).toBeLessThan(1e-9);
      expect(Math.abs(snap.boll.boll1!.lower.value - lastVal(fullBoll.lower)), `${label} BOLL lower`).toBeLessThan(1e-9);

      expect(Math.abs(snap.vwap.vwap1!.value - lastVal(calcVWAP(bars))), `${label} VWAP`).toBeLessThan(1e-9);

      const fullMacd = calcMACD(bars, 12, 26, 9);
      expect(Math.abs(snap.macd.macd1!.dif.value - lastVal(fullMacd.dif)), `${label} DIF`).toBeLessThan(1e-9);
      expect(Math.abs(snap.macd.macd1!.dea.value - lastVal(fullMacd.dea)), `${label} DEA`).toBeLessThan(1e-9);
      expect(Math.abs(snap.macd.macd1!.hist.value - lastVal(fullMacd.hist)), `${label} HIST`).toBeLessThan(1e-9);

      expect(Math.abs(snap.rsi.rsi1!.value - lastVal(calcRSI(bars, 14))), `${label} RSI`).toBeLessThan(1e-9);

      const fullKdj = calcKDJ(bars, 9, 3, 3);
      expect(Math.abs(snap.kdj.kdj1!.k.value - lastVal(fullKdj.k)), `${label} K`).toBeLessThan(1e-9);
      expect(Math.abs(snap.kdj.kdj1!.d.value - lastVal(fullKdj.d)), `${label} D`).toBeLessThan(1e-9);
      expect(Math.abs(snap.kdj.kdj1!.j.value - lastVal(fullKdj.j)), `${label} J`).toBeLessThan(1e-9);

      expect(Math.abs(snap.atr.atr1!.value - lastVal(calcATR(bars, 14))), `${label} ATR`).toBeLessThan(1e-9);
    };

    // 1. Ticks de queue au même horodatage jitter sur place N fois (ne doivent pas polluer l'état avant récursion)
    const tick1 = baseBars.slice();
    tick1[tick1.length - 1] = { ...tick1[tick1.length - 1], high: 155, close: 152, volume: 4200 };
    assertMatchesFull(tick1, "same-bar-tick-1");

    const tick2 = baseBars.slice();
    tick2[tick2.length - 1] = { ...tick2[tick2.length - 1], low: 110, close: 118, volume: 6500 };
    assertMatchesFull(tick2, "same-bar-tick-2");

    // 2. Nouvel horodatage ajoutant une bougie (l'état doit d'abord valider solidement tick2 avant de récursionner la nouvelle bougie)
    const appended = tick2.concat({
      ts: tick2[tick2.length - 1].ts + 300,
      open: 118, high: 129, low: 117, close: 127.5, volume: 3100,
      session: "regular", trade_date: "2026-12-09",
    });
    assertMatchesFull(appended, "append-new-bar");
  });

  it("En mode relecture, upsertLiveBar isole strictement le panneau cible et loadPaneData concurrent rejette les réponses expirées", async () => {
    const initialSnap = useAppStore.getState();
    const seedBar: Bar = {
      ts: 1764700200, open: 100, high: 102, low: 99, close: 101,
      volume: 500, session: "regular", trade_date: "2025-12-02",
    };

    useAppStore.setState({
      activePaneId: "pane-1",
      panes: [{ ...initialSnap.panes[0], id: "pane-1", symbol: "AAPL", interval: "5m", sessionMode: "eth", bars: [seedBar] }],
      replay: { ...initialSnap.replay, active: true, paneId: "pane-1", cutoffIndex: 0 },
    });

    // Pendant la relecture : push d'une nouvelle bougie du même actif — doit être entièrement ignoré
    useAppStore.getState().upsertLiveBar("AAPL", "5m", { ...seedBar, ts: 1764700500, close: 115 });
    expect(useAppStore.getState().panes[0].bars).toHaveLength(1);
    expect(useAppStore.getState().panes[0].bars[0].close).toBe(101);

    // Après sortie de relecture : test de protection concurrence loadPaneData (une ancienne requête retardée ne doit pas écraser le nouvel actif)
    useAppStore.setState((s) => ({ replay: { ...s.replay, active: false, paneId: null, cutoffIndex: null } }));

    let resolveSlow!: (v: Awaited<ReturnType<typeof api.getBars>>) => void;
    let firstSignal: AbortSignal | undefined;
    const slowPromise = new Promise<Awaited<ReturnType<typeof api.getBars>>>((r) => { resolveSlow = r; });

    vi.spyOn(api, "getDrawings").mockResolvedValue([]);
    vi.spyOn(api, "getSummary").mockResolvedValue({ symbol: "TSLA", name: "TSLA" } as never);
    vi.spyOn(api, "getEvents").mockResolvedValue([]);
    vi.spyOn(api, "getBars").mockImplementation((sym, _iv, _sm, _rf, opts) => {
      if (sym === "NVDA") {
        firstSignal = opts?.signal;
        return slowPromise;
      }
      return Promise.resolve({
        symbol: sym, interval: "5m", session_mode: "eth", market_type: "us_equity",
        cache_hit: false, has_more: false,
        bars: [{ ...seedBar, ts: 1764700900, close: 333 }],
      });
    });

    useAppStore.setState((s) => ({ panes: [{ ...s.panes[0], symbol: "NVDA", bars: [] }] }));
    const p1 = useAppStore.getState().loadPaneData("pane-1", false);
    useAppStore.setState((s) => ({ panes: [{ ...s.panes[0], symbol: "TSLA", bars: [] }] }));
    const p2 = useAppStore.getState().loadPaneData("pane-1", false);

    await p2;
    expect(firstSignal?.aborted).toBe(true);
    expect(useAppStore.getState().panes[0].symbol).toBe("TSLA");
    expect(useAppStore.getState().panes[0].bars[0].close).toBe(333);

    // Même si la Promise de l'ancienne requête ne résout qu'à ce moment, elle ne doit pas polluer l'état TSLA
    resolveSlow({
      symbol: "NVDA", interval: "5m", session_mode: "eth", market_type: "us_equity",
      cache_hit: false, has_more: false,
      bars: [{ ...seedBar, ts: 1764700500, close: 999 }],
    });
    await p1;
    expect(useAppStore.getState().panes[0].symbol).toBe("TSLA");
    expect(useAppStore.getState().panes[0].bars[0].close).toBe(333);

    useAppStore.setState({ panes: initialSnap.panes, activePaneId: initialSnap.activePaneId, replay: initialSnap.replay });
  });
});
