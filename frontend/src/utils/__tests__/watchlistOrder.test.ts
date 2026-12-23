import { describe, expect, it } from "vitest";
import type { Quote, WatchlistItem } from "../../types/market";
import {
  moveSymbolByStep,
  moveSymbolRelative,
  reorderSubsetInWatchlist,
  sortWatchlistByQuotes,
} from "../watchlistOrder";

function makeQuote(symbol: string, change: number | null, change_percent: number | null): Quote {
  return {
    symbol,
    name: symbol,
    price: 100,
    prev_close: 100,
    change,
    change_percent,
    market_type: "us_equity",
    session: "regular",
    session_label: "Séance",
    currency: "USD",
    updated_at: 1700000000,
  };
}

function makeItem(symbol: string, group_id: string, sort_order: number): WatchlistItem {
  return {
    symbol,
    name: symbol,
    category: group_id,
    sort_order,
    added_at: 1700000000 + sort_order,
    group_id,
    flag_color: null,
  };
}

describe("watchlistOrder", () => {
  const sample: WatchlistItem[] = [
    makeItem("QQQ", "g1", 0),
    makeItem("NVDA", "g2", 1),
    makeItem("SPY", "g1", 2),
    makeItem("TSLA", "g2", 3),
    makeItem("SOXL", "g1", 4),
  ];

  it("Uniquement séance normale 09:30–16:00 ET", () => {
    const g1Visible = ["QQQ", "SPY", "SOXL"];

    // Glisser vers le haut : déplacer SOXL avant QQQ (before)
    const movedUp = moveSymbolRelative(sample, g1Visible, "SOXL", "QQQ", "before");
    expect(movedUp.map((w) => w.symbol)).toEqual(["SOXL", "NVDA", "QQQ", "TSLA", "SPY"]);
    expect(movedUp.map((w) => w.sort_order)).toEqual([0, 1, 2, 3, 4]);

    // Glisser vers le bas : déplacer QQQ après SOXL (after)
    const movedDown = moveSymbolRelative(sample, g1Visible, "QQQ", "SOXL", "after");
    expect(movedDown.map((w) => w.symbol)).toEqual(["SPY", "NVDA", "SOXL", "TSLA", "QQQ"]);

    // Glisser à sa propre position : retourner directement la référence du tableau d'origine
    expect(moveSymbolRelative(sample, g1Visible, "QQQ", "QQQ", "before")).toBe(sample);
    expect(moveSymbolRelative(sample, g1Visible, "QQQ", "SPY", "before")).toBe(sample);
  });

  it("Tri par étape : en haut / monter / descendre, bornes respectées", () => {
    const g1Visible = ["QQQ", "SPY", "SOXL"];

    const upRes = moveSymbolByStep(sample, g1Visible, "SOXL", "up");
    expect(upRes.filter((w) => w.group_id === "g1").map((w) => w.symbol)).toEqual(["QQQ", "SOXL", "SPY"]);

    const downRes = moveSymbolByStep(sample, g1Visible, "QQQ", "down");
    expect(downRes.filter((w) => w.group_id === "g1").map((w) => w.symbol)).toEqual(["SPY", "QQQ", "SOXL"]);

    const topRes = moveSymbolByStep(sample, g1Visible, "SOXL", "top");
    expect(topRes.filter((w) => w.group_id === "g1").map((w) => w.symbol)).toEqual(["SOXL", "QQQ", "SPY"]);
    expect(topRes.filter((w) => w.group_id === "g2").map((w) => w.symbol)).toEqual(["NVDA", "TSLA"]);

    // Premier élément Monter / dernier élément Descendre d'une position : aucun débordement
    expect(moveSymbolByStep(sample, g1Visible, "QQQ", "up")).toBe(sample);
    expect(moveSymbolByStep(sample, g1Visible, "QQQ", "top")).toBe(sample);
    expect(moveSymbolByStep(sample, g1Visible, "SOXL", "down")).toBe(sample);
  });

  it("Retourne le tableau d'origine en cas d'anomalie de paramètres de sous-ensemble", () => {
    expect(reorderSubsetInWatchlist(sample, ["QQQ"], ["QQQ", "SPY"])).toBe(sample);
    expect(reorderSubsetInWatchlist(sample, [], [])).toBe(sample);
  });

  it("Tri croissant/décroissant par variation % et montant ; les actifs sans cotation restent en fin sans modifier le tableau d'origine", () => {
    const quotes: Record<string, Quote> = {
      QQQ: makeQuote("QQQ", 8.1, 1.21),
      NVDA: makeQuote("NVDA", -2.5, -1.5),
      SPY: makeQuote("SPY", 0.5, 0.08),
      SOXL: makeQuote("SOXL", 6.26, 14.87),
      // TSLA volontairement sans cotation
    };

    expect(sortWatchlistByQuotes(sample, quotes, "manual")).toBe(sample);

    const byPctDesc = sortWatchlistByQuotes(sample, quotes, "change_percent_desc");
    expect(byPctDesc.map((w) => w.symbol)).toEqual(["SOXL", "QQQ", "SPY", "NVDA", "TSLA"]);

    const byPctAsc = sortWatchlistByQuotes(sample, quotes, "change_percent_asc");
    expect(byPctAsc.map((w) => w.symbol)).toEqual(["NVDA", "SPY", "QQQ", "SOXL", "TSLA"]);

    const byChgDesc = sortWatchlistByQuotes(sample, quotes, "change_desc");
    expect(byChgDesc.map((w) => w.symbol)).toEqual(["QQQ", "SOXL", "SPY", "NVDA", "TSLA"]);

    const byChgAsc = sortWatchlistByQuotes(sample, quotes, "change_asc");
    expect(byChgAsc.map((w) => w.symbol)).toEqual(["NVDA", "SPY", "SOXL", "QQQ", "TSLA"]);

    // Confirmer que l'ordre original du tableau n'est pas modifié
    expect(sample.map((w) => w.symbol)).toEqual(["QQQ", "NVDA", "SPY", "TSLA", "SOXL"]);
  });
});
