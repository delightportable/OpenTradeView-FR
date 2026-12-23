import type { Bar } from "../types/market";

function estimateAtrBox(bars: Bar[], period = 14): number {
  if (bars.length < 2) return Math.max(0.01, (bars[0]?.close ?? 100) * 0.005);
  const start = Math.max(1, bars.length - Math.min(bars.length - 1, 60));
  let sum = 0, cnt = 0;
  for (let i = start; i < bars.length; i++) {
    const b = bars[i], pc = bars[i - 1].close;
    sum += Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    cnt++;
  }
  const atr = cnt > 0 ? sum / cnt : 0.01;
  const fallback = Math.max(0.0001, bars[bars.length - 1].close * 0.004);
  return Math.max(fallback, atr * (period > 0 ? 0.9 : 1));
}

function alignTimestamps<T extends { ts: number }>(items: T[], sourceBars: Bar[]): T[] {
  if (!items.length || !sourceBars.length) return [];
  const sliced = items.length > sourceBars.length ? items.slice(items.length - sourceBars.length) : items;
  const offset = sourceBars.length - sliced.length;
  return sliced.map((it, idx) => ({ ...it, ts: sourceBars[offset + idx].ts }));
}

export function toRenkoBars(bars: Bar[], boxSize?: number): Bar[] {
  if (bars.length < 2) return bars;
  const box = Math.max(1e-6, boxSize ?? estimateAtrBox(bars));
  const raw: Bar[] = [];
  let lastLevel = Math.round(bars[0].close / box) * box;
  let dir = 0;
  for (const b of bars) {
    let guard = 0;
    while (b.close >= lastLevel + (dir === -1 ? box * 2 : box) && guard++ < 64) {
      const open = dir === -1 ? lastLevel + box : lastLevel;
      const close = open + box;
      raw.push({ ...b, open, high: close, low: open, close });
      lastLevel = close; dir = 1;
    }
    guard = 0;
    while (b.close <= lastLevel - (dir === 1 ? box * 2 : box) && guard++ < 64) {
      const open = dir === 1 ? lastLevel - box : lastLevel;
      const close = open - box;
      raw.push({ ...b, open, high: open, low: close, close });
      lastLevel = close; dir = -1;
    }
  }
  if (!raw.length) return bars.slice(-1).map((b) => ({ ...b, open: lastLevel, high: Math.max(lastLevel, b.close), low: Math.min(lastLevel, b.close) }));
  return alignTimestamps(raw, bars);
}

export function toLineBreakBars(bars: Bar[], lines = 3): Bar[] {
  if (bars.length < 2) return bars;
  const raw: Bar[] = [];
  let prevOpen = bars[0].close, prevClose = bars[0].close;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], c = b.close;
    const recent = raw.slice(-lines);
    const maxHi = recent.length ? Math.max(...recent.map((r) => Math.max(r.open, r.close))) : Math.max(prevOpen, prevClose);
    const minLo = recent.length ? Math.min(...recent.map((r) => Math.min(r.open, r.close))) : Math.min(prevOpen, prevClose);
    if (c > maxHi) {
      const o = prevClose;
      raw.push({ ...b, open: o, high: c, low: o, close: c });
      prevOpen = o; prevClose = c;
    } else if (c < minLo) {
      const o = prevClose;
      raw.push({ ...b, open: o, high: o, low: c, close: c });
      prevOpen = o; prevClose = c;
    }
  }
  return raw.length ? alignTimestamps(raw, bars) : bars.slice(-1);
}

export interface KagiPoint { time: number; value: number; yang: boolean; }
export function toKagiPoints(bars: Bar[], reversal?: number): KagiPoint[] {
  if (!bars.length) return [];
  const rev = Math.max(1e-6, reversal ?? estimateAtrBox(bars) * 1.4);
  const raw: Array<{ ts: number; value: number; yang: boolean }> = [];
  let dir = 0, extreme = bars[0].close, priorShoulder = bars[0].close, yang = true;
  raw.push({ ts: bars[0].ts, value: extreme, yang });
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], c = b.close;
    if (dir === 0) {
      if (c >= extreme + rev) { dir = 1; extreme = c; yang = true; raw.push({ ts: b.ts, value: c, yang }); }
      else if (c <= extreme - rev) { dir = -1; extreme = c; yang = false; raw.push({ ts: b.ts, value: c, yang }); }
    } else if (dir === 1) {
      if (c > extreme) {
        extreme = c;
        if (!yang && c > priorShoulder) yang = true;
        raw[raw.length - 1] = { ts: b.ts, value: c, yang };
      } else if (c <= extreme - rev) {
        priorShoulder = extreme; dir = -1; extreme = c;
        if (c < priorShoulder) yang = false;
        raw.push({ ts: b.ts, value: c, yang });
      }
    } else {
      if (c < extreme) {
        extreme = c;
        if (yang && c < priorShoulder) yang = false;
        raw[raw.length - 1] = { ts: b.ts, value: c, yang };
      } else if (c >= extreme + rev) {
        priorShoulder = extreme; dir = 1; extreme = c;
        if (c > priorShoulder) yang = true;
        raw.push({ ts: b.ts, value: c, yang });
      }
    }
  }
  const aligned = alignTimestamps(raw, bars);
  return aligned.map((pt) => ({ time: pt.ts, value: pt.value, yang: pt.yang }));
}

export interface PointFigureColumn extends Bar { dir: "X" | "O"; boxSize: number; }
export function toPointFigureColumns(bars: Bar[], boxSize?: number, reversal = 3): PointFigureColumn[] {
  if (!bars.length) return [];
  const box = Math.max(1e-6, boxSize ?? estimateAtrBox(bars) * 0.7);
  const revDist = box * Math.max(1, reversal);
  const raw: PointFigureColumn[] = [];
  let dir: "X" | "O" = "X";
  let colHigh = Math.ceil(bars[0].high / box) * box;
  let colLow = Math.floor(bars[0].low / box) * box;
  if (colHigh <= colLow) colHigh = colLow + box;
  raw.push({ ...bars[0], open: colLow, high: colHigh, low: colLow, close: colHigh, dir, boxSize: box });

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    if (dir === "X") {
      const nextH = Math.floor(b.high / box) * box;
      if (nextH >= colHigh + box) {
        colHigh = nextH;
        raw[raw.length - 1] = { ...b, open: colLow, high: colHigh, low: colLow, close: colHigh, dir: "X", boxSize: box };
      } else if (b.low <= colHigh - revDist) {
        dir = "O";
        const prevTop = colHigh - box;
        colHigh = prevTop;
        colLow = Math.min(prevTop - box, Math.floor(b.low / box) * box);
        raw.push({ ...b, open: colHigh, high: colHigh, low: colLow, close: colLow, dir: "O", boxSize: box });
      }
    } else {
      const nextL = Math.ceil(b.low / box) * box;
      if (nextL <= colLow - box) {
        colLow = nextL;
        raw[raw.length - 1] = { ...b, open: colHigh, high: colHigh, low: colLow, close: colLow, dir: "O", boxSize: box };
      } else if (b.high >= colLow + revDist) {
        dir = "X";
        const prevBot = colLow + box;
        colLow = prevBot;
        colHigh = Math.max(prevBot + box, Math.ceil(b.high / box) * box);
        raw.push({ ...b, open: colLow, high: colHigh, low: colLow, close: colHigh, dir: "X", boxSize: box });
      }
    }
  }
  return alignTimestamps(raw, bars);
}

export function toRangeBars(bars: Bar[], rangeSize?: number): Bar[] {
  if (!bars.length) return [];
  const step = Math.max(1e-6, rangeSize ?? estimateAtrBox(bars) * 1.15);
  const raw: Bar[] = [];
  let curOpen = bars[0].open, curHigh = bars[0].high, curLow = bars[0].low, curVol = bars[0].volume, curB = bars[0];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    curHigh = Math.max(curHigh, b.high);
    curLow = Math.min(curLow, b.low);
    curVol += b.volume;
    curB = b;
    if (curHigh - curLow >= step) {
      raw.push({ ...curB, open: curOpen, high: curHigh, low: curLow, close: b.close, volume: curVol });
      curOpen = b.close; curHigh = b.close; curLow = b.close; curVol = 0;
    }
  }
  if (!raw.length || curVol > 0) {
    raw.push({ ...curB, open: curOpen, high: curHigh, low: curLow, close: curB.close, volume: curVol });
  }
  return alignTimestamps(raw, bars);
}
