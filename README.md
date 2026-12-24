# Krikbuzz Live

A real-time cricket match centre. A simulator plays an always-live demo match (`demo`) and every ball is pushed to every connected fan over WebSocket, with live predictions, a leaderboard, fan chat and AI features.

**Live app:** TODO paste your web link here
**API:** TODO paste your server link here (`/api/health`)

## Features
- Live scoreboard and ball-by-ball feed (runs, wickets, overs on legal balls, run rate)
- Reconnect without missing a ball (the client sends its last `seq`)
- Over predictions with a leaderboard
- Fan chat with a rate limit and AI moderation
- AI commentary for every ball
- "Ask the match": answers from stored data only

## Tech stack
React (Vite, TypeScript), Node.js + Express + `ws`, PostgreSQL (Neon), an OpenAI-compatible LLM API (Groq by default).

## Setup
Requires Node 20.12 or newer and a PostgreSQL database (a free Neon database works).

```bash
# server
cd server
npm install
cp .env.example .env     # fill in the values
npm run dev              # http://localhost:3000

# web (second terminal)
cd web
npm install
npm run dev              # http://localhost:5173
```

Tables are created automatically on start. The web app reads `VITE_API_URL` (default `http://localhost:3000`).

Use a **separate database for local work**. Two servers on one database each run a simulator and will write interleaved balls.

### Environment variables (`server/.env.example`)
| Name | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `PORT` | Server port (hosting providers set this) |
| `JWT_SECRET` | Long random text used to sign login tokens |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Admin account created on first start |
| `REDIS_URL` | Optional. Set it to run several server instances (events, rate limits and the simulator lock are then shared through Redis). Unset: single instance |
| `LLM_API_KEY` | API key for the LLM (optional: without it, moderation uses the word list only and commentary uses templates) |
| `LLM_BASE_URL`, `LLM_MODEL` | OpenAI-compatible endpoint and model (defaults: Groq, `llama-3.1-8b-instant`) |

## Test logins
These are demo-only accounts.

| Role | Email | Password |
|---|---|---|
| Fan | TODO | TODO |
| Admin | TODO | TODO |

## API
| Endpoint | Notes |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup`, `POST /api/auth/login` | `{ token, user }`; new accounts are always `fan` |
| `GET /api/matches` | Matches with the current innings score |
| `GET /api/matches/:id/balls?since=<seq>` | Every ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Missed balls first, then live; messages are `ball` (with `seq`), `commentary` and `chat` |
| `POST /api/matches/:id/predictions` | `{innings, over, bucket}`; 409 if locked or duplicate |
| `GET /api/matches/:id/leaderboard` | Public |
| `GET /api/matches/:id/summary` | AI summary and 3 highlights for each finished innings of the current game |
| `POST /api/matches/:id/chat` | `{text}`; 429 over the limit, 422 if blocked |
| `POST /api/matches/:id/ask` | `{question}` returns `{answer}` |
| `POST /api/matches/:id/simulate` | Admin only; bowls `balls` (1 to 20, default 1) now |

Check a running server against this contract:

```bash
node scripts/contract-check.mjs https://YOUR-SERVER admin-email admin-password
```

### Running two instances
```bash
# both terminals use the same DATABASE_URL, JWT_SECRET and REDIS_URL
PORT=3001 npm start        # instance A
PORT=3002 npm start        # instance B
node scripts/g1-check.mjs http://localhost:3001 http://localhost:3002 admin-email admin-password
```
The check confirms both instances deliver the same ordered balls, a chat message sent through one reaches fans on the other, the chat rate limit is shared, and only one simulator runs.

## Rules I chose where the brief was open
- Overs are numbered **1 to 20** in the API (the feed shows cricket notation, such as 0.1 for the first ball).
- Predictions: 10 points for the right bucket, 3 for the **neighbouring** bucket (`0-5` and `11+` are not neighbours), 0 otherwise. An over locks when its first ball is bowled. Locked and duplicate predictions both return 409.
- If an innings ends before the sixth legal ball, the over is scored on the balls bowled.
- Chat limit: 5 messages per 10 seconds per user. Rejected messages count towards the limit.
- "Ask the match" answers about the **current game so far**, and says so in the answer. Asking does not require login (limited to 10 questions per minute per user or IP).
- `simulate` bowls the next ball(s) immediately.

## Feature status
| Item | Status | Notes |
|---|---|---|
| M1 Auth and roles | Done | Role is read from the database on every request |
| M2 Live feed | Done | Score derived from stored balls |
| M3 Realtime | Done | Catch-up from the database, then live, in order |
| M4 Predictions | Done | Lock enforced in a single SQL statement |
| M5 Fan chat | Done | Word list, then LLM; the LLM check is skipped if it is unavailable |
| M6 AI | Done | Commentary never blocks the feed; Ask uses the LLM only to pick the question type |
| M7 Product quality | Partial | Mobile layout, loading, empty and error states, labels and live regions done. Not yet tested with a screen reader on every flow |
| G1 Redis, 2 instances | Done | Redis pub/sub fan-out, shared rate limits, one simulator leader with failover. Checked locally with 2 instances; the free hosting plan runs one |
| G2 Innings summary | Done | Phrased by the LLM from computed facts; if it uses a number not in the facts, a template summary is used |

## Known limitations
- Without `REDIS_URL` the app must run as a single instance. With it, any number of instances can run (checked with two).
- On free hosting the server sleeps when idle, so a monitor pings `/api/health` every 5 minutes.
- Free LLM tiers have request limits, so some commentary lines use a template.
- Login token is stored in `localStorage`.

## AI usage log
| Tool | Used for | What I checked or changed |
|---|---|---|
| Claude (Anthropic) | Project plan, starter backend, auth, predictions, chat, AI features, web UI, contract-check script | TODO write what you actually did, for example: ran each step locally, read the code, tested with two browsers, fixed deployment issues |
| Groq (`llama-3.1-8b-instant`) in the app | Ball commentary, chat moderation, picking the question type for "Ask the match" | Numbers in commentary are checked against the ball data; answers in Ask are computed from the database |
