/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from "vitest";
import pineSource from "../../../../scripts/gex_option_walls.pine?raw";
import type { Bar, GexLevelsResponse } from "../../types/market";
import {
  clearGexPineCache,
  fetchGexLevelsCached,
  injectOpenViewGexData,
  needsOpenViewGexData,
} from "../pineGexBridge";
import { extractPineInputs, runPineScript } from "../pineRunner";

function makeBars(count = 40, basePrice = 700): Bar[] {
  const baseTs = 1730000000;
  const bars: Bar[] = [];
  for (let i = 0; i < count; i++) {
    const o = basePrice + Math.sin(i / 4) * 2;
    const c = o + Math.cos(i / 3) * 1.2;
    bars.push({
      ts: baseTs + i * 300,
      open: o,
      high: Math.max(o, c) + 0.8,
      low: Math.min(o, c) - 0.8,
      close: c,
      volume: 10000 + i * 50,
      session: "regular",
      trade_date: "2026-12-14",
    });
  }
  return bars;
}

const SPY_GEX_SAMPLE: GexLevelsResponse = {
  symbol: "SPY",
  resolved_symbol: "SPY",
  supported: true,
  updated_at: 1734180000,
  spot: 710.37,
  spot_source: "cash",
  futures_symbol: null,
  expirations: ["2026-12-18"],
  call_wall: 715.0,
  put_wall: 700.0,
  gamma_flip: 705.25,
  net_gex_m: 12.4,
  regime: "POSITIVE_GAMMA",
  put_call_oi_ratio: 1.18,
  strikes: [
    { strike: 715, call_oi: 50000, put_oi: 5000, call_gex_m: 8.2, put_gex_m: -0.4, net_gex_m: 7.8 },
    { strike: 710, call_oi: 40000, put_oi: 20000, call_gex_m: 6.1, put_gex_m: -1.9, net_gex_m: 4.2 },
    { strike: 700, call_oi: 4000, put_oi: 60000, call_gex_m: 0.3, put_gex_m: -6.5, net_gex_m: -6.2 },
  ],
  note: "Estimation basée sur les 3 échéances les plus proches de SPY",
};

describe("Passerelle temps réel Pine-GEX et exécution de scripts .pine", () => {
  beforeEach(() => {
    clearGexPineCache();
  });

  it("needsOpenViewGexData / injectOpenViewGexData / fetchGexLevelsCached fonctionnent normalement", async () => {
    expect(needsOpenViewGexData(pineSource)).toBe(true);
    expect(needsOpenViewGexData('//@version=5\nindicator("Plain")')).toBe(false);

    const injected = injectOpenViewGexData(pineSource, {
      ...SPY_GEX_SAMPLE,
      note: 'quote "test"\nline2 \\ tail',
    });
    expect(injected).toContain("bool gexSupported = true");
    expect(injected).toContain("float gexCallWall = 715");
    expect(injected).toContain('string gexNote = "quote \\"test\\" line2 \\\\ tail"');
    expect(injected).toContain('string gexS0 = "715"');
    expect(injected).toContain("float gexV0 = 7.8");

    const nullInjected = injectOpenViewGexData(pineSource, null);
    expect(nullInjected).toContain("bool gexSupported = false");
    expect(nullInjected).toContain("float gexCallWall = na");

    const fetcher = vi.fn().mockResolvedValue(SPY_GEX_SAMPLE);
    const a = await fetchGexLevelsCached("spy", fetcher, 60_000);
    const b = await fetchGexLevelsCached("SPY", fetcher, 60_000);
    expect(a?.call_wall).toBe(715);
    expect(b?.call_wall).toBe(715);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("gex_option_walls.pine s'exécute sans erreur avec injection de la chaîne d'options temps réel SPY et produit 3 lignes + tableau HUD", async () => {
    const metas = extractPineInputs(pineSource);
    expect(metas.length).toBe(10);
    const byVar = new Map(metas.map((m) => [m.varId, m]));
    expect(byVar.get("showCallWall")?.title).toBe("Afficher le mur des calls · résistance");
    expect(byVar.get("showCallWall")?.group).toBe("Niveaux clés et remplacements manuels");
    expect(byVar.get("showGammaFlip")?.title).toBe("Afficher le Gamma Flip · frontière long/short");
    expect(byVar.get("showGammaFlip")?.group).toBe("Niveaux clés et remplacements manuels");
    expect(byVar.get("showPutWall")?.title).toBe("Afficher le mur des puts · support");
    expect(byVar.get("showPutWall")?.group).toBe("Niveaux clés et remplacements manuels");

    const injected = injectOpenViewGexData(pineSource, SPY_GEX_SAMPLE);
    const res = await runPineScript(injected, makeBars(), "SPY", "5m");

    expect(res.shortTitle).toBe("GEX");
    expect(res.overlay).toBe(true);
    expect(res.plots.length).toBe(3);

    const plotByTitle = new Map(res.plots.map((p) => [p.title, p]));
    expect(plotByTitle.get("Mur des calls")?.data.at(-1)?.value).toBe(715);
    expect(plotByTitle.get("G-Flip")?.data.at(-1)?.value).toBe(705.25);
    expect(plotByTitle.get("Mur des puts")?.data.at(-1)?.value).toBe(700);
    expect(plotByTitle.get("Mur des calls")?.lineStyle).toBe("dashed");
    expect(plotByTitle.get("G-Flip")?.lineStyle).toBe("dotted");

    expect(res.tables.length).toBe(1);
    const flatText = res.tables[0].cells.flat().map((c) => c.text).join(" | ");
    expect(flatText).toContain("GEX");
    expect(flatText).toContain("+Gamma");
    expect(flatText).toContain("715");
    expect(flatText).toContain("705.25");
    expect(flatText).toContain("700");
  });

  it("gex_option_walls.pine affiche un message gracieux sans erreur quand BTC-USD n'a pas de données de chaîne d'options", async () => {
    const unsupported: GexLevelsResponse = {
      symbol: "BTC-USD",
      resolved_symbol: "BTC-USD",
      supported: false,
      updated_at: 1734180000,
      spot: null,
      spot_source: "unavailable",
      futures_symbol: null,
      expirations: [],
      call_wall: null,
      put_wall: null,
      gamma_flip: null,
      net_gex_m: 0,
      regime: "NEUTRAL",
      put_call_oi_ratio: null,
      strikes: [],
      note: "Ligne horizontale uniquement",
    };
    const injected = injectOpenViewGexData(pineSource, unsupported);
    const res = await runPineScript(injected, makeBars(), "BTC-USD", "5m");

    expect(res.plots.length).toBe(0);
    expect(res.tables.length).toBe(1);
    const flatText = res.tables[0].cells.flat().map((c) => c.text).join(" | ");
    expect(flatText).toContain("Aucune chaîne d'options US");
    expect(flatText).toContain("Ligne horizontale uniquement");
  });

  it("gex_option_walls.pine supporte la saisie manuelle de trois prix quand le pull auto est désactivé", async () => {
    const res = await runPineScript(pineSource, makeBars(), "AAPL", "5m", {
      inputs: {
        "Récupération auto GEX de la chaîne d'options temps réel": false,
        "Prix manuel du mur de calls": 240,
        "Prix manuel du Gamma Flip": 230,
        "Prix manuel du mur de puts": 220,
      },
    });

    expect(res.plots.length).toBe(3);
    const plotByTitle = new Map(res.plots.map((p) => [p.title, p]));
    expect(plotByTitle.get("Mur des calls")?.data.at(-1)?.value).toBe(240);
    expect(plotByTitle.get("G-Flip")?.data.at(-1)?.value).toBe(230);
    expect(plotByTitle.get("Mur des puts")?.data.at(-1)?.value).toBe(220);
    expect(res.tables.length).toBe(1);
    const flatText = res.tables[0].cells.flat().map((c) => c.text).join(" | ");
    expect(flatText).toContain("Remplacement manuel du prix");
  });
});
