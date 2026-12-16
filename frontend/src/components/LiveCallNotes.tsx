'use client';

import { NotebookPen } from 'lucide-react';
import { WorkspaceEmptyState } from './WorkspaceEmptyState';
import { formatCallTime, type CallNote } from '@/lib/live-call';

export function LiveCallNotes({ notes }: { notes: CallNote[] }) {
  if (!notes.length) return <WorkspaceEmptyState icon={NotebookPen} title="No notes yet"
    description="Questions and things people decide or offer to do will appear here." />;
  return (
    <div className="space-y-3 text-sm">
      {(['Decision', 'Commitment', 'Open question', 'Answered question', 'Saved suggestion', 'Starred line'] as const).map(kind => {
        const items = notes.filter(note => note.kind === kind);
        if (!items.length) return null;
        return (
          <section key={kind}>
            <h3 className="font-semibold">{kind}</h3>
            <ul className="space-y-1">
              {items.map(note => <li key={note.key}>
                {note.at !== undefined && <span className="mr-2 tabular-nums text-xs text-muted-foreground">{formatCallTime(note.at)}</span>}
                {note.text}
                {note.answer && <p className="mt-1"><strong>Answered</strong>{' '}
                  {note.answer.at !== undefined && <time>{formatCallTime(note.answer.at)} · </time>}{note.answer.text}</p>}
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
