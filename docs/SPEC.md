# OpenTradeView — Spécifications du projet de reproduction locale complète de TradingView

## 1. Positionnement et objectifs du projet

**OpenTradeView** (anciennement OpenView) est un système de reproduction locale complète de TradingView, plein fonctionnalités, destiné au quant personnel et à la prise de vue multi-marchés, connecté par défaut aux **sources de données gratuites Yahoo Finance / OKX (cotations et fondamentaux)**, se déploie via Docker Compose en local ou sur serveur auto-hébergé (port par défaut `8088`) et fonctionne 24 h/24.

### 1.1 Marchés couverts et règles de trading
- **Actions US et ETF (avec la nouvelle règle 23/5 dès le 2026-12-06)**
  - Fuseau de référence : `America/New_York` (adaptation automatique EDT/EST heure d'été/hiver)
  - **Nocturne (Overnight)** : dimanche à jeudi `21:00 – 24:00 ET` (horodatage attribué au **jour de trading suivant** `trade_date`) et lundi à vendredi `00:00 – 04:00 ET` (attribué au `trade_date` du jour)
  - **Pré-ouverture (Pre-Market)** : lundi à vendredi `04:00 – 09:30 ET`
  - **Séance régulière (Regular / RTH)** : lundi à vendredi `09:30 – 16:00 ET`
  - **Post-clôture (Post-Market)** : lundi à vendredi `16:00 – 20:00 ET`
  - **Fenêtre de maintenance quotidienne du système** : lundi à jeudi `20:00 – 21:00 ET` (pause marché 1 heure)
  - **Fermeture de week-end** : vendredi `20:00 ET` jusqu'au dimanche `21:00 ET`
- **Matières premières, futures d'indices, métaux précieux et forex** : ex. `ES=F`, `NQ=F`, `GC=F`, `SI=F`, `CL=F`, `EURUSD=X` (séances de trading continu, sans découpe RTH actions US)
- **Crypto** : ex. `BTC-USD`, `ETH-USD`, `SOL-USD` (trading continu `24x7`)

---

## 2. Architecture technique globale

```text
+-----------------------------------------------------------------------+
|              Navigateur (UI TradingView Supercharts + adaptation web mobile)      |
|  React 19 + TS + Tailwind v4 + Zustand + lightweight-charts v5        |
|  - Espace de travail desktop 3 colonnes (>=1024px) & mobile double barre sup + nav 5 onglets/Sheet en bas (<1024px) |
|  - Barre supérieure (recherche d'actif/comparaison (+)/périodes rééchantillonnées personnalisées/roue paramètres graphique/compte à rebours bougie/ |
|           templates d'indicateurs/Undo-Redo/plein écran/capture PNG/achat-vente rapide et paper trading temps réel)     |
|  - Colonne gauche (suite complète Fibonacci/Gann 15 outils + pinceau/géométrie/formes/mesure/loupe/dessin continu/verrou total/     |
|           affichage par couches/barre flottante favoris + dessin tactile Pointer Events et pincement deux doigts)      |
|  - Graphique principal et multi-Pane secondaires (bougies + superposition multi-scripts Pine [plot/shape/box/label/table]  |
|                     + coordonnées log/percentage + visualisation positions/ordres paper trading)              |
|  - Barre d'icônes repliable droite (watchlist multi-groupes codée couleur/fenêtre de données/tiroir d'alertes/actualités agrégées/calendrier earnings/    |
|                     screener marché et palmarès/notes de revue/heatmap du marché Treemap)         |
|  - Tiroir inférieur (éditeur d'import Pine & paramètres / backtest double moteur / centre d'alertes 24/7)       |
+-----------------------------------+-----------------------------------+
                                    | HTTP REST (/api/*) + WS (/ws/quotes)
                                    v
+-----------------------------------------------------------------------+
|                   Nginx / entrée unifiée (:8088) + middleware interrupteur d'authentification              |
+-----------------------------------+-----------------------------------+
                                    |
                                    v
+-----------------------------------------------------------------------+
|                Service backend FastAPI (Python 3.12 + Uvicorn)                |
|  - Couche d'abstraction MarketDataProvider -> YahooProvider (yfinance + Chart v8)   |
|  - Classificateur des séances US 23/5 + agrégation/synthèse 2m/3m/10m/2h/4h/6h/12h        |
|  - Cache temporel SQLite WAL local et archiveur incrémental (archiver.py)                    |
|  - Push websocket des cotations temps réel (streamer.py)                               |
|  - [M4] Laboratoire de backtest Python (Backtesting.py)                              |
|  - [M5] Moteur d'alertes 24/7 en arrière-plan (popup page + son + carte signée Webhook Feishu)      |
|  - [M6] Récupération sécurisée GitHub/URL .pine et interface de préchargement multi-périodes                    |
|  - [M8] Appariement paper trading temps réel et gestion d'état positions/ordres (paper_trading)          |
|  - [M9] Moteur de vue panoramique du marché (heatmap Treemap / screener / calendrier earnings / actualités agrégées)    |
+-----------------------------------+-----------------------------------+
                                    |
                                    v
+-----------------------------------------------------------------------+
|                  Base de données persistante SQLite WAL (/app/data/openview.db)       |
+-----------------------------------------------------------------------+
```

---

## 3. Schéma de base de données (SQLite WAL, couvre M1–M9)

### Tables activées M1–M5
- `bars(symbol, interval, ts, open, high, low, close, volume, session, trade_date, updated_at)`
  - Clé primaire : `(symbol, interval, ts)` ; index : `idx_bars_symbol_interval_ts`
- `watchlist(symbol, name, category, sort_order, added_at)`
  - Actifs présélectionnés : actions US/ETF, futures/métaux précieux/forex, crypto
- `drawings(id, symbol, layout_id, tool_type, points_json, style_json, locked, visible, created_at, updated_at)`
  - Index : `idx_drawings_symbol_layout`
- `layouts(id, name, config_json, updated_at)` — persistance des divisions multi-graphiques et dispositions d'interface (M2)
- `scripts(id, name, engine, code, params_json, updated_at)` — scripts de strategies Pine / Python (M4 ; M6 étend avec l'URL source d'import et la persistance des valeurs de paramètres `input` utilisateur)
- `backtest_runs(id, script_id, symbol, interval, metrics_json, trades_json, equity_json, created_at)` — historique des exécutions de backtest (M4)
- `alerts(id, symbol, interval, condition_json, channels_json, status, last_triggered_at, created_at)` — règles d'alertes 24/7 (M5)
- `alert_logs(id, alert_id, symbol, message, payload_json, triggered_at)` — journaux de déclenchement des alertes (M5)

### Tables nouvelles et étendues M6–M9
- Extension des champs `scripts` (migration rétrocompatible) : ajout de `source_url` (source d'import GitHub/URL externe), `inputs_json` (structure analysée des `input.*` du script et valeurs courantes des paramètres), persistance de `mounted` / ordre de montage, prenant en charge plusieurs scripts importés sauvegardant indépendamment leurs paramètres et montés simultanément sur le graphique (M6).
- `indicator_templates(id, name, indicators_json, updated_at)` — persistance des templates de combinaisons d'indicateurs techniques (M8).
- `paper_accounts(id, name, initial_cash, cash, updated_at)` — solde et capital initial du compte paper trading temps réel (M8).
- `paper_positions(id, account_id, symbol, side, qty, avg_price, stop_loss, take_profit, opened_at)` — positions courantes du paper trading temps réel (M8).
- `paper_orders(id, account_id, symbol, side, order_type, qty, limit_price, stop_loss, take_profit, status, filled_price, realized_pnl, created_at, filled_at)` — ordres du compte simulé (marché/limite) et journal des exécutions de clôture (M8).
- `watchlist_groups(id, name, sort_order, created_at)` et nouveaux `group_id`, `flag_color` sur `watchlist` — watchlist multi-groupes et filtrage par drapeaux quatre couleurs rouge/orange/vert/bleu (M9).
- `symbol_notes(id, symbol, title, content, created_at, updated_at)` — persistance des notes de trading de revue par actif (M9).
- `heatmap_presets(id, name, kind, symbols_json, updated_at)` — persistance des ensembles d'actifs de heatmap personnalisée (Treemap) (M9).

---

## 4. Contrats d'API REST & WebSocket

### 4.1 Authentification et vérifications de santé
- `GET /api/health` — vérification de l'état du service et de la base
- `GET /api/auth/status` — retourne `{"auth_required": bool, "authenticated": bool}`
- `POST /api/auth/login` — lorsque `OPENVIEW_ACCESS_PASSWORD` est non vide, vérifie le mot de passe et délivre Token/Cookie

### 4.2 Cotations et cache
- `GET /api/search?q=...` — suggestion de recherche d'actifs (Yahoo Finance Search + repli populaire intégré)
- `GET /api/bars?symbol=AAPL&interval=5m&session_mode=eth&limit=800&refresh=false`
  - Retourne `{"symbol", "interval", "session_mode", "market_type", "cache_hit", "bars": [...]}`
- `GET /api/quote?symbol=AAPL` — instantané de cotation temps réel d'un actif et état de séance
- `GET /api/summary/{symbol}` — résumé des fondamentaux de l'actif (haut/bas 52 semaines, capitalisation, PER, place de cotation, etc.)
- `GET /api/events/{symbol}` — événements société E(résultats)/D(dividende)/S(split)
- `GET /api/fundamentals/{symbol}?period_type=annual|quarterly` — trois états financiers, notes d'analystes et actualités associées
- `GET /api/cache/status` — nombre d'entrées du cache SQLite local, dernière date d'archivage

### 4.3 Watchlist, dessins et persistance des dispositions
- `GET /api/watchlist` | `POST /api/watchlist` | `DELETE /api/watchlist/{symbol}` | `PUT /api/watchlist/reorder`
- `GET /api/drawings?symbol=AAPL&layout_id=default` | `POST /api/drawings` | `PUT /api/drawings/{id}` | `DELETE /api/drawings/{id}` | `DELETE /api/drawings?symbol=...`
- `GET /api/layouts` | `GET /api/layouts/{id}` | `PUT /api/layouts/{id}` | `DELETE /api/layouts/{id}`

### 4.4 Scripts, backtest et push d'alertes 24/7 (M4–M5)
- `GET /api/scripts` | `POST /api/scripts` | `PUT /api/scripts/{id}` | `DELETE /api/scripts/{id}`
- `POST /api/backtest/run` | `GET /api/backtest/runs` | `DELETE /api/backtest/runs/{id}`
- `GET /api/alerts` | `POST /api/alerts` | `PUT /api/alerts/{id}` | `DELETE /api/alerts/{id}` | `POST /api/alerts/{id}/evaluate`
- `GET /api/alerts/logs` | `POST /api/alerts/test-feishu`

### 4.5 Abonnement WebSocket temps réel
- `WS /ws/quotes`
  - Le client envoie : `{"action": "subscribe", "symbols": ["AAPL", "BTC-USD"], "interval": "5m"}`
  - Le serveur pousse : `{"type": "quote", "data": {...}}`, `{"type": "bar", "symbol": "...", "interval": "...", "bar": {...}}` et `{"type": "alert", "data": {...}}`

### 4.6 Interfaces étendues M6–M9
- **M6 (import `.pine` externe)** :
  - `POST /api/scripts/import-url` — récupération côté serveur depuis GitHub (conversion automatique de `github.com/<owner>/<repo>/blob/<branch>/<path>` en lien direct `raw.githubusercontent.com`) ou toute URL de texte `.pine`, avec limitations de domaine/encodage/taille et vérifications de base avant de retourner le texte et le nom du fichier, contournant les restrictions CORS du navigateur.
- **M8 (rééchantillonnage personnalisé, templates d'indicateurs et paper trading temps réel)** :
  - `GET /api/bars` étendu avec périodes d'agrégation personnalisées : `2m`, `3m`, `10m`, `2h`, `6h`, `12h` (générées côté serveur par agrégation des bougies de base 1m/5m/1h selon les séances de trading, avec support d'archivage).
  - `GET /api/indicator-templates` | `POST /api/indicator-templates` | `DELETE /api/indicator-templates/{id}` — lecture/écriture et suppression des templates d'indicateurs.
  - `GET /api/paper/account` — obtenir le capital du compte simulé, les positions courantes et les ordres historiques/en attente.
  - `POST /api/paper/reset` — réinitialiser le capital initial et les positions/ordres du compte simulé.
  - `GET /api/paper/orders` | `POST /api/paper/orders` | `DELETE /api/paper/orders/{id}` — passation d'ordres marché/limite (avec stop loss/take profit) et annulation ; mise à jour synchronisée des ordres limites/SL/TP déclenchés par le prix.
  - `POST /api/paper/positions/{symbol}/close` | `PATCH /api/paper/positions/{symbol}` — clôture en un clic et modification du stop loss/take profit de la position.
- **M9 (watchlist multi-groupes, screener/vedettes/calendrier/actualités agrégées, notes de trading et heatmap du marché Treemap)** :
  - `GET /api/watchlist/groups` | `POST /api/watchlist/groups` | `PUT /api/watchlist/groups/{id}` | `DELETE /api/watchlist/groups/{id}` — gestion des groupes de watchlist ; `PATCH /api/watchlist/{symbol}` met à jour le groupe d'appartenance et le drapeau codé couleur (`red|orange|green|blue|null`).
  - `GET /api/market/screener?pool=sp_core|watchlist|all&sort=change_percent&order=desc` — screener et palmarès haussiers/baissiers basés sur la watchlist et le pool interne de 60 à 100 actifs cœur S&P/Nasdaq/ETF/futures/crypto (cache TTL côté serveur contre la limitation de débit Yahoo).
  - `GET /api/market/calendar?scope=watchlist|core` — calendrier agrégé et groupé par date des earnings récents, dates de détachement du dividende et splits.
  - `GET /api/market/news?scope=watchlist|symbol&symbol=...` — flux d'actualités agrégées (prend en charge l'actif courant et tout le pool de watchlist).
  - `GET /api/notes?symbol=...` | `POST /api/notes` | `PUT /api/notes/{id}` | `DELETE /api/notes/{id}` — CRUD persisté des notes de trading de revue par actif.
  - `GET /api/market/heatmap?preset=sp_core|nasdaq_core|watchlist|<custom_id>` — retourne les groupements par secteur/branche, le cours actuel, la variation, la capitalisation et le volume de chaque actif pour le rendu Treemap (cache TTL inclus).
  - `GET /api/heatmaps` | `POST /api/heatmaps` | `PUT /api/heatmaps/{id}` | `DELETE /api/heatmaps/{id}` — gestion persistée des ensembles d'actifs de heatmap personnalisée / heatmap de watchlist utilisateur.

---

## 5. Jalons de livraison par phases (M1–M9)

| Phase | Statut | Nom du jalon | Livrable cœur | Critères d'acceptation |
| :--- | :--- | :--- | :--- | :--- |
| **M1** | **Terminé** | **Socle + moteur Yahoo 23/5 + prise de vue cœur** | Squelette du projet, cache SQLite et archivage incrémental, classification des séances 23/5 `sessions.py`, `lightweight-charts` v5 multi-Pane (9 indicateurs + transformations de bougies), bascule RTH/ETH et coloration de fond par séance, persistance des dessins tendance/ligne horizontale de base, watchlist et recherche, Docker Compose `:8088` | Tests unitaires front et back tous passés ; intégration réelle Yahoo AAPL/GC=F/BTC-USD réussie ; build Vite production zéro erreur |
| **M2** | **Terminé** | **Tiroir à outils de dessin professionnel + divisions multi-graphiques synchronisées** | Canal parallèle, retracement/extension Fibonacci, annotations rectangle/texte, mesure de positions long/short (Position Tool), distribution des jetons à plage fixe FRVP, vagues/harmoniques/Gann/VWAP ancré, aimantation force/faiblesse et arborescence d'objets, divisions 1–8 graphiques et synchronisation croix de cours/actif/période | Tous les dessins sauvegardables/restaurables/déplaçables ; synchronisation multi-graphiques sans latence ni saccade |
| **M3** | **Terminé** | **Replay de bougies avec trading simulé + trois états financiers et événements** | Bar Replay barre par barre/vitesse multipliée + statistiques d'exercice de passation d'ordres en replay ; badges E/D/S en bas des bougies ; trois états financiers complets à droite, notes d'analystes et actualités associées | Le replay ne fuit pas les bougies futures ; données financières tirées et rendues normalement |
| **M4** | **Terminé** | **Scripts personnalisés double moteur et backtest de strategies** | Intégration frontend `LuxAlgo/PineTS` pour exécuter indicateurs Pine v5/v6 et tests de strategies rapides ; intégration backend Python `Backtesting.py` avec points d'achat/vente et valeur nette réaffichés sur les bougies | Les strategies d'exemple Pine et Python rendent toutes deux signaux et performances de backtest sur le graphique |
| **M5** | **Terminé** | **Alertes 24/7 et push Feishu + déploiement auto-hébergé Docker + adaptation mobile** | Surveillance en arrière-plan prix/dessins/croisées d'indicateurs, popup + son + centre de journaux + carte signée Webhook Feishu, déploiement conteneurisé sur le port par défaut `:8088`, avec adaptation web mobile `<1024px` double barre supérieure/Sheet de navigation 5 onglets en bas/dessin tactile Pointer Events | Alertes livrées en moins de 5 secondes vers la page et Feishu ; tests réels réussis sur mobile 390×844 et desktop 1440×900 |
| **M6** | **Terminé** | **Import `.pine` profond et runtime augmenté** | Import `.pine` local (upload/glisser) et URL GitHub ; montage simultané multi-scripts avec modal de paramètres indépendant ; formulaire automatique `input.*`, injection multi-périodes `request.security`, prétraitement de transcodage compatible, rendu complet `plotshape/bgcolor/fill/hline/line/label/box/table` et tableau de bord 9 positions ; adaptation mobile simultanée | Import réel du script GitHub `farbodghasemlu/apex-signal-matrix-pro` (`asmPro.pine`) : paramètres analysés, signaux et tableau de bord rendus sur le graphique principal, superposition multi-scripts prise en charge |
| **M7** | **Terminé** | **Tiroir gauche complet de dessins professionnels et outils auxiliaires** | Suite complète 15 outils Fibonacci/Gann, pinceau/stylo fluo/flèches/cercle et ellipse/triangle/fourche d'Andrews/tête-épaules/bulles et mesure de plage, zoom par rectangle loupe, dessin continu, verrou total, affichage par couches, barre flottante favoris, pile Undo/Redo des dessins ; adaptation mobile du panneau de dessin simultanée | Les 15 outils Fibonacci/Gann et les nouveaux outils prennent tous en charge le tracé au point, l'édition par sélection-glisser, la persistance et Undo/Redo |
| **M8** | **Terminé** | **Barre de contrôle supérieure professionnelle et paper trading temps réel** | Périodes de rééchantillonnage personnalisées `2m/3m/10m/2h/6h/12h` et barre déroulante de favoris (résout le débordement de la barre supérieure 1440px), comparaison multi-actifs (`+`), roue détaillée des paramètres du graphique (axes log/percentage, grille, compte à rebours bougie), templates d'indicateurs, plein écran, capture PNG, barre achat-vente rapide en haut à gauche et panneau de paper trading temps réel ; adaptation mobile simultanée | Rééchantillonnage `3 min` normal ; captures PNG nettes exportables ; ordres marché/limite du compte simulé temps réel et lignes SL/TP synchronisées sur le graphique principal avec persistance |
| **M9** | **Terminé** | **Barre d'outils repliable droite, tiroirs de données complets et heatmap Treemap** | Barre d'icônes repliable 42px à droite + watchlist multi-groupes codée couleur, fenêtre de données temps réel (Data Window), tiroir d'alertes, flux d'actualités agrégées, calendrier earnings, screener marché et palmarès, notes de trading de revue, et **heatmap du marché (Treemap : pool cœur S&P/Nasdaq + ma watchlist + heatmap personnalisée)** ; adaptation mobile simultanée | Repli en un clic de la colonne droite pour agrandir la zone de vue ; fenêtre de données rafraîchie en temps réel avec le curseur ; heatmap rendue en Treemap groupée par secteur avec capitalisation/volume, ajout/suppression libre des actifs de watchlist et clic sur une cellule accédant directement au graphique principal |

---

## 6. Spécifications détaillées M6–M9 et liste d'acceptation

### 6.1 M6 : import `.pine` profond et runtime augmenté (priorité)

1. **Import multi-canaux et gestion du montage multi-scripts**
   - **Modes d'import** : sélection par clic de fichiers locaux `.pine` / `.txt`, glisser-déposer vers la zone éditeur/graphique pour import direct, collage d'URL de fichier de dépôt GitHub (conversion automatique du lien `blob` en lien direct Raw avec récupération via le backend `/api/scripts/import-url`) et partage/copie du code source en un clic.
   - **Pile de superposition multi-scripts** : évolution de l'`scriptOverlay` unique vers la liste `mountedScripts[]`, prenant en charge plusieurs scripts `.pine` sauvegardés/importés superposés simultanément sur le graphique (afficher/masquer individuellement, modal « Paramètres » indépendant par script, gestion de l'ordre suppression/épinglage, avec affichage en haut à gauche du graphique d'une ligne de légende de script style TradingView : nom, statut et boutons rapides).

2. **Renforcement de la compatibilité du runtime**
   - **Analyse des paramètres `input.*` et modal de configuration dynamique** : analyse statique + temps réel des `input.int`, `input.float`, `input.bool`, `input.string`, `input.color`, `input.source`, `input.timeframe` du script (avec `group`, `inline`, `tooltip`, `options`, `minval`, `maxval`), rendu automatique d'un modal de formulaire groupé ; toute modification de paramètre déclenche immédiatement le recalcul du script courant et persiste la configuration utilisateur dans `scripts.inputs_json`.
   - **Injection préchargée multi-périodes `request.security`** : avant l'exécution, scanne les requêtes inter-périodes ou inter-actifs nécessaires au script (ex. `"D"`, `"W"`, `"60"`, `"240"` ou `"SPY"`), appelle automatiquement le cache/API local de cotations, aligne vers l'avant dans le temps (sans fuite de fonction future) puis injecte dans le contexte du runtime.
   - **Couche de compatibilité prétraitement Pine v5/v6 et diagnostic par numéro de ligne** : prétraitement de transcodage léger pour les différences syntaxiques communautaires courantes (annotations de type `series float`, syntaxe `method`, encapsules tableaux/matrices courantes, paramètres nommés, etc.), avec mapping précis des erreurs de compilation ou d'exécution vers le numéro de ligne `.pine` original affiché à l'utilisateur.

3. **Pipeline de rendu tous graphiques et tableaux de bord**
   - **Couches temporelles** : prend en charge `plot` (ligne pleine/barres/escalier/points/masqué), `hline`, remplissage dégradé de plage `fill(p1, p2)`, coloration de fond par barre verticale `bgcolor`, couleur unique de bougie `barcolor`.
   - **Graphiques discrets et vectoriels (nouveau `PineDrawingPrimitive`)** : prend en charge `plotshape` (flèches/triangle/losange/cercle/étiquettes et positions `location.abovebar/belowbar/top/bottom`), `plotchar`, `line.new` (extension et styles pleins/pointillés), `label.new` (texte multi-lignes, flèche de direction, couleurs fond et bordure), `box.new` (surlignage de plage rectangulaire avec texte intégré, ex. zone de structure/bloc d'ordre).
   - **Tableaux de bord flottants (nouveau `PineTableOverlay`)** : prise en charge complète de `table.new` / `table.cell` / `table.merge_cells`, flottant aux coins du graphique selon les 9 positions `position.top_right`, `bottom_right` etc. sans masquer les axes, avec mise à l'échelle/repli adaptatif mobile.

4. **Tests réels et adaptation mobile**
   - Acceptation bout-en-bout obligatoire avec le script communautaire complexe réel [farbodghasemlu/apex-signal-matrix-pro](https://github.com/farbodghasemlu/apex-signal-matrix-pro) `src/asmPro.pine` : import URL GitHub, import fichier local, ajustement de paramètres, signaux du graphique principal et rendu complet du tableau de bord.
   - Mobile (`< 1024px`) : bouton « Import .pine », liste de superposition de scripts et Sheet de configuration des paramètres simultanément fournis dans la barre d'outils quant/graphique.

---

### 6.2 M7 : Tiroir gauche complet de dessins professionnels et outils auxiliaires

1. **Famille complète d'outils Fibonacci et Gann (15 éléments, alignés sur le menu TradingView)**
   - **Fibonacci (11 éléments)** :
     1. Retracement Fibonacci (Fib Retracement)
     2. Extension Fibonacci selon tendance (Trend-Based Fib Extension)
     3. Canal Fibonacci (Fib Channel)
     4. Fuseau horaire Fibonacci (Fib Time Zone)
     5. Éventail de résistance-vitesse Fibonacci (Fib Speed Resistance Fan)
     6. Temps Fibonacci selon tendance (Trend-Based Fib Time)
     7. Cercles Fibonacci (Fib Circles)
     8. Spirale Fibonacci (Fib Spiral)
     9. Arcs de résistance-vitesse Fibonacci (Fib Speed Resistance Arcs)
     10. Coin Fibonacci (Fib Wedge)
     11. Éventail incliné (Pitchfan)
   - **Gann (4 éléments)** :
     1. Boîte de Gann (Gann Box)
     2. Carré de Gann fixe (Gann Square Fixed)
     3. Carré de Gann (Gann Square)
     4. Éventail de Gann (Gann Fan)

2. **Autres extensions de dessin haute fréquence en pratique**
   - **Extensions ligne de tendance et canal** : ligne d'information (Info Line, avec étiquettes écart/variations/angle/nombre de bougies intégrées), ligne étendue (Extended Line), rayon horizontal (Horizontal Ray), fourche d'Andrews (Andrews' Pitchfork).
   - **Pinceaux et figures géométriques** : pinceau (Brush, trace libre dessinée à la main), stylo fluo (Highlighter, application large translucide), ligne fléchée (Arrow), marqueur de flèche (flèche haut/bas), cercle et ellipse (Circle / Ellipse), triangle (Triangle).
   - **Annotations et plages de mesure** : étiquette de prix (Price Label), note en bulle (Callout), plage de prix (Price Range), plage de dates (Date Range), plage de dates et de prix (Date & Price Range).
   - **Compléments de formes** : forme tête-épaules (Head and Shoulders), forme ABCD.

3. **Auxiliaires bas de colonne gauche et pile d'opérations**
   - **Zoom par rectangle loupe** : une fois activé, sélectionne un rectangle temps × prix arbitraire sur le graphique principal ; le graphique zoome automatiquement sur cette zone (réinitialisation en un clic).
   - **Mode dessin continu (Stay in Drawing Mode)** : une fois activé, conserve automatiquement l'outil courant après le tracé d'une ligne, sans re-sélection répétée dans la colonne gauche.
   - **Verrouillage en un clic de tous les dessins / menu d'affichage par couches** : bouton de bascule indépendant « Verrouiller tous les dessins » dans la colonne gauche ; le bouton d'affichage masque propose un menu déroulant : « Masquer les dessins », « Masquer les indicateurs », « Masquer les positions simulées », « Tout masquer ».
   - **Outils favoris et barre d'outils flottante** : la liste des dessins prend en charge la mise en favori étoilée ; avec des favoris, une barre d'outils de dessin rapide flottante déplaçable peut être activée.
   - **Undo / Redo des dessins** : connecté à la pile globale d'historique des commandes de dessin avec boutons de barre supérieure et raccourcis `Cmd+Z` / `Cmd+Shift+Z` (Mac) et `Ctrl+Z` / `Ctrl+Y`.
   - **Synchronisation mobile** : le Sheet de dessin mobile présente simultanément les nouveaux outils par groupe ; les touches pinceau/formes multi-points sur mobile ont des invites claires et des actions terminer/annuler.

---

### 6.3 M8 : Barre de contrôle supérieure professionnelle et paper trading temps réel

1. **Refonte de la barre supérieure et périodes de rééchantillonnage personnalisées**
   - Résolution du débordement/repli des boutons gauchers sous largeur desktop 1440px : la zone de périodes devient **boutons rapides de périodes favorites + sélecteur déroulant toutes périodes** (intégré `1 min, 2 min, 3 min, 5 min, 10 min, 15 min, 30 min, 1 h, 2 h, 4 h, 6 h, 12 h, daily, weekly, monthly`, l'utilisateur coche les étoiles pour décider quelles périodes sont affichées).
   - **Comparaison multi-actifs (`+`)** : prend en charge la superposition de plusieurs actifs de comparaison sur le même graphique principal ou en coordonnées percentage (ex. `QQQ` superposé à `SPY`, `NVDA` comparé à `AMD`), avec légendes indépendantes et bascule de couleur/suppression par actif.

2. **Paramètres détaillés du graphique, templates, plein écran et captures**
   - **Modal roue des paramètres du graphique** :
     - Modes d'axe : normal (Regular), percentage (Indexed to 100 / Percent), logarithmique (Logarithmic), inversion de l'axe des prix (Invert Scale) ;
     - Étiquette de compte à rebours de clôture de bougie temps réel (affiche le `mm:ss` restant avant clôture de la période courante, ex. `01:50`) ;
     - Configuration fine de l'apparence : couleurs bordure et corps des bougies haussières/baissières personnalisables, mode d'affichage des grilles, ligne pleine/pointillée de la croix de cours.
   - **Templates d'indicateurs** : prend en charge la sauvegarde en template (persisté dans `indicator_templates`) de la combinaison d'indicateurs intégrés montés sur le graphique courant et de leurs paramètres, bascule en un clic ex. « Set tendance MM », « Set momentum court terme ».
   - **Plein écran et capture d'instantané** : prise de vue Fullscreen en un clic ; composition Canvas du graphique courant (bougies, indicateurs, dessins, légende OHLC et filigrane de marque) exportée en haute définition en `.png` téléchargeable ou copiée en un clic dans le presse-papiers.

3. **Achat-vente rapide en haut à gauche et paper trading temps réel (Paper Trading)**
   - **Barre de passation d'ordres rapide sur le graphique (activable/désactivable)** : barre d'investissement direct style TradingView « Vendre / nombre d'unités acheter / Acheter » en haut à gauche, ordre marché en un clic au dernier prix actuel.
   - **Panneau de simulation de trading et visualisation graphique** :
     - Prend en charge ordres marché (Market) et limites (Limit), avec stop loss (SL) / take profit (TP) optionnels à la passation ;
     - Lignes de positions actives, lignes d'ordres, lignes horizontales SL/TP rendues en temps réel sur le graphique principal (affichant P&L latent en montant et pourcentage), avec glisser pour modifier les niveaux SL/TP ou clic sur le `×` à côté de la ligne pour clôture/annulation en un clic ;
     - Journal complet des ordres, P&L de clôture et courbe d'équité totale persistés dans SQLite, réinitialisation du compte simulée prise en charge ; carte de passation compacte et interrupteur de position simultanément fournis sur mobile.

---

### 6.4 M9 : Barre d'outils repliable droite, tiroirs de données complets et heatmap du marché (Treemap)

1. **Barre d'icônes repliable droite (bande d'icônes fine 42px + tiroirs coulissants à la demande)**
   - Barre de navigation par icônes 42px permanente sur le bord droit desktop (conception inspirée de la colonne droite TradingView, chat social exclu) ; un clic sur l'icône active **peut replier complètement le tiroir droit**, maximisant la surface du graphique principal ; un nouveau clic sur n'importe quelle icône fait coulisser le tiroir correspondant, avec mémorisation de la largeur du tiroir.

2. **Modules complets de tiroirs de données à droite**
   - **Watchlist multi-groupes & drapeaux quatre couleurs** : prend en charge la création/renomination/suppression de plusieurs groupes de watchlist (ex. « Cœur IA », « Observation matières »), avec bascule par clic des drapeaux rouge/orange/vert/bleu à gauche de chaque actif et filtrage groupé par drapeau.
   - **Fenêtre de données (Data Window)** : vue liste indépendante ; au survol de n'importe quelle bougie à la croix de cours (souris ou doigt), liste clairement par ligne l'horodatage, la séance de trading, open/high/low/close/variations/volume de cette bougie, ainsi que toutes les valeurs précises de chaque série des indicateurs techniques activés et des scripts `.pine` montés.
   - **Tiroir rapide d'alertes** : parcourt intuitivement les alertes actives/déclenchées avec accès rapide à la gestion.
   - **Flux d'actualités agrégées** : bascule entre « actualités de l'actif courant » et « agrégation temps réel de toutes les actualités de watchlist ».
   - **Calendrier earnings et dividendes** : affiche par date future/récente groupée les fenêtres de publication des résultats, les BPA attendus et les dates de détachement du dividende (Ex-Dividend Date) du pool watchlist et cœur.
   - **Screener marché et palmarès** : pour la watchlist + pool interne de 60 à 100 actifs cœur US/ETF/futures/crypto, fournit palmarès variations, palmarès amplitude, filtrage temps réel PER/capitalisation/RSI surachat-survente ; un clic sur une ligne bascule directement sur le graphique principal.
   - **Notes de trading de revue** : enregistre par actif les plans de trading et journaux de revue, avec recherche et édition, persisté dans `symbol_notes`.

3. **Heatmap du marché (Market Heatmap — Treemap)**
   - **Entrée et modes de vue** : ouverture rapide d'un aperçu en petite fenêtre depuis la colonne droite, et accès en un clic depuis le haut/droite à l'**espace de travail heatmap du marché plein écran** (mobile : intégré aux vues de bascule rapide en bas avec adaptation au ratio portrait).
   - **Trois sources de pools d'actifs** :
     1. **Pool cœur secteurs S&P / Nasdaq** : environ 60 à 100 grandes capitalisations représentatives présélectionnées et groupées par secteur (semi-conducteurs, logiciel & cloud, plateformes internet, électronique grand public, finance & banque, santé & biotech, industrie manufacturière, énergie, conso discrétionnaire, etc.) ; le serveur met à jour les cotations de façon stable par lots + cache TTL pour éviter la limitation de débit Yahoo ;
     2. **Ma heatmap de watchlist** : génère dynamiquement un Treemap selon le groupe de watchlist courant pour observer intuitivement la chaleur des positions/servis ;
     3. **Heatmap personnalisée** : prend en charge la création par l'utilisateur de plusieurs configurations de heatmap personnalisées, avec ajout/suppression libre de n'importe quels actifs (US/ETF/crypto, etc.) via recherche/liste de coches, persisté dans SQLite (`heatmap_presets`).
   - **Détails de visualisation et d'interaction** :
     - Poids de surface basculable en un clic : **capitalisation boursière (Market Cap) / volume en dollars (Dollar Volume) / poids égal (Equal Weight)** ;
     - Coloration par dégradé selon la variation du jour (plusieurs paliers de clarté de `-3 %` et moins à `+3 %` et plus), répondant strictement à la coloration globale « vert = hausse, rouge = baisse / rouge = hausse, vert = baisse » ;
     - Algorithme Squarified Treemap garantissant des ratios d'aspect esthétiques et lisibles ; les grandes cellules affichent code + variation + cours actuel, les petites cellules adaptent la taille de police selon la surface et affichent la carte complète au survol (ou appui unique sur mobile pour aperçu) ;
     - **Un clic sur n'importe quelle cellule bascule directement sur le graphique principal et passe à la vue de cet actif**.
