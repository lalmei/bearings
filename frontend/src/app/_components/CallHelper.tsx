'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import Image from 'next/image';
import { invoke } from '@tauri-apps/api/core';
import { Button } from '@/components/ui/button';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { callTerms, clip, decodeCallResult, FINAL_MODELS, indexCallSources, lookupCallContext, setCallHelperFinalPass, shouldReviewCallTurn, type CallResult, type CallSource } from '@/lib/call-helper';
import type { RawModelInfo } from '@/hooks/useTranscriptionModels';
import type { Transcript } from '@/types';

const MAX_FILES = 8;
const MAX_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 4 * MAX_BYTES;
type Review = { heard: string; query: string; matchCount: number; result?: CallResult; error?: boolean };

export function CallHelper() {
  const { transcripts } = useTranscripts();
  const { isRecording, isPaused, isStopping } = useRecordingState();
  const { transcriptModelConfig } = useConfig();
  const localCaptions = ['localWhisper', 'parakeet'].includes(transcriptModelConfig.provider);
  const active = isRecording && !isPaused && !isStopping && localCaptions;
  const [model, setModel] = useState<string>();
  const [enabling, setEnabling] = useState(false);
  const [notes, setNotes] = useState('');
  const [files, setFiles] = useState<CallSource[]>([]);
  const [fileError, setFileError] = useState('');
  const [focus, setFocus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [finalModel, setFinalModel] = useState<string>();
  const [finalEnabled, setFinalEnabled] = useState(false);
  const [tip, setTip] = useState<CallResult>();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [hasCaption, setHasCaption] = useState(false);
  const index = useMemo(() => indexCallSources([...files, ...(notes.trim() ? [{ name: 'Pasted notes', text: notes }] : [])]), [files, notes]);
  const seen = useRef(new Set<string>());
  const delivered = useRef(new Map<string, number>());
  const pending = useRef<Transcript[]>([]);
  const manual = useRef(false);
  const requestBusy = useRef(false);
  const lastRun = useRef(0);
  const available = useRef(false);
  const pausedPreviously = useRef(false);
  const session = useRef(0);
  const recent = useRef(transcripts);
  const wasRecording = useRef(false);
  useEffect(() => {
    recent.current = transcripts;
    setHasCaption(transcripts.some(segment => !segment.is_partial && Boolean(segment.text.trim())));
  }, [transcripts]);

  useEffect(() => {
    available.current = active && Boolean(model);
    if (isPaused && !pausedPreviously.current) session.current++;
    pausedPreviously.current = isPaused;
  }, [active, model, isPaused]);

  useEffect(() => {
    if (isRecording) {
      wasRecording.current = true;
      return;
    }
    if (wasRecording.current) {
      setNotes('');
      setFiles([]);
      setFocus('');
    }
    wasRecording.current = false;
    session.current++;
    pending.current = [];
    manual.current = false;
    seen.current.clear();
    delivered.current.clear();
    lastRun.current = 0;
    setModel(undefined);
    setFinalModel(undefined);
    setFinalEnabled(false);
    setTip(undefined);
    setError('');
  }, [isRecording]);

  const loadFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (chosen.length === 0) return;
    const epoch = session.current;
    setFileError('');
    if (chosen.length > MAX_FILES || chosen.reduce((bytes, f) => bytes + f.size, 0) > MAX_TOTAL_BYTES || chosen.some(f => f.size > MAX_BYTES || !/\.(txt|md|csv|tsv|tex)$/i.test(f.name))) {
      setFileError('Choose up to eight .txt, .md, .tex, .csv, or .tsv files, up to 1 MB each and 4 MB total.');
      return;
    }
    try {
      const selected = await Promise.all(chosen.map(async file => ({ name: file.name, text: await file.text() })));
      if (epoch === session.current) {
        setFiles(selected);
        setFocus('');
      }
    } catch {
      if (epoch === session.current) setFileError('Could not read one of the selected files.');
    }
  };

  const enable = async () => {
    setEnabling(true);
    setError('');
    setReviews([]);
    const epoch = ++session.current;
    const previous = new Set(recent.current.filter(t => !t.is_partial).map(t => t.id));
    try {
      const [availableModel, whisper] = await Promise.all([
        invoke<string | null>('builtin_ai_get_available_summary_model'),
        invoke<RawModelInfo[]>('whisper_get_available_models').catch(() => []),
      ]);
      if (epoch !== session.current) return;
      if (!availableModel) {
        setError('Download a Built-in AI model in Settings before enabling Call Helper.');
        return;
      }
      const final = FINAL_MODELS.find(name => whisper.some(m => m.name === name && m.status === 'Available'));
      setFinalModel(final);
      setFinalEnabled(Boolean(final && setCallHelperFinalPass(final)));
      await invoke('call_helper_prepare', { model: availableModel });
      if (epoch !== session.current) return;
      seen.current = previous;
      setModel(availableModel);
    } catch {
      if (epoch === session.current) setError('Could not start the local suggestion model.');
    } finally {
      setEnabling(false);
    }
  };

  useEffect(() => {
    if (!active || !model) {
      pending.current = [];
      manual.current = false;
      if (isPaused) for (const segment of transcripts.slice(-32)) if (!segment.is_partial) seen.current.add(segment.id);
      return;
    }
    for (const segment of transcripts.slice(-32)) {
      if (segment.is_partial || seen.current.has(segment.id) || !segment.text.trim()) continue;
      seen.current.add(segment.id);
      pending.current = [...pending.current.slice(-4), segment];
    }
  }, [active, isPaused, model, transcripts]);

  useEffect(() => {
    if (!active || !model) return;
    const timer = setInterval(async () => {
      const forced = manual.current;
      if (requestBusy.current || (!forced && Date.now() - lastRun.current < 9_000)) return;
      const batch = forced ? recent.current.filter(t => !t.is_partial).slice(-3) : pending.current;
      if (!batch.length) return;
      manual.current = false;
      pending.current = [];
      const heard = clip(batch.map(segment => segment.text).join('\n').trim(), 580);
      const latestIds = new Set(batch.map(segment => segment.id));
      const first = recent.current.findIndex(segment => latestIds.has(segment.id));
      const context = first < 1 ? '' : clip(recent.current.slice(Math.max(0, first - 8), first)
        .filter(segment => !segment.is_partial).slice(-4).map(segment => segment.text).join('\n'), 960);
      const { query, sources } = lookupCallContext(index, heard, context, focus || undefined);
      if (!forced && !shouldReviewCallTurn(heard, sources.length > 0)) return;
      const epoch = session.current;
      requestBusy.current = true;
      lastRun.current = Date.now();
      setBusy(true);
      setError('');
      const base = { heard, query, matchCount: sources.length };
      try {
        const raw = await invoke<string>('call_helper_suggest', { model, utterance: heard, context, sources, manual: forced });
        if (epoch !== session.current || !available.current) return;
        const result = decodeCallResult(raw, sources);
        const key = result && [callTerms(result.topic).sort().join(' '), ...result.sources.map(source => source.name + ':' + source.line)].join('|');
        const useful = result && (forced || !key || Date.now() - (delivered.current.get(key) ?? 0) > 90_000) ? result : undefined;
        setReviews(items => [{ ...base, result: useful }, ...items].slice(0, 12));
        if (useful) {
          if (key) delivered.current.set(key, Date.now());
          setTip(useful);
        }
      } catch {
        if (epoch === session.current && available.current) {
          setReviews(items => [{ ...base, error: true }, ...items].slice(0, 12));
          setError('Local briefing unavailable. Check the Built-in AI model in Settings.');
        }
      } finally {
        requestBusy.current = false;
        setBusy(false);
      }
    }, 500);
    return () => clearInterval(timer);
  }, [active, model, index, focus]);

  return (
    <details className="mx-auto mt-3 w-[min(90%,42rem)] rounded-lg border border-gray-200 text-left text-sm">
      <summary className="cursor-pointer px-3 py-2 font-medium">
        Call Helper {model && (isPaused ? '· Paused' : '· On')}
      </summary>
      <div className="max-h-[42vh] space-y-2 overflow-y-auto border-t px-3 py-3">
        <p className="text-gray-600">Private, local briefings when the conversation changes. Only enable when everyone agrees to the recording and assistance.</p>
        <details className="rounded border p-2" open={!model && !isRecording ? true : undefined}>
          <summary className="cursor-pointer font-medium">Reference material{files.length ? ` · ${files.length} files` : ''}</summary>
          <label className="mt-2 block">
            <span className="text-xs">Paste notes</span>
            <textarea className="mt-1 block w-full rounded border p-2 text-sm" rows={2} maxLength={16000}
              placeholder="An agenda, product details, project notes, or policy excerpts."
              value={notes} onChange={event => setNotes(event.target.value)} />
          </label>
          <label className="mt-2 block text-xs">Choose local text, Markdown, LaTeX, CSV, or TSV files
            <input type="file" multiple accept=".txt,.md,.tex,.csv,.tsv" onChange={loadFiles} className="mt-1 block w-full" />
          </label>
          {files.length > 0 && <p className="mt-1 break-words text-xs">{files.map(f => f.name).join(', ')}{' '}
            <button className="underline" type="button" onClick={() => { setFiles([]); setFocus(''); }}>Remove files</button></p>}
          {files.length > 0 && <label className="mt-2 block text-xs">Focus on
            <select className="ml-2 max-w-[70%] rounded border p-1" value={focus} onChange={event => setFocus(clip(event.target.value, 160))}>
              <option value="">All call references</option>
              {[...new Set(files.map(file => file.name))].map(name => <option value={clip(name, 160)} key={name}>{name}</option>)}
            </select>
          </label>}
          {fileError && <p role="status" className="text-amber-800">{fileError}</p>}
        </details>
        <div className="flex flex-wrap items-center gap-2">
          {model ? <>
            <Button size="sm" disabled={!active || busy || !hasCaption} onClick={() => { manual.current = true; }}>Brief me now</Button>
            <Button variant="outline" size="sm" onClick={() => {
              session.current++;
              pending.current = [];
              setCallHelperFinalPass();
              setModel(undefined);
              setFinalEnabled(false);
              setTip(undefined);
              setError('');
            }}>Turn off</Button>
          </> : <Button size="sm" disabled={!active || enabling} onClick={enable}>{enabling ? 'Starting local model…' : 'Enable for this call'}</Button>}
          {finalModel && <label className="flex items-center gap-2">
            <input type="checkbox" checked={finalEnabled} disabled={!isRecording || isStopping}
              onChange={event => {
                const checked = event.target.checked;
                if (setCallHelperFinalPass(checked ? finalModel : undefined)) setFinalEnabled(checked);
                else setError('Wait for recording to start, then try again.');
              }} />
            Final transcript with Whisper {finalModel}
          </label>}
        </div>
        {!localCaptions ? <p>Choose a local Whisper or Parakeet live engine first.</p> :
          !isRecording ? <p>Start a recording, then enable Call Helper.</p> :
          model && !finalModel ? <p>Install a Whisper Large model to enable the final pass.</p> : null}
        {error && <p role="status" className="text-amber-800">{error}</p>}
        {model && (busy ? <p role="status" className="flex items-center gap-2">
          <Image src="/logo.svg" alt="" width={20} height={20} className="mootily-logo-spinner shrink-0" />
          Checking local references…
        </p> :
          !tip && <p role="status">Watching for something useful to add.</p>)}
        {model && tip && <div className="space-y-1 rounded bg-blue-50 p-3" aria-live="polite">
          <div className="text-xs font-medium text-blue-900">{tip.kind === 'brief' ? 'Local briefing' : 'Suggested question'} · {tip.topic}</div>
          <p>{tip.advice}</p>
          {tip.sources.map(source => <details className="text-xs" key={source.id}>
            <summary className="cursor-pointer break-words">Source: {source.name} · {source.heading?.startsWith('PDF page ') ? source.heading : `line ${source.line}`}</summary>
            <p className="mt-1 whitespace-pre-wrap break-words text-gray-700">{source.excerpt}</p>
          </details>)}
        </div>}
        {reviews.length > 0 && <details>
          <summary className="cursor-pointer text-xs">Local lookup history · {reviews.length} recent checks</summary>
          <ol className="mt-1 max-h-48 space-y-2 overflow-y-auto text-xs">
            {reviews.map((entry, i) => <li className="space-y-1 rounded border p-2" key={i}>
              <p><strong>Heard:</strong> {entry.heard}</p>
              <p><strong>Looked up:</strong> {entry.query || 'No keywords'} · {entry.matchCount ? `${entry.matchCount} passages` : 'No local match'}</p>
              <p>{entry.error ? 'Local model failed' : entry.result ? entry.result.advice : 'No new briefing shown'}</p>
              {entry.result?.sources.map(source => <p key={source.id}>Source: {source.name} · {source.heading?.startsWith('PDF page ') ? source.heading : `line ${source.line}`}</p>)}
            </li>)}
          </ol>
          <Button size="sm" variant="ghost" onClick={() => setReviews([])}>Clear history</Button>
        </details>}
      </div>
    </details>
  );
}
