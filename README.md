<p align="center">
  <img src="docs/banner.png" alt="STONKS // TERMINAL" width="100%" />
</p>

# STONKS // TERMINAL

**Institutional-style multi-exchange day trading & options simulator with live market quotes and virtual starting capital ($10,000 USD / €10,000 EUR).**

## Features
- **Global Multi-Exchange Market Data (No API key required)**:
  - **Centralized Backend Quote Hub**: Shares one upstream feed across all connected users with market-hours-aware dynamic caching (`10s` during active trading hours, `60s` when exchanges are closed), concurrency pacing, and automatic HTTP `429` exponential backoff + stale-cache fallback.
  - **Nasdaq Live API** (`api.nasdaq.com`) for real-time US equities, ETFs, Bid/Ask quotes, Top Movers, and live option chains + Greeks.
  - **Yahoo Finance Chart & Search API** (`query1.finance.yahoo.com`) for intraday & multi-year OHLCV candlestick charts, global equities across **NYSE/NASDAQ**, **XETRA (`.DE`)**, **Euronext (`.PA`, `.AS`)**, **LSE (`.L`)**, **TSE (`.T`)**, **HKEX (`.HK`)**, **SIX (`.SW`)**, **TSX (`.TO`)**, major global indices (`^GSPC`, `^IXIC`, `^FTSE`, `^GDAXI`, `^N225`), FX pairs (`EURUSD=X`, `GBPUSD=X`), crypto (`BTC-USD`, `ETH-USD`), and market news.
  - **Live Ticker Autocomplete & Search**: Search by company name or ticker symbol directly in both the `CMD>` command bar and the Watchlist `+ Search or add ticker` input.
  - **Black-Scholes Engine** (`server/services/blackScholes.js`) for implied volatility, fallback Greeks, interactive Payoff Lab scenarios, and synthetic option chains on international equities.
- **Full Trading Desk Functionality**:
  - Long & Short equity positions with 2× intraday buying power (50% margin).
  - **Order Types**: Market, Limit, Stop, Stop-Limit, and Take-Profit / Stop-Loss bracket orders (background matching engine every 5s).
  - **Options Trading (100× multiplier)**: Calls & Puts (BTO / STC / STO / BTC), live Greeks (`Δ, Γ, Θ, ν, ρ, IV`), and automatic ITM/OTM expiration settlement.
  - **Multi-Currency Accounts & Live FX**: Choose **$10,000 USD** or **€10,000 EUR** initial paper capital on registration with automatic live FX conversion across global exchange currencies (including `GBp`/`GBP`, `EUR`, `JPY`, `CHF`, `HKD`, etc.).
  - **Competitive Leaderboard (`F5: RANK`)**: Live mark-to-market performance rankings against other traders and benchmark desks.
  - **Installable Web App (PWA)**: Includes `manifest.webmanifest`, maskable app icons, an SSE-safe offline shell Service Worker (`sw.js`), and a top-bar **Install** button (`beforeinstallprompt`). Note: Browsers require a Secure Context (`https://` reverse proxy or `localhost`) to display the native browser Install button.

## Architecture
- **Backend**: Node.js 22 ESM + Express 5 + built-in `node:sqlite` (`data/stonks.db`) + JWT & bcryptjs (`server/`)
- **Frontend**: React 19 + Vite + `lightweight-charts` v5 + Vanilla CSS dark trading terminal theme (`client/`)

## Running Locally
```bash
npm install
npm --prefix client install

# Run unit tests
npm test

# Build for production and start on http://localhost:3001
npm run build
npm start

# Or run in development mode (Express :3001 + Vite :5173)
npm run dev
```

## Terminal Shortcuts & Commands
- `/` — Focus the `CMD>` command bar (e.g. `AAPL`, `SAP.DE`, `AZN.L`, `7203.T`, `NVDA OPT`, `PORT`, `RANK`, `HELP`, `ADMIN`)
- `Alt+1` through `Alt+6` — Switch between `F1: MKT`, `F2: OPT`, `F3: PORT`, `F4: ORD`, `F5: RANK`, `F6: MOVE` (`Alt+7` for `F7: ADMIN` when signed in as administrator)

## Self-Hosting & Admin Panel (`F7: ADMIN`)
On first startup (when no administrator exists in SQLite yet), the container automatically creates an initial administrator account (`is_admin = 1`):
- Set `ADMIN_USERNAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` via environment variables, or leave `ADMIN_PASSWORD` empty to auto-generate a one-time password printed in the container logs (`docker logs stonks-terminal`).
- From **`F7: ADMIN`**, administrators can:
  - Toggle **Self-Registration** (`OPEN` / `DISABLED`) and **1-Click Demo Accounts** (`ENABLED` / `DISABLED`)
  - Configure the **Default Starting Capital**
  - **Create**, **Promote/Demote**, **Reset**, or **Delete** trader accounts
  - **Reset passwords** for any user (users can also update their own password in `F3: PORT`)
  - **Add, remove, or set virtual cash** (`DEPOSIT` / `WITHDRAW` ledger entries)

### Environment Variables
| Variable | Default | Description |
| --- | --- | --- |
| `JWT_SECRET` | dev fallback | Secret key used to sign JWT tokens (set a strong random hex value in production) |
| `ADMIN_USERNAME` | `admin` | Initial administrator username created on first startup |
| `ADMIN_EMAIL` | `admin@stonks.local` | Initial administrator email address |
| `ADMIN_PASSWORD` | *(auto-generated)* | Initial administrator password (min 6 chars); if omitted, a random password is logged once |
| `ALLOW_REGISTRATION` | `true` | Initial self-registration setting (`true` or `false`; editable live in `F7: ADMIN`) |
| `ALLOW_DEMO` | `true` | Initial 1-Click Demo account setting (`true` or `false`; editable live in `F7: ADMIN`) |
| `DEFAULT_STARTING_CASH` | `10000` | Default starting paper capital for new accounts (editable live in `F7: ADMIN`) |
| `HTTPS_ENABLED` | `false` | Enable built-in HTTPS server (`true` or `false`) |
| `HTTPS_PORT` | `3443` | Built-in HTTPS listening port inside the container |
| `HTTPS_REDIRECT_HTTP` | `false` | Redirect HTTP requests (`301`) to HTTPS (excludes `/api/health` for Docker healthcheck) |
| `HTTPS_SAN` | `DNS:localhost,IP:127.0.0.1` | Comma-separated hostnames/IPs for auto-generated TLS certificate (e.g. `DNS:server-media,IP:192.168.2.41`) |
| `HTTPS_AUTO_SELF_SIGNED` | `true` | Auto-generate a persistent Local Root CA + SAN-signed TLS certificate when `cert.pem`/`key.pem` are missing |
| `HTTPS_CERT_PATH` | `/app/certs/cert.pem` | Path to custom PEM server certificate |
| `HTTPS_KEY_PATH` | `/app/certs/key.pem` | Path to custom PEM private key |
| `HTTPS_CA_PATH` | `/app/certs/ca.crt` | Path to generated Local CA certificate (downloadable from `F7: ADMIN`) |
| `QUOTE_TTL_OPEN_MS` | `10000` | Quote cache TTL (ms) while an exchange is open |
| `QUOTE_TTL_CLOSED_MS` | `60000` | Quote cache TTL (ms) when an exchange is closed / weekend |

## HTTPS / TLS & Installable Web App (PWA)
Browsers only activate Service Workers and show the **Install** button in a **Secure Context** (`https://` or `localhost`). You have two options:

1. **Built-in HTTPS (Self-Signed Local CA)**:
   Set `HTTPS_ENABLED=true` and `HTTPS_SAN=DNS:your-server,IP:192.168.x.x` in `.env` and restart with `docker compose up -d`. The container generates a persistent Local Root CA (`ca.crt`) and SAN-signed server certificate in `/app/certs`. Sign in to **`F7: ADMIN`**, click **`DOWNLOAD LOCAL CA (.CRT)`**, and import `stonks-local-ca.crt` as a Trusted Root CA in your browser/OS. Opening `https://your-server:3443` will then show a valid green lock and unlock the browser **Install** button.
2. **Reverse Proxy (Caddy / Nginx Proxy Manager / Traefik)**:
   Proxy HTTPS traffic with your own domain / Let's Encrypt certificate directly to container port `3001`.

## Docker / Homeserver Deployment
The application is containerized with a multi-stage `Dockerfile` and `docker-compose.yml`, including persistent SQLite storage (`stonks_data` volume):

```bash
# Option A: Build and start directly from the repository on your server
git clone https://github.com/tdehoog/Stonks.git
cd Stonks
JWT_SECRET="$(openssl rand -hex 32)" docker compose up -d --build
```

Once started, the terminal is available at `http://<server-ip>:3001`.

```bash
# Option B: Use the automated GHCR image (after pushing to GitHub main)
docker pull ghcr.io/tdehoog/stonks:latest
docker run -d \
  --name stonks-terminal \
  --restart unless-stopped \
  -p 3001:3001 \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -v stonks_data:/app/data \
  ghcr.io/tdehoog/stonks:latest
```
