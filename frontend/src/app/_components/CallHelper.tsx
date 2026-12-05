'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import Image from 'next/image';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { Minimize2, Pin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LiveCallNotes } from '@/components/LiveCallNotes';
import { LiveCallReply } from '@/components/LiveCallReply';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { callTurnKey, decodeCallResult, FINAL_MODELS, indexCallSources, mergeCallTurns, prepareCallTurn, setCallHelperFinalPass, type CallHighlight, type CallSource } from '@/lib/call-helper';
import { collectCallNotes, COMPACT_CALL_CHANNEL, saveLiveCallNotes, type CallNote, type CallReply, type CompactCallAction, type CompactCallSnapshot } from '@/lib/live-call';
import type { RawModelInfo } from '@/hooks/useTranscriptionModels';

const MAX_FILES = 8;
const MAX_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 4 * MAX_BYTES;
const MATERIAL_FORMAT = /\.(txt|md|tex|csv|tsv)$/i;

function allowDirectorySelection(input: HTMLInputElement | null) {
  input?.setAttribute('webkitdirectory', '');
}

type Request = NonNullable<ReturnType<typeof prepareCallTurn>> & { key: string; at?: number };

type CallHelperView = 'reply' | 'notes' | 'recap';

export function CallHelper({
  onHighlight, view, setView, inlineReplyAnchor,
}: {
  onHighlight: (highlight: CallHighlight | null) => void;
  view: CallHelperView;
  setView: (view: CallHelperView) => void;
  inlineReplyAnchor?: HTMLDivElement | null;
}) {
  const { transcripts: allTranscripts } = useTranscripts();
  const { isRecording, isPaused, isStopping, recordingId } = useRecordingState();
  const currentMeetingId = recordingId ? 'meeting-' + recordingId : null;
  const transcripts = useMemo(() => allTranscripts.filter(turn => turn.recording_id === recordingId), [allTranscripts, recordingId]);
  const { transcriptModelConfig, modelConfig } = useConfig();
  const configuredLiveModel = modelConfig.provider === 'builtin-ai' ? modelConfig.model : '';
  const recording = isRecording && !isStopping;
  const localCaptions = ['localWhisper', 'parakeet'].includes(transcriptModelConfig.provider);
  const [files, setFiles] = useState<CallSource[]>([]);
  const [project, setProject] = useState<string>();
  const [fileError, setFileError] = useState('');
  const [model, setModel] = useState<string | null>();
  const [modelRetry, setModelRetry] = useState(0);
  const [finalModel, setFinalModel] = useState<string>();
  const [finalEnabled, setFinalEnabled] = useState(false);
  const [paused, setPaused] = useState(false);
  const [active, setActive] = useState<CallReply | null>(null);
  const visibleReply = useRef<CallReply | null>(null);
  visibleReply.current = active;
  const [pinned, setPinned] = useState<CallReply | null>(null);
  const [queue, setQueue] = useState<CallReply[]>([]);
  const [checking, setChecking] = useState<Request | null>(null);
  const [saved, setSaved] = useState<CallNote[]>([]);
  const index = useMemo(() => indexCallSources(files), [files]);
  const seen = useRef(new Map<string, { text: string; id: string }>());
  const pending = useRef<Request[]>([]);
  const inFlight = useRef<Request | null>(null);
  const epoch = useRef(0);
  const previousRecording = useRef(false);
  const scopedMeeting = useRef<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const runtime = useRef({ recording, paused, isPaused, currentMeetingId });
  runtime.current = { recording, paused, isPaused, currentMeetingId };
  const snapshot = useRef<CompactCallSnapshot>({ meeting: null, active: null, pinned: null, queued: 0, paused: false, notes: [] });

  useEffect(() => {
    if (!recording) {
      if (!previousRecording.current) return;
      previousRecording.current = false;
      setFiles([]);
      setProject(undefined);
      scopedMeeting.current = null;
    } else {
      if (previousRecording.current && scopedMeeting.current === currentMeetingId) return;
      if (previousRecording.current && scopedMeeting.current && currentMeetingId) {
        setFiles([]);
        setProject(undefined);
      }
      previousRecording.current = true;
      scopedMeeting.current = currentMeetingId;
    }
    epoch.current++;
    pending.current = [];
    seen.current.clear();
    setChecking(null);
    setActive(null);
    setPinned(null);
    setQueue([]);
    setPaused(false);
    setSaved([]);
    setView('reply');
  }, [recording, currentMeetingId, setView]);

  useEffect(() => {
    if (!recording || !localCaptions) {
      setModel(undefined);
      return;
    }
    let cancelled = false;
    setModel(undefined);
    const prepare = async () => {
      const available = configuredLiveModel || await invoke<string | null>('builtin_ai_get_available_summary_model');
      if (available) await invoke('call_helper_prepare', { model: available });
      if (!cancelled) setModel(available);
    };
    prepare().catch(() => { if (!cancelled) setModel(null); });
    invoke<RawModelInfo[]>('whisper_get_available_models').then(models => {
      if (!cancelled) setFinalModel(FINAL_MODELS.find(name => models.some(item => item.name === name && item.status === 'Available')));
    }).catch(() => { if (!cancelled) setFinalModel(undefined); });
    setFinalEnabled(false);
    return () => { cancelled = true; };
  }, [recording, localCaptions, modelRetry, configuredLiveModel]);

  useEffect(() => {
    if (!recording || !currentMeetingId || !localCaptions) return;
    const stable = mergeCallTurns(transcripts).filter(turn => !turn.is_partial && turn.text.trim());
    for (const [position, turn] of stable.entries()) {
      const key = callTurnKey(turn);
      const previous = seen.current.get(key);
      const meaning = turn.text.trim();
      if (previous?.text === meaning) continue;
      seen.current.set(key, { text: meaning, id: turn.id });
      if (previous !== undefined) {
        pending.current = pending.current.filter(request => request.key !== key);
        setQueue(items => items.filter(item => item.key !== key));
        setPinned(item => item?.key === key ? null : item);
        setActive(item => item?.key === key ? null : item);
        setChecking(item => item?.key === key ? null : item);
      }
      if (paused || isPaused) continue;
      const prepared = prepareCallTurn(index, turn, stable.slice(Math.max(0, position - 30), position));
      if (prepared) pending.current.push({ ...prepared, key, at: turn.audio_start_time });
    }
  }, [transcripts, currentMeetingId, recording, localCaptions, paused, isPaused, index]);

  useEffect(() => {
    if (!recording || !currentMeetingId || paused || isPaused) return;
    const timer = window.setInterval(async () => {
      if (inFlight.current) return;
      const request = pending.current[0];
      if (!request || (request.sources.length && model === undefined)) return;
      pending.current.shift();
      const reply = { key: request.key, highlight: request.highlight, heard: request.heard, at: request.at };
      function publish(result: CallReply) {
        if (visibleReply.current) {
          setQueue(items => [...items, result]);
        } else {
          visibleReply.current = result;
          setActive(result);
        }
      }
      if (!request.sources.length) {
        publish({ ...reply, status: files.length ? 'incomplete' : 'missing' });
        return;
      }
      if (!model) {
        publish({ ...reply, status: 'unavailable' });
        return;
      }
      const generation = epoch.current;
      const isCurrent = () => {
        const current = runtime.current;
        return generation === epoch.current && current.recording && !current.paused && !current.isPaused
          && current.currentMeetingId === currentMeetingId && request.highlight.turnId === seen.current.get(request.key)?.id;
      };
      inFlight.current = request;
      setChecking(request);
      try {
        const raw = await invoke<string>('call_helper_suggest', {
          model, utterance: request.heard, context: request.context, sources: request.sources, manual: false,
        });
        if (!isCurrent()) return;
        const result = decodeCallResult(raw, request.sources);
        if (!result) {
          if (!/"kind"\s*:\s*"quiet"/.test(raw)) publish({ ...reply, status: 'unavailable' });
          return;
        }
        publish({ ...reply, status: result.kind === 'brief' ? 'answer' : 'incomplete', result });
      } catch {
        if (isCurrent()) publish({ ...reply, status: 'unavailable' });
      } finally {
        inFlight.current = null;
        setChecking(item => item === request ? null : item);
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [recording, currentMeetingId, paused, isPaused, model, files.length]);

  useEffect(() => {
    if (!isPaused) return;
    epoch.current++;
    pending.current = [];
    setChecking(null);
  }, [isPaused]);

  const notes = useMemo(() => [...collectCallNotes(transcripts), ...saved], [transcripts, saved]);

  useEffect(() => {
    if (!recording || !currentMeetingId || !notes.length) return;
    saveLiveCallNotes(currentMeetingId, notes);
  }, [recording, currentMeetingId, notes]);

  const presentation: CallReply | null = active ?? (checking ? {
    status: 'checking', key: checking.key, highlight: checking.highlight, heard: checking.heard, at: checking.at,
  } : null);
  useEffect(() => { onHighlight(presentation?.highlight ?? null); }, [active, checking, onHighlight]);

  const act = useCallback((action: CompactCallAction) => {
    switch (action) {
      case 'sync':
        channel.current?.postMessage({ snapshot: snapshot.current });
        break;
      case 'pause':
        epoch.current++;
        pending.current = [];
        setChecking(null);
        setPaused(value => !value);
        break;
      case 'next':
        if (queue.length) {
          setActive(queue[0]);
          setQueue(items => items.slice(1));
        }
        break;
      case 'pin':
        if (active?.result) setPinned(item => item?.key === active.key ? null : active);
        break;
      case 'pinned':
        if (pinned) {
          if (active && active.key !== pinned.key) setQueue(items => [active, ...items.filter(item => item.key !== active.key)]);
          setActive(pinned);
        }
        break;
      case 'save': {
        const result = active?.result;
        if (active && result) setSaved(items => items.some(item => item.key === active.key) ? items : [
          ...items, { key: active.key, kind: 'Saved suggestion', text: result.advice, at: active.at, reply: active },
        ]);
        break;
      }
    }
  }, [active, pinned, queue]);
  const actionRef = useRef(act);
  actionRef.current = act;

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const connection = new BroadcastChannel(COMPACT_CALL_CHANNEL);
    channel.current = connection;
    connection.onmessage = ({ data }) => {
      if (data?.action === 'sync' || (data?.meeting && data.meeting === snapshot.current.meeting)) actionRef.current(data.action);
    };
    return () => {
      connection.postMessage({ snapshot: { meeting: null, active: null, pinned: null, queued: 0, paused: false, notes: [] } });
      channel.current = null;
      connection.close();
    };
  }, []);

  useEffect(() => {
    snapshot.current = {
      meeting: recording ? currentMeetingId : null,
      active: recording ? presentation : null,
      pinned: recording ? pinned : null,
      queued: recording ? queue.length : 0,
      paused: recording && paused,
      notes: recording ? notes.slice(-30) : [],
    };
    channel.current?.postMessage({ snapshot: snapshot.current });
  }, [recording, currentMeetingId, active, checking, pinned, queue.length, paused, notes]);

  const loadFiles = async (event: ChangeEvent<HTMLInputElement>, projectFolder = false) => {
    const all = Array.from(event.currentTarget.files ?? []);
    const chosen = projectFolder ? all.filter(file => MATERIAL_FORMAT.test(file.name)) : all;
    event.currentTarget.value = '';
    if (!all.length) return;
    if (!chosen.length) {
      setFileError('This folder has no supported text materials.');
      return;
    }
    const meeting = currentMeetingId;
    setFileError('');
    if (chosen.length > MAX_FILES || chosen.reduce((bytes, file) => bytes + file.size, 0) > MAX_TOTAL_BYTES
      || chosen.some(file => file.size > MAX_BYTES || !/\.(txt|md|csv|tsv|tex)$/i.test(file.name))) {
      setFileError('Choose up to eight text, Markdown, LaTeX, CSV, or TSV files, up to 1 MB each.');
      return;
    }
    try {
      const selected = await Promise.all(chosen.map(async file => ({ name: projectFolder ? file.webkitRelativePath || file.name : file.name, text: await file.text() })));
      if (runtime.current.currentMeetingId === meeting) {
        epoch.current++;
        pending.current = [];
        setChecking(null);
        setActive(null);
        setPinned(null);
        setQueue([]);
        setFiles(selected);
        setProject(projectFolder ? chosen[0].webkitRelativePath.split('/')[0] || undefined : undefined);
      }
    } catch {
      setFileError('Could not read one of the selected files.');
    }
  };

  const openPoint = [...notes].reverse().find(note => note.kind === 'Open question');
  const replyPanel = (
    <div id="live-call-reply" hidden={view !== 'reply'} className="space-y-2">
      {presentation ? <LiveCallReply reply={presentation} /> : (
        <p role="status" className="text-gray-600">{!localCaptions ? 'Choose local Whisper or Parakeet for live suggestions.' : paused ? 'Suggestions paused. Notes continue.' : model === null ? 'The Built-in AI model is unavailable.' : transcripts.length ? 'Listening' : 'No suggestions yet'}</p>
      )}
      {model === null && <Button variant="ghost" size="sm" onClick={() => setModelRetry(value => value + 1)}>Check model again</Button>}
      <div className="flex flex-wrap gap-1">
        {active?.result && <>
          <Button variant="outline" size="sm" onClick={() => act('pin')} aria-pressed={pinned?.key === active.key}><Pin size={14} />{pinned?.key === active.key ? 'Pinned' : 'Pin'}</Button>
          <Button variant="outline" size="sm" onClick={() => act('save')}>{saved.some(note => note.key === active.key) ? 'Saved to notes' : 'Save to notes'}</Button>
        </>}
        {queue.length > 0 && <Button variant="outline" size="sm" onClick={() => act('next')}>Next answer ({queue.length})</Button>}
        {pinned && pinned.key !== active?.key && <Button variant="outline" size="sm" onClick={() => act('pinned')}>Show pinned reply</Button>}
      </div>
      {openPoint && <p><strong>Still to cover</strong><br />{openPoint.text}</p>}
    </div>
  );
  return (
    <section id="live-call-helper" aria-label="Call helper" className="w-full min-w-0 space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><Image src="/logo.svg" alt="" width={20} height={20} />Call helper</h2>
        {recording && <div className="flex gap-1">
          <Button variant="outline" size="sm" onClick={() => act('pause')} aria-pressed={paused}>{paused ? 'Resume suggestions' : 'Pause suggestions'}</Button>
          <Button variant="ghost" size="sm" onClick={() => invoke('call_helper_window', { compact: true }).catch(() => setFileError('Could not open the compact helper.'))}><Minimize2 size={14} />Compact</Button>
        </div>}
      </div>
      <details className="rounded-md border p-2">
        <summary className="cursor-pointer font-medium">Linked materials{files.length ? ' · ' + files.length : ''}</summary>
        <label className="mt-2 block text-xs">Link material for this call
          <input className="mt-1 block max-w-full" type="file" multiple accept=".txt,.md,.tex,.csv,.tsv" onChange={event => void loadFiles(event)} />
        </label>
        <label className="mt-2 block text-xs">Link project folder
          <input className="mt-1 block max-w-full" ref={allowDirectorySelection} type="file" onChange={event => void loadFiles(event, true)} />
        </label>
        {project && <p className="mt-2 break-words text-xs font-medium">Active project · {project}</p>}
        {files.length > 0 && <p className="mt-2 break-words text-xs">{files.map(file => file.name).join(', ')}{' '}
          <button className="underline" type="button" onClick={() => { epoch.current++; pending.current = []; setChecking(null); setActive(null); setPinned(null); setQueue([]); setFiles([]); setProject(undefined); }}>Remove links</button>
        </p>}
      </details>
      {fileError && <p role="status" className="text-sm text-red-800">{fileError}</p>}
      {recording && (
        <>
          <div className="flex flex-wrap gap-1 border-b pb-1">
            <Button variant="ghost" size="sm" aria-pressed={view === 'reply'} onClick={() => setView('reply')}>Reply</Button>
            <Button variant="ghost" size="sm" aria-pressed={view === 'notes'} onClick={() => setView('notes')}>Notes</Button>
            <Button variant="ghost" size="sm" aria-pressed={view === 'recap'} onClick={() => setView('recap')}>Catch me up</Button>
          </div>
          {inlineReplyAnchor ? createPortal(replyPanel, inlineReplyAnchor) : replyPanel}
          {view !== 'reply' && <LiveCallNotes notes={notes} recap={view === 'recap'} />}
          {finalModel && <label className="flex items-center gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={finalEnabled} onChange={event => {
              const checked = event.target.checked;
              if (setCallHelperFinalPass(checked ? finalModel : undefined)) setFinalEnabled(checked);
              else setFileError('Wait for recording to start, then try again.');
            }} />
            Final transcript with Whisper {finalModel}
          </label>}
        </>
      )}
    </section>
  );
}
