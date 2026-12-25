import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Ask from './Ask';
import Summary, { type SummaryItem } from './Summary';
import Chat, { type ChatMsg } from './Chat';
import './index.css';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';
const BUCKETS = ['0-5', '6-10', '11+'];

type Ball = {
  seq: number; game_no: number; innings: number; over_no: number; ball_no: number;
  batter: string; bowler: string; runs: number; extra_type: string | null; extra_runs: number; wicket: boolean; commentary?: string | null;
};
type Auth = { token: string; user: { id: number; name: string; role: string } };
type Pred = { game_no: number; innings: number; over: number; bucket: string; points: number | null };
type Row = { rank: number; user_id: number; name: string; points: number; predictions: number };

const mark = (b: Ball) =>
  b.wicket ? 'W' : b.extra_type === 'wide' ? 'Wd' : b.extra_type === 'noball' ? `Nb+${b.runs}` : String(b.runs);

function loadAuth(): Auth | null {
  try { return JSON.parse(localStorage.getItem('kb_auth') ?? 'null'); } catch { return null; }
}

function useLiveMatch() {
  const [balls, setBalls] = useState<Ball[]>([]); // current innings only
  const [teams, setTeams] = useState<string[]>([]);
  const [status, setStatus] = useState<'loading' | 'live' | 'reconnecting'>('loading');
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [summaries, setSummaries] = useState<SummaryItem[]>([]);

  useEffect(() => {
    let ws: WebSocket | undefined;
    let timer: number | undefined;
    let stopped = false;
    let lastSeq: number | undefined;

    async function loadChat() {
      try {
        const res = await fetch(`${API}/api/matches/demo/chat`);
        if (res.ok) setChat((await res.json()).messages);
      } catch { /* chat history is optional */ }
    }

    async function loadSummaries() {
      try {
        const res = await fetch(`${API}/api/matches/demo/summary`);
        if (res.ok) setSummaries((await res.json()).summaries);
      } catch { /* summaries are optional */ }
    }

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
        ws.onopen = () => { setStatus('live'); loadChat(); loadSummaries(); };
        ws.onmessage = e => {
          const msg = JSON.parse(e.data);
          if (msg.type === 'commentary') {
            setBalls(old => old.map(b => (b.seq === msg.seq ? { ...b, commentary: msg.text } : b)));
            return;
          }
          if (msg.type === 'summary') {
            setSummaries(old => [...old.filter(x => x.game_no === msg.game_no && x.innings !== msg.innings), msg]
              .sort((a, b) => a.innings - b.innings));
            return;
          }
          if (msg.type === 'chat') {
            setChat(old => (old.some(m => m.id === msg.id) ? old : [...old.slice(-99), msg]));
            return;
          }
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

  return { balls, teams, status, chat, summaries };
}

function AuthForm({ onAuth }: { onAuth: (a: Auth) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${API}/api/auth/${mode}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) onAuth(data); else setError(data.error ?? 'Something went wrong');
    } catch {
      setError('Cannot reach the server. Please try again.');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit}>
      {mode === 'signup' && <label>Name<input name="name" required autoComplete="name" /></label>}
      <label>Email<input name="email" type="email" required autoComplete="email" /></label>
      <label>Password
        <input name="password" type="password" required minLength={6}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
      </label>
      <p role="alert" className="error">{error}</p>
      <button disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}</button>
      <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
        {mode === 'login' ? 'New here? Create an account' : 'Have an account? Log in'}
      </button>
    </form>
  );
}


function Predictions({ auth, last, onLogout }: { auth: Auth; last: Ball | undefined; onLogout: () => void }) {
  const [mine, setMine] = useState<Pred[]>([]);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const headers = {
    authorization: `Bearer ${auth.token}`,
    'content-type': 'application/json',
  };

  const overKey = last ? `${last.game_no}-${last.innings}-${last.over_no}` : '';

  const fetchMine = useCallback(async (): Promise<Pred[] | null> => {
    try {
      const res = await fetch(`${API}/api/matches/demo/predictions`, {
        headers: { authorization: `Bearer ${auth.token}` },
      });

      if (res.status === 401) {
        onLogout();
        return null;
      }

      if (res.ok) return (await res.json()).predictions;
    } catch {
      // Preserve existing predictions on network failure.
    }

    return null;
  }, [auth.token, onLogout]);

  useEffect(() => {
    let cancelled = false;

    async function syncPredictions() {
      const predictions = await fetchMine();
      if (!cancelled && predictions !== null) setMine(predictions);
    }

    void syncPredictions();

    return () => {
      cancelled = true;
    };
  }, [fetchMine, overKey]);

  if (!last) return <p>Waiting for the match…</p>;
  const current = last;

  const over = last.over_no + 1;
  const chosen = mine.find(
    p => p.game_no === last.game_no &&
      p.innings === last.innings &&
      p.over === over,
  );

  async function predict(bucket: string) {
    if (saving || chosen) return;

    setSaving(true);
    setMsg('');

    try {
      const res = await fetch(`${API}/api/matches/demo/predictions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          innings: current.innings,
          over,
          bucket,
        }),
      });

      if (res.status === 401) {
        onLogout();
        return;
      }

      const data = await res.json();
      setMsg(res.ok ? `Saved: ${bucket} runs in over ${over}` : data.error);

      const predictions = await fetchMine();
      if (predictions !== null) setMine(predictions);
    } catch {
      setMsg('Cannot reach the server. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {over > 20 ? (
        <p>No more overs to predict in this innings.</p>
      ) : (
        <fieldset disabled={saving || !!chosen}>
          <legend>How many runs in over {over}?</legend>
          <div className="buckets">
            {BUCKETS.map(b => (
              <button
                key={b}
                type="button"
                aria-pressed={chosen?.bucket === b}
                disabled={saving || !!chosen}
                onClick={() => predict(b)}
              >
                {saving ? 'Saving…' : b}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      <p role="status">
        {msg || (chosen ? `Your pick for over ${over}: ${chosen.bucket}` : '')}
      </p>

      {mine.length > 0 && (
        <ul className="plain">
          {mine.slice(0, 5).map(p => (
            <li key={`${p.game_no}-${p.innings}-${p.over}`}>
              Over {p.over}: {p.bucket} · {p.points === null ? 'waiting' : `${p.points} pts`}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Leaderboard({ refreshKey, meId }: { refreshKey: string; meId?: number }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let off = false;
    // short delay so the over has been scored on the server before we ask
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${API}/api/matches/demo/leaderboard`);
        if (!res.ok) throw new Error('bad');
        const data = await res.json();
        if (!off) { setRows(data.leaderboard); setFailed(false); }
      } catch {
        if (!off) setFailed(true);
      }
    }, 1000);
    return () => { off = true; clearTimeout(t); };
  }, [refreshKey]);

  if (failed) return <p role="alert" className="error">Could not load the leaderboard. It will retry.</p>;
  if (!rows) return <p>Loading leaderboard…</p>;
  if (rows.length === 0) return <p>No predictions yet. Be the first!</p>;
  return (
    <table>
      <caption className="sr">Prediction leaderboard</caption>
      <thead><tr><th scope="col">#</th><th scope="col">Fan</th><th scope="col">Points</th></tr></thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.user_id} className={r.user_id === meId ? 'me' : ''}>
            <td>{r.rank}</td><td>{r.name}</td><td>{r.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function App() {
  const { balls, teams, status, chat, summaries } = useLiveMatch();
  const [auth, setAuth] = useState<Auth | null>(loadAuth);

  const save = (a: Auth) => { localStorage.setItem('kb_auth', JSON.stringify(a)); setAuth(a); };
  const logout = useCallback(() => { localStorage.removeItem('kb_auth'); setAuth(null); }, []);

  const last = balls.at(-1);
  const runs = balls.reduce((n, b) => n + b.runs + b.extra_runs, 0);
  const wickets = balls.filter(b => b.wicket).length;
  const legal = balls.filter(b => !b.extra_type).length;
  const rate = legal ? (runs * 6 / legal).toFixed(2) : '0.00';
  const overKey = last ? `${last.game_no}-${last.innings}-${last.over_no}` : '';

  return (
    <main>
      <header>
        <h1>Krikbuzz Live</h1>
        {auth && <button className="link" onClick={logout}>{auth.user.name} · Log out</button>}
      </header>
      <p role="status" className="status">
        {status === 'live' ? '● Live' : status === 'loading' ? 'Loading match…' : 'Connection lost. Reconnecting…'}
      </p>
      {!last ? (
        <p>No balls to show yet.</p>
      ) : (
        <section className="card score" aria-live="polite" aria-atomic="true">
          <h2>{teams[last.innings - 1]}</h2>
          <p className="total">{runs}/{wickets}</p>
          <p>Overs {Math.floor(legal / 6)}.{legal % 6} · Run rate {rate}</p>
        </section>
      )}

      {summaries.length > 0 && <Summary items={summaries} />}

      <section className="card">
        <h2>Predict the next over</h2>
        {auth ? <Predictions auth={auth} last={last} onLogout={logout} /> : (
          <>
            <p>Log in to predict and join the leaderboard.</p>
            <AuthForm onAuth={save} />
          </>
        )}
      </section>

      <section className="card">
        <h2>Leaderboard</h2>
        <Leaderboard refreshKey={overKey} meId={auth?.user.id} />
      </section>

      <section className="card">
        <h2>Ask the match</h2>
        <Ask token={auth?.token} />
      </section>

      <section className="card">
        <h2>Fan chat</h2>
        <Chat auth={auth} messages={chat} onLogout={logout} />
      </section>

      {last && (
        <section>
          <h2>Ball by ball</h2>
          <ol className="plain">
            {[...balls].reverse().map(b => (
              <li key={b.seq}>
                <strong className={b.wicket ? 'mark out' : 'mark'}>{mark(b)}</strong>
                <span>{b.over_no - 1}.{b.ball_no} {b.bowler} to {b.batter}{b.commentary && <em className="comm">{b.commentary}</em>}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  );
}
