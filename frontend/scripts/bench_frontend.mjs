import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import * as indicators from "../src/utils/indicators.ts";
import { createInitialReplayAccount, openReplayPosition, evaluateBarStopTake } from "../src/utils/replayEngine.ts";

const SRC_DIR = path.resolve(import.meta.dirname, "../src");

function walkFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      out.push(...walkFiles(full, exts));
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

function countFrontendLoc() {
  const files = walkFiles(SRC_DIR, [".ts", ".tsx", ".css"]);
  let lines = 0;
  let unselectedStoreFiles = 0;
  let unselectedStoreCalls = 0;
  for (const f of files) {
    const txt = fs.readFileSync(f, "utf-8");
    lines += txt.split("\n").length;
    if (f.endsWith(".tsx")) {
      const m = txt.match(/useAppStore\(\s*\)/g);
      if (m && m.length > 0) {
        unselectedStoreFiles++;
        unselectedStoreCalls += m.length;
      }
    }
  }
  return { files: files.length, lines, unselectedStoreFiles, unselectedStoreCalls };
}

function makeBars(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const c = 100 + Math.sin(i / 20) * 10 + i * 0.005;
    out.push({
      ts: 1700000000 + i * 60,
      open: c - 0.5,
      high: c + 1.0,
      low: c - 1.0,
      close: c,
      volume: 1000 + (i % 500),
      session: "regular",
      trade_date: "2024-01-" + String(1 + (i % 28)).padStart(2, "0"),
    });
  }
  return out;
}

function benchIndicators() {
  const bars = makeBars(10000);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) indicators.calcBollinger(bars, 200, 2);
  const boll200Ms = (performance.now() - t0) / 20;

  const t1 = performance.now();
  for (let i = 0; i < 20; i++) indicators.calcKDJ(bars, 50, 3, 3);
  const kdj50Ms = (performance.now() - t1) / 20;

  // Simuler un tick temps réel (10 000 bougies existantes ; jitter de queue mettant à jour les 8 familles d'indicateurs)
  let singleTickMs = 0;
  if (typeof indicators.IncrementalIndicatorSession === "function") {
    const sess = new indicators.IncrementalIndicatorSession(bars, [
      { id: "ma", kind: "MA", name: "MA", pane: "main", visible: true, params: { p1: 20, p2: 60 } },
      { id: "ema", kind: "EMA", name: "EMA", pane: "main", visible: true, params: { p1: 20 } },
      { id: "boll", kind: "BOLL", name: "BOLL", pane: "main", visible: true, params: { period: 200, mult: 2 } },
      { id: "vwap", kind: "VWAP", name: "VWAP", pane: "main", visible: true, params: {} },
      { id: "macd", kind: "MACD", name: "MACD", pane: "sub", visible: true, params: { fast: 12, slow: 26, signal: 9 } },
      { id: "rsi", kind: "RSI", name: "RSI", pane: "sub", visible: true, params: { period: 14 } },
      { id: "kdj", kind: "KDJ", name: "KDJ", pane: "sub", visible: true, params: { n: 50, m1: 3, m2: 3 } },
      { id: "atr", kind: "ATR", name: "ATR", pane: "sub", visible: true, params: { period: 14 } },
    ]);
    const t2 = performance.now();
    for (let k = 0; k < 1000; k++) {
      sess.updateTail({ ...bars[bars.length - 1], close: 150 + (k % 5) * 0.1 });
    }
    singleTickMs = (performance.now() - t2) / 1000;
  } else {
    const t2 = performance.now();
    for (let k = 0; k < 20; k++) {
      indicators.calcSMA(bars, 20);
      indicators.calcSMA(bars, 60);
      indicators.calcEMA(bars, 20);
      indicators.calcBollinger(bars, 200, 2);
      indicators.calcVWAP(bars);
      indicators.calcMACD(bars, 12, 26, 9);
      indicators.calcRSI(bars, 14);
      indicators.calcKDJ(bars, 50, 3, 3);
      indicators.calcATR(bars, 14);
    }
    singleTickMs = (performance.now() - t2) / 20;
  }

  return {
    boll200_10k_ms: Number(boll200Ms.toFixed(3)),
    kdj50_10k_ms: Number(kdj50Ms.toFixed(3)),
    tick_all_indicators_ms: Number(singleTickMs.toFixed(4)),
  };
}

function checkEdgeCases() {
  const flatBars = Array.from({ length: 20 }, (_, i) => ({
    ts: 1700000000 + i * 60,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
    volume: 100,
    session: "regular",
    trade_date: "2024-01-01",
  }));
  const rsi = indicators.calcRSI(flatBars, 14);
  const flatRsi = rsi[rsi.length - 1]?.value;

  let acc = createInitialReplayAccount(100000);
  acc = openReplayPosition(
    acc,
    "long",
    100,
    { ts: 1, open: 100, high: 101, low: 99, close: 100, volume: 10, session: "regular", trade_date: "2024-01-01" },
    5,
    10
  );
  acc = evaluateBarStopTake(acc, {
    ts: 2,
    open: 80,
    high: 82,
    low: 79,
    close: 81,
    volume: 10,
    session: "regular",
    trade_date: "2024-01-02",
  });
  const gapExitPrice = acc.trades[0]?.exitPrice;

  return { flatRsi, gapExitPrice };
}

function measureDistSize() {
  const distAssets = path.resolve(import.meta.dirname, "../dist/assets");
  if (!fs.existsSync(distAssets)) return { totalJsKb: 0, maxChunkKb: 0 };
  const jsFiles = fs.readdirSync(distAssets).filter((f) => f.endsWith(".js"));
  const sizes = jsFiles.map((f) => fs.statSync(path.join(distAssets, f)).size / 1024);
  return {
    chunks: jsFiles.length,
    totalJsKb: Number(sizes.reduce((a, b) => a + b, 0).toFixed(2)),
    maxChunkKb: Number((sizes.length ? Math.max(...sizes) : 0).toFixed(2)),
  };
}

console.log("=== FRONTEND BENCHMARK ===");
console.log("LOC:", countFrontendLoc());
console.log("Indicators:", benchIndicators());
console.log("Checks:", checkEdgeCases());
console.log("Dist:", measureDistSize());
