import { db } from './db.js';
import { llm, llmEnabled } from './llm.js';
import { publishEvent } from './hub.js';
import type { Ball } from './simulator.js';

const SYSTEM = `You write ONE line (max 18 words) of live cricket commentary for the single delivery described in the JSON.
Use only the facts in the JSON. Do not invent scores, totals, statistics, shot directions or names.
Output the line only, with no quotes.`;

/** Plain fallback so every ball gets a line even when the LLM is slow, limited or down. */
function template(b: Ball): string {
  if (b.wicket) return `OUT! ${b.bowler} removes ${b.batter}.`;
  if (b.extra_type === 'wide') return `Wide from ${b.bowler}, one extra run.`;
  if (b.extra_type === 'noball') return `No-ball from ${b.bowler}${b.runs ? `, ${b.runs} off the bat` : ''}.`;
  if (b.runs === 0) return `Dot ball. ${b.batter} defends against ${b.bowler}.`;
  if (b.runs === 4) return `FOUR! ${b.batter} finds the boundary off ${b.bowler}.`;
  if (b.runs === 6) return `SIX! ${b.batter} clears the rope off ${b.bowler}.`;
  return `${b.batter} takes ${b.runs} run${b.runs > 1 ? 's' : ''} off ${b.bowler}.`;
}

let pausedUntil = 0; // after an LLM error, use templates for a few seconds (rate limits)

async function line(b: Ball): Promise<string> {
  if (!llmEnabled() || Date.now() < pausedUntil) return template(b);
  try {
    const facts = {
      over: `${b.over_no - 1}.${b.ball_no}`, bowler: b.bowler, batter: b.batter,
      runs_off_bat: b.runs, extra: b.extra_type, extra_runs: b.extra_runs, wicket: b.wicket,
    };
    const out = await llm([{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(facts) }],
      { maxTokens: 60, timeoutMs: 4000 });
    const text = out.split('\n')[0].replace(/^["']|["']$/g, '').trim().slice(0, 160);
    // any number that is not in this ball's data means the model made something up
    const allowed = new Set([String(b.runs), String(b.extra_runs), String(b.over_no - 1), String(b.ball_no)]);
    if (!text || (text.match(/\d+/g) ?? []).some(n => !allowed.has(n))) return template(b);
    return text;
  } catch (err) {
    pausedUntil = Date.now() + 15_000;
    console.error('commentary LLM unavailable:', (err as Error).message);
    return template(b);
  }
}

/** Runs after the ball is already broadcast, so it can never delay the live feed. */
export async function commentate(b: Ball) {
  const text = await line(b);
  await db.query('UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3', [text, b.match_id, b.seq]);
  publishEvent(b.match_id, { type: 'commentary', seq: b.seq, text });
}
