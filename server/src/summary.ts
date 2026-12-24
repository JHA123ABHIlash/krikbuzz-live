import { Router } from 'express';
import { db } from './db.js';
import { llm, llmEnabled } from './llm.js';
import { publishEvent } from './hub.js';
import type { Ball } from './simulator.js';

type Row = { over_no: number; batter: string; bowler: string; runs: number; extra_type: string | null; extra_runs: number; wicket: boolean };

export async function migrateSummaries() {
  await db.query(`CREATE TABLE IF NOT EXISTS innings_summaries (
    match_id text NOT NULL REFERENCES matches(id), game_no int NOT NULL, innings int NOT NULL,
    summary text NOT NULL, highlights jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, game_no, innings))`);
}

const SYSTEM = `You write a short summary of ONE cricket innings from the JSON facts.
Reply with ONLY JSON: {"summary": "<two sentences>", "highlights": ["<one>", "<two>", "<three>"]}
Use only the facts given. Do not invent numbers, names or events. Exactly 3 highlights.`;

const tally = (rows: Row[], key: (r: Row) => string, val: (r: Row) => number) => {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + val(r));
  const best = Math.max(0, ...m.values());
  return { best, names: [...m].filter(([, n]) => n === best).map(([k]) => k) };
};

/** Every figure is computed here; the LLM only phrases them. */
function buildFacts(rows: Row[], team: string, innings: number, firstRuns: number) {
  const runs = rows.reduce((n, r) => n + r.runs + r.extra_runs, 0);
  const wickets = rows.filter(r => r.wicket).length;
  const legal = rows.filter(r => !r.extra_type).length;
  const bat = tally(rows, r => r.batter, r => r.runs);
  const bowl = tally(rows, r => r.bowler, r => (r.wicket ? 1 : 0));
  const overRuns = new Map<number, number>();
  for (const r of rows) overRuns.set(r.over_no, (overRuns.get(r.over_no) ?? 0) + r.runs + r.extra_runs);
  const [bestOver, bestOverRuns] = [...overRuns].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return {
    team, innings, runs, wickets, overs: `${Math.floor(legal / 6)}.${legal % 6}`,
    run_rate: legal ? (runs * 6 / legal).toFixed(2) : '0.00',
    top_scorer: { names: bat.names.join(' and '), runs: bat.best },
    top_bowler: { names: bowl.names.join(' and '), wickets: bowl.best },
    fours: rows.filter(r => r.runs === 4).length, sixes: rows.filter(r => r.runs === 6).length,
    best_over: { over: bestOver, runs: bestOverRuns },
    ...(innings === 2 ? {
      target: firstRuns,
      result: runs > firstRuns ? `won by ${10 - wickets} wicket${10 - wickets === 1 ? '' : 's'}`
        : runs === firstRuns ? 'finished level' : `lost by ${firstRuns - runs} runs`,
    } : {}),
  };
}
type Facts = ReturnType<typeof buildFacts>;

function template(f: Facts): { summary: string; highlights: string[] } {
  const w = f.top_bowler.wickets;
  return {
    summary: `${f.team} finished on ${f.runs}/${f.wickets} from ${f.overs} overs (run rate ${f.run_rate}).` +
      (f.result ? ` Chasing ${f.target}, they ${f.result}.` : ''),
    highlights: [
      `${f.top_scorer.names} top-scored with ${f.top_scorer.runs} runs.`,
      w > 0 ? `${f.top_bowler.names} took ${w} wicket${w === 1 ? '' : 's'}.` : `${f.fours} fours and ${f.sixes} sixes were hit.`,
      `Best over: over ${f.best_over.over} with ${f.best_over.runs} runs.`,
    ],
  };
}

async function write(f: Facts) {
  if (!llmEnabled()) return template(f);
  try {
    const out = await llm([{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(f) }],
      { maxTokens: 300, timeoutMs: 8000 });
    const j = JSON.parse(out.match(/\{[\s\S]*\}/)?.[0] ?? '');
    const ok = typeof j.summary === 'string' && j.summary.length > 0 && j.summary.length <= 400 &&
      Array.isArray(j.highlights) && j.highlights.length === 3 &&
      j.highlights.every((h: unknown) => typeof h === 'string' && h.length > 0 && h.length <= 160);
    if (!ok) return template(f);
    // a number that is not in the facts means the model made it up
    const known = new Set(JSON.stringify(f).match(/\d+(?:\.\d+)?/g));
    const used = `${j.summary} ${j.highlights.join(' ')}`.match(/\d+(?:\.\d+)?/g) ?? [];
    return used.every(n => known.has(n)) ? { summary: j.summary, highlights: j.highlights as string[] } : template(f);
  } catch (err) {
    console.error('summary LLM unavailable, using template:', (err as Error).message);
    return template(f);
  }
}

/** Called after each ball is broadcast. Writes one summary when an innings has just ended. */
export async function maybeSummarise(b: Ball) {
  const q = (innings: number) => db.query(
    `SELECT COALESCE(SUM(runs + extra_runs), 0)::int AS runs, COUNT(*) FILTER (WHERE wicket)::int AS wickets,
            COUNT(*) FILTER (WHERE extra_type IS NULL)::int AS legal
     FROM balls WHERE match_id = $1 AND game_no = $2 AND innings = $3`, [b.match_id, b.game_no, innings]);
  const { rows: [cur] } = await q(b.innings);
  const firstRuns = b.innings === 2 ? (await q(1)).rows[0].runs : 0;
  const ended = cur.legal >= 120 || cur.wickets >= 10 || (b.innings === 2 && cur.runs > firstRuns);
  if (!ended) return;

  const { rows: [done] } = await db.query(
    'SELECT 1 FROM innings_summaries WHERE match_id = $1 AND game_no = $2 AND innings = $3', [b.match_id, b.game_no, b.innings]);
  if (done) return;
  const { rows } = await db.query<Row>(
    `SELECT over_no, batter, bowler, runs, extra_type, extra_runs, wicket FROM balls
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 ORDER BY seq`, [b.match_id, b.game_no, b.innings]);
  const { rows: [m] } = await db.query('SELECT team_a, team_b FROM matches WHERE id = $1', [b.match_id]);

  const facts = buildFacts(rows, b.innings === 1 ? m.team_a : m.team_b, b.innings, firstRuns);
  const text = await write(facts);
  const { rows: [saved] } = await db.query(
    `INSERT INTO innings_summaries (match_id, game_no, innings, summary, highlights) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING RETURNING innings`,
    [b.match_id, b.game_no, b.innings, text.summary, JSON.stringify(text.highlights)]);
  if (saved) publishEvent(b.match_id, { type: 'summary', game_no: b.game_no, innings: b.innings, ...text });
}

export const summaryRouter = Router();

summaryRouter.get('/:id/summary', async (req, res) => {
  const { rows } = await db.query(
    `SELECT game_no, innings, summary, highlights FROM innings_summaries
     WHERE match_id = $1 AND game_no = (SELECT MAX(game_no) FROM innings_summaries WHERE match_id = $1)
     ORDER BY innings`, [req.params.id]);
  res.json({ summaries: rows });
});
