import { describe, expect, it, vi } from "vitest";
import { api } from "../../services/api";
import * as pineRunner from "../../utils/pineRunner";
import { useAppStore } from "../useAppStore";
import type { Bar, MountedScriptOverlay, Quote } from "../../types/market";

describe("Store d'état de marché temps réel et de bougies incrémentales", () => {
  it("upsertQuote enregistre la direction de la variation et met à jour lastTickAt", () => {
    const store = useAppStore.getState();
    const baseQuote: Quote = {
      symbol: "BTC-USD",
      name: "BTC-USD",
      price: 95000,
      prev_close: 94000,
      change: 1000,
      change_percent: 1.06,
      market_type: "crypto",
      session: "24x7",
      session_label: "7×24",
      currency: "USD",
      updated_at: 1764700000,
    };
    store.upsertQuote(baseQuote);
    expect(useAppStore.getState().quotes["BTC-USD"]?.price).toBe(95000);
    expect(useAppStore.getState().quoteDirections["BTC-USD"]).toBeUndefined();

    store.upsertQuote({ ...baseQuote, price: 95120, updated_at: 1764700001 });
    expect(useAppStore.getState().quoteDirections["BTC-USD"]?.dir).toBe("up");

    store.upsertQuote({ ...baseQuote, price: 94980, updated_at: 1764700002 });
    expect(useAppStore.getState().quoteDirections["BTC-USD"]?.dir).toBe("down");
    expect(useAppStore.getState().streamStatus.lastTickAt).toBeGreaterThan(0);

    // Un horodatage plus ancien ou un push retardé ne doit pas écraser le cours temps réel actuel le plus récent
    store.upsertQuote({ ...baseQuote, price: 91000, updated_at: 1764699999 });
    expect(useAppStore.getState().quotes["BTC-USD"]?.price).toBe(94980);
    expect(useAppStore.getState().quotes["BTC-USD"]?.updated_at).toBe(1764700002);
  });

  it("upsertLiveBar supporte la mise à jour in-place au même horodatage et l'ajout de nouvelles périodes, avec respect du filtre RTH", () => {
    const pane = useAppStore.getState().panes[0];
    const seed: Bar = {
      ts: 1764700200,
      open: 150,
      high: 151,
      low: 149.5,
      close: 150.5,
      volume: 100,
      session: "regular",
      trade_date: "2025-12-02",
    };
    useAppStore.setState((s) => ({
      panes: s.panes.map((p, idx) =>
        idx === 0 ? { ...p, symbol: "AAPL", interval: "5m", marketType: "us_equity", sessionMode: "rth", bars: [seed] } : p
      ),
    }));

    // En mode RTH, les barres temps réel post-clôture doivent être filtrées
    useAppStore.getState().upsertLiveBar("AAPL", "5m", {
      ...seed,
      ts: 1764700500,
      close: 152,
      session: "post",
    });
    expect(useAppStore.getState().panes[0].bars).toHaveLength(1);

    // Même ts : écraser la dernière bougie
    useAppStore.getState().upsertLiveBar("AAPL", "5m", {
      ...seed,
      high: 152.5,
      close: 152.2,
      volume: 220,
    });
    expect(useAppStore.getState().panes[0].bars).toHaveLength(1);
    expect(useAppStore.getState().panes[0].bars[0].close).toBe(152.2);

    // Nouveau ts : ajouter une nouvelle bougie
    useAppStore.getState().upsertLiveBar("AAPL", "5m", {
      ...seed,
      ts: 1764700500,
      open: 152.2,
      high: 153,
      low: 152,
      close: 152.8,
      volume: 50,
    });
    expect(useAppStore.getState().panes[0].bars).toHaveLength(2);
    expect(useAppStore.getState().panes[0].bars[1].ts).toBe(1764700500);
    // Restaurer le symbole du pane pour ne pas affecter les autres tests
    useAppStore.setState((s) => ({
      panes: s.panes.map((p, idx) => (idx === 0 ? { ...p, symbol: pane.symbol, interval: pane.interval, bars: pane.bars } : p)),
    }));
  });

  it("setStreamStatus met à jour localement l'état de connexion du flux temps réel", () => {
    useAppStore.getState().setStreamStatus({ connected: true, mode: "live", provider: "yahoo_ws" });
    const st = useAppStore.getState().streamStatus;
    expect(st.connected).toBe(true);
    expect(st.mode).toBe("live");
    expect(st.provider).toBe("yahoo_ws");
  });

  it("loadOlderPaneBars supporte le préfixage dédupliqué de l'historique et synchronise hasMoreHistory", async () => {
    const pane = useAppStore.getState().panes[0];
    const currentBars: Bar[] = [
      { ts: 1764700300, open: 10, high: 11, low: 9, close: 10.5, volume: 100, session: "regular", trade_date: "2025-12-02" },
      { ts: 1764700600, open: 10.5, high: 11.5, low: 10, close: 11, volume: 120, session: "regular", trade_date: "2025-12-02" },
    ];
    useAppStore.setState((s) => ({
      panes: s.panes.map((p, idx) =>
        idx === 0 ? { ...p, symbol: "NVDA", interval: "1d", bars: currentBars, hasMoreHistory: true, loadingOlderBars: false } : p
      ),
    }));

    const spy = vi.spyOn(api, "getBars").mockResolvedValueOnce({
      symbol: "NVDA",
      interval: "1d",
      session_mode: "eth",
      market_type: "us_equity",
      cache_hit: false,
      has_more: false,
      bars: [
        { ts: 1764600000, open: 8, high: 9, low: 7.5, close: 8.5, volume: 80, session: "regular", trade_date: "2025-12-01" },
        // Contient une donnée limite au même horodatage : doit être filtrée par déduplication
        { ts: 1764700300, open: 10, high: 11, low: 9, close: 10.5, volume: 100, session: "regular", trade_date: "2025-12-02" },
      ],
    });

    const added = await useAppStore.getState().loadOlderPaneBars(pane.id);
    expect(added).toBe(1);
    const updated = useAppStore.getState().panes[0];
    expect(updated.bars).toHaveLength(3);
    expect(updated.bars[0].ts).toBe(1764600000);
    expect(updated.hasMoreHistory).toBe(false);
    expect(updated.loadingOlderBars).toBe(false);
    spy.mockRestore();

    useAppStore.setState((s) => ({
      panes: s.panes.map((p, idx) => (idx === 0 ? { ...p, symbol: pane.symbol, interval: pane.interval, bars: pane.bars } : p)),
    }));
  });

  it("upsertLiveBar déclenche le recalcul silencieux des scripts Pine visibles sans flicker, sans omission haute fréquence et respect des filtres", async () => {
    vi.useFakeTimers();
    const origState = useAppStore.getState();
    const pane = origState.panes[0];
    const seedBars: Bar[] = [
      { ts: 1764700200, open: 40, high: 41, low: 39.5, close: 40.5, volume: 1000, session: "overnight", trade_date: "2026-12-04" },
      { ts: 1764700500, open: 40.5, high: 41.2, low: 40.2, close: 40.8, volume: 1200, session: "overnight", trade_date: "2026-12-04" },
    ];
    const initialTable = [{ id: 1, position: "top_right", columns: 2, rows: 1, bgcolor: "#000", frame_color: "#333", frame_width: 1, border_color: "#222", border_width: 1, cells: [[{ text: "BIAS" }, { text: "40.80" }]] }];
    const mountedAsm: MountedScriptOverlay = {
      id: "asm-pro",
      scriptId: "asm-pro",
      name: "ASM Pro",
      shortTitle: "ASM Pro",
      visible: true,
      overlay: true,
      running: false,
      error: null,
      revision: 0,
      inputs: {},
      inputMetas: [],
      plots: [{ title: "EMA", color: "#38bdf8", pane: "main", data: [{ time: 1764700500, value: 40.7 }] }],
      fills: [],
      bgcolors: [],
      barcolors: [],
      shapes: [],
      lines: [],
      labels: [],
      boxes: [],
      tables: initialTable,
      markers: [],
    };

    const runSpy = vi.spyOn(pineRunner, "runPineScript").mockImplementation(async (_code, bars) => {
      const lastClose = bars[bars.length - 1]?.close ?? 0;
      return {
        title: "ASM Pro",
        shortTitle: "ASM Pro",
        overlay: true,
        inputMetas: [],
        plots: [{ title: "EMA", color: "#38bdf8", pane: "main", data: bars.map((b) => ({ time: b.ts, value: b.close })) }],
        fills: [],
        bgcolors: [],
        barcolors: [],
        shapes: [],
        lines: [],
        labels: [],
        boxes: [],
        tables: [{ ...initialTable[0], cells: [[{ text: "BIAS" }, { text: lastClose.toFixed(2) }]] }],
        markers: [],
        trades: [],
        equityCurve: [],
        metrics: null,
        warnings: [],
      };
    });

    try {
      useAppStore.setState((s) => ({
        activePaneId: pane.id,
        scripts: [
          {
            id: "asm-pro",
            name: "ASM Pro",
            engine: "pine",
            code: "//@version=5\nindicator('ASM Pro')\nplot(close)",
            params: {},
            source_url: "",
            inputs: {},
            mounted: true,
            mount_order: 0,
            updated_at: 1764700500,
          },
        ],
        mountedScripts: [mountedAsm],
        panes: s.panes.map((p, idx) => (idx === 0 ? { ...p, symbol: "SOXL", interval: "5m", sessionMode: "eth", marketType: "us_equity", bars: seedBars } : p)),
        replay: { ...s.replay, active: false, paneId: null },
      }));

      // 1. Push haute fréquence continu : mise à jour temps réel de la même bougie (fusion par throttling, le bord final prend la dernière valeur)
      useAppStore.getState().upsertLiveBar("SOXL", "5m", { ...seedBars[1], close: 41.1, high: 41.3 });
      useAppStore.getState().upsertLiveBar("SOXL", "5m", { ...seedBars[1], close: 41.55, high: 41.6 });
      // Pendant l'attente du recalcul silencieux, ne pas vider les tables existantes (zéro flash)
      expect(useAppStore.getState().mountedScripts[0].tables[0].cells[0][1].text).toBe("40.80");
      expect(runSpy).toHaveBeenCalledTimes(0);

      await vi.advanceTimersByTimeAsync(4100);
      expect(runSpy).toHaveBeenCalledTimes(1);
      const afterFirst = useAppStore.getState().mountedScripts[0];
      expect(afterFirst.tables[0].cells[0][1].text).toBe("41.55");
      expect((afterFirst.revision ?? 0)).toBeGreaterThan(0);

      // 2. Recalcul rapide sur nouvelle bougie de clôture (300 ms)
      useAppStore.getState().upsertLiveBar("SOXL", "5m", { ts: 1764700800, open: 41.55, high: 42.0, low: 41.5, close: 41.9, volume: 300, session: "overnight", trade_date: "2026-12-04" });
      await vi.advanceTimersByTimeAsync(350);
      expect(runSpy).toHaveBeenCalledTimes(2);
      const afterSecond = useAppStore.getState().mountedScripts[0];
      expect(afterSecond.tables[0].cells[0][1].text).toBe("41.90");
      expect((afterSecond.revision ?? 0)).toBeGreaterThan(afterFirst.revision ?? 0);

      // 3. Pas de recalcul en mode actif inactif, script masqué ou relecture
      useAppStore.getState().upsertLiveBar("NVDA", "5m", { ts: 1764700800, open: 100, high: 101, low: 99, close: 100.5, volume: 10, session: "overnight", trade_date: "2026-12-04" });
      await vi.advanceTimersByTimeAsync(4200);
      expect(runSpy).toHaveBeenCalledTimes(2);

      useAppStore.setState((s) => ({ mountedScripts: s.mountedScripts.map((m) => ({ ...m, visible: false })) }));
      useAppStore.getState().upsertLiveBar("SOXL", "5m", { ts: 1764700800, open: 41.55, high: 42.5, low: 41.5, close: 42.4, volume: 500, session: "overnight", trade_date: "2026-12-04" });
      await vi.advanceTimersByTimeAsync(4200);
      expect(runSpy).toHaveBeenCalledTimes(2);

      useAppStore.setState((s) => ({
        mountedScripts: s.mountedScripts.map((m) => ({ ...m, visible: true })),
        replay: { ...s.replay, active: true, paneId: pane.id, cutoffIndex: 1 },
      }));
      useAppStore.getState().upsertLiveBar("SOXL", "5m", { ts: 1764701100, open: 42.4, high: 43, low: 42, close: 42.9, volume: 100, session: "overnight", trade_date: "2026-12-04" });
      await vi.advanceTimersByTimeAsync(4200);
      expect(runSpy).toHaveBeenCalledTimes(2);
    } finally {
      runSpy.mockRestore();
      vi.useRealTimers();
      useAppStore.setState({
        scripts: origState.scripts,
        mountedScripts: origState.mountedScripts,
        replay: origState.replay,
        panes: origState.panes,
      });
    }
  });

  it("upsertQuotesBatch fusionne les mises à jour et ignore les pushes de cotations inchangés", () => {
    const base: Quote = {
      symbol: "MSFT",
      name: "Microsoft",
      price: 420.5,
      prev_close: 418.0,
      change: 2.5,
      change_percent: 0.6,
      market_type: "us_equity",
      session: "regular",
      session_label: "Séance",
      currency: "USD",
      updated_at: 1764700100,
    };
    useAppStore.getState().upsertQuotesBatch([base]);
    const refAfterFirst = useAppStore.getState().quotes;
    expect(refAfterFirst["MSFT"]?.price).toBe(420.5);

    // Prix/Variation/Volume identiques et horodatage non avancé -> set() doit être ignoré, la référence quotes reste inchangée
    useAppStore.getState().upsertQuotesBatch([{ ...base, updated_at: 1764700105 }]);
    expect(useAppStore.getState().quotes).toBe(refAfterFirst);

    // Transmission par lots de N actifs
    useAppStore.getState().upsertQuotesBatch([
      { ...base, price: 421.0, change: 3.0, change_percent: 0.72, updated_at: 1764700110 },
      { ...base, symbol: "QQQ", name: "Invesco QQQ", price: 510.2, updated_at: 1764700110 },
    ]);
    expect(useAppStore.getState().quotes["MSFT"]?.price).toBe(421.0);
    expect(useAppStore.getState().quotes["QQQ"]?.price).toBe(510.2);
  });

  it("En arrière-plan, tronque au-delà de 120 bougies et les tableaux de redessin Pine, avec reprise au retour au premier plan ; 3000 bougies max par panneau", async () => {
    const origState = useAppStore.getState();
    const origPane = origState.panes[0];
    const bars3005: Bar[] = Array.from({ length: 3005 }, (_, i) => ({
      ts: 1764000000 + i * 300,
      open: 100,
      high: 101,
      low: 99,
      close: 100.5,
      volume: 10,
      session: "regular",
      trade_date: "2026-12-01",
    }));

    const loadSpy = vi.spyOn(useAppStore.getState(), "loadAllPanesData").mockResolvedValue(undefined);
    try {
      useAppStore.setState((s) => ({
        panes: s.panes.map((p, idx) => (idx === 0 ? { ...p, symbol: "SPY", interval: "5m", bars: bars3005 } : p)),
        mountedScripts: [
          {
            id: "s1",
            scriptId: "s1",
            name: "Test Pine",
            shortTitle: "Test",
            visible: true,
            overlay: true,
            running: false,
            error: null,
            inputs: {},
            inputMetas: [],
            plots: [{ title: "P", color: "#fff", pane: "main", data: [{ time: 1764000000, value: 100 }] }],
            fills: [],
            bgcolors: [],
            barcolors: [],
            shapes: [],
            lines: [],
            labels: [],
            boxes: [],
            tables: [],
            markers: [],
          },
        ],
      }));

      // L'ajout de liveBar déclenche la troncature à la limite MAX_PANE_BARS = 3000
      useAppStore.getState().upsertLiveBar("SPY", "5m", {
        ts: bars3005[bars3005.length - 1].ts + 300,
        open: 101,
        high: 102,
        low: 100,
        close: 101.5,
        volume: 50,
        session: "regular",
        trade_date: "2026-12-02",
      });
      expect(useAppStore.getState().panes[0].bars).toHaveLength(3000);

      // Veille : rogner aux 120 dernières bougies, vider les tableaux lourds Pine
      useAppStore.getState().hibernateBackgroundTab();
      expect(useAppStore.getState().panes[0].bars).toHaveLength(120);
      expect(useAppStore.getState().mountedScripts[0].plots).toHaveLength(0);

      // Retour au premier plan : déclencher loadAllPanesData pour restaurer
      useAppStore.getState().resumeForegroundTab();
      expect(loadSpy).toHaveBeenCalledTimes(1);
    } finally {
      loadSpy.mockRestore();
      useAppStore.setState({
        panes: origState.panes.map((p, idx) => (idx === 0 ? origPane : p)),
        mountedScripts: origState.mountedScripts,
      });
    }
  });

  it("mountScript enregistre computedSymbol/computedInterval pour isoler les anciens prix lors du changement de panneau", async () => {
    const orig = useAppStore.getState();
    const pane1 = {
      ...orig.panes[0],
      id: "pane-soxl",
      symbol: "SOXL",
      interval: "5m" as const,
      bars: [{ ts: 1764700000, open: 32, high: 33, low: 31, close: 32.5, volume: 100, session: "regular" as const, trade_date: "2026-12-15" }],
    };
    const pane2 = {
      ...orig.panes[0],
      id: "pane-nvda",
      symbol: "NVDA",
      interval: "15m" as const,
      bars: [{ ts: 1764700000, open: 120, high: 122, low: 119, close: 121.5, volume: 200, session: "regular" as const, trade_date: "2026-12-15" }],
    };
    const runSpy = vi.spyOn(pineRunner, "runPineScript").mockImplementation(async (_code, _bars, sym) => ({
      title: "Test Overlay",
      shortTitle: "TEST",
      overlay: true,
      inputMetas: [],
      plots: [{ title: "Line", color: "#fff", pane: "main", data: [{ time: 1764700000, value: sym === "SOXL" ? 32.5 : 121.5 }] }],
      fills: [],
      bgcolors: [],
      barcolors: [],
      shapes: [],
      lines: [],
      labels: [],
      boxes: [],
      tables: [],
      markers: [],
      trades: [],
      equityCurve: [],
      metrics: null,
      warnings: [],
    }));
    try {
      useAppStore.setState({
        panes: [pane1, pane2],
        activePaneId: pane1.id,
        scripts: [{ id: "sc-iso", name: "Test Overlay", engine: "pine", code: 'indicator("T")', params: {}, updated_at: 1 }],
        mountedScripts: [],
      });
      await useAppStore.getState().mountScript("sc-iso", { persist: false });
      let ms = useAppStore.getState().mountedScripts[0];
      expect(ms.computedSymbol).toBe("SOXL");
      expect(ms.computedInterval).toBe("5m");
      expect(ms.plots[0].data[0].value).toBe(32.5);

      useAppStore.setState({ activePaneId: pane2.id });
      await useAppStore.getState().mountScript("sc-iso", { persist: false });
      ms = useAppStore.getState().mountedScripts[0];
      expect(ms.computedSymbol).toBe("NVDA");
      expect(ms.computedInterval).toBe("15m");
      expect(ms.plots[0].data[0].value).toBe(121.5);
    } finally {
      runSpy.mockRestore();
      useAppStore.setState({
        panes: orig.panes,
        activePaneId: orig.activePaneId,
        scripts: orig.scripts,
        mountedScripts: orig.mountedScripts,
      });
    }
  });
});
