// Usage: node scripts/g1-check.mjs <url-of-instance-A> <url-of-instance-B> [admin-email admin-password]
// Both instances must share the same DATABASE_URL, JWT_SECRET and REDIS_URL.
const [A, B, adminEmail, adminPassword] = process.argv.slice(2);
if (!A || !B) { console.log('Usage: node scripts/g1-check.mjs <urlA> <urlB> [admin-email admin-password]'); process.exit(2); }
let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + extra}`); };
const post = async (base, path, body, token) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const latest = async () => (await (await fetch(`${A}/api/matches/demo/balls?since=0`)).json()).balls.at(-1)?.seq ?? 0;
const listen = (base, ms, onMsg, since) => new Promise(resolve => {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
  ws.onmessage = e => onMsg(JSON.parse(e.data));
  setTimeout(() => { ws.close(); resolve(); }, ms);
});
const user = async (base, tag) => (await post(base, '/api/auth/signup', { email: `${tag}${Date.now()}@g1.test`, password: 'secret123', name: tag })).json;

// 1. live balls: both instances deliver the same, gap-free sequence
const seqsA = [], seqsB = [], chatA = [];
const ua = await user(A, 'ann');
const since = await latest();
const listening = Promise.all([
  listen(A, 14000, m => { if (m.type === 'ball') seqsA.push(m.seq); if (m.type === 'chat') chatA.push(m.text); }, since),
  listen(B, 14000, m => { if (m.type === 'ball') seqsB.push(m.seq); }, since),
]);
await new Promise(r => setTimeout(r, 1500));
// 2. a chat message posted on B must reach a fan connected to A
const tag = `hello-from-B-${Date.now()}`;
const sent = await post(B, '/api/matches/demo/chat', { text: tag }, ua.token);
check('chat posted on B is accepted', sent.status === 201, sent.status);
// 3. the rate limit is shared: 5 messages per 10 s across both instances
const bo = await user(B, 'ben');
const codes = [];
for (let i = 0; i < 7; i++) codes.push((await post(i % 2 ? A : B, '/api/matches/demo/chat', { text: `rl ${i}` }, bo.token)).status);
check('rate limit is shared across instances (5 pass, then 429)', codes.slice(0, 5).every(s => s === 201) && codes.slice(5).every(s => s === 429), codes.join());
// 4. admin simulate on B shows up for fans on A
let simSeq = null;
if (adminEmail) {
  const adm = (await post(B, '/api/auth/login', { email: adminEmail, password: adminPassword })).json;
  const sim = await post(B, '/api/matches/demo/simulate', { balls: 1 }, adm?.token);
  simSeq = sim.json?.balls?.[0]?.seq;
  check('simulate on B accepted', sim.status === 200, sim.status);
}
await listening;
const gapFree = s => s.length >= 4 && s.every((x, i) => i === 0 || x === s[i - 1] + 1);
check('instance A: balls arrive in order with no gaps', gapFree(seqsA), seqsA.join());
check('instance B: balls arrive in order with no gaps', gapFree(seqsB), seqsB.join());
const rate = (seqsA.length / 14).toFixed(2);
check(`only one simulator runs (about 0.4 balls/s, saw ${rate}/s plus simulate)`, seqsA.length >= 4 && seqsA.length <= 14 + 2, seqsA.length);
check('a chat message sent via B reached a fan on A', chatA.includes(tag), chatA.join('|'));
if (simSeq) check('ball simulated on B reached a fan on A', seqsA.includes(simSeq), `${simSeq} not in ${seqsA.join()}`);
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
