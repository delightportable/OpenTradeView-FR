# OpenTradeView

> **Note** : la traduction française de ce dépôt (interface, code et documentation) a été réalisée par Qwen4.

<p align="center">
  <strong>Terminal open-source alternatif à TradingView, auto-hébergeable et complet — prend en charge les actions US 23×5 nocturne, futures/matières premières/forex et crypto OKX spot/perpetuels.</strong>
</p>

<p align="center">
  <a href="./README.md">English</a> | Français
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white" alt="Python 3.12+" />
  <img src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/lightweight--charts-v5-2962FF" alt="lightweight-charts v5" />
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white" alt="Docker Compose" />
</p>

---

**OpenTradeView** est un terminal Supercharts local/auto-hébergé de prise de vue, backtest de scripts et d'alertes 24/7, conçu pour la recherche quant personnelle et la surveillance multi-marchés, connecté à des sources de données publiques gratuites, fonctionnel immédiatement **sans aucune clé API payante de cotations**.

> **Note de compatibilité** : le nom du dépôt open-source public et le nom d'affichage de l'interface sont **OpenTradeView** ; pour garantir une mise à niveau fluide sans casse pour les utilisateurs existants et les environnements en ligne, le préfixe des variables d'environnement (`OPENVIEW_*`), les noms de conteneurs Docker (`openview-backend`, `openview-web`) et le nom du fichier SQLite par défaut (`openview.db`) restent rétrocompatibles.

---

## Fonctionnalités cœur

### 1. Cotations temps réel multi-marchés et couverture nocturne US 23×5
- **Actions US et ETF (modèle de séances 23×5)** : connecté aux flux temps réel Yahoo Finance REST & WebSocket, gérant automatiquement heure d'été/hiver via le fuseau `America/New_York` avec coloration de fond par séance — nocturne (`21:00–04:00 ET`), pré-ouverture (`04:00–09:30 ET`), régulier (`09:30–16:00 ET`), post-clôture (`16:00–20:00 ET`), avec filtrage précis de la fenêtre de maintenance quotidienne (`20:00–21:00 ET`).
- **Backfill automatique des trous historiques nocturnes** : combinant le flux historique WebSocket 1 minute de TradingView Blue Ocean ATS (`BOATS:<SYMBOL>`) et l'interface historique Robinhood `24_5`, complète automatiquement les bougies nocturnes des US de la watchlist et répare les coupures de connexion intrajournalière.
- **Futures d'indices, métaux précieux, énergie et forex** : suivi continu de `ES=F`, `NQ=F`, `GC=F`, `SI=F`, `CL=F`, `EURUSD=X` et autres instruments 24 h, avec synchronisation rapide de périodes et enregistrement temps réel.
- **Crypto OKX spot et contrats perpetuels** : connexion native à **OKX v5 Public REST & WebSocket**, prenant en charge les paires spot (`BTC-USDT`, `ETH-USDT` et mapping compatible `BTC-USD` etc.) et les perpetuels (`BTC-USDT-SWAP`, `ETH-USDT-SWAP`, `SOL-USDT-SWAP` etc.), avec affichage temps réel dans la carte de détail de la colonne droite : **taux de financement, compte à rebours du prochain règlement, prix marqueur, position ouverte (USD) et volume 24 h**.

### 2. Moteur de prise de vue Supercharts et indicateurs techniques intégrés
- **Architecture lightweight-charts v5 multi-Pane** : prend en charge le graphique principal et plusieurs sous-graphiques indépendants superposés, avec récursion incrémentale O(1) en queue pour le rafraîchissement temps réel.
- **21 styles de graphiques et systèmes de coordonnées** : menu groupé couvrant intégralement ligne américaine, chandeliers, chandeliers creux, bougies volume, ligne, ligne avec marqueurs, ligne en escalier, aire, bande HLC, ligne de base, colonnes, haut-bas, profil de volume, TPO, profil de volume par séance, Heikin Ashi, Renko, line break, Kagi, point and figure et cartes de plages ; prend en charge coordonnées logarithmiques, percentage, inversées et compte à rebours de clôture de la bougie courante.
- **15 périodes et rééchantillonnage personnalisé** : couvrant `1m`, `2m`, `3m`, `5m`, `10m`, `15m`, `30m`, `1h`, `2h`, `4h`, `6h`, `12h`, `1d`, `1wk`, `1mo`, avec épinglage des favoris dans la barre rapide supérieure.
- **42 indicateurs intégrés, modal d'indicateurs style TradingView et légende repliable** : couvrant tendance, oscillateurs, volatilité, flux de volume et formes automatiques (`MA`, `EMA`, `ALMA`, `WMA`, `HMA`, `DEMA`, `TEMA`, `VWMA`, `VWAP`, `BOLL`, `KC`, `DC`, `Supertrend`, `Parabolic SAR`, `Ichimoku`, `Pivot Points`, `Auto Fib`, `Auto Trendlines`, `ZigZag`, `VOL`, `Volume 24h`, `A/D`, `OBV`, `CMF`, `MFI`, `MACD`, `RSI`, `KDJ`, `ATR`, `Aroon`, `ADX`, `AO`, `CCI`, `Stoch`, `Stoch RSI`, `Williams %R`, `Momentum`, `ROC`, `Choppiness`, `TRIX`, `BBW`, `StdDev`), avec recherche par catégorie/tag et favoris étoilés, légende de valeurs temps réel repliable/dépliable en haut à gauche, et sauvegarde, bascule en un clic et suppression libre des templates de combinaisons d'indicateurs (persistés dans SQLite `indicator_templates`).
- **Outils auxiliaires** : superposition de comparaison multi-actifs sur le même graphique (`+`), prise de vue plein écran et export/copie de capture PNG haute définition.

### 3. Tiroir à outils de dessin professionnel et synchronisation multi-graphiques
- **Barre de dessin gauche complète (62 outils de dessin persistables)** : ligne de tendance, rayon, ligne étendue, canal parallèle, rectangle/cercle/ellipse/triangle, pinceau/stylo fluo/bulle de note, fourche d'Andrews, formes XABCD/Gann/tête-épaules/ABCD/triangle/trois moteurs, famille Elliott complète (impulsion 1-5, correction ABC, triangle ABCDE, combo double WXY, combo triple WXYXZ), lignes de cycle/cycles de temps/lignes sinus, 15 outils Fibonacci et Gann, prédiction de position/formes de bougies/bougies simulées/secteur, VWAP ancré/profil de volume à plage fixe (FRVP)/profil de volume ancré, outil de mesure R:R long/short, régles de plages prix/temps et aimantation force/faiblesse.
- **Gestion de prise de vue efficace** : arborescence d'objets de dessin (afficher/masquer par couche/verrou total), dessin continu, pile Undo/Redo ; prend en charge les divisions multi-graphiques `1 / 2H / 2V / 3 / 4 / 6 / 8`, la synchronisation inter-graphiques (actif/période/croix de cours/plage de temps) et la persistance des dispositions.

### 4. Laboratoire de scripts et backtest de strategies double moteur
- **Pine Script v5/v6 côté navigateur (`LuxAlgo/PineTS`)** : exécute dans un Web Worker ES isolé pour ne pas bloquer l'interaction ; prend en charge l'import local `.pine`/glisser-déposer et la récupération d'URL GitHub, le montage multi-scripts sur le même graphique, la génération automatique du panneau de paramètres `input.*`, l'injection de données multi-périodes `request.security`, le recalcul silencieux par debounce lors des push de cotations (rafraîchissement sur place zéro flash et préservation du viewport), avec rendu complet de `plot`, `plotshape`, `bgcolor`, `fill`, `hline`, `line`, `label`, `box` et des tableaux HUD `table`.
- **Sandbox Python contrôlé backend (`Backtesting.py`)** : exécute les stratégies Python personnalisées sous processus worker isolé `spawn` et liste blanche AST de sécurité, avec modélisation commissions/slippage, superposition des points d'achat/vente sur le graphique principal et analyse de la courbe de valeur nette.

### 5. Replay de bougies, paper trading et tiroir de recherche
- **Bar Replay zéro fuite du futur** : extraction de n'importe quel point de coupe historique, replay barre par barre ou en vitesse multipliée, et passation d'ordres simulés pendant le replay (statistiques automatiques du taux de réussite, du ratio gain/perte et du drawdown max).
- **Paper trading temps réel** : prend en charge ordres au marché, ordres limites, gestion stop loss/take profit (SL/TP) et liaison temps réel avec les lignes de positions/ordres du graphique principal.
- **Barre d'outils repliable droite et heatmap du marché** : tri glisser-déposer multi-groupes/watchlist codée par couleur, fenêtre de données temps réel, tiroir d'alertes, actualités agrégées, badges et calendrier earnings/dividendes/splits (`E/D/S`), trois états financiers et notes d'analystes, screener marché, notes de revue par actif, et **heatmap du marché (Treemap)** couvrant le pool cœur S&P/Nasdaq, ma watchlist et les presets personnalisés.

### 6. Push d'alertes 24/7, adaptation mobile et sécurité des données
- **Moteur d'alertes 24/7 en arrière-plan** : prend en charge seuils de prix, cassure par interpolation de ligne de tendance dessinée, et surveillance de conditions d'indicateurs `RSI`/`MA`/`MACD` ; au déclenchement, liaison popup navigateur, alerte sonore Web Audio, centre de journaux de déclenchement et **push carte signée HMAC-SHA256 robot personnalisé Feishu**.
- **Adaptation web mobile (`<1024px`)** : double barre supérieure, tiroir de navigation à 5 onglets en bas et adaptation du dessin tactile via Pointer Events.
- **Persistance locale et porte de sécurité** : pool de connexions SQLite WAL + archivage incrémental en arrière-plan et chargement paginé de l'historique ; interception SSRF des adresses réseau interne à l'import URL ; porte mot de passe d'accès `OPENVIEW_ACCESS_PASSWORD` prise en charge.

---

## Démarrage rapide

### Méthode 1 : déploiement Docker Compose en un clic (recommandé)

```bash
git clone https://github.com/wangw0922/OpenTradeView.git
cd OpenTradeView
cp .env.example .env
# Éditer .env au besoin pour configurer le mot de passe d'accès OPENVIEW_ACCESS_PASSWORD ou le Webhook d'alerte Feishu
docker compose up -d --build
```

Après le démarrage, ouvrez **`http://localhost:8088`**. Toutes les bougies historiques, watchlist, dessins, dispositions, scripts, paper trading et journaux d'alertes sont persistés dans `./data/openview.db`.

### Méthode 2 : démarrage en développement depuis les sources locales

**1. Démarrer le backend (Python 3.12+ / FastAPI)**

```bash
cd backend
uv venv --python 3.12
uv pip install -e ".[dev]"
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8088 --reload
```

**2. Démarrer le frontend (React 19 + Vite + TypeScript)**

```bash
cd frontend
npm install
npm run dev
```

Ouvrez le navigateur sur **`http://localhost:5173`** (Vite est configuré pour proxifier automatiquement `/api` et `/ws` vers `:8088`).

---

## Variables d'environnement

La configuration par défaut peut être surchargée dans `.env` (voir [`.env.example`](./.env.example)) :

| Nom de variable | Valeur par défaut | Description |
| :--- | :--- | :--- |
| `OPENVIEW_PORT` | `8088` | Port HTTP exposé par le conteneur web |
| `OPENVIEW_ACCESS_PASSWORD` | `""` | Porte mot de passe d'accès optionnelle ; vide = accès direct sans mot de passe sur LAN/local |
| `OPENVIEW_DB_PATH` | `/app/data/openview.db` | Chemin de la base SQLite dans le conteneur backend |
| `OPENVIEW_ARCHIVE_INTERVAL_SEC` | `300` | Période d'archivage incrémental de la watchlist et de nettoyage de l'historique en arrière-plan (secondes) |
| `OPENVIEW_STREAM_INTERVAL_SEC` | `5` | Période de diffusion de secours par polling des cotations temps réel (secondes) |
| `OPENVIEW_BAR_SYNC_INTERVAL_SEC` | `45` | Intervalle de synchronisation en arrière-plan des bougies de l'actif affiché (secondes) |
| `OPENVIEW_ALERT_INTERVAL_SEC` | `5` | Intervalle d'évaluation des règles d'alerte 24/7 (secondes) |
| `OPENVIEW_ENABLE_YAHOO_WS` | `true` | Activer ou non le flux temps réel WebSocket Yahoo Finance |
| `OPENVIEW_ENABLE_OKX_WS` | `true` | Activer ou non le flux temps réel WebSocket crypto OKX v5 spot/perpetuels |
| `OPENVIEW_ENABLE_OVERNIGHT_BACKFILL` | `true` | Activer ou non le backfill historique nocturne US (`BOATS` WS + Robinhood `24_5`) |
| `OPENVIEW_ENABLE_BACKGROUND_TASKS` | `true` | Interrupteur général : archivage, flux de cotations et évaluation des alertes en arrière-plan |
| `OPENVIEW_CORS_ORIGINS` | `*` | Origines CORS autorisées (`*` = autorise par défaut la machine locale et les origines LAN courantes) |
| `FEISHU_WEBHOOK_URL` | `""` | Adresse Webhook optionnelle du robot personnalisé Feishu |
| `FEISHU_WEBHOOK_SECRET` | `""` | Clé de signature HMAC-SHA256 optionnelle du Webhook Feishu |

---

## Architecture et documentation

- [Aperçu de l'architecture v2](./docs/ARCHITECTURE_V2.md)
- [Rapport de benchmarks de performance et de refonte du code](./docs/BENCHMARK_REPORT.md)
- [Spécifications fonctionnelles et API toutes phases](./docs/SPEC.md)

---

## Exécution des tests

```bash
# Tests unitaires et d'intégration backend
cd backend && .venv/bin/pytest -v

# Vérification de types frontend, tests unitaires et build de production
cd frontend && npx tsc -b && npm run test -- --run && npm run build
```

---

## Clause de non-responsabilité et licence open-source

Les cotations publiques, historiques nocturnes, fondamentaux et résultats de backtest/paper trading accessibles via ce projet sont destinés à l'apprentissage quant, la recherche technique et la référence de prise de vue personnelle, **ne constituent aucun conseil en investissement ou en trading**.

Le projet est open-source sous [MIT License](./LICENSE).
