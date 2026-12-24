export type SummaryItem = { game_no: number; innings: number; summary: string; highlights: string[] };

export default function Summary({ items }: { items: SummaryItem[] }) {
  return (
    <section className="card" aria-label="Innings summaries">
      {items.map(s => (
        <div key={`${s.game_no}-${s.innings}`}>
          <h2>Innings {s.innings} summary</h2>
          <p>{s.summary}</p>
          <ul>{s.highlights.map((h, i) => <li key={i}>{h}</li>)}</ul>
        </div>
      ))}
    </section>
  );
}
