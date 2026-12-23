import type { ColorScheme, HeatmapPerfPeriod } from "../types/market";

export const FULL_MAP_POOL_OPTIONS: Array<{ id: string; label: string; badge?: string }> = [
  { id: "sp500", label: "S&P 500 complet", badge: "500" },
  { id: "nasdaq100", label: "Nasdaq 100", badge: "100" },
  { id: "dow30", label: "Dow 30", badge: "30" },
  { id: "us_all", label: "Top 500 toutes actions US", badge: "Marché US complet" },
  { id: "etf", label: "Top 120 ETF US", badge: "ETF" },
];

export const LEGACY_POOL_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "sp_core", label: "Sélection S&P core 59" },
  { id: "nasdaq_core", label: "Tech core Nasdaq" },
  { id: "watchlist", label: "Ma heatmap des titres en watchlist" },
];

export const PERF_PERIOD_OPTIONS: Array<{ id: HeatmapPerfPeriod; label: string; shortLabel: string; maxScale: number }> = [
  { id: "1d", label: "Retirer du graphique", shortLabel: "1D", maxScale: 3 },
  { id: "1w", label: "1 semaine (1W)", shortLabel: "1W", maxScale: 6 },
  { id: "1m", label: "1 mois (1M)", shortLabel: "1M", maxScale: 12 },
  { id: "3m", label: "3 mois (3M)", shortLabel: "3M", maxScale: 20 },
  { id: "6m", label: "6 mois (6M)", shortLabel: "6M", maxScale: 30 },
  { id: "ytd", label: "YTD (début d'année)", shortLabel: "YTD", maxScale: 30 },
  { id: "1y", label: "1 an (1Y)", shortLabel: "1Y", maxScale: 35 },
];

const SECTOR_CN_MAP: Record<string, string> = {
  Technology: "Tech",
  "Communication Services": "Service de communication",
  "Consumer Cyclical": "Distribution (consommation discrétionnaire)",
  "Consumer Defensive": "Consommation de base",
  Financial: "Finance",
  Healthcare: "Santé",
  Industrials: "Industrie",
  Energy: "Énergie",
  Utilities: "Services publics (Utilities)",
  "Real Estate": "Immobilier",
  "Basic Materials": "Matériaux de base",
  Equity: "ETF actions",
  "Fixed Income": "Éventail incliné",
  Commodities: "ETF matières premières",
  Currency: "ETF forex",
  Alternatives: "ETF de stratégies alternatives",
  "Multi-Asset": "ETF multi-actifs",
};

export function formatSectorTitle(name: string): string {
  const cn = SECTOR_CN_MAP[name];
  return cn ? `${name.toUpperCase()} (${cn})` : name;
}

export function getPeriodMaxScale(period: HeatmapPerfPeriod): number {
  return PERF_PERIOD_OPTIONS.find((p) => p.id === period)?.maxScale ?? 3;
}

/** Palette de 7 niveaux inspirée de Finviz : adaptation selon les seuils de période, supporte la convention internationale Vert = hausse, rouge = baisse et la convention chinoise Rouge = hausse, vert = baisse. */
export function getHeatmapTileColor(pct: number, scheme: ColorScheme, maxScale = 3): string {
  const neutralThreshold = maxScale * 0.04;
  const ratio = Math.abs(pct) / Math.max(maxScale, 1);
  if (Math.abs(pct) < neutralThreshold) return "#363a45";
  const isGreen = (scheme === "intl" && pct >= 0) || (scheme === "cn" && pct < 0);
  if (isGreen) {
    if (ratio >= 0.92) return "#16b34a";
    if (ratio >= 0.55) return "#22914b";
    if (ratio >= 0.24) return "#2b6f47";
    return "#2f4e3d";
  }
  if (ratio >= 0.92) return "#ea2d2d";
  if (ratio >= 0.55) return "#bf3030";
  if (ratio >= 0.24) return "#8d3436";
  return "#5f3236";
}

export function formatCapShort(v: number): string {
  if (!v || v <= 0) return "--";
  if (v >= 1e12) return `${(v / 1e12).toFixed(2)}T`;
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  return `${(v / 1e6).toFixed(0)}M`;
}
