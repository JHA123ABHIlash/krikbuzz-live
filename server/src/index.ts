import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { db, migrate, ballsSince } from './db.js';
import { attachHub, publish } from './hub.js';
import { bowlOne, startSimulator } from './simulator.js';
import { authRouter, migrateAuth, requireAdmin, requireAuth } from './auth.js';
import { maybeSummarise, migrateSummaries, summaryRouter } from './summary.js';
import { askRouter } from './ask.js';
import { commentate } from './commentary.js';
import { chatRouter, migrateChat } from './chat.js';
import { migratePredictions, predictionsRouter, scoreOvers } from './predictions.js';

const app = express();
app.set('trust proxy', 1);
app.use(cors(), express.json());
app.use('/api/auth', authRouter);
app.get('/api/me', requireAuth, (_req, res) => { res.json({ user: res.locals.user }); });

app.get('/api/health', (_req, res) => { res.json({ status: 'ok' }); });

app.get('/api/matches', async (_req, res) => {
  // score of the innings being played; since = last seq before that innings
  const { rows } = await db.query(`
    SELECT m.*, s.* FROM matches m LEFT JOIN LATERAL (
      SELECT game_no, innings,
        SUM(runs + extra_runs)::int AS runs,
        COUNT(*) FILTER (WHERE wicket)::int AS wickets,
        COUNT(*) FILTER (WHERE extra_type IS NULL)::int AS legal_balls,
        MIN(seq) - 1 AS since
      FROM balls WHERE match_id = m.id
        AND game_no = (SELECT game_no FROM balls WHERE match_id = m.id ORDER BY seq DESC LIMIT 1)
      GROUP BY game_no, innings ORDER BY innings DESC LIMIT 1
    ) s ON true`);
  res.json({ matches: rows });
});

app.use('/api/matches', predictionsRouter);
app.use('/api/matches', chatRouter);
app.use('/api/matches', askRouter);
app.use('/api/matches', summaryRouter);

app.get('/api/matches/:id/balls', async (req, res) => {
  const since = Number(req.query.since ?? 0);
  if (!Number.isInteger(since) || since < 0) { res.status(400).json({ error: 'bad since' }); return; }
  res.json({ balls: await ballsSince(req.params.id, since) });
});

// admin only: bowl the next ball(s) right now. Body: { "balls": 1-20 } (default 1)
app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
  if (req.params.id !== 'demo') { res.status(404).json({ error: 'Match not found' }); return; }
  const n = req.body?.balls ?? 1;
  if (!Number.isInteger(n) || n < 1 || n > 20) { res.status(400).json({ error: 'balls must be 1 to 20' }); return; }
  const balls = [];
  for (let i = 0; i < n; i++) balls.push(await bowlOne());
  res.json({ balls });
});

// last resort for errors thrown inside routes: always answer with JSON
app.use((err: Error & { type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err.type === 'entity.parse.failed') { res.status(400).json({ error: 'Invalid JSON body' }); return; }
  console.error('unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

await migrate();
await migrateAuth();
await migratePredictions();
await migrateChat();
await migrateSummaries();
const server = createServer(app);
attachHub(server);
// broadcast first; scoring runs afterwards and never delays the live feed
startSimulator(ball => { publish(ball); scoreOvers().catch(err => console.error('scoring', err));
  commentate(ball).catch(err => console.error('commentary', err));
  maybeSummarise(ball).catch(err => console.error('summary', err));
});
server.listen(Number(process.env.PORT) || 3000, () => console.log('listening'));
