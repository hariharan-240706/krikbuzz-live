# Krikbuzz Live

Real-time cricket match centre with AI ball commentary, over predictions, moderated fan chat, and code-verified match Q&A.

- **Live Deployment:** https://krikbuzz-live-production-751676f5.up.railway.app

## Stack
- **Frontend:** React + Vite + TypeScript (strict), mobile-first UI (`web/`)
- **Backend:** Node.js + Express + `ws` + TypeScript (strict) (`server/`)
- **Shared Domain:** Pure overs, scorecard, and prediction math (`shared/`)
- **Database:** PostgreSQL (`pg`)
- **AI:** Groq or Gemini via `AI_PROVIDER`, with deterministic template, word-list/harassment, and query-classifier fallbacks
- **Deploy:** Single server serving `/api/*`, `/ws`, and built `web/dist`; Docker Compose locally, Railway (`Dockerfile` + `railway.toml`) in production

## Local Setup

1. Create `server/.env` from the example file (never commit `.env` files):
   ```bash
   cp .env.example server/.env
   ```
   Set strong values in `server/.env` for `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optionally `AI_PROVIDER` (`groq`, `gemini`, or `none`) with your API key.

2. Start PostgreSQL (or the full stack) with Docker Compose:
   ```bash
   # Database only for local Node dev
   docker compose up -d db

   # Or full stack (Postgres + app container on port 3000)
   docker compose up -d
   ```

3. Install dependencies, build the web UI, and start the server:
   ```bash
   cd server && npm install
   cd ../web && npm install && npm run build
   cd ../server && npm start
   ```
   Open `http://localhost:3000` (or `http://127.0.0.1:3000`).

## Environment, Admin Seeding & AI Fallback Behaviour

- **Admin seeding (`ADMIN_EMAIL` / `ADMIN_PASSWORD`):** On startup, `initDb()` hashes `ADMIN_PASSWORD` with `bcryptjs` and inserts one `admin` account for `ADMIN_EMAIL` (`ON CONFLICT (email) DO NOTHING`). Public `POST /api/auth/signup` always creates `fan` accounts only. Keep `ADMIN_PASSWORD`, `JWT_SECRET`, and API keys in environment variables / Railway Secrets — **never commit `.env`**.
- **`AI_PROVIDER` and quota/rate-limit fallbacks:**
  - Set `AI_PROVIDER=groq` (with `GROQ_API_KEY`, default `GROQ_MODEL=qwen/qwen3.8-27b`), `AI_PROVIDER=gemini` (with `GEMINI_API_KEY`, default `GEMINI_MODEL=gemini-2.0-flash`), or `AI_PROVIDER=none`.
  - **AI Commentary:** Runs asynchronously after each ball is broadcast over `/ws` (never delays the feed) and caches unique delivery lines in memory. Background calls are paced (7.5s minimum interval, max 1 concurrent, and paused below 10 remaining daily requests). When Groq/Gemini returns `429` (cooldown via `Retry-After`) or errors, or when `AI_PROVIDER=none`, it falls back to deterministic template commentary without caching the fallback text.
  - **Chat Moderation:** Deterministic word-list, leet-normalization, and fail-closed harassment patterns run first (`422`), followed by LLM classification when available. When the LLM is disabled, rate-limited, or errors, moderation fails closed on harassment patterns and logs the moderation path (`word-list`, `llm`, or `skipped`) plus reason without logging message text or keys.
  - **Ask the Match:** The LLM selects only a supported query ID (guarded against misrouting named-player queries into team totals); all numbers are calculated in code, and unsupported/unknown-player queries are refused. When rate-limited or unavailable, the deterministic keyword classifier handles supported queries.

## API & WebSocket Contract
- `GET /api/health` → `{"status":"ok"}`
- `POST /api/auth/signup` `{email, password, name}` → `201 {token, user}` (`fan` role only)
- `POST /api/auth/login` `{email, password}` → `200 {token, user}` (Bearer JWT)
- `GET /api/matches` → `{matches: [...]}`
- `GET /api/matches/:id/balls?since=<seq>` → `{balls: [...]}`
- `WS /ws?matchId=<id>&since=<seq>` → ordered missed-ball replay before live `{type: "ball", seq, ...}` events, zero duplicates
- `POST /api/matches/:id/predictions` `{innings, over, bucket}` (`"0-5" | "6-10" | "11+"`) → locked on over start, 1 per fan per over, 10 exact / 3 adjacent
- `GET /api/matches/:id/leaderboard` → `{leaderboard: [...]}`
- `POST /api/matches/:id/chat` `{text}` → max 5 msgs / 10s (`429`), moderation block (`422`)
- `POST /api/matches/:id/ask` `{question}` → `{answer}`
- `POST /api/matches/:id/simulate` → admin-only simulation control

## Tests & 50-Client Load Test

Run typechecks, unit/contract tests, and the standalone 50-client WebSocket load test from `server/` (with Postgres running):

```bash
cd server
npm run typecheck
npm test
npm run loadtest
```

`npm run loadtest` creates an isolated test match by default so it passes whether or not a local server is running on port `3000`.

To run the 50-client load test against a live instance (e.g., local port `3000` or Railway) using admin credentials from environment variables (`TARGET_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, plus `DATABASE_URL` and `JWT_SECRET` from `server/.env` or env):

```bash
# Bash
TARGET_URL=https://krikbuzz-live-production-751676f5.up.railway.app \
ADMIN_EMAIL=admin@krikbuzz.local \
ADMIN_PASSWORD=your-admin-password \
npm --prefix server run loadtest
```

```powershell
# PowerShell
$env:TARGET_URL = "https://krikbuzz-live-production-751676f5.up.railway.app"
$env:ADMIN_EMAIL = "admin@krikbuzz.local"
$env:ADMIN_PASSWORD = "your-admin-password"
npm --prefix server run loadtest
```

## Railway Deploy
1. Provision a PostgreSQL service (`Postgres`) in Railway and deploy from the repo root (`Dockerfile` + `railway.toml`, `/api/health` check, single server listening on `0.0.0.0:$PORT`).
2. Configure Railway service variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `JWT_SECRET` (secret), `ADMIN_EMAIL`, `ADMIN_PASSWORD` (secret), `AI_PROVIDER`, `GROQ_API_KEY` (secret), and `GROQ_MODEL`.

## Known Limits
- **G1 (Redis pub/sub for 2+ instances):** Not built; `wsHub` broadcasts in-memory on a single server instance.
- **G2 (AI innings summary with 3 highlights):** Not built.
- **Other bonus features (e.g., offline PWA scorecard):** Not built.
- **100k-fan scaling:** Architectural plan only (Redis pub/sub, multi-instance WS fan-out, read/write separation), not implemented in code; verified load testing covers 50 concurrent WebSocket clients.
