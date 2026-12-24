import WebSocket from 'ws';

const base = 'http://127.0.0.1:3001';
const url = since => `ws://127.0.0.1:3001/ws?matchId=demo&since=${since}`;

const initial = await fetch(`${base}/api/matches/demo/balls?since=0`).then(r => r.json());
let lastSeq = initial.balls.at(-1).seq;
const received = [];

function connect(since) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url(since));
    ws.on('open', () => resolve(ws));
    ws.on('message', raw => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') received.push(msg.seq);
    });
    ws.on('error', reject);
  });
}

const ws1 = await connect(lastSeq);
await new Promise(r => setTimeout(r, 5000));

lastSeq = received.at(-1);
if (!lastSeq) throw new Error('No initial balls received');

console.log('Disconnect after:', lastSeq);
ws1.close();

await new Promise(r => setTimeout(r, 6000));

const ws2 = await connect(lastSeq);
await new Promise(r => setTimeout(r, 5000));
ws2.close();

const replayed = received.filter(s => s > lastSeq);
const db = await fetch(`${base}/api/matches/demo/balls?since=${lastSeq}`).then(r => r.json());

const dbSeqs = db.balls.map(b => b.seq);
const receivedLast = replayed.at(-1);
const expected = dbSeqs.filter(s => s <= receivedLast);

const unique = new Set(replayed);
const contiguous = replayed.every((s, i) =>
  i === 0 ? s === lastSeq + 1 : s === replayed[i - 1] + 1
);

const passed =
  JSON.stringify(replayed) === JSON.stringify(expected) &&
  unique.size === replayed.length &&
  contiguous;

console.log('Replayed:', replayed);
console.log('Expected through last received:', expected);
console.log('No duplicates:', unique.size === replayed.length);
console.log('No sequence gaps:', contiguous);
console.log('RESULT:', passed ? 'PASS' : 'FAIL');
