import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { ballsSince } from './db.js';
import type { Ball } from './simulator.js';

type Client = { matchId: string; lastSeq: number; buffer: Ball[] | null };
const clients = new Map<WebSocket, Client>();

function send(ws: WebSocket, c: Client, ball: Ball) {
  if (ball.seq <= c.lastSeq || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: 'ball', ...ball }));
  c.lastSeq = ball.seq;
}

export function publish(ball: Ball) {
  for (const [ws, c] of clients) {
    if (c.matchId !== ball.match_id) continue;
    if (c.buffer) c.buffer.push(ball); // still catching up
    else send(ws, c, ball);
  }
}

/** Chat has no seq: it is sent straight to every open socket of the match. */
export function publishChat(matchId: string, message: object) {
  const data = JSON.stringify({ type: 'chat', ...message });
  for (const [ws, c] of clients) if (c.matchId === matchId && ws.readyState === WebSocket.OPEN) ws.send(data);
}

/** Any non-ball event (chat, commentary): sent straight to every open socket of the match. */
export function publishEvent(matchId: string, payload: object) {
  const data = JSON.stringify(payload);
  for (const [ws, c] of clients) if (c.matchId === matchId && ws.readyState === WebSocket.OPEN) ws.send(data);
}

export function attachHub(server: Server) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', async (ws, req) => {
    const q = new URL(req.url!, 'http://x').searchParams;
    const since = Number(q.get('since'));
    const c: Client = { matchId: q.get('matchId') ?? '', lastSeq: Number.isInteger(since) ? since : 0, buffer: [] };
    clients.set(ws, c); // register BEFORE querying so no ball slips through
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
    try {
      for (const b of await ballsSince(c.matchId, c.lastSeq)) send(ws, c, b);
      for (const b of c.buffer!) send(ws, c, b);
      c.buffer = null;
    } catch (err) {
      console.error('catch-up', err);
      ws.close(1011);
    }
  });
}
