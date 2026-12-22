# Krikbuzz Live

A real-time cricket match centre. A simulator plays an always-live demo match and every ball is pushed to connected fans.

## Tech stack
Node.js, TypeScript, Express, `ws`, PostgreSQL (Neon)

## Setup
Requires Node.js 20.12 or newer and a PostgreSQL database.

```bash
cd server
npm install
cp .env.example .env   # set DATABASE_URL
npm run dev
```

Tables are created automatically on start.

## Environment variables
See `server/.env.example`. Currently used: `DATABASE_URL`, `PORT`.

## Endpoints available now
- `GET /api/health`
- `GET /api/matches`
- `GET /api/matches/demo/balls?since=0`
- WebSocket `/ws?matchId=demo&since=0`

## Live link
Not deployed yet.

## Test logins
Not available yet (login is not built).

## Feature status
| Item | Status |
|---|---|
| M1 Auth and roles | Not started |
| M2 Live feed | Partial: balls are stored, no scoreboard yet |
| M3 Realtime | Partial: server side only |
| M4 Predictions | Not started |
| M5 Fan chat | Not started |
| M6 AI commentary and Q&A | Not started |
| M7 Product quality | Not started |
| G1 Redis scaling | Not started |
| G2 Innings summary | Not started |

## AI usage log
| Tool | Used for | What I checked or changed |
|---|---|---|
| Claude | Project plan, starter backend, this README | To be filled in |