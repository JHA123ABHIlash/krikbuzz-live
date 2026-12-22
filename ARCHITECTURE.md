# Architecture

```mermaid
flowchart LR
  S[Simulator] --> D[(Postgres)]
  S --> H[WebSocket hub]
  D --> H
  H --> C[Web clients]
  D --> A[REST API] --> C
```

## Data model
`balls`: one row per delivery, unique on (match_id, seq). Score is derived from these rows.

## Trade-offs
- One server instance, no Redis yet.
- Simulator state is rebuilt from the database each tick: a few more reads, but restarts are safe.
