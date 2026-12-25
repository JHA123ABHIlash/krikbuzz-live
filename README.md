# Krikbuzz Live

A real-time cricket match centre. A simulator plays an always-live demo match (`demo`) and every ball is pushed to connected fans over WebSocket, with live predictions, a leaderboard, fan chat and AI features.

## Live Demo

- **Frontend:** https://web-mu-blond-89.vercel.app/
- **Backend API:** https://krikbuzz-live-uoxv.onrender.com
- **Health Check:** https://krikbuzz-live-uoxv.onrender.com/api/health


## Features

- Live scoreboard and ball-by-ball feed (runs, wickets, overs and run rate).
- Reconnect without missing a ball using the last received sequence number (`seq`).
- Over predictions with duplicate prevention, over locking, scoring and leaderboard.
- Fan chat with rate limiting and AI moderation.
- AI ball-by-ball commentary.
- Ask the Match: answers grounded in stored match data.
- Innings summaries and key highlights.
- Redis Pub/Sub for multi-instance event fan-out, shared rate limits and simulator leadership.

## Tech Stack

- **Frontend:** React, Vite, TypeScript
- **Backend:** Node.js, Express, WebSocket (`ws`)
- **Database:** PostgreSQL (Neon)
- **Redis:** Upstash Redis with `ioredis`
- **LLM:** OpenAI-compatible API (OpenRouter configured by default)
- **Deployment:** Render for backend; add the actual frontend hosting provider and URL after deployment.

## Setup

Requirements:
- Node.js 20.12 or newer
- PostgreSQL database (Neon free database can be used)
- Redis is optional for single-instance development.

### 1. Clone the repository

```bash
git clone https://github.com/JHA123ABHIlash/krikbuzz-live.git
cd krikbuzz-live
```

### 2. Configure the backend

```bash
cd server
npm install
```

Create your environment file:

```bash
cp .env.example .env
```

Add the required values to `server/.env`:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `PORT` | Backend port (default: `3000`) |
| `JWT_SECRET` | Long, random secret used for JWT signing |
| `ADMIN_EMAIL` | Email for the initial admin account |
| `ADMIN_PASSWORD` | Password for the initial admin account |
| `REDIS_URL` | Optional Redis connection URL for multi-instance coordination |
| `LLM_API_KEY` | Optional API key for the LLM provider |
| `LLM_BASE_URL` | OpenAI-compatible API base URL |
| `LLM_MODEL` | LLM model name |

Configured LLM defaults:

```env
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_MODEL=openrouter/free
```

Do not commit `.env` or expose API keys, database passwords or JWT secrets.

Start the backend:

```bash
npm run dev
```

The backend runs at `http://localhost:3000` by default.

### 3. Configure the frontend

Open another terminal:

```bash
cd web
npm install
npm run dev
```

The frontend runs at:

```text
http://localhost:5173
```

The frontend reads `VITE_API_URL`. If it is not configured, it defaults to:

```text
http://localhost:3000
```

### Important development note

Use a separate PostgreSQL database for local development. Running multiple backend instances against the same database without Redis coordination can cause multiple simulators to operate simultaneously.

## Test Logins

Demo credentials are intentionally not published until dedicated test accounts are configured.

| Role | Email | Password |
|---|---|---|
| Fan | Not published | Not published |
| Admin | Not published | Not published |

Create a fan account using the signup endpoint or the application UI. Configure the admin account using `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

Never publish private production credentials.

## API Documentation

| Endpoint | Description |
|---|---|
| `GET /api/health` | Health check; returns `{ "status": "ok" }` |
| `POST /api/auth/signup` | Register a new fan account |
| `POST /api/auth/login` | Login and receive a JWT token |
| `GET /api/matches` | Get available matches |
| `GET /api/matches/:id/balls?since=<seq>` | Retrieve balls after a sequence number |
| `WS /ws?matchId=<id>&since=<seq>` | WebSocket connection for live balls, commentary and chat |
| `POST /api/matches/:id/predictions` | Submit an over prediction |
| `GET /api/matches/:id/predictions` | Retrieve the authenticated user's predictions |
| `GET /api/matches/:id/leaderboard` | Retrieve the match leaderboard |
| `POST /api/matches/:id/chat` | Send a fan chat message |
| `POST /api/matches/:id/ask` | Ask a question about the current match |
| `GET /api/matches/:id/summary` | Retrieve innings summaries and highlights |
| `POST /api/matches/:id/simulate` | Admin-only endpoint to simulate balls |

### Prediction request

```json
{
  "innings": 1,
  "over": 2,
  "bucket": "6-10"
}
```

Valid prediction buckets:

- `0-5`
- `6-10`
- `11+`

Duplicate predictions and predictions submitted after an over starts are rejected with HTTP `409`.

### Chat request

```json
{
  "text": "Great shot!"
}
```

Rate limit: 5 messages per 10 seconds per user. Blocked messages return HTTP `422`; rate-limited requests return HTTP `429`.

### Ask the Match request

```json
{
  "question": "Who is the top scorer?"
}
```

Answers are computed from stored match data. Unsupported and future-match questions are refused.

### WebSocket events

The WebSocket connection supports:

- `ball`: New ball event with an increasing `seq`.
- `commentary`: Commentary associated with a ball.
- `chat`: New fan chat message.

On reconnection, the client supplies its last received sequence number. The server replays missed balls before delivering new live events.

## Running Multiple Backend Instances

For multi-instance deployment, configure the same `DATABASE_URL`, `JWT_SECRET` and `REDIS_URL` on each instance.

Example local setup:

```bash
PORT=3001 npm start
PORT=3002 npm start
```

Redis coordinates event delivery, rate limiting and simulator leadership across instances.

Without Redis, run a single backend instance.

## Project Rules and Design Decisions

- API overs are numbered from 1 to 20; the ball feed uses cricket notation such as `0.1`.
- Correct prediction: 10 points.
- Neighbouring prediction: 3 points.
- Incorrect prediction: 0 points.
- `0-5` and `11+` are not neighbouring buckets.
- An over locks when its first ball is bowled.
- An innings ending before the sixth legal ball is scored using the balls actually bowled.
- Chat limit: 5 messages per 10 seconds per user.
- Ask the Match is restricted to the current game and stored ball-by-ball data.
- The simulator creates the next ball using persisted match state.
- Commentary generation runs asynchronously and does not block ball broadcasting.

## Feature Status

| Module | Status | Notes |
|---|---|---|
| M1 Authentication and roles | Complete | JWT authentication and database-backed role checks |
| M2 Live feed and scoreboard | Complete | Score derived from stored balls |
| M3 WebSocket and reconnect | Complete | Missed balls replayed in sequence before live delivery |
| M4 Predictions | Complete | Duplicate prevention, over locking and scoring tested |
| M5 Fan chat | Complete | Rate limiting, moderation and Redis failure handling tested |
| M6a AI commentary | Runtime tested | Commentary persistence and WebSocket delivery verified; actual LLM-generated output needs a fresh quota-enabled test |
| M6b Ask the Match | Complete | Answers grounded in stored data; unsupported and future questions refused |
| M7 Frontend quality | Tested; screen-reader audit pending | Build, lint, desktop, mobile overflow and browser reconnect tests passed |
| G1 Redis multi-instance support | Tested | Redis Pub/Sub, shared rate limits and simulator leadership tested with two instances |
| G2 Innings summaries | Implemented | LLM-generated summaries use computed match facts with template fallback |

## Known Limitations

- Without Redis, the application is intended to run as a single backend instance.
- If Redis is configured but unavailable, rate limiting and simulator leadership fail closed.
- Free hosting may sleep when idle; a health-check monitor is configured for the backend.
- Free LLM providers have usage limits. Commentary may use template fallbacks when the provider is unavailable or quota is exhausted.
- Authentication tokens are stored in browser `localStorage`.
- Screen-reader testing across all user flows is still pending.

## AI Usage Log

| Tool | Usage | Verification |
|---|---|---|
| Claude (Anthropic) | Project planning, implementation guidance, debugging and code review | Reviewed implementation, ran TypeScript/build/lint checks, tested API, Redis, WebSocket reconnect, predictions, chat moderation and frontend flows |
| OpenRouter (`openrouter/free`) | Ball commentary, chat moderation, and question-intent classification for Ask the Match | Commentary numbers are checked against ball data; Ask answers are computed from stored database records |

AI assistance was used during development. Implementation decisions, debugging, integration and testing were performed as part of the project workflow.

## Repository

GitHub: https://github.com/JHA123ABHIlash/krikbuzz-live
