You are a senior full-stack developer. Build "Krikbuzz Live", a real-time cricket match centre with AI. Read docs/PROBLEM.md first. It overrides this prompt if they differ.

STACK
React + Vite (mobile-first), Node + Express + ws, TypeScript strict, PostgreSQL, Groq or Gemini, Docker Compose for local, Railway for deploy. One server serves API, WebSocket and web build.

API CONTRACT (keep exact)
- GET /api/health -> {"status":"ok"}
- POST /api/auth/signup {email,password,name}, POST /api/auth/login {email,password} -> {token,user}. Bearer auth.
- GET /api/matches
- GET /api/matches/:id/balls?since=<seq> -> {balls:[...]}
- WS /ws?matchId=<id>&since=<seq>; each ball has type "ball" and an increasing integer seq
- POST /api/matches/:id/predictions {innings,over,bucket}; bucket "0-5", "6-10", "11+"
- GET /api/matches/:id/leaderboard
- POST /api/matches/:id/chat {text}
- POST /api/matches/:id/ask {question} -> {answer}
- POST /api/matches/:id/simulate (admin only)

FEATURES
1. Auth: hashed passwords, JWT, roles fan and admin checked on server. Signup creates fan only. Seed one admin.
2. Simulator: match id "demo", one ball every 2.5s, loops forever, seq never resets, new cycle each loop.
3. Scorecard: runs, wickets, overs (legal balls only), run rate.
4. Realtime: fan-out within 1s. On reconnect send all missed balls in order before live ones, no duplicates.
5. Predictions: for the next over, locked when it starts, one per fan per over, 10 points exact, 3 adjacent, live leaderboard.
6. Chat: realtime, max 5 messages per 10s (429), AI moderation blocks abuse (422), word-list fallback.
7. AI commentary: one line per ball from ball data only, async, never delays the feed, cached, template fallback.
8. Ask the match: LLM only selects a supported query; code calculates all numbers; refuse anything else.
9. UI: scoreboard, ball feed, predictions, leaderboard, chat, ask; loading, empty, error states; keyboard and screen-reader support.
10. Extras, only after 1-9 work: Redis pub/sub for 2 instances, AI innings summary with 3 highlights, offline PWA scorecard.

QUALITY
Contract tests, unit tests (overs, scoring, replay), a 50-client load test script, README, .env.example. No secrets in code.

WORKING METHOD
First show the full plan and folder structure, and wait for my approval. Then build in phases: auth, simulator and balls, WebSocket, deploy, UI, predictions, chat, AI, polish, extras. After each phase run tests, show results, suggest a commit message and wait for me.