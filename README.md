# OpenTradeView

> **Note**: the French translation of this repository (interface, code and documentation) was performed by Qwen4.

<p align="center">
  <strong>Self-hosted, full-featured TradingView alternative for US equities (23×5 overnight), futures, FX &amp; OKX crypto spot/perpetual swaps.</strong>
</p>

<p align="center">
  English | <a href="./README_ZH.md">Français</a>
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

**OpenTradeView** is a self-hosted market charting, scripting, backtesting, and alerting terminal engineered for personal quant workflows and multi-asset monitoring — with **zero paid market-data API keys** required.

> **Compatibility Note**: The GitHub repository and UI branding use **OpenTradeView**, while backend environment variable prefixes (`OPENVIEW_*`), container names (`openview-backend`, `openview-web`), and SQLite database defaults (`openview.db`) are intentionally preserved for seamless upgrades of existing deployments.

---

## Key Features

### 1. Multi-Market Real-Time Data & 23×5 Overnight Coverage
- **US Equities & ETFs (23×5 Session Model)**: Powered by Yahoo Finance REST/WebSocket with full `America/New_York` DST-aware session classification and optional chart background shading — Overnight (`21:00–04:00 ET`), Pre-Market (`04:00–09:30 ET`), Regular (`09:30–16:00 ET`), Post-Market (`16:00–20:00 ET`), and daily maintenance gap filtering (`20:00–21:00 ET`).
- **Overnight Historical Gap Backfill**: Automatically complements and heals overnight US equity bars via TradingView Blue Ocean ATS (`BOATS:<SYMBOL>`) 1m WebSocket feeds and Robinhood `24_5` overnight REST history.
- **Futures, Commodities & FX**: Continuous tracking for indices, metals, energy, and currencies (e.g., `ES=F`, `NQ=F`, `GC=F`, `SI=F`, `CL=F`, `EURUSD=X`).
- **OKX Crypto Spot & Perpetual Swaps**: Native **OKX v5 Public REST & WebSocket** integration supporting spot pairs (`BTC-USDT`, `ETH-USDT`, legacy `BTC-USD` alias mapping) and perpetual swaps (`BTC-USDT-SWAP`, `ETH-USDT-SWAP`, `SOL-USDT-SWAP`, etc.) with a dedicated right-panel summary card displaying **funding rate, next settlement countdown, mark price, open interest (USD), and 24h turnover**.

### 2. Supercharts Engine & Built-in Technicals
- **lightweight-charts v5 Multi-Pane Workspace**: Main price pane plus stacked oscillator/volume sub-panes with O(1) incremental tick updates.
- **21 Chart Styles & Scales**: Grouped menu covering Bars, Candles, Hollow Candles, Volume Candles, Line, Line with Markers, Step Line, Area, HLC Area, Baseline, Columns, High-Low, Volume Footprint, Time Price Opportunity (TPO), Session Volume Profile, Heikin Ashi, Renko, Line Break, Kagi, Point & Figure, and Range Bars; Logarithmic, Percentage, and Inverted scales; live bar countdown timer.
- **15 Timeframes + Custom Resampling**: `1m`, `2m`, `3m`, `5m`, `10m`, `15m`, `30m`, `1h`, `2h`, `4h`, `6h`, `12h`, `1d`, `1wk`, `1mo` with customizable favorite bar pinning.
- **42 Built-in Indicators, TradingView-Style Modal & Reusable Templates**: Includes trend, oscillator, volatility, volume, and auto-pattern indicators (`MA`, `EMA`, `ALMA`, `WMA`, `HMA`, `DEMA`, `TEMA`, `VWMA`, `VWAP`, `BOLL`, `KC`, `DC`, `Supertrend`, `Parabolic SAR`, `Ichimoku`, `Pivot Points`, `Auto Fib`, `Auto Trendlines`, `ZigZag`, `VOL`, `24h Volume`, `A/D`, `OBV`, `CMF`, `MFI`, `MACD`, `RSI`, `KDJ`, `ATR`, `Aroon`, `ADX`, `AO`, `CCI`, `Stochastic`, `Stoch RSI`, `Williams %R`, `Momentum`, `ROC`, `Choppiness`, `TRIX`, `BBW`, `StdDev`), searchable category/tag/favorite modal, collapsible top-left real-time value legend, and save/apply/delete indicator templates (`indicator_templates` persisted in SQLite).
- **Overlay & Export**: Multi-symbol price comparison (`+`), fullscreen viewing, and high-DPI PNG chart snapshot download/clipboard copy.

### 3. Professional Drawing Suite & Multi-Chart Sync
- **Full Left Drawing Toolbar (62 Persistable Tools)**: Trend lines, rays, extended lines, parallel channels, rectangles/circles/triangles, brush/highlighter/callouts, Pitchfork, Head & Shoulders, XABCD/Cypher/ABCD/Triangle/Three-Drives patterns, full Elliott Wave suite (Impulse 1-5, Correction ABC, Triangle ABCDE, Double Combo WXY, Triple Combo WXYXZ), Cyclic Lines / Time Cycles / Sine Line, 15 Fibonacci & Gann tools, Forecast / Bars Pattern / Ghost Feed / Projection, Anchored VWAP / Fixed Range Volume Profile (FRVP) / Anchored Volume Profile, Long/Short position R:R tools, price/date measurement rulers, and magnet snap.
- **Workspace Productivity**: Drawing object tree, visibility/lock toggles, continuous drawing mode, Undo/Redo stack, `1 / 2H / 2V / 3 / 4 / 6 / 8` split-screen grid layouts, cross-pane symbol/interval/crosshair/time-range synchronization, and persistent workspace layouts.

### 4. Dual-Engine Scripting & Strategy Backtesting
- **Client-Side Pine Script v5/v6 (`LuxAlgo/PineTS`)**: Runs inside a dedicated ES Web Worker so the UI stays responsive. Supports local `.pine` upload/drag-drop, GitHub URL import, multi-script mounting, automatic `input.*` parameter forms, `request.security` multi-timeframe injection, silent live auto-recalculation on incoming ticks without viewport flicker, and rendering of `plot`, `plotshape`, `bgcolor`, `fill`, `hline`, `line`, `label`, `box`, and HUD `table` overlays.
- **Server-Side Python Sandbox (`Backtesting.py`)**: Executes custom Python strategies inside a `spawn`-isolated worker with AST restrictions and read-only `pandas`/`numpy` proxies, commission/slippage modeling, equity curve rendering, and trade markers overlaid on the chart.

### 5. Bar Replay, Paper Trading & Market Intelligence
- **Zero-Lookahead Bar Replay**: Cut to any historical bar, step bar-by-bar or replay at configurable speeds, and place simulated replay orders with full PnL/win-rate/max-drawdown analytics.
- **Real-Time Paper Trading**: Live simulated account supporting market & limit orders, Stop-Loss / Take-Profit management, and chart-linked position/order lines.
- **Right Sidebar Panels & Treemap**: Collapsible icon rail with Watchlist (drag-to-reorder, custom groups, color flags, sort by %/change), Data Window, Alerts Drawer, News Stream, Earnings/Dividends/Splits (`E/D/S`) badges & calendar, Financial Statements & Analyst Ratings, Market Screener, Symbol Notes, and a **Market Heatmap (Treemap)** across S&P/Nasdaq core pools, your watchlist, and custom presets.

### 6. 24/7 Alerts, Mobile Web & Local Persistence
- **24/7 Background Alert Engine**: Evaluates price thresholds, trendline cross interpolation, and `RSI`/`MA`/`MACD` indicator conditions; delivers browser toast popups, Web Audio sound chimes, persistent alert logs, and **Feishu (Lark) custom bot Webhook cards** signed with HMAC-SHA256.
- **Responsive Mobile Web (`<1024px`)**: Dual-row top header, bottom 5-tab navigation sheets, and Pointer Events touch drawing support.
- **Persistence & Security**: SQLite WAL connection pool with background archive & history pagination; SSRF protection on remote URL imports; optional `OPENVIEW_ACCESS_PASSWORD` login gate.

---

## Quick Start

### Option 1: Docker Compose (Recommended)

```bash
git clone https://github.com/wangw0922/OpenTradeView.git
cd OpenTradeView
cp .env.example .env
# Optional: edit .env to set OPENVIEW_ACCESS_PASSWORD or FEISHU_WEBHOOK_URL
docker compose up -d --build
```

Once running, open **`http://localhost:8088`** in your browser. Market bars, watchlists, drawings, layouts, Pine scripts, paper orders, and alerts are persisted in `./data/openview.db`.

### Option 2: Local Development

**1. Backend (Python 3.12+ & FastAPI)**

```bash
cd backend
uv venv --python 3.12
uv pip install -e ".[dev]"
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8088 --reload
```

**2. Frontend (React 19 + Vite + TypeScript)**

```bash
cd frontend
npm install
npm run dev
```

Open **`http://localhost:5173`** (Vite proxies `/api` and `/ws` requests to `:8088`).

---

## Environment Variables

Configure these in `.env` (see [`.env.example`](./.env.example)):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `OPENVIEW_PORT` | `8088` | External HTTP port exposed by the web container |
| `OPENVIEW_ACCESS_PASSWORD` | `""` | Optional password gate; leave empty for open LAN/local access |
| `OPENVIEW_DB_PATH` | `/app/data/openview.db` | SQLite database file path inside the backend container |
| `OPENVIEW_ARCHIVE_INTERVAL_SEC` | `300` | Background watchlist bar archiving & pruning interval (seconds) |
| `OPENVIEW_STREAM_INTERVAL_SEC` | `5` | Quote broadcast polling fallback interval (seconds) |
| `OPENVIEW_BAR_SYNC_INTERVAL_SEC` | `45` | Active chart bar sync cadence (seconds) |
| `OPENVIEW_ALERT_INTERVAL_SEC` | `5` | 24/7 alert evaluation cadence (seconds) |
| `OPENVIEW_ENABLE_YAHOO_WS` | `true` | Enable Yahoo Finance live WebSocket quote stream |
| `OPENVIEW_ENABLE_OKX_WS` | `true` | Enable OKX v5 public WebSocket ticker stream for crypto spot/swaps |
| `OPENVIEW_ENABLE_OVERNIGHT_BACKFILL` | `true` | Enable US overnight history backfill (`BOATS` WS + Robinhood `24_5`) |
| `OPENVIEW_ENABLE_BACKGROUND_TASKS` | `true` | Master switch for background archiver, streamer, and alert loops |
| `OPENVIEW_CORS_ORIGINS` | `*` | Allowed CORS origins (`*` defaults to localhost/LAN origins) |
| `FEISHU_WEBHOOK_URL` | `""` | Optional Feishu (Lark) custom bot Webhook URL for alerts |
| `FEISHU_WEBHOOK_SECRET` | `""` | Optional HMAC-SHA256 signing secret for Feishu alerts |

---

## Architecture & Documentation

- [Architecture v2 Overview](./docs/ARCHITECTURE_V2.md)
- [Benchmark & Overhaul Report](./docs/BENCHMARK_REPORT.md)
- [Full Product & API Specification](./docs/SPEC.md)

---

## Running Tests

```bash
# Backend unit & integration tests (pytest)
cd backend && .venv/bin/pytest -v

# Frontend type check, unit tests (vitest), and production build
cd frontend && npx tsc -b && npm run test -- --run && npm run build
```

---

## Disclaimer & License

Market quotes, overnight feeds, fundamentals, and backtest/paper-trading outputs are provided strictly for research, education, and personal market analysis. They do **not** constitute financial or investment advice.

Released under the [MIT License](./LICENSE).
