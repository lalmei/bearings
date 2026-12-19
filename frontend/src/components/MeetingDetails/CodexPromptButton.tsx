'use client';

import { useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

export function CodexPromptButton({ meetingId, templateName, sections, summaryLanguage }: {
  meetingId: string;
  templateName: string;
  sections: string[];
  summaryLanguage: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const textarea = useRef<HTMLTextAreaElement>(null);
  const request = useRef(0);

  async function preparePrompt() {
    const id = ++request.current;
    setLoading(true);
    setPrompt('');
    setError('');
    setCopyStatus('');
    try {
      const path = await invoke<string>('api_export_codex_transcript', { meetingId });
      if (id !== request.current) return;
      const format = sections.length ? ` with these sections in order: ${sections.join(', ')}` : '';
      const language = summaryLanguage ? ` Write in ${summaryLanguage}.` : ' Use the transcript’s dominant language.';
      setPrompt(
        `Read the Bearings transcript at ${JSON.stringify(path)}. Draft Markdown notes in this chat using the "${templateName}" template${format}.${language} Cite timestamps where useful. Use only the transcript and leave the source file unchanged.`,
      );
    } catch (reason) {
      if (id === request.current) {
        setError(typeof reason === 'string' ? reason : 'Could not prepare the transcript export.');
      }
    } finally {
      if (id === request.current) setLoading(false);
    }
  }

  async function copyPrompt() {
    const id = request.current;
    try {
      await navigator.clipboard.writeText(prompt);
      if (id === request.current) setCopyStatus('Prompt copied.');
    } catch {
      if (id !== request.current) return;
      textarea.current?.focus();
      textarea.current?.select();
      setCopyStatus('Prompt selected. Use your copy shortcut.');
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => {
      setOpen(next);
      if (next) void preparePrompt();
      else request.current += 1;
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">Copy Codex prompt</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Copy Codex prompt</DialogTitle>
        <DialogDescription>
          Paste into Codex on this device. The prompt includes the local transcript path and your selected template.
        </DialogDescription>
        {loading && <p role="status">Preparing transcript export…</p>}
        {error && <div className="space-y-2">
          <p role="alert">{error}</p>
          <Button variant="outline" size="sm" onClick={() => void preparePrompt()}>Retry</Button>
        </div>}
        {prompt && <>
          <textarea
            ref={textarea}
            aria-label="Codex prompt"
            readOnly
            value={prompt}
            className="min-h-40 w-full resize-y rounded-md border bg-muted p-3 text-sm"
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" onClick={() => void copyPrompt()}>Copy prompt</Button>
            <span role="status" className="text-sm text-muted-foreground">{copyStatus}</span>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  );
}
