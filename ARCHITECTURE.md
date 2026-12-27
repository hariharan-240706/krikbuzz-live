# Architecture

- Client: React + Vite (web/), polls REST and receives balls over WS /ws.
- Server: Express + ws (server/), one process serves /api, /ws and web/dist.
- Data: Postgres. Tables: users, matches, balls (seq unique per match), predictions, chat_messages.
- Simulator: one ball every 2.5s for match "demo", seq never resets, cycle increments per loop.
- Replay: client sends since=seq; server sends balls with seq > since from DB, then live balls, deduped.
- AI: Groq/Gemini for commentary, moderation and query selection; template and rule fallbacks; numbers always computed in code.
- Trade-offs: in-memory WS hub (single instance), Groq free quota limits, no Redis yet.
