import type { PineInputMeta } from "../types/market";

interface LocalizedInputEntry {
  label: string;
  tooltip: string;
}

const SCRIPT_TITLE_ZH_MAP: Record<string, string> = {
  "apex signal matrix pro": "Matrice de signaux de trading ASM Pro",
  "asm pro": "Matrice de signaux de trading ASM Pro",
  "gex option walls": "Murs gamma d'options GEX",
  gex: "Murs gamma d'options GEX",
};

const GROUP_ZH_MAP: Record<string, string> = {
  engine: "Moteur central (période de base)",
  "signal thresholds": "Ligne d'information",
  filters: "Conditions de filtre (anti-faux signaux)",
  "risk model": "Risque, take profit et stop loss",
  "scoring weights": "Poids du score (5 grandes dimensions)",
  zones: "Zones de support et résistance",
  visual: "Affichage de la scène du graphique",
  dashboard: "Spread",
  alerts: "Notification message",
};

// [normalizedTitleKey, varId, libellé chinois, description chinoise]
const INPUT_DEFS: Array<[string, string, string, string]> = [
  ["core lookback", "inputLookback", "Nombre de bougies de repli central", "Nombre de bougies en arrière pour le score. Plus grand = score plus stable, réaction plus lente ; plus petit = plus sensible."],
  ["swing confirmation length", "inputSwingLen", "Nombre de bougies de confirmation des hauts/bas", "Nombre de bougies à gauche et à droite pour confirmer un pic ou un creux. Plus grande valeur = seuls les inflexions majeures sont reconnues."],
  ["atr length", "inputATRLen", "Période statistique d'amplitude de volatilité", "Calcule l'amplitude moyenne de variation sur N bougies — détermine automatiquement la largeur du stop et la distance des étiquettes aux bougies."],
  ["fast ema", "inputEMAFast", "Moyenne courte terme (rapide)", "Nombre de bougies de la ligne rapide bleue — colle au prix actuel, indique un renforcement ou affaiblissement court terme."],
  ["mid ema", "inputEMAMid", "Moyen (à surveiller)", "Nombre de bougies de la ligne médiane orange — forme avec la ligne rapide un ruban pour juger la tendance du swing."],
  ["slow ema", "inputEMASlow", "Moyenne longue terme (lente)", "Nombre de bougies de la ligne lente grise (frontière taureau/ours) — au-dessus = grande tendance haussière, en dessous = baissière."],
  ["adx length", "inputADXLen", "Période statistique de force de tendance", "Période statistique distinguant « tendance forte unilatérale » de « range oscillant » — 14 par défaut convient."],
  ["score smoothing", "inputSmooth", "Coefficient de lissage du score", "Lisse la courbe de score, réduit les sauts brusques. 1 = pas de lissage ; plus haut = plus stable."],
  ["entry threshold", "inputEntryThreshold", "Score seuil achat/vente standard", "Score minimum (0-100) pour afficher un signal achat/vente. Élever = plus conservateur ; abaisser = plus fréquent."],
  ["strong entry threshold", "inputStrongThreshold", "Score seuil signal fort", "Un score au-dessus de ce seuil affiche un signal fort avec plus (BUY+ / SELL+) — plusieurs conditions alignées du même côté."],
  ["exit threshold", "inputExitThreshold", "Score seuil de sortie", "Quand le score de direction de position passe sous ce seuil, le système suggère de prendre les profits ou de sortir (EXIT)."],
  ["bias edge", "inputBiasEdge", "Écart de score haussier/baissier en tête", "Écart minimal entre scores haussier et baissier pour un biais « clairement haussier » ou « clairement baissier » ; écart trop faible = attentisme affiché."],
  ["signal cooldown (bars)", "inputCooldown", "Seuil de signal (bascule de score)", "Après une alerte achat/vente, attendre au moins N bougies avant la suivante pour éviter les notifications répétées sur le même mouvement."],
  ["use higher-timeframe alignment", "inputUseHTF", "Alertes uniquement dans le sens de la grande période", "Une fois activé, vérifie d'abord si la période supérieure va dans le même sens — pas de signal contre la grande tendance, moins de shakeouts."],
  ["higher-timeframe", "inputHTF", "Grande période de référence", "Lorsque l'interrupteur supérieur est activé, période utilisée pour déterminer la direction générale (240 par défaut = graphique 4 heures)."],
  ["avoid choppy regime", "inputAvoidChop", "Pas de signal en range", "Une fois activé, le système se tait lorsque le marché oscille sans direction, évitant les faux départs."],
  ["use session filter", "inputUseSessionFilter", "Uniquement les séances indiquées", "Une fois activé, les signaux achat/vente ne se déclenchent que dans la fenêtre horaire saisie ci-dessous ; les périodes calmes sont masquées automatiquement."],
  ["allowed session", "inputSession", "Curseur", "Saisir la plage horaire autorisée pour les signaux (format 0700-1700) ; actif uniquement si le filtre horaire est activé."],
  ["minimum r:r", "inputMinRR", "Exigence minimale de ratio gain/perte", "Ratio gain/perte minimum exigé pour entrer. 1,2 par défaut = risque 1 pour un gain potentiel de 1,2 au minimum."],
  ["base stop atr", "inputStopATR", "Tolérance de base du stop", "Distance du stop (multiple de l'amplitude moyenne). Valeur grande = moins de balayage par le bruit, mais risque par trade plus élevé."],
  ["trail atr", "inputTrailATR", "Distance du stop point mort mobile", "Étiquette de prix"],
  ["trail lookback", "inputTrailLookback", "Nombre de bougies de référence du stop mobile", "La ligne de stop suiveuse jaune remonte/descend selon les hauts/bas des dernières bougies, protégeant le profit avec le marché."],
  ["tp1 r multiple", "inputRR1", "Multiplicateur du premier objectif TP", "Multipliciteur de la première ligne TP verte (distance du stop) — 1 par défaut : risque 1 pour viser 1."],
  ["tp2 r multiple", "inputRR2", "Multiplicateur du deuxième objectif TP", "Multipliciteur de la deuxième ligne TP principale — 2 par défaut : gagner 2× le risque."],
  ["tp3 r multiple", "inputRR3", "Multiplicateur du troisième objectif TP", "Multipliciteur de la troisième ligne TP lointaine — 3 par défaut : grand mouvement, objectif 3×."],
  ["clear trade map on exit", "inputResetPlanOnExit", "Effacer automatiquement les anciennes lignes de trade après clôture", "Fortement recommandé : effacer immédiatement les lignes entrée/stop/TP après la fin d'un trade, éviter qu'anciens prix écrasent la bougie courante."],
  ["trend", "inputWeightTrend", "Poids de la direction de tendance", "Quelle importance l'alignement des moyennes et la force de tendance ont-ils dans le score global (entre 0 et 1 ; les 5 composantes somment généralement à ~1)."],
  ["momentum", "inputWeightMomentum", "Poids de l'élan haussier/baissier", "Prix franchissant à la hausse {cond.value:.2f} (clôture préc. {prev.close:.2f} → actuel {cur_p:.2f})"],
  ["structure", "inputWeightStructure", "Une fois le prix dans le sens du profit, distance de la ligne de stop suiveuse jaune au prix. Trop près = clôture prématurée ; trop loin = profits rendus.", "Quelle importance les cassures de pics/creux et la structure supports/resistances ont-elles dans le score global."],
  ["participation", "inputWeightParticipation", "Poids de l'activité du volume", "Quelle importance l'expansion de volume confirmatoire a-t-elle dans le score global."],
  ["risk/reward", "inputWeightRisk", "Poids du ratio gain/perte", "Quelle importance le ratio gain/perte au point d'entrée actuel a-t-elle dans le score global."],
  ["show demand/supply zones", "inputShowZones", "Afficher zones de support et résistance", "Trace la bande de support verte en bas (rebond facile) et la bande de résistance rouge en haut (blocage probable)."],
  ["zone memory", "inputZoneDepth", "Nombre de niveaux support/résistance mémorisés", "Nombre max d'inflexions haut/bas mémorisées pour construire zones de support et résistance."],
  ["zone width (atr)", "inputZoneWidthATR", "Épaisseur des zones support/résistance", "Épaisseur des bandes verte/rouge (multiple de l'amplitude moyenne) — tracée pour visualiser approximativement la zone."],
  ["show liquidity sweep marks", "inputShowSweepMarks", "Afficher les points de fausse cassure (stop balayé)", "Plage de prix"],
  ["show ema ribbon", "inputShowRibbon", "Afficher le ruban de moyennes", "Superpose ou non lignes rapide/moyenne/lente et ruban translucide long/short intermédiaire sur les bougies."],
  ["show trade map", "inputShowTradeMap", "Afficher les lignes du plan de trade", "Trace ou non ligne bleue d'entrée, rouge de stop, verte de TP et jaune de protection mobile."],
  ["color candles by bias", "inputShowBarColor", "Colore les bougies selon le biais long/short", "Une fois activé, les bougies sont teintées cyan-vert si marché haussier, rose si baissier ; désactivé = bougies rouge/vert classiques."],
  ["show bias background", "inputShowBackground", "Afficher le fond coloré long/short", "Fond vert/rouge subtil indiquant l'ambiance générale ; désactivable si trop chargé."],
  ["show marker shapes", "inputShowSignalMarkers", "Afficher les flèches de signal simples", "Dessiner de petits graphiques simples (flèches, croix) à côté des bougies de signal."],
  ["show detailed signal tags", "inputShowSignalTags", "Afficher les bulles texte achat/vente détaillées", "Bulle de texte avec probabilités d'achat/vente et ratio gain/perte à côté des bougies ; désactivable si trop chargé."],
  ["show dashboard", "inputShowDashboard", "Afficher le tableau de bord d'état", "Interrupteur principal : contrôle l'affichage du tableau de bord coin et du petit boîte flottante sur le graphique."],
  ["dashboard mode", "inputDashMode", "Panneau tableau de bord", "Choisir tableau coin fixe uniquement, petit boîte flottant suivant les bougies uniquement, ou les deux ensemble."],
  ["position", "inputDashPosition", "Taille du texte du tableau de bord", "Coin du graphique où ancrer le tableau de bord fixe (haut droite, haut gauche, bas droite, etc.)."],
  ["text size", "inputDashSize", "Mode d'affichage du tableau de bord", "Ajuste la taille de police du tableau de bord et du petit boîte flottante."],
  ["hud bar offset", "inputHudBarsOffset", "Distance de décalage à droite de l'étiquette flottante", "Décale vers la droite le petit boîte flottante suivant la dernière bougie pour ne pas masquer le dernier prix."],
  ["entry alerts", "inputAlertEntries", "Alerte signal achat/vente standard", "Autoriser le déclenchement des conditions d'alerte style TradingView au seuil achat/vente standard."],
  ["strong signal alerts", "inputAlertStrong", "Alerte signal fort", "Autoriser le déclenchement de l'alerte lorsqu'un signal fort avec plus (BUY+ / SELL+) est atteint."],
  ["exit alerts", "inputAlertExits", "Alerte de sortie de position", "Autoriser le déclenchement de l'alerte lors d'un signal de sortie (EXIT)."],
  ["sweep alerts", "inputAlertSweeps", "Long", "Autoriser le déclenchement de l'alerte lorsqu'un point « S » de stop balayé apparaît."],
];

const INPUT_ZH_BY_KEY: Record<string, LocalizedInputEntry> = {};
const INPUT_ZH_BY_VAR_ID: Record<string, LocalizedInputEntry> = {};
for (const [key, varId, label, tooltip] of INPUT_DEFS) {
  const entry = { label, tooltip };
  INPUT_ZH_BY_KEY[key] = entry;
  INPUT_ZH_BY_VAR_ID[varId] = entry;
}

const OPTION_ZH_MAP: Record<string, string> = {
  "chart anchored": "Flottant avec la bougie", "fixed table": "Tableau coin fixe", both: "Personnel",
  "top right": "En haut à droite", "top left": "En haut à gauche", "bottom right": "En bas à droite", "bottom left": "En bas à gauche",
  "middle right": "À droite, centré", "middle left": "À gauche, centré", tiny: "Très petit", small: "Petite", normal: "Standard", large: "Grande",
};

const normKey = (raw?: string) => String(raw || "").trim().replace(/\s+/g, " ").toLowerCase();

export const localizePineScriptTitle = (title: string) => SCRIPT_TITLE_ZH_MAP[normKey(title)] ?? title;
export const localizePineGroup = (group: string) => GROUP_ZH_MAP[normKey(group)] ?? group;
export const localizePineOption = (option: string | number) => OPTION_ZH_MAP[normKey(String(option))] ?? String(option);

export function localizePineInput(meta: Pick<PineInputMeta, "title" | "name" | "varId" | "tooltip">): { label: string; tooltip?: string } {
  return (
    INPUT_ZH_BY_KEY[normKey(meta.title)] ||
    INPUT_ZH_BY_KEY[normKey(meta.name)] ||
    (meta.varId ? INPUT_ZH_BY_VAR_ID[meta.varId] : undefined) || {
      label: meta.title || meta.name,
      tooltip: meta.tooltip,
    }
  );
}
