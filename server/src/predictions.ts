import { Router } from 'express';
import { db } from './db.js';
import { requireAuth } from './auth.js';

const BUCKETS = ['0-5', '6-10', '11+'];

export async function migratePredictions() {
  await db.query(`CREATE TABLE IF NOT EXISTS predictions (
    id serial PRIMARY KEY,
    match_id text NOT NULL REFERENCES matches(id),
    user_id int NOT NULL REFERENCES users(id),
    game_no int NOT NULL, innings int NOT NULL, over_no int NOT NULL,
    bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
    points int,                              -- null until the over is finished
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (match_id, user_id, game_no, innings, over_no))`);
}

/** Scores every prediction whose over has finished: 10 exact, 3 for the neighbouring bucket, else 0. */

export async function scoreOvers(matchId?: string) {
  await db.query(`
    WITH prediction_status AS (
      SELECT
        p.id,
        p.bucket,
        COALESCE(o.runs, 0)::int AS over_runs,
        COALESCE(o.n, 0)::int AS over_balls,
        COALESCE(o.six_legal, false) AS six_legal,

        (
          EXISTS (
            SELECT 1
            FROM balls later
            WHERE later.match_id = p.match_id
              AND (
                later.game_no > p.game_no
                OR (
                  later.game_no = p.game_no
                  AND later.innings > p.innings
                )
              )
          )
          OR i.legal_balls >= 120
          OR i.wickets >= 10
          OR (
            p.innings = 2
            AND i.innings_runs > i.first_innings_runs
          )
        ) AS innings_ended

      FROM predictions p

      CROSS JOIN LATERAL (
        SELECT
          SUM(b.runs + b.extra_runs)::int AS runs,
          COUNT(*)::int AS n,
          BOOL_OR(b.ball_no = 6 AND b.extra_type IS NULL) AS six_legal
        FROM balls b
        WHERE b.match_id = p.match_id
          AND b.game_no = p.game_no
          AND b.innings = p.innings
          AND b.over_no = p.over_no
      ) o

      CROSS JOIN LATERAL (
        SELECT
          COUNT(*) FILTER (WHERE b.extra_type IS NULL)::int AS legal_balls,
          COUNT(*) FILTER (WHERE b.wicket)::int AS wickets,
          COALESCE(SUM(b.runs + b.extra_runs), 0)::int AS innings_runs,
          COALESCE((
            SELECT SUM(first.runs + first.extra_runs)
            FROM balls first
            WHERE first.match_id = p.match_id
              AND first.game_no = p.game_no
              AND first.innings = 1
          ), 0)::int AS first_innings_runs
        FROM balls b
        WHERE b.match_id = p.match_id
          AND b.game_no = p.game_no
          AND b.innings = p.innings
      ) i

      WHERE p.points IS NULL
  AND ($1::text IS NULL OR p.match_id = $1)
    )

    UPDATE predictions p
    SET points = CASE
      WHEN s.over_balls = 0 THEN 0
      WHEN s.over_runs <= 5
        THEN CASE p.bucket WHEN '0-5' THEN 10 WHEN '6-10' THEN 3 ELSE 0 END
      WHEN s.over_runs <= 10
        THEN CASE p.bucket WHEN '6-10' THEN 10 WHEN '0-5' THEN 3 WHEN '11+' THEN 3 ELSE 0 END
      ELSE
        CASE p.bucket WHEN '11+' THEN 10 WHEN '6-10' THEN 3 ELSE 0 END
    END
    FROM prediction_status s
    WHERE p.id = s.id
      AND (
        s.six_legal
        OR s.innings_ended
      )
  `, [matchId ?? null]);
}

export const predictionsRouter = Router();


predictionsRouter.post('/:id/predictions', requireAuth, async (req, res) => {
  const matchId = req.params.id;
  const { innings, over, bucket } = req.body ?? {};

  if (
    !Number.isInteger(innings) || innings < 1 || innings > 2 ||
    !Number.isInteger(over) || over < 1 || over > 20 ||
    !BUCKETS.includes(bucket)
  ) {
    res.status(400).json({
      error: 'innings (1-2), over (1-20) and bucket (0-5, 6-10, 11+) required'
    });
    return;
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // Use the same lock as the simulator.
    await client.query('SELECT pg_advisory_xact_lock(7001)');

    const { rows: [match] } = await client.query(
      'SELECT id FROM matches WHERE id = $1',
      [matchId]
    );

    if (!match) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    // Read the latest ball only after acquiring the lock.
    const { rows: [last] } = await client.query(
      `SELECT game_no, innings
       FROM balls
       WHERE match_id = $1
       ORDER BY seq DESC
       LIMIT 1`,
      [matchId]
    );

    const game = last?.game_no ?? 1;
    const activeInnings = last?.innings ?? 1;

    // Predictions are allowed only for the active innings.
    if (innings !== activeInnings) {
      await client.query('ROLLBACK');
      res.status(409).json({
        error: 'Predictions are allowed only for the active innings'
      });
      return;
    }

    const { rows: [saved] } = await client.query(
      `INSERT INTO predictions
        (match_id, user_id, game_no, innings, over_no, bucket)
       SELECT $1, $2, $3, $4, $5, $6
       WHERE NOT EXISTS (
         SELECT 1 FROM balls
         WHERE match_id = $1
           AND game_no = $3
           AND innings = $4
           AND over_no = $5
       )
       ON CONFLICT DO NOTHING
       RETURNING innings, over_no AS over, bucket`,
      [matchId, res.locals.user.id, game, innings, over, bucket]
    );

    if (saved) {
      await client.query('COMMIT');
      res.status(201).json({ prediction: saved });
      return;
    }

    const { rows: [mine] } = await client.query(
      `SELECT 1 FROM predictions
       WHERE match_id = $1
         AND user_id = $2
         AND game_no = $3
         AND innings = $4
         AND over_no = $5`,
      [matchId, res.locals.user.id, game, innings, over]
    );

    await client.query('ROLLBACK');

    res.status(409).json({
      error: mine
        ? 'You already predicted this over'
        : 'This over has started, predictions are locked'
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

predictionsRouter.get('/:id/predictions', requireAuth, async (req, res) => {
  const { rows } = await db.query(
    `SELECT game_no, innings, over_no AS over, bucket, points FROM predictions
     WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 30`, [req.params.id, res.locals.user.id]);
  res.json({ predictions: rows });
});

predictionsRouter.get('/:id/leaderboard', async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.id AS user_id, u.name, COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(p.points)::int AS scored, COUNT(*)::int AS predictions
     FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.match_id = $1
     GROUP BY u.id, u.name ORDER BY points DESC, u.name, u.id LIMIT 50`, [req.params.id]);
  const leaderboard = rows.map(r => ({ rank: 1 + rows.filter(o => o.points > r.points).length, ...r }));
  res.json({ leaderboard });
});
