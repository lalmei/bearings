'use client';

import { useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FileOutput } from 'lucide-react';
import { toast } from 'sonner';
import type { Transcript, MeetingSummary } from '@/types';
import { usePlatform } from '@/hooks/usePlatform';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { isPersonal } from '@/lib/personal-notes';
import type { CallNote } from '@/lib/live-call';
import { hasVisibleSummaryContent } from '@/lib/summary-content';
import { allTranscriptPages, defaultExport, fallbackSummary, localDate, meetingMarkdown, noteFilename } from '@/lib/obsidian';

export function ObsidianExport({ id, title, createdAt, notes, summary, getMarkdown }: {
  id: string; title: string; createdAt: string; notes: CallNote[]; summary: MeetingSummary | null;
  getMarkdown: () => Promise<string> | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const [include, setInclude] = useState(defaultExport);
  const [source, setSource] = useState<{rows: Transcript[]; summary: string}>();
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const links = usePlatform() === 'macos';
  const date = localDate(createdAt);
  const markdown = useMemo(() => source && meetingMarkdown({ ...source, id, title, date, notes, links }, include),
    [source, id, title, date, notes, include, links]);

  async function prepare() {
    setSource(undefined);
    setError('');
    setName(noteFilename(date, title));
    setInclude(defaultExport);
    try {
      const rows = await allTranscriptPages(id);
      const text = hasVisibleSummaryContent(summary) ? await getMarkdown() || fallbackSummary(summary) : '';
      setSource({ rows, summary: text });
    } catch { setError('Could not prepare the complete session. Close this preview and try again.'); }
  }

  async function send() {
    if (!markdown || writing || !name.trim()) return;
    setWriting(true);
    setError('');
    const filename = name.trim().replace(/\.md$/i, '') + '.md';
    try {
      const written = await invoke<boolean>('export_obsidian_note', { filename, markdown });
      if (written) {
        toast.success('Saved ' + filename);
        setOpen(false);
        setSource(undefined);
      }
    } catch (e) {
      setError(typeof e === 'string' ? e : 'Could not write the Markdown file.');
    } finally { setWriting(false); }
  }

  function option(key: keyof typeof defaultExport, label: string, available = true) {
    return <label className="flex items-start gap-2 py-1.5">
      <input type="checkbox" checked={available && include[key]} className="mt-1" disabled={!available || writing}
        onChange={() => setInclude(old => ({ ...old, [key]: !old[key] }))} />
      <span>{label}{!available && ' · unavailable'}</span>
    </label>;
  }

  return <Dialog open={open} onOpenChange={value => {
    if (writing) return;
    setOpen(value);
    if (value) void prepare();
    else setSource(undefined);
  }}>
    <DialogTrigger asChild>
      <button type="button" className="bearings-chrome-button"><FileOutput size={15} />Send to Obsidian</button>
    </DialogTrigger>
    <DialogContent className="max-h-[90vh] w-[94vw] max-w-4xl overflow-y-auto">
      <DialogTitle>Send to Obsidian</DialogTitle>
      <DialogDescription>Choose a vault folder to create a new Markdown file. Audio stays in Bearings.</DialogDescription>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {source ? <div className="grid min-w-0 gap-5 text-sm md:grid-cols-[1fr_16rem]">
        <div className="min-w-0 space-y-2">
          <h3 className="font-semibold">Markdown preview</h3>
          <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-muted p-3 text-xs">{markdown}</pre>
          {links && <p className="text-xs text-muted-foreground">Timestamps link back to this session on your Mac.</p>}
        </div>
        <div className="space-y-3">
          <label className="block">Filename
            <input type="text" className="mt-1 w-full rounded-md border bg-background px-2 py-1.5" maxLength={128}
              value={name} disabled={writing} onChange={event => setName(event.target.value)} />
          </label>
          <fieldset>
            <legend className="font-semibold">Include in this note</legend>
            {option('properties', 'Date, participants and tags')}
            {option('summary', 'Summary', !!source.summary.trim())}
            {option('actions', 'Decisions and actions', notes.some(n => ['Decision','Commitment'].includes(n.kind)))}
            {option('questions', 'Questions and answers', notes.some(n => !!n.kind.endsWith('question')))}
            {option('personal', 'Personal notes (' + notes.filter(isPersonal).length + ')', notes.some(isPersonal))}
            {option('transcript', 'Full transcript', !!source.rows.length)}
          </fieldset>
          <p className="text-xs text-muted-foreground">Anyone with access to the vault can read the included content.</p>
          <Button className="w-full" onClick={() => void send()} disabled={writing || !name.trim()}>Choose folder and save…</Button>
        </div>
      </div> : !error && <p role="status">Preparing preview…</p>}
    </DialogContent>
  </Dialog>;
}
