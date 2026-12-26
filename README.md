# Krikbuzz Live

Real-time cricket match centre with AI commentary, over predictions, moderated fan chat, and code-verified match Q&A.

## Stack
- **Frontend:** React + Vite + TypeScript (strict), mobile-first with keyboard & screen-reader support (`web/`)
- **Backend:** Node.js + Express + `ws` + TypeScript (strict) (`server/`)
- **Shared Domain:** Pure scorecard, overs, and prediction scoring math (`shared/`)
- **Database:** PostgreSQL (`pg`)
- **AI:** Groq or Gemini (configurable via `AI_PROVIDER`, with deterministic template/word-list/classifier fallbacks)
- **Deploy:** Single server serving `/api/*`, `/ws`, and `web/dist`; Docker Compose for local, Railway (`Dockerfile` + `railway.toml`) for production.

## Quick Start (Local)

1. Copy environment variables:
   ```bash
   cp .env.example server/.env
   ```
   Edit `server/.env` with your `JWT_SECRET`, `ADMIN_PASSWORD`, and optional `AI_PROVIDER` (`groq` or `gemini`) + API key.

2. Start PostgreSQL with Docker Compose:
   ```bash
   docker compose up -d db
   ```

3. Install dependencies, build the web UI, and start the server:
   ```bash
   npm --prefix server install
   npm --prefix web install
   npm --prefix web run build
   npm --prefix server start
   ```
   Open **http://localhost:3000** in your browser.

## Full Stack via Docker Compose

```bash
docker compose up --build
```
This starts PostgreSQL (`db`) and builds/runs the single-server app on `http://localhost:3000`.

## Running Tests & Load Test

```bash
# Typecheck server + web
npm --prefix server run typecheck
npm --prefix web run typecheck

# Unit + API/WS contract tests (requires Postgres running)
npm --prefix server test

# 50-client WebSocket load & reconnect test
npm --prefix server run loadtest
```

## API & WebSocket Contract
- `GET /api/health` → `{"status":"ok"}`
- `POST /api/auth/signup` `{email, password, name}` → `201 {token, user}` (always `fan`)
- `POST /api/auth/login` `{email, password}` → `200 {token, user}`
- `GET /api/matches` → `{matches: [...]}`
- `GET /api/matches/:id/balls?since=<seq>` → `{balls: [...]}`
- `WS /ws?matchId=<id>&since=<seq>` → ordered missed-ball replay + live `{type: "ball", seq, ...}`
- `POST /api/matches/:id/predictions` `{innings, over, bucket}` (`"0-5" | "6-10" | "11+"`)
- `GET /api/matches/:id/leaderboard` → `{leaderboard: [...]}`
- `POST /api/matches/:id/chat` `{text}` (5 msgs / 10s limit → `429`; moderation → `422`)
- `POST /api/matches/:id/ask` `{question}` → `{answer}`
- `POST /api/matches/:id/simulate` (admin Bearer token only)

## Railway Deploy
1. Provision a PostgreSQL plugin in Railway.
2. Set `DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optional `AI_PROVIDER` + API key in Railway service variables.
3. Deploy from repo root — Railway uses `Dockerfile` and checks `/api/health` via `railway.toml`.
