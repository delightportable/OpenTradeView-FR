import type { IndicatorKind } from "../types/market";

export type IndicatorCategory = "technical" | "pattern" | "volume_fund";
export type IndicatorTag = "indicator" | "trend" | "oscillator" | "volatility" | "volume" | "pattern";

export interface IndicatorMeta {
  kind: IndicatorKind;
  name: string;
  enName: string;
  pane: "main" | "sub";
  category: IndicatorCategory;
  tags: IndicatorTag[];
  params: Record<string, number>;
  desc: string;
}

export const INDICATOR_CATALOG: IndicatorMeta[] = [
  { kind: "MA", name: "MA (moyenne mobile)", enName: "Moving average simple (SMA)", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { p1: 5, p2: 10, p3: 20, p4: 60 }, desc: "Moyennes exponentielles sur le graphique principal (12/26/200)" },
  { kind: "EMA", name: "EMA (moyenne mobile exponentielle)", enName: "Moving average exponential (EMA)", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { p1: 12, p2: 26, p3: 200 }, desc: "ZigZag" },
  { kind: "ALMA", name: "Moyenne mobile ALMA", enName: "Arnaud Legoux moving average", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { window: 9, offset: 0.85, sigma: 6 }, desc: "Moyenne filtrée à poids gaussien — faible retard et lissage" },
  { kind: "WMA", name: "WMA (moyenne mobile pondérée)", enName: "Moving average weighted", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { period: 20 }, desc: "Moyenne mobile linéairement pondérée — poids plus élevé sur le récent" },
  { kind: "HMA", name: "HMA (Hull Moving Average)", enName: "Hull moving average", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { period: 20 }, desc: "Moyenne de tendance lisse à très faible retard" },
  { kind: "DEMA", name: "DEMA (moyenne double exponentielle)", enName: "Double EMA", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { period: 20 }, desc: "Double EMA — EMA(EMA), moyenne mobile rapide" },
  { kind: "TEMA", name: "TEMA (triple moyenne exponentielle)", enName: "Triple EMA", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { period: 20 }, desc: "Moyenne triple exponentielle, réduit davantage le retard" },
  { kind: "VWMA", name: "VWMA (moyenne mobile pondérée par volume)", enName: "Volume weighted moving average", pane: "main", category: "technical", tags: ["indicator", "trend", "volume"], params: { period: 20 }, desc: "Moyenne de prix pondérée par volume" },
  { kind: "VWAP", name: "VWAP (prix moyen pondéré par volume)", enName: "Volume weighted average price", pane: "main", category: "volume_fund", tags: ["indicator", "volume", "trend"], params: {}, desc: "Ligne de coût de position institutionnelle intraday (reset par jour de bourse)" },
  { kind: "BOLL", name: "Bandes de Bollinger BOLL", enName: "Bollinger bands", pane: "main", category: "technical", tags: ["indicator", "volatility"], params: { period: 20, mult: 2 }, desc: "Canal de volatilité écart-type (20, 2)" },
  { kind: "KC", name: "KC (Canal de Keltner)", enName: "Keltner channels", pane: "main", category: "technical", tags: ["indicator", "volatility", "trend"], params: { period: 20, mult: 2 }, desc: "Canal tendanciel EMA médiane + amplitude ATR" },
  { kind: "DC", name: "Canal de Donchian DC", enName: "Donchian channels", pane: "main", category: "technical", tags: ["indicator", "volatility", "trend"], params: { period: 20 }, desc: "Canal de cassure du plus haut/bas sur N périodes" },
  { kind: "SUPERTREND", name: "Supertrend", enName: "Supertrend", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { period: 10, mult: 3 }, desc: "Bande de tendance flip long/short basée sur ATR" },
  { kind: "SAR", name: "Parabolic SAR", enName: "Parabolic SAR", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { step: 0.02, max: 0.2 }, desc: "Stop parabolique et points de suivi de retournement" },
  { kind: "ICHIMOKU", name: "Ichimoku (nuage)", enName: "Ichimoku cloud", pane: "main", category: "technical", tags: ["indicator", "trend"], params: { tenkan: 9, kijun: 26, senkouB: 52 }, desc: "Système Tenkan-sen, Kijun-sen et nuage (Span A/B)" },
  { kind: "PIVOT", name: "Points pivots standard", enName: "Pivot points standard", pane: "main", category: "pattern", tags: ["indicator", "pattern"], params: { lookback: 20 }, desc: "Calcule supports/resistances P/R1/R2/S1/S2 depuis haut/bas/clôture de la période" },
  { kind: "AUTO_FIB", name: "Retracement de Fibonacci automatique", enName: "Auto fib retracement", pane: "main", category: "pattern", tags: ["pattern", "trend"], params: { lookback: 120 }, desc: "Identifie auto les hauts/bas de la plage et projette les niveaux Fibonacci 0–1" },
  { kind: "AUTO_TREND", name: "Ligne de tendance automatique", enName: "Auto trendlines", pane: "main", category: "pattern", tags: ["pattern", "trend"], params: { lookback: 80 }, desc: "Connecte automatiquement les frontières de tendance sup/inf via les pics et creux proches" },
  { kind: "ZIGZAG", name: "Achat", enName: "Zig Zag", pane: "main", category: "pattern", tags: ["pattern", "trend"], params: { deviation: 3 }, desc: "Filtre le bruit sous le seuil, relie les inflexions majeures haut/bas" },

  { kind: "VOL", name: "Volume", enName: "Volume", pane: "sub", category: "volume_fund", tags: ["indicator", "volume"], params: {}, desc: "Histogramme volume rouge/vert en sous-graphique indépendant" },
  { kind: "VOL_24H", name: "Volume glissant 24 h", enName: "24-hour volume", pane: "sub", category: "volume_fund", tags: ["indicator", "volume"], params: { bars: 24 }, desc: "Courbe de volume cumulé glissant sur N bougies" },
  { kind: "AD", name: "Ligne A/D (accumulation/distribution)", enName: "Accumulation/distribution", pane: "sub", category: "volume_fund", tags: ["indicator", "volume"], params: {}, desc: "Mesure l'accumulation/distribution des capitaux selon position de clôture et volume" },
  { kind: "OBV", name: "OBV (On Balance Volume)", enName: "On balance volume", pane: "sub", category: "volume_fund", tags: ["indicator", "volume"], params: {}, desc: "Lorsque le prix perce brièvement un haut/bas puis revient vite, un petit point orange « S » est marqué au-dessus/en dessous de la bougie en avertissement." },
  { kind: "CMF", name: "Extrait la sous-vision [start_ts, end_ts] par recherche binaire (vue zero-copy).", enName: "Chaikin money flow", pane: "sub", category: "volume_fund", tags: ["indicator", "volume", "oscillator"], params: { period: 20 }, desc: "Mesure l'intensité du flux net de capitaux long/short sur la période (-1 à +1)" },
  { kind: "MFI", name: "MFI (Money Flow Index)", enName: "Money flow index", pane: "sub", category: "volume_fund", tags: ["indicator", "volume", "oscillator"], params: { period: 14 }, desc: "Indicateur de force surachat/survente combinant volume (0–100)" },

  { kind: "MACD", name: "MACD convergence divergence moyennes exponentielles", enName: "MACD", pane: "sub", category: "technical", tags: ["indicator", "trend", "oscillator"], params: { fast: 12, slow: 26, signal: 9 }, desc: "DIF / DEA et histogramme de momentum (12, 26, 9)" },
  { kind: "RSI", name: "RSI (Relative Strength Index)", enName: "Relative strength index", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { period: 14 }, desc: "Indicateur oscillateur surachat/survente lissé de Wilder (14)" },
  { kind: "KDJ", name: "KDJ (indicateur stochastique)", enName: "KDJ stochastic", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { n: 9, m1: 3, m2: 3 }, desc: "Indicateur de swing K/D/J (9, 3, 3)" },
  { kind: "ATR", name: "ATR (Average True Range)", enName: "Average true range", pane: "sub", category: "technical", tags: ["indicator", "volatility"], params: { period: 14 }, desc: "Mesure l'expansion et la contraction de l'amplitude réelle du marché (14)" },
  { kind: "AROON", name: "Aroon", enName: "Aroon", pane: "sub", category: "technical", tags: ["indicator", "trend", "oscillator"], params: { period: 14 }, desc: "Suit l'écart nouveaux hauts/nouveaux bas depuis la dernière occurrence pour juger la force de tendance" },
  { kind: "ADX", name: "ADX (Average Directional Index)", enName: "Average directional index", pane: "sub", category: "technical", tags: ["indicator", "trend"], params: { period: 14 }, desc: "Système de force de tendance ADX avec +DI / -DI" },
  { kind: "AO", name: "AO (Awesome Oscillator)", enName: "Awesome oscillator", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { fast: 5, slow: 34 }, desc: "Neutre prudent" },
  { kind: "CCI", name: "CCI (Commodity Channel Index)", enName: "Commodity channel index", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { period: 20 }, desc: "Indicateur de surachat/survente mesurant l'écart du prix à la moyenne statistique" },
  { kind: "STOCH", name: "Stoch (oscillateur stochastique)", enName: "Stochastic", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { k: 14, d: 3, smooth: 3 }, desc: "Lignes stochastiques classiques %K / %D (14, 3, 3)" },
  { kind: "STOCH_RSI", name: "Indicateur RSI stochastique", enName: "Stochastic RSI", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { rsiPeriod: 14, stochPeriod: 14, k: 3, d: 3 }, desc: "Oscillateur sensible à double normalisation stochastique de RSI" },
  { kind: "WILLR", name: "Williams %R", enName: "Williams %R", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { period: 14 }, desc: "Indicateur inversé de surachat/survente selon la position dans le range (-100 à 0)" },
  { kind: "MOM", name: "Momentum (indicateur de momentum)", enName: "Momentum", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { period: 10 }, desc: "Écart de prix entre clôture actuelle et clôture N périodes avant" },
  { kind: "ROC", name: "ROC (Rate of Change)", enName: "Rate of change", pane: "sub", category: "technical", tags: ["indicator", "oscillator"], params: { period: 12 }, desc: "Vitesse de variation en % sur N périodes" },
  { kind: "CHOP", name: "Indice de choppiness (range)", enName: "Choppiness index", pane: "sub", category: "technical", tags: ["indicator", "volatility", "oscillator"], params: { period: 14 }, desc: "Distingue marché en range (>61.8) ou en tendance (<38.2)" },
  { kind: "TRIX", name: "TRIX (taux de variation triplement lissé)", enName: "TRIX", pane: "sub", category: "technical", tags: ["indicator", "trend", "oscillator"], params: { period: 15 }, desc: "Taux de variation du premier ordre de la moyenne logarithmique triplement lissée" },
  { kind: "BBW", name: "Largeur de bande Bollinger BBW", enName: "Bollinger bands width", pane: "sub", category: "technical", tags: ["indicator", "volatility"], params: { period: 20, mult: 2 }, desc: "(borne sup. - borne inf.) / ligne médiane — surveillance compression et expansion" },
  { kind: "STDDEV", name: "StdDev (écart-type)", enName: "Standard deviation", pane: "sub", category: "technical", tags: ["indicator", "volatility"], params: { period: 20 }, desc: "Écart-type d'échantillon des clôtures sur N périodes" },
];

export const INDICATOR_META_MAP = Object.fromEntries(
  INDICATOR_CATALOG.map((item) => [item.kind, item])
) as Record<IndicatorKind, IndicatorMeta>;

export const INDICATOR_TEMPLATES = Object.fromEntries(
  INDICATOR_CATALOG.map((item) => [item.kind, { name: item.name, pane: item.pane, params: item.params }])
) as Record<IndicatorKind, { name: string; pane: "main" | "sub"; params: Record<string, number> }>;
