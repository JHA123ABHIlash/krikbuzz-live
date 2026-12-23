import { useEffect, useRef, useState, type FormEvent } from 'react';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export type ChatMsg = { id: number; user_id: number; name: string; text: string; created_at: string };
type Auth = { token: string; user: { id: number; name: string } };

export default function Chat({ auth, messages, onLogout }: { auth: Auth | null; messages: ChatMsg[]; onLogout: () => void }) {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLOListElement>(null);

  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [messages.length]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!auth || !text.trim() || busy) return;
    setBusy(true);
    setNote('');
    try {
      const res = await fetch(`${API}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.status === 401) { onLogout(); return; }
      if (res.ok) setText('');
      else if (res.status === 429) setNote('Slow down: you can send 5 messages every 10 seconds.');
      else if (res.status === 422) setNote('That message was blocked. Please keep the chat respectful.');
      else setNote((await res.json()).error ?? 'Could not send. Please try again.');
    } catch {
      setNote('Cannot reach the server. Please try again.');
    }
    setBusy(false);
  }

  return (
    <>
      {messages.length === 0 ? <p>No messages yet. Say something!</p> : (
        <ol className="plain chatlog" ref={logRef} role="log" aria-live="polite" aria-label="Fan chat" tabIndex={0}>
          {messages.map(m => (
            <li key={m.id}><strong>{m.user_id === auth?.user.id ? 'You' : m.name}</strong> {m.text}</li>
          ))}
        </ol>
      )}
      {auth ? (
        <form onSubmit={send} className="chatform">
          <label className="sr" htmlFor="chat-text">Message</label>
          <input id="chat-text" value={text} onChange={e => setText(e.target.value)} maxLength={300}
            placeholder="Say something…" autoComplete="off" />
          <button disabled={busy || !text.trim()}>Send</button>
        </form>
      ) : <p>Log in above to join the chat.</p>}
      <p role="alert" className="error">{note}</p>
    </>
  );
}
