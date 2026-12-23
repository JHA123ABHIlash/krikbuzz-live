import { useState, type FormEvent } from 'react';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';
const EXAMPLES = ['What is the score?', 'Who is the top scorer?', 'How many sixes?'];

export default function Ask({ token }: { token?: string }) {
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);

  async function ask(question: string) {
    if (!question.trim() || busy) return;
    setBusy(true);
    setAnswer('');
    try {
      const res = await fetch(`${API}/api/matches/demo/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ question }),
      });
      const data = await res.json();
      setAnswer(res.ok ? data.answer : data.error ?? 'Something went wrong. Please try again.');
    } catch {
      setAnswer('Cannot reach the server. Please try again.');
    }
    setBusy(false);
  }

  function submit(e: FormEvent) { e.preventDefault(); ask(q); }

  return (
    <>
      <form onSubmit={submit} className="chatform">
        <label className="sr" htmlFor="ask-q">Your question</label>
        <input id="ask-q" value={q} onChange={e => setQ(e.target.value)} maxLength={300}
          placeholder="Ask about this match…" autoComplete="off" />
        <button disabled={busy || !q.trim()}>{busy ? 'Thinking…' : 'Ask'}</button>
      </form>
      <div className="buckets">
        {EXAMPLES.map(x => <button key={x} type="button" className="chip" onClick={() => { setQ(x); ask(x); }}>{x}</button>)}
      </div>
      <p role="status" aria-live="polite">{answer}</p>
    </>
  );
}
