# Blueprint d'architecture d'évolution technique OpenView v2 (réexamen sous l'angle du « temps infini »)

## I. Diagnostic de l'état actuel et plafonds du système

À la suite de cette analyse approfondie des performances, du durcissement sécurité et de la refonte divisant le code par deux, OpenView v1 a éliminé la plupart des goulots d'étranglement mono-machine (pool de connexions SQLite et index partiels, indicateurs incrémentaux O(1), isolation Pine Web Worker, abonnements Zustand granulaires). Mais examinée sous l'angle plus lointain de l'évolutivité, de la tolérance multi-sources de données et des standards de sécurité du sandbox, l'architecture actuelle présente encore quatre plafonds structurels :

1. **Plafond de couplage du stockage** : le registre de configuration (watchlist, dessins, ordres paper trading, alertes) et les données temporelles OHLCV historiques haute fréquence partagent le même fichier SQLite. Les écritures massives de barres historiques déclenchent la croissance du WAL, le Checkpointer bloque les transactions, et les scans vectorisés multi-périodes multi-actifs sont difficiles à supporter.
2. **Source de données en point unique et absence de frontière de voyage dans le temps** : fort couplage à l'interface non officielle `yfinance` et au WebSocket Protobuf Yahoo. Manquent des adaptateurs standardisés multi-amont (Polygon/Alpaca/Binance/CSV local/Parquet), une coupure-circuit adaptative avec limitation de débit et un canal d'enregistrement de relecture déterministe.
3. **Risque adversarial au niveau du langage du sandbox Python** : l'approche actuelle (« liste blanche AST + proxy de modules restreints + processus Worker `spawn` + kill dur à 15 s ») intercepte déjà le RCE classique et les boucles infinies, mais CPython partage toujours avec le processus hôte les permissions du noyau et une partie de la surface d'introspection des objets ; les bombes mémoire ou les échappées via extensions C requièrent encore une frontière dure au niveau OS ou Wasm.
4. **Couplage du modèle d'état des flux haute fréquence frontend** : bien que la division des selectors et le rafraîchissement local O(1) `IncrementalIndicatorSession` dans le graphique soient en place, les `quotes` globaux et `panes[].bars` restent accrochés au même arbre d'état React/Zustand ; sous ticks haute fréquence multi-écrans extrêmes, la copie des instantanés d'état UI peut encore être détachée vers un bus d'événements zéro-allocation.

---

## II. Conception de l'architecture cible v2 par couches

```mermaid
flowchart TD
    UI["Frontend UI Shell (React + Zustand Low-Freq UI Store)"]
    BUS["Frontend High-Freq TickBus (Zero-Alloc RingBuffer -> Canvas / LWC)"]
    WORKER["Frontend Compute Workers (PineTS Wasm/Worker + Canvas Offscreen)"]
    GW["API & WebSocket Gateway (FastAPI + RateLimiter + Backpressure)"]
    MDB["Unified MarketDataBus (Adapter Registry + CircuitBreaker + Replay Recorder)"]
    CAL["MarketCalendar & CorporateAction Engine (TradingHours / Splits / Dividends)"]
    ENG["Domain Engines: AlertEngine (Event-Driven) | PaperLedger (Append-Only) | Backtester"]
    SBX["Isolated Strategy Sandbox (Pyodide/Wasm or nsjail + seccomp-bpf + cgroups)"]
    OLTP["OLTP Store (SQLite/WAL or Postgres: Accounts, Orders, Drawings, Alerts)"]
    TSDB["Time-Series Tier (DuckDB + Partitioned Parquet: Hot/Warm/Cold OHLCV)"]

    UI <-->|"HTTP / Low-Freq Control"| GW
    GW -->|"Binary/Delta WS Stream"| BUS
    BUS --> WORKER
    GW --> MDB
    GW --> ENG
    MDB --> CAL
    MDB --> TSDB
    ENG --> CAL
    ENG --> SBX
    ENG --> OLTP
    SBX -->|"Immutable Arrow/SharedArray"| TSDB
```

### Points clés d'évolution des sous-systèmes cœur

#### 1. Bus unifié `MarketDataBus` et coupure-circuit/relecture
- **Protocole Provider unifié** : abstraction standard `BarProvider` / `TickStreamProvider` / `FundamentalsProvider`, enregistrant Yahoo, les exchanges crypto (Binance/Coinbase WS) et les sources de cotations US conformes (Polygon/Alpaca) comme chaîne de priorité avec repli.
- **Fusion des requêtes singleflight + coupure-circuit adaptative** : un démarrage à froid concurrent pour le même `(symbol, interval)` ne laisse passer qu'un seul tirage amont ; des 429/5xx consécutifs passent automatiquement en demi-ouverture avec backoff et repli sur l'instantané local chaud.
- **Enregistrement et relecture déterministes des cotations** : chaque tick entrant est ajouté en écriture à un journal WAL shardé par jour, permettant au moteur de backtest, aux tests de charge d'alertes et au chaos engineering de relire avec précision la microstructure intrajournalière historique « zéro réseau externe ».

#### 2. Séparation stockage chaud/froid : OLTP (SQLite/PG) et moteur temporel (DuckDB + Parquet) découplés
- **Couche transactions et état chaude (OLTP)** : conserve SQLite WAL (mode desktop mono-machine) ou bascule douce vers PostgreSQL (déploiement multi-utilisateurs) ; ne stocke que `paper_accounts/positions/orders`, `alerts/alert_logs`, `drawings`, `layouts`, `scripts`. Le registre de transactions utilise un journal immutable (`ledger_entries`) + soldes projetés, avec capacité native de réconciliation et d'audit.
- **Couche temporelle des bougies historiques (DuckDB + Parquet partitionné Hive)** : stockage compressé columnaire des bougies historiques et facteurs de correction par `market_type/symbol/interval/year` ; le backtest et les filtres marché scannent directement en vectorisé via DuckDB (calcul du marché entier 500 actifs sur 1 an en centaines de millisecondes sur un cœur), fin définitive des assemblages Pandas en mémoire.

#### 3. Évolution du sandbox fort de stratégie (double voie Wasm / noyau OS)
- **Voie A (Pyodide / Wasmtime isomorphe navigateur/serveur)** : le code de stratégie et le noyau NumPy allégé tournent dans un sandbox mémoire linéaire Wasm sans système de fichiers ni capability réseau hôte, avec limitation dure des pages mémoire et quota Fuel d'instructions, éliminant totalement l'échappée des objets d'extension C Python.
- **Voie B (`nsjail` / MicroVM en production Linux/conteneur)** : conserve le modèle de processus `spawn` et sous-traite à `nsjail + seccomp-bpf + cgroups v2` (`--rlimit_as` limitant 512 MB, interdiction des droits d'écriture `clone`/`socket`/`openat`, dépendances de stratégie montées en lecture seule).

#### 4. Calendrier unifié `MarketCalendar` et moteur de correction dynamique
- Évolution d'offsets fixes codés en dur vers un service `MarketCalendar` indépendant : modélisation précise des retraits anticipés US (ex. jour après Actions de Grâces / veille de Noël, clôture 13:00 ET), sauts d'heure d'été, fermetures jours fériés et calendrier de roulement des futures, partagés par l'agrégation des bougies, la barre de fond de session, le compte à rebours de clôture et le modèle de slippage du backtest.
- Séparation correction/cotation : stockage sous-jacent unifié des OHLCV bruts non corrigés et facteurs d'événements splits/dividendes ; la couche de calcul calcule en temps réel la projection selon le point de vue utilisateur (non corrigé / correction avant / correction arrière), éliminant les coupures de prix aux coutures entre correction avant 1d et non corrigé intrajournalière.

#### 5. Découplage frontend double plan haute/basse fréquence
- **Plan haute fréquence (TickBus + Canvas par référence)** : les mises à jour `tick`/`bar` reçues via WebSocket sont écrites dans un tampon circulaire léger indexé par actif, pilotant directement via callbacks d'abonnement le `series.update()` et `IncrementalIndicatorSession.updateTail()` du `ChartContainer` correspondant, contournant totalement le Reconciler React et la copie superficielle des objets racine Zustand.
- **Plan basse fréquence (UI Store)** : ne conserve que les états d'interaction basse fréquence (dispositions, outil sélectionné, modales, tiroirs, structure de watchlist). Les cartes de liste de cotations ne rafraîchissent que les lignes du viewport visible par lots de 250 ms.

---

## III. Observabilité et spécifications SLO d'ingénierie

| Dimension de métrique | Métriques clés collectées (OpenTelemetry / Prometheus) | SLO cible |
|---|---|---|
| Chemin chaud cotations | `ws_fanout_encode_ms`, `ws_queue_depth`, `tick_to_render_p99_ms` | Latence de fanout serveur P99 `< 15 ms` |
| Moteur d'alertes | `alert_eval_cycle_ms`, `alert_trigger_to_feishu_ms`, `stale_bar_ratio` | Boucle d'évaluation `< 200 ms`, déclenchement bout-en-bout `< 1,5 s` |
| Sandbox backtest | `backtest_queue_wait_ms`, `backtest_exec_p95_ms`, `sandbox_kill_total` | Backtest daily 10 ans classique P95 `< 800 ms` |
| Moteur de stockage | `sqlite_write_lock_wait_ms`, `duckdb_scan_rows_per_sec`, `cache_hit_ratio` | Taux de hit du cache local de bougies `>= 98%` |

---

## IV. Roadmap de migration progressive par phases

| Phase | Livrable cœur | Stratégie de migration et contrôle des risques |
|---|---|---|
| **Phase 1 (terminée)** : performances mono-machine extrêmes et refonte défensive | Pool de connexions SQLite + index partiels, isolation backtest AST/Worker, indicateurs frontend incrémentaux O(1), abonnements Zustand granulaires, volume de code divisé par deux | 100% rétrocompatible avec les protocoles REST/WS et le schéma SQLite existants, avec benchmarks avant/après complets et 84 tests automatisés de filet |
| **Phase 2 (2–3 semaines)** : bus de données et double couche de stockage | Extraire les adaptateurs multi-sources `MarketDataBus` ; introduire la base historique DuckDB/Parquet ; mettre en production le calendrier férié unifié `MarketCalendar` | Comparaison grayscale en double écriture (diff barres SQLite vs Parquet = 0), interrupteur de rollback conservé |
| **Phase 3 (4–6 semaines)** : sandbox fort Wasm/nsjail et TickBus frontend | Descendre uniformément les stratégies Python/Pine vers Wasm/Pyodide ou conteneur `nsjail` ; bypass de l'arbre d'état React pour les ticks haute fréquence frontend | Bascule progressive des canaux de calcul par Feature Flag, garantissant 100% de compatibilité des anciennes stratégies |
