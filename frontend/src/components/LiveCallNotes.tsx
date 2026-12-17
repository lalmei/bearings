'use client';

import { NotebookPen } from 'lucide-react';
import { WorkspaceEmptyState } from './WorkspaceEmptyState';
import { formatCallTime, type CallNote } from '@/lib/live-call';

export function NoteTime({ at, onSeek }: { at: number; onSeek?: (at: number) => void }) {
  return onSeek ? <button type="button" className="mr-2 text-xs tabular-nums text-primary hover:underline"
    aria-label={'Play from ' + formatCallTime(at)} onClick={() => onSeek(at)}>▶ {formatCallTime(at)}</button>
    : <time className="mr-2 tabular-nums text-xs text-muted-foreground">{formatCallTime(at)}</time>;
}

export function InterruptionMarker({ notes, onSeek }: { notes?: CallNote[]; onSeek: (at: number) => void }) {
  const last = notes?.findLast(note => note.kind === 'Audio interruption');
  if (!last || last.at === undefined) return null;
  return <p role="status" className="border-t px-4 py-2 text-xs text-muted-foreground">
    <NoteTime at={last.at} onSeek={onSeek} />{last.text}
  </p>;
}

export function LiveCallNotes({ notes, onSeek }: { notes: CallNote[]; onSeek?: (at: number) => void }) {
  if (!notes.length) return <WorkspaceEmptyState icon={NotebookPen} title="No notes yet"
    description="Questions and things people decide or offer to do will appear here." />;
  return (
    <div className="space-y-3 text-sm">
      {(['Decision', 'Commitment', 'Open question', 'Answered question', 'Saved suggestion', 'Starred line', 'Audio interruption'] as const).map(kind => {
        const items = notes.filter(note => note.kind === kind);
        if (!items.length) return null;
        return (
          <section key={kind}>
            <h3 className="font-semibold">{kind}</h3>
            <ul className="space-y-1">
              {items.map(note => <li key={note.key}>
                {note.at !== undefined && <NoteTime at={note.at} onSeek={onSeek} />}
                {note.text}
                {note.answer && <p className="mt-1"><strong>Answered</strong>{' '}
                  {note.answer.at !== undefined && <NoteTime at={note.answer.at} onSeek={onSeek} />}{note.answer.text}</p>}
                {note.reply?.result?.sources.map(source => <details key={source.id} className="text-xs">
                  <summary className="cursor-pointer break-words text-primary hover:underline">{source.name} · {source.heading || ('line ' + source.line)}</summary>
                  <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-2 border-primary bg-[var(--bearings-subtle-accent)] p-2">{source.excerpt}</blockquote>
                </details>)}
              </li>)}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
