import { useEffect, useState } from 'react';
import './index.css';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

type Ball = {
  seq: number; game_no: number; innings: number; over_no: number; ball_no: number;
  batter: string; bowler: string; runs: number; extra_type: string | null; extra_runs: number; wicket: boolean;
};

const mark = (b: Ball) =>
  b.wicket ? 'W' : b.extra_type === 'wide' ? 'Wd' : b.extra_type === 'noball' ? `Nb+${b.runs}` : String(b.runs);

export default function App() {
  const [balls, setBalls] = useState<Ball[]>([]); // current innings only
  const [teams, setTeams] = useState<string[]>([]);
  const [status, setStatus] = useState<'loading' | 'live' | 'reconnecting'>('loading');

  useEffect(() => {
    let ws: WebSocket | undefined;
    let timer: number | undefined;
    let stopped = false;
    let lastSeq: number | undefined;

    async function connect() {
      try {
        if (lastSeq === undefined) {
          const res = await fetch(`${API}/api/matches`);
          if (!res.ok) throw new Error('request failed');
          const m = (await res.json()).matches.find((x: { id: string }) => x.id === 'demo');
          setTeams([m.team_a, m.team_b]);
          lastSeq = m.since ?? 0;
        }
        if (stopped) return;
        ws = new WebSocket(`${API.replace(/^http/, 'ws')}/ws?matchId=demo&since=${lastSeq}`);
        ws.onopen = () => setStatus('live');
        ws.onmessage = e => {
          const msg = JSON.parse(e.data);
          if (msg.type !== 'ball') return;
          lastSeq = msg.seq;
          setBalls(old => {
            const prev = old.at(-1);
            if (prev && msg.seq <= prev.seq) return old;
            const same = prev && prev.game_no === msg.game_no && prev.innings === msg.innings;
            return same ? [...old, msg] : [msg];
          });
        };
        ws.onclose = retry;
      } catch {
        retry();
      }
    }
    function retry() {
      if (stopped) return;
      setStatus('reconnecting');
      timer = window.setTimeout(connect, 2000);
    }
    connect();
    return () => { stopped = true; clearTimeout(timer); ws?.close(); };
  }, []);

  const last = balls.at(-1);
  const runs = balls.reduce((n, b) => n + b.runs + b.extra_runs, 0);
  const wickets = balls.filter(b => b.wicket).length;
  const legal = balls.filter(b => !b.extra_type).length;
  const rate = legal ? (runs * 6 / legal).toFixed(2) : '0.00';

  return (
    <main>
      <h1>Krikbuzz Live</h1>
      <p role="status" className="status">
        {status === 'live' ? '● Live' : status === 'loading' ? 'Loading match…' : 'Connection lost. Reconnecting…'}
      </p>
      {!last ? (
        <p>No balls to show yet.</p>
      ) : (
        <>
          <section className="score" aria-live="polite" aria-atomic="true">
            <h2>{teams[last.innings - 1]}</h2>
            <p className="total">{runs}/{wickets}</p>
            <p>Overs {Math.floor(legal / 6)}.{legal % 6} · Run rate {rate}</p>
          </section>
          <h2>Ball by ball</h2>
          <ol>
            {[...balls].reverse().map(b => (
              <li key={b.seq}>
                <strong className={b.wicket ? 'mark out' : 'mark'}>{mark(b)}</strong>
                <span>{b.over_no - 1}.{b.ball_no} {b.bowler} to {b.batter}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </main>
  );
}
