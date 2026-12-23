import type { Bar } from "../types/market";
import { executePineCore } from "./pineCore";

const pendingFetches = new Map<string, { resolve: (b: Bar[]) => void; reject: (e: Error) => void }>();

self.onmessage = async (ev: MessageEvent) => {
  const msg = ev.data as
    | { type: "run"; id: number; code: string; bars: Bar[]; symbol: string; interval: string; inputs?: Record<string, unknown>; hasFetcher?: boolean }
    | { type: "fetchBarsResult"; reqId: string; bars?: Bar[]; error?: string };

  if (msg.type === "fetchBarsResult") {
    const p = pendingFetches.get(msg.reqId);
    if (p) {
      pendingFetches.delete(msg.reqId);
      if (msg.error) p.reject(new Error(msg.error));
      else p.resolve(msg.bars ?? []);
    }
    return;
  }

  if (msg.type === "run") {
    try {
      const fetchBars = msg.hasFetcher
        ? (sym: string, iv: string) =>
            new Promise<Bar[]>((resolve, reject) => {
              const reqId = `${msg.id}:${sym}:${iv}:${Math.random().toString(36).slice(2, 8)}`;
              pendingFetches.set(reqId, { resolve, reject });
              self.postMessage({ type: "fetchBars", reqId, symbol: sym, interval: iv });
            })
        : undefined;
      const result = await executePineCore(msg.code, msg.bars, msg.symbol, msg.interval, { inputs: msg.inputs, fetchBars });
      self.postMessage({ type: "done", id: msg.id, result });
    } catch (err) {
      self.postMessage({ type: "error", id: msg.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
};
