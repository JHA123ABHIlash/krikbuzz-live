# Architecture

## Overview
One Node.js process runs the REST API, the WebSocket hub and the ball simulator. State lives in PostgreSQL. The React app talks to the API over HTTP and to the hub over one WebSocket.

```mermaid
flowchart LR
  Sim[Ball simulator] -->|1. INSERT ball| DB[(PostgreSQL)]
  Sim -->|2. publish after save| Hub[WebSocket hub]
  Sim -.->|3. after broadcast| AI[Commentary + scoring]
  AI -->|UPDATE| DB
  AI --> Hub
  Hub -->|ball, commentary, chat| Web[React clients]
  Web -->|REST: auth, predictions, chat, ask| API[Express API]
  API --> DB
  API -->|publish chat| Hub
  Hub -->|catch-up since seq| DB
  AI & API -.->|moderation, routing, commentary| LLM[LLM API]
```

## Request flow for one ball
1. The simulator works out the next delivery from the balls already stored for the current game.
2. It **saves the ball first**, then broadcasts it. A client can never see a ball that is not in the database.
3. After the broadcast, and without delaying it, over predictions are scored and commentary is generated. Commentary is stored on the ball and sent as a separate `commentary` message.

## Running more than one instance (Redis)
With `REDIS_URL` set, every instance behaves the same and no instance is special:
- **Fan-out:** a ball or event is published to one Redis channel and every instance delivers it to its own sockets. If a ball from another instance arrives early, the hub fills the gap from the database, so each fan still sees increasing `seq` with no holes.
- **One simulator:** the instance holding a renewable Redis key runs the timer. If it stops, the key expires (8 seconds) and another instance takes over. The admin `simulate` endpoint works on any instance.
- **Safe bowling:** each ball is created inside a database transaction holding an advisory lock, so two instances can never write the same `seq`.
- **Shared rate limits:** chat and ask limits are counted in Redis (atomic sliding window).
- **Without Redis:** single-instance mode. Rate limits are counted in memory and WebSocket delivery is local.
- **Redis outage at runtime (fails open):** Redis commands fail immediately instead of waiting (no offline queue, 1.5 second timeout), so the feed and API keep their normal speed. Rate limits count in memory per instance. Balls and events are delivered to the fans of the instance that produced them. Every instance runs the simulator timer, so with two instances balls arrive about twice as fast until Redis returns (the database lock keeps the data correct). Chat and commentary events do not cross between instances, while a missed ball is filled from the database when the next ball arrives. When Redis returns, the subscriber reconnects on its own. Checked by stopping and restarting a local Redis during a live run.

## Reconnecting without missing a ball
A client connects with `since=<last seq>`. The hub registers the client **before** reading the database and holds back live balls. It then sends every stored ball after `since`, flushes the held-back live balls (skipping any seq already sent) and switches to live. Order is always increasing `seq`, with no gaps.

## Data model
| Table | Key columns |
|---|---|
| `users` | `id`, `email` (unique), `name`, `password_hash` (bcrypt), `role` (`fan` or `admin`) |
| `matches` | `id`, `team_a`, `team_b` |
| `balls` | `(match_id, seq)` primary key, `game_no`, `innings`, `over_no`, `ball_no`, `batter`, `bowler`, `runs`, `extra_type`, `extra_runs`, `wicket`, `commentary` |
| `predictions` | `user_id`, `game_no`, `innings`, `over_no`, `bucket`, `points` (null until scored); unique per user and over |
| `chat_messages` | `id`, `match_id`, `user_id`, `text`, `created_at` |
| `innings_summaries` | `(match_id, game_no, innings)` primary key, `summary`, `highlights` (3 lines) |

- `seq` is global per match and never resets. The match loops forever, so `game_no` separates one run of the match from the next (predictions and "Ask" are scoped to a game).
- The scoreboard is **derived** from stored balls, never stored separately, so it cannot drift from the feed. Wides and no-balls add runs but are not counted as legal balls. Run rate is runs x 6 / legal balls.

## Key design decisions
- **Lock on predictions:** the insert only happens if no ball of that over exists yet, in one SQL statement, so the lock cannot be raced.
- **Simulator state is not kept in memory.** Each ball is computed from the database, so a restart continues where it stopped. A queue makes the timer and the admin `simulate` endpoint take turns, so two balls never share a `seq`.
- **Roles are read from the database on every request**, not trusted from the token.
- **Rate limit before moderation**, so spam cannot burn LLM calls.
- **"Ask the match" cannot invent numbers:** the LLM only picks one of nine question types (or "unsupported"). Every figure in the answer is computed from the stored balls. If the LLM is down, a keyword fallback answers the common questions, and anything else is refused.
- **Commentary guard:** a generated line containing a number that is not in that ball's data is replaced by a template line.

## Trade-offs
| Choice | Why | Cost |
|---|---|---|
| Redis optional | The app also runs with no extra service | Without `REDIS_URL` only one instance is safe |
| Redis failure handling: fail open | The match, chat and API keep running during a Redis outage | While Redis is down: limits are per instance, a second instance also bowls (faster balls), and chat does not cross between instances. A fail-closed design would stop all of this instead |
| Moderation fails open | Chat keeps working when the LLM is down | Subtle abuse can pass while only the word list is active |
| Scoring query runs after every ball | Always up to date, easy to reason about | Scans unscored predictions each time; would need an index or a per-over trigger at large scale |
| Free hosting plus a health-check monitor | No cost | On Render's free instance type the service spins down after about 15 minutes without inbound traffic (per Render's documentation), which would stop the simulator. A monitor pinging `/api/health` every 5 minutes prevents this; the first request after a spin-down takes about a minute. Not needed on a paid plan |
| Token in `localStorage` | Simple client | Exposed if a cross-site scripting bug ever appears. React escapes chat text, which is the main defence here |
| LLM routing for Ask rather than free-form answers | Never invents numbers | Fewer question types than a free-form model could handle |
