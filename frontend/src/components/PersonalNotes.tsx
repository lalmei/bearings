'use client';

import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { LockKeyhole, Pencil, Plus, Trash2 } from 'lucide-react';
import { formatCallTime, type CallNote } from '@/lib/live-call';
import { isPersonal, type PersonalNote, type ChangePersonalNote } from '@/lib/personal-notes';
import { NoteTime } from './LiveCallNotes';
import { Button } from './ui/button';

export function PersonalNotes({ notes, position, target, change, onSeek }: {
  notes: CallNote[];
  position: number;
  target?: { at: number };
  change: ChangePersonalNote;
  onSeek?: (at: number) => void;
}) {
  const [draft, setDraft] = useState('');
  const [anchor, setAnchor] = useState<number>();
  const [editing, setEditing] = useState<PersonalNote>();
  const [removed, setRemoved] = useState<PersonalNote>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const personal = notes.filter(isPersonal).sort((a, b) => a.at - b.at);
  const at = editing?.at ?? anchor ?? position;

  useEffect(() => {
    if (!target) return;
    if (editing) setError('Finish editing or cancel before choosing another time.');
    else setAnchor(target.at);
    input.current?.focus();
  }, [target]);

  function clear() {
    setDraft('');
    setAnchor(undefined);
    setEditing(undefined);
    setError('');
  }

  async function commit(note: PersonalNote, action: 'save' | 'remove' | 'undo') {
    if (pending) return;
    setError('');
    setPending(true);
    try {
      await change({
        note,
        previous: action === 'remove' ? note.text : action === 'save' ? editing?.text : undefined,
        remove: action === 'remove',
      });
      if (action === 'remove') setRemoved(note);
      if (action === 'undo') setRemoved(undefined);
      if (action === 'save' || editing?.key === note.key) clear();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this note. Please retry.');
    } finally { setPending(false); }
  }

  function save() {
    if (!draft.trim()) return;
    void commit({
      kind: 'Personal note', at, text: draft.trim(),
      key: editing?.key ?? 'personal:' + crypto.getRandomValues(new Uint32Array(4)).join('-'),
    }, 'save');
  }

  return <section aria-label="Personal notes" className="space-y-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">My notes ({personal.length})</h3>
      <span className="flex items-center gap-1 text-xs text-muted-foreground"><LockKeyhole size={13} />Private by default</span>
    </div>
    <div className="space-y-2 rounded-xl border bg-background p-3">
      <div className="flex justify-between gap-2 text-xs">
        <strong>{editing ? 'Edit note' : 'New note'}</strong><time className="tabular-nums">{formatCallTime(at)}</time>
      </div>
      <textarea ref={input} rows={3} maxLength={4000} aria-label="Personal note" placeholder="Write a note in Markdown…"
        className="w-full resize-y rounded bg-transparent p-1" disabled={pending} value={draft}
        onChange={e => { setDraft(e.target.value); if (anchor === undefined) setAnchor(position); }}
        onKeyDown={e => {
          if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
        }} />
      <div className="flex flex-wrap items-center justify-between gap-1">
        {(editing || anchor !== undefined) ? <Button size="sm" variant="ghost" disabled={pending} onClick={clear}>Cancel</Button>
          : <span className="text-xs text-muted-foreground">⌘ / Ctrl + Enter</span>}
        <Button size="sm" onClick={save} disabled={pending || !draft.trim()}>
          {!editing && <Plus size={14} />}{editing ? 'Save changes' : 'Add note'}
        </Button>
      </div>
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {removed && <div role="status">Note removed <Button size="sm" variant="link" disabled={pending} onClick={() => void commit(removed, 'undo')}>Undo</Button></div>}
    {personal.map(note => <article key={note.key} className="border-l-2 border-primary pl-3">
      <div className="flex flex-wrap items-center">
        <NoteTime at={note.at} onSeek={onSeek} />
        <Button size="sm" className="ml-auto" variant="ghost" aria-label={'Edit note at ' + formatCallTime(note.at)}
          disabled={pending || !!editing || !!draft.trim()} onClick={() => {
            setEditing(note); setDraft(note.text); setError(''); input.current?.focus();
          }}><Pencil size={14} /></Button>
        <Button size="sm" variant="ghost" aria-label={'Remove note at ' + formatCallTime(note.at)} disabled={pending}
          onClick={() => void commit(note, 'remove')}><Trash2 size={14} /></Button>
      </div>
      <div className="break-words [&_ul]:list-inside [&_ul]:list-disc [&_ol]:list-inside [&_ol]:list-decimal [&_pre]:whitespace-pre-wrap [&_table]:table-fixed [&_table]:w-full">
        <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={['img','a']} unwrapDisallowed>{note.text}</ReactMarkdown>
      </div>
    </article>)}
  </section>;
}
