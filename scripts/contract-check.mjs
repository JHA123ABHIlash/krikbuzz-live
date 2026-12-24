// Usage: node scripts/contract-check.mjs <base-url> [admin-email admin-password]
const [base = 'http://localhost:3000', adminEmail, adminPassword] = process.argv.slice(2);
let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + extra}`); };
const call = async (method, path, body, token) => {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
};
const stamp = Date.now();
const signup = async tag => (await call('POST', '/api/auth/signup', { email: `${tag}${stamp}@check.test`, password: 'secret123', name: tag })).json;

let r = await call('GET', '/api/health');
check('GET /api/health', r.status === 200 && r.json?.status === 'ok');

const a = await signup('alice');
check('signup returns token and user', !!a?.token && !!a?.user && a.user.role === 'fan', JSON.stringify(a));
r = await call('POST', '/api/auth/signup', { email: `alice${stamp}@check.test`, password: 'secret123', name: 'alice' });
check('duplicate signup rejected (409)', r.status === 409, r.status);
r = await call('POST', '/api/auth/login', { email: `alice${stamp}@check.test`, password: 'secret123' });
check('login returns token and user', r.status === 200 && !!r.json?.token && !!r.json?.user);
r = await call('POST', '/api/auth/login', { email: `alice${stamp}@check.test`, password: 'wrong' });
check('wrong password rejected (401)', r.status === 401, r.status);

r = await call('GET', '/api/matches');
check('GET /api/matches lists demo', r.status === 200 && r.json?.matches?.some(m => m.id === 'demo'));

r = await call('GET', '/api/matches/demo/balls?since=0');
const all = r.json?.balls ?? [];
check('balls?since=0 returns balls with seq', r.status === 200 && all.length > 0 && Number.isInteger(all[0].seq));
const L = all.at(-1)?.seq ?? 0;
r = await call('GET', `/api/matches/demo/balls?since=${L - 3}`);
const seqs = (r.json?.balls ?? []).map(b => b.seq);
check('balls?since=N returns only later balls, in order', seqs.length >= 3 && seqs[0] === L - 2 && seqs.every((s, i) => i === 0 || s > seqs[i - 1]), seqs.join());

if (typeof WebSocket === 'undefined') console.log('SKIP  WebSocket test (needs Node 22+)');
else {
  const got = await new Promise(resolve => {
    const out = []; const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${L - 3}`);
    const done = () => { try { ws.close(); } catch {} resolve(out); };
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.type === 'ball') { out.push(m.seq); if (out.length >= 6) done(); } };
    setTimeout(done, 12000);
  });
  check('WebSocket replays missed balls then goes live', got.length >= 4 && got[0] === L - 2 && got.every((s, i) => i === 0 || s === got[i - 1] + 1), got.join());
}

const fresh = await call('GET', `/api/matches/demo/balls?since=${L}`); // the match has moved on since the first fetch
const last = (fresh.json?.balls ?? []).at(-1) ?? all.at(-1);
const bet = { innings: last.innings, over: last.over_no + 1, bucket: '0-5' };
const ptoken = a.token;
if (bet.over <= 20) {
  r = await call('POST', '/api/matches/demo/predictions', bet, ptoken);
  check('prediction for next over accepted (201)', r.status === 201, JSON.stringify(r));
  r = await call('POST', '/api/matches/demo/predictions', bet, ptoken);
  check('second prediction for same over rejected (409)', r.status === 409, r.status);
}
r = await call('POST', '/api/matches/demo/predictions', { ...bet, over: last.over_no, bucket: '6-10' }, ptoken);
check('prediction for a started over is locked (409)', r.status === 409, r.status);
r = await call('POST', '/api/matches/demo/predictions', { ...bet, bucket: 'lots' }, ptoken);
check('bad bucket rejected (400)', r.status === 400, r.status);
r = await call('POST', '/api/matches/demo/predictions', bet);
check('prediction without token rejected (401)', r.status === 401, r.status);
r = await call('GET', '/api/matches/demo/leaderboard');
check('GET leaderboard', r.status === 200 && Array.isArray(r.json?.leaderboard));

const b = await signup('bob');
r = await call('POST', '/api/matches/demo/chat', { text: 'What a match!' }, b.token);
check('chat message accepted (201)', r.status === 201, r.status);
r = await call('POST', '/api/matches/demo/chat', { text: 'you are a fucking idiot' }, b.token);
check('abusive chat blocked (422)', r.status === 422, r.status);
r = await call('POST', '/api/matches/demo/chat', { text: 'hello' });
check('chat without token rejected (401)', r.status === 401, r.status);
const c = await signup('carol');
const codes = [];
for (let i = 0; i < 7; i++) codes.push((await call('POST', '/api/matches/demo/chat', { text: `msg ${i}` }, c.token)).status);
check('rate limit: 5 pass then 429', codes.slice(0, 5).every(s => s === 201) && codes.slice(5).every(s => s === 429), codes.join());

r = await call('POST', '/api/matches/demo/ask', { question: 'Who is the top scorer?' }, a.token);
check('ask returns an answer', r.status === 200 && typeof r.json?.answer === 'string' && r.json.answer.length > 0);
r = await call('POST', '/api/matches/demo/ask', { question: 'Who will win the World Cup in 2030?' }, a.token);
check('ask refuses what the data cannot answer', r.status === 200 && /can only answer|can't answer/i.test(r.json?.answer ?? ''), JSON.stringify(r.json));

r = await call('POST', '/api/matches/demo/simulate', {}, a.token);
check('simulate rejects a fan (403)', r.status === 403, r.status);
r = await call('POST', '/api/matches/demo/simulate', {});
check('simulate rejects no token (401)', r.status === 401, r.status);
if (adminEmail) {
  const login = await call('POST', '/api/auth/login', { email: adminEmail, password: adminPassword });
  check('admin login has role admin', login.json?.user?.role === 'admin', JSON.stringify(login.json));
  r = await call('POST', '/api/matches/demo/simulate', { balls: 2 }, login.json?.token);
  check('simulate works for admin (200)', r.status === 200 && r.json?.balls?.length === 2, JSON.stringify(r));
} else console.log('SKIP  admin simulate test (pass admin email and password)');

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
