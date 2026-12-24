import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { ballsSince } from './db.js';
import { redis, subscriber } from './redis.js';
import type { Ball } from './simulator.js';

type Client = { matchId: string; lastSeq: number; buffer: Ball[] | null; chain: Promise<void> };
type Msg = { kind: 'ball'; matchId: string; payload: Ball } | { kind: 'event'; matchId: string; payload: object };
const clients = new Map<WebSocket, Client>();
const CHANNEL = 'krik:events';

function rawSend(ws: WebSocket, c: Client, ball: Ball) {
  if (ball.seq <= c.lastSeq || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: 'ball', ...ball }));
  c.lastSeq = ball.seq;
}

// One queue per client: a gap-fill and a live ball can never interleave, so seq stays in order.
function deliverBall(ws: WebSocket, c: Client, ball: Ball) {
  c.chain = c.chain.then(async () => {
    if (ball.seq <= c.lastSeq) return;
    if (ball.seq > c.lastSeq + 1) { // a ball from another instance arrived early: fill the gap from the database
      for (const b of await ballsSince(c.matchId, c.lastSeq)) rawSend(ws, c, b);
      return;
    }
    rawSend(ws, c, ball);
  }).catch(err => console.error('deliver', err));
}

/** Hands a message to the sockets connected to THIS instance. */
function deliver(msg: Msg) {
  for (const [ws, c] of clients) {
    if (c.matchId !== msg.matchId) continue;
    if (msg.kind === 'ball') { if (c.buffer) c.buffer.push(msg.payload); else deliverBall(ws, c, msg.payload); }
    else if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg.payload));
  }
}

/** With Redis every instance (this one too) receives the message from the channel; without, deliver directly. */
async function fanout(msg: Msg) {
  if (redis) {
    try { await redis.publish(CHANNEL, JSON.stringify(msg)); return; }
    catch (err) { console.error('redis publish failed, delivering locally:', (err as Error).message); }
  }
  deliver(msg);
}

if (subscriber) {
  subscriber.subscribe(CHANNEL).catch(err => console.error('redis subscribe:', err.message));
  subscriber.on('message', (_ch, data) => { try { deliver(JSON.parse(data)); } catch { /* ignore bad message */ } });
}

export function publish(ball: Ball) { void fanout({ kind: 'ball', matchId: ball.match_id, payload: ball }); }
/** Any non-ball event (chat, commentary, summary). */
export function publishEvent(matchId: string, payload: object) { void fanout({ kind: 'event', matchId, payload }); }
export function publishChat(matchId: string, message: object) { publishEvent(matchId, { type: 'chat', ...message }); }

export function attachHub(server: Server) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', async (ws, req) => {
    const q = new URL(req.url!, 'http://x').searchParams;
    const since = Number(q.get('since'));
    const c: Client = { matchId: q.get('matchId') ?? '', lastSeq: Number.isInteger(since) ? since : 0, buffer: [], chain: Promise.resolve() };
    clients.set(ws, c); // register BEFORE querying so no ball slips through
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
    try {
      for (const b of await ballsSince(c.matchId, c.lastSeq)) rawSend(ws, c, b);
      const held = c.buffer!;
      c.buffer = null;
      for (const b of held) deliverBall(ws, c, b);
    } catch (err) {
      console.error('catch-up', err);
      ws.close(1011);
    }
  });
}
