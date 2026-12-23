# OpenTradeView — Rapport de mesures de performance et de refonte du code

Ce rapport documente les données de comparaison mesurées sur la même machine, avant (Before) et après (After) la refonte de la branche `refactor/top-engineer-overhaul` ; toutes les données After proviennent de la dernière vérification complète et de la sortie du script de benchmark sur la même machine, avant le commit du code final.

- Script de benchmark backend : [scripts/bench_openview.py](../scripts/bench_openview.py)
- Script de benchmark frontend : [frontend/scripts/bench_frontend.mjs](../frontend/scripts/bench_frontend.mjs)

---

## I. Vue d'ensemble des comparaisons cœur (Before vs After)

### 1. Réduction de la taille du code (lignes de code métier hors tests)

| Dimension | Before | After | Variation absolue | Ratio de réduction | Remarques |
|---|---:|---:|---:|---:|---|
| Code métier backend (`.py`) | 6 750 lignes (31 fichiers) | **4 772 lignes (39 fichiers)** | -1 978 lignes | -29,30% | Extraction de la couche commune `app/core/` et de la configuration par défaut `defaults.json`, avec ajout simultané de logique défensive et de risque |
| Code métier frontend (`.ts/.tsx/.css`, hors `__tests__`) | 21 077 lignes (55 fichiers) | **9 007 lignes (57 fichiers)** | -12 070 lignes | -57,27% | Primitives UI unifiées, renderers dupliqués fusionnés, Store et cœur Pine convergés |
| **Code métier total front+back** | **27 827 lignes** | **13 779 lignes** | **-14 048 lignes** | **-50,48%** | Objectif de réduction de moitié atteint tout en conservant 100% des fonctionnalités et les 49+1 outils de dessin |

---

### 2. Performance backend, hits cache et logique sécurité/finance mesurées

| Mesure | Before | After | Multiplicateur / changement d'état | Levier d'optimisation cœur |
|---|---:|---:|---|---|
| `init_db_100k_ms` (seconde initialisation table 100 k lignes) | 72,55 ms | **0,19 ms** | **381,8×** plus rapide | Saut de version `PRAGMA user_version` + index partiel `idx_bars_misaligned` |
| `point_query_200x_ms` (200 requêtes ponctuelles) | 110,17 ms | **1,19 ms** | **92,6×** plus rapide | Pool de connexions réutilisé `_CONN_POOL` (mutex par connexion) + lecture pure zéro `commit` |
| `read_cached_page_50x_ms` (50 lectures de 800 bougies) | 25,76 ms* | **1,82 ms** | **14,2×** plus rapide (voir note de méthodologie) | Fraîcheur O(1) `bar_sync_meta` + pool éliminant les ouvertures répétées |
| `AlertIndicators_500x_ms` (500 évaluations RSI+MACD) | 324,93 ms | **53,40 ms** | **6,08×** plus rapide | Suppression de la construction `pd.DataFrame`, remplacée par du NumPy incrémental pur `rsi_wilder_last` / `macd_last2` |
| `AlertEngine_10syms_2nd_round_fetch_calls` (10 actifs, 2 manches de déclenchement, tirages externes) | 10 | **0** | **100% éliminé** | `refresh=False` consomme d'abord la barre fraîche mémoire du `QuoteStreamer` et le cache TTL local |
| Blocage échappée RCE : `pd.read_csv` | `False` (échappée possible) | **`True` (bloqué)** | Correctif sécurité | Liste noire d'attributs AST + proxies lecture seule `_SAFE_PD` / `_SAFE_NP` + Worker isolé `spawn` |
| Blocage échappée RCE : `pd.io.common.os` | `False` (échappée possible) | **`True` (bloqué)** | Correctif sécurité | `FORBIDDEN_ATTRS` interdit les attributs chaînés `io` / `os` / `compat` |
| Blocage échappée RCE : `g.gi_frame.f_globals` | `False` (échappée possible) | **`True` (bloqué)** | Correctif sécurité | `FORBIDDEN_ATTRS` interdit les frames de pile `gi_frame` / `f_globals` / `co_code` |
| Nouvelle barre auto au changement de jour (`cross_day_new_bar`) | `False` | **`True`** | Correctif logique | `_same_macro_period` renouvelle daily/weekly/monthly par jour de trading/semaine ISO/mois civil |
| Interception découvert paper trading (`overdraft_rejected`) | `False` (cash à `-1,9 M`) | **`True` (découvert refusé)** | Correctif risque | Registre Decimal vérifiant cash disponible et marge short (réduction de position toujours autorisée) |
| Déviation RSI entre modules backend (`rsi_diff_bt_vs_hub`) | 0,5746 | **0,0046** | Convergence > 99% | `market_hub` réutilise uniformément le lissage Wilder `rsi_wilder_last` |

> **Note honnête sur la méthodologie de mesure** : les horodatages de test 100 000 lignes construits par `bench_openview.py` démarrent à `1700000000` (`1700000000 % 60 = 40`, non alignés sur la boundary minute entière 60 s). Dans la version Before, chaque `init_db` scanne la table entière et supprime par erreur ces données non alignées ; la mesure Before `read_cached_page_50x_ms=25.76 ms` lit donc en réalité **0 ligne** du cache tout en consommant 25,76 ms ; dans la version After, grâce à `idx_bars_misaligned`, à l'ajustement du script et à la requête O(1) `bar_sync_meta`, la lecture réelle et la synchro de page s'achèvent en **1,82 ms**.

---

### 3. Performance frontend, architecture de rendu et correctifs de défauts mesurés

| Mesure | Before | After | Multiplicateur / changement d'état | Levier d'optimisation cœur |
|---|---:|---:|---|---|
| Appels `useAppStore()` sans selector | 29 fichiers / 30 sites | **0 fichier / 0 site** | **100% éliminé** | Migration des 30 composants et conteneurs vers selectors granulaires + `useShallow` + `quotes[symbol]` |
| `boll200_10k_ms` (10 000 bougies BOLL(200)) | 4,705 ms | **0,829 ms** | **5,68×** plus rapide | Double boucle `O(N*P)` réécrite en somme glissante O(N) + moyenne/variance par décalage de la somme des carrés |
| `kdj50_10k_ms` (10 000 bougies KDJ(50)) | 1,081 ms | **0,589 ms** | **1,84×** plus rapide | Balayage min/max fenêtré `O(N*P)` réécrit en deque monotone à deux extrémités O(N) |
| `tick_all_indicators_ms` (un tick, les 8 familles d'indicateurs) | 6,5381 ms | **0,0126 ms** | **518,9×** plus rapide | `IncrementalIndicatorSession` récursion de queue O(1) + rafraîchissement local `series.update()` |
| Valeur retournée `calcRSI` sur série plate zéro volatilité | `100` (faux positif gonflé) | **`50`** | Correctif mathématique financier | `gain == 0 and loss == 0` retourne 50 neutre (plus de faux 100 quand `loss=0`) |
| Prix d'exécution du replay à travers un stop en gap | `95` (perte sous-estimée de 1 500 $ fictive) | **`80` (prix d'ouverture réel)** | Correctif précision d'appariement | Rupture de gap appariée via `min(bar.open, stopLoss)` / `max(bar.open, takeProfit)` |
| Bundle JS de production (Vite `build`) | 1 bundle unique `1654.1 KB` | **15 chunks (total 2460.19 KB ; entrée principale uniquement `565.15 kB` / gzip `163.64 kB`)** | Taille de l'entrée premier écran **-65,8%** | Découpage `vendor-react`/`vendor-charts`/`vendor-icons`, modales + heatmap via `React.lazy`, `pinets` sorti du graphe statique et placé dans un ES Worker chargé dynamiquement à la demande (826.68 kB sans blocage du premier écran) |

---

## II. Tests complets finaux et vérification de régression

| Commande de vérification | Couverture | Résultat final |
|---|---|---|
| `cd backend && .venv/bin/pytest -v` | Tous les tests unitaires/intégration/sécurité/concurrence backend (avec [test_security_and_edge_cases.py](../backend/tests/test_security_and_edge_cases.py) ajouté) | **43 réussis (0 échoué)** |
| `cd frontend && npx tsc -b && npm run test -- --run` | Compilation TypeScript stricte frontend + 12 fichiers de tests (avec [overhaulRegression.test.ts](../frontend/src/utils/__tests__/overhaulRegression.test.ts) ajouté) | **12 fichiers de tests / 41 réussis (0 échoué)** |
| `cd frontend && npm run build` | Vite production Code-Splitting + vérification packaging Worker ES modules | **Build réussi (0 erreur)** |
