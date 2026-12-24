import { randomUUID } from 'node:crypto';
import { db } from './db.js';
import { redis } from './redis.js';

const team = (p: string) => Array.from({ length: 11 }, (_, i) => `${p} Batter ${i + 1}`);
const XI = [team('Mumbai'), team('Pune')];
const bowlers = (p: string) => [1, 2, 3, 4, 5].map(i => `${p} Bowler ${i}`);
const BOWL = [bowlers('Pune'), bowlers('Mumbai')]; // index = batting side

export type Ball = {
  match_id: string; seq: number; game_no: number; innings: number; over_no: number; ball_no: number;
  batter: string; bowler: string; runs: number; extra_type: string | null; extra_runs: number; wicket: boolean;
};

const total = (balls: Ball[]) => balls.reduce((n, b) => n + b.runs + b.extra_runs, 0);
const legal = (balls: Ball[]) => balls.filter(b => !b.extra_type).length;
const wickets = (balls: Ball[]) => balls.filter(b => b.wicket).length;

/** Pure function: all balls of the current game -> the next delivery. */
export function nextBall(game: Ball[], last: Ball | undefined, rand = Math.random): Ball {
  let gameNo = last?.game_no ?? 1;
  let innings = last?.innings ?? 1;
  let balls = game.filter(b => b.innings === innings);

  const chased = innings === 2 && total(balls) > total(game.filter(b => b.innings === 1));
  if (legal(balls) === 120 || wickets(balls) === 10 || chased) {
    if (innings === 1) innings = 2;
    else { innings = 1; gameNo++; }
    balls = [];
  }

  // replay the innings to find who is on strike
  let striker = 0, other = 1, next = 2, count = 0;
  for (const b of balls) {
    if (b.wicket) striker = next++;
    const ran = b.runs + (b.extra_type ? b.extra_runs - 1 : b.extra_runs);
    if (ran % 2 === 1) [striker, other] = [other, striker];
    if (!b.extra_type && ++count % 6 === 0) [striker, other] = [other, striker];
  }

  const done = legal(balls);
  const over = Math.floor(done / 6) + 1; // overs are numbered from 1
  const r = rand();
  const extra = r < 0.03 ? 'wide' : r < 0.05 ? 'noball' : null;
  const wicket = !extra && r > 0.95;
  const runs = extra === 'wide' || wicket ? 0 : [0, 0, 0, 1, 1, 1, 2, 4, 4, 6][Math.floor(rand() * 10)];
  const side = innings - 1;

  return {
    match_id: 'demo', seq: (last?.seq ?? 0) + 1, game_no: gameNo, innings,
    over_no: over, ball_no: (done % 6) + 1,
    batter: XI[side][striker], bowler: BOWL[side][(over - 1) % 5],
    runs, extra_type: extra, extra_runs: extra ? 1 : 0, wicket,
  };
}

let lock: Promise<unknown> = Promise.resolve();
let publisher: ((ball: Ball) => void) | undefined;

/** Bowls exactly one delivery. All callers (timer and admin simulate) queue here, so seq never collides. */
export function bowlOne(): Promise<Ball> {
  const run = lock.then(async () => {
    // a database lock makes this safe even when several server instances bowl (timer on one, admin simulate on another)
    const client = await db.connect();
    let ball!: Ball;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(7001)');
      const { rows: [last] } = await client.query<Ball>(
        "SELECT * FROM balls WHERE match_id = 'demo' ORDER BY seq DESC LIMIT 1");
      const { rows: game } = await client.query<Ball>(
        "SELECT * FROM balls WHERE match_id = 'demo' AND game_no = $1 ORDER BY seq", [last?.game_no ?? 1]);
      ball = nextBall(game, last);
      const cols = Object.keys(ball);
      await client.query(
        `INSERT INTO balls (${cols.join()}) VALUES (${cols.map((_, i) => `$${i + 1}`).join()})`,
        Object.values(ball));
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    publisher?.(ball); // only after it is saved
    return ball;
  });
  lock = run.catch(() => undefined);
  return run;
}

// Only one instance runs the timer. It holds a Redis key and renews it; if it dies the key expires and another takes over.
const instanceId = randomUUID();
let wasLeader = false;
async function isLeader(): Promise<boolean> {
  if (!redis) return true;
  try {
    const r = await redis.eval(
      `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2])
       elseif redis.call('set', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then return 1 else return 0 end`,
      1, 'krik:sim-leader', instanceId, 8000);
    const leader = r === 1;
    if (leader !== wasLeader) console.log(leader ? 'simulator: this instance is the leader' : 'simulator: another instance is the leader');
    wasLeader = leader;
    return leader;
  } catch (err){
    // return true; // Redis down: keep the match alive (the database lock keeps the data correct)

    console.error('simulator leader lock failed:', err);
  wasLeader = false;
  return false;
  }
}

// export function startSimulator(publish: (ball: Ball) => void, delay = 2500) {
//   publisher = publish;
//   async function tick() {
//     try { if (await isLeader()) await bowlOne(); } catch (err) { console.error('simulator', err); }
//     setTimeout(tick, delay);
//   }
//   tick();
// }


export function startSimulator(publish: (ball: Ball) => void, delay = 2000) {
  publisher = publish;

  let nextTick = Date.now();

  async function tick() {
    try {
      if (await isLeader()) await bowlOne();
    } catch (err) {
      console.error('simulator', err);
    }

    nextTick += delay;
    const wait = Math.max(0, nextTick - Date.now());

    if (Date.now() - nextTick > delay) {
      nextTick = Date.now();
    }

    setTimeout(tick, wait);
  }

  tick();
}