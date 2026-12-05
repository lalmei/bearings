'use client';

import { formatCallTime, type CallNote } from '@/lib/live-call';

export function LiveCallNotes({ notes, recap = false }: { notes: CallNote[]; recap?: boolean }) {
  const material = recap ? notes.filter(note => note.kind !== 'Saved suggestion').slice(-8) : notes;
  if (!material.length) return <p className="text-sm text-muted-foreground">No decisions or commitments captured yet.</p>;
  const openQuestion = [...material].reverse().find(note => note.kind === 'Open question' && note.text.endsWith('?'));
  const times = material.flatMap(note => note.at === undefined ? [] : [note.at]);
  return (
    <div className="space-y-3 text-sm">
      {recap && times.length > 0 && <p className="text-xs text-muted-foreground">{formatCallTime(Math.min(...times))}–{formatCallTime(Math.max(...times))} · Recent notes</p>}
      {(['Decision', 'Commitment', 'Open question', 'Saved suggestion'] as const).map(kind => {
        const items = material.filter(note => note.kind === kind);
        if (!items.length) return null;
        return (
          <section key={kind}>
            <h3 className="font-semibold">{recap && kind === 'Decision' ? 'Where we are' : recap && kind === 'Open question' ? 'Still open' : kind}</h3>
            <ul className="space-y-1">
              {items.map(note => <li key={note.key}>
                {note.at !== undefined && <span className="mr-2 tabular-nums text-xs text-muted-foreground">{formatCallTime(note.at)}</span>}
                {note.text}
                {note.reply?.result?.sources.map(source => <details key={source.id} className="text-xs">
                  <summary className="cursor-pointer break-words text-primary hover:underline">{source.name} · {source.heading || ('line ' + source.line)}</summary>
                  <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-2 border-primary bg-[var(--bearings-subtle-accent)] p-2">{source.excerpt}</blockquote>
                </details>)}
              </li>)}
            </ul>
          </section>
        );
      })}
      {recap && openQuestion && <section>
        <h3 className="font-semibold">What to ask next</h3>
        <p>{openQuestion.text}</p>
      </section>}
    </div>
  );
}
