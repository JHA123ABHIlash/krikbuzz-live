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
export async function scoreOvers() {
  await db.query(`
    UPDATE predictions p SET points = CASE
      WHEN o.bi = CASE p.bucket WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END THEN 10
      WHEN abs(o.bi - CASE p.bucket WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END) = 1 THEN 3
      ELSE 0 END
    FROM (
      SELECT p2.id, CASE WHEN r.runs <= 5 THEN 0 WHEN r.runs <= 10 THEN 1 ELSE 2 END AS bi
      FROM predictions p2
      CROSS JOIN LATERAL (
        SELECT SUM(b.runs + b.extra_runs)::int AS runs, COUNT(*) AS n,
               BOOL_OR(b.ball_no = 6 AND b.extra_type IS NULL) AS six_legal
        FROM balls b
        WHERE b.match_id = p2.match_id AND b.game_no = p2.game_no
          AND b.innings = p2.innings AND b.over_no = p2.over_no) r
      WHERE p2.points IS NULL AND r.n > 0 AND (r.six_legal OR EXISTS (
        -- innings ended before the sixth legal ball
        SELECT 1 FROM balls b2 WHERE b2.match_id = p2.match_id AND
          (b2.game_no > p2.game_no OR (b2.game_no = p2.game_no AND b2.innings > p2.innings))))
    ) o WHERE o.id = p.id`);
}

export const predictionsRouter = Router();

predictionsRouter.post('/:id/predictions', requireAuth, async (req, res) => {
  const matchId = req.params.id;
  const { innings, over, bucket } = req.body ?? {};
  if (!Number.isInteger(innings) || innings < 1 || innings > 2 ||
      !Number.isInteger(over) || over < 1 || over > 20 || !BUCKETS.includes(bucket)) {
    res.status(400).json({ error: 'innings (1-2), over (1-20) and bucket (0-5, 6-10, 11+) required' });
    return;
  }
  const { rows: [match] } = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
  if (!match) { res.status(404).json({ error: 'Match not found' }); return; }

  const { rows: [last] } = await db.query(
    'SELECT game_no, innings FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1', [matchId]);
  const game = last?.game_no ?? 1;
  if (innings < (last?.innings ?? 1)) { res.status(409).json({ error: 'That innings is finished' }); return; }

  // one statement: the insert only happens if no ball of that over exists yet (the lock)
  const { rows: [saved] } = await db.query(
    `INSERT INTO predictions (match_id, user_id, game_no, innings, over_no, bucket)
     SELECT $1, $2, $3, $4, $5, $6
     WHERE NOT EXISTS (SELECT 1 FROM balls WHERE match_id = $1 AND game_no = $3 AND innings = $4 AND over_no = $5)
     ON CONFLICT DO NOTHING RETURNING innings, over_no AS over, bucket`,
    [matchId, res.locals.user.id, game, innings, over, bucket]);
  if (saved) { res.status(201).json({ prediction: saved }); return; }

  const { rows: [mine] } = await db.query(
    `SELECT 1 FROM predictions WHERE match_id = $1 AND user_id = $2 AND game_no = $3 AND innings = $4 AND over_no = $5`,
    [matchId, res.locals.user.id, game, innings, over]);
  res.status(409).json({ error: mine ? 'You already predicted this over' : 'This over has started, predictions are locked' });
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
