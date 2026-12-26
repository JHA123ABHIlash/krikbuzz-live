import pg from 'pg';

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
// Neon and other hosts close idle connections; without this handler that event would crash the server.
db.on('error', err => console.error('database pool:', err.message));

export async function migrate() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS matches (id text PRIMARY KEY, team_a text NOT NULL, team_b text NOT NULL);
    CREATE TABLE IF NOT EXISTS balls (
      match_id text NOT NULL REFERENCES matches(id),
      seq int NOT NULL,
      game_no int NOT NULL,
      innings int NOT NULL,
      over_no int NOT NULL,
      ball_no int NOT NULL,      -- legal ball number; wides/no-balls reuse the next one
      batter text NOT NULL,
      bowler text NOT NULL,
      runs int NOT NULL,         -- off the bat
      extra_type text,           -- 'wide' | 'noball' | null
      extra_runs int NOT NULL,
      wicket boolean NOT NULL,
      commentary text,
      PRIMARY KEY (match_id, seq)
    );
    ALTER TABLE balls
ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    CREATE INDEX IF NOT EXISTS balls_game_idx ON balls (match_id, game_no, innings, over_no, seq);
    INSERT INTO matches VALUES ('demo', 'Mumbai Mavericks', 'Pune Panthers') ON CONFLICT DO NOTHING;
  `);
}

export async function ballsSince(matchId: string, since: number) {
  const { rows } = await db.query(
    'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq', [matchId, since]);
  return rows;
}
