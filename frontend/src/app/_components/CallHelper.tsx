'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import Image from 'next/image';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { useVocabulary, VocabularyEditor } from '@/components/Vocabulary';
import { useLiveVocabulary } from '@/hooks/useLiveVocabulary';
import { editVocabulary, linkVocabulary, suggestTerms } from '@/lib/vocabulary';
import { toast } from 'sonner';
import { Pin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CallCodexPicker, type CallCodexSelection } from './CallCodexPicker';
import { PersonalNotes } from '@/components/PersonalNotes';
import { changeNotes, isPersonal, readPersonalDraft, personalDraftKey, type NoteChange } from '@/lib/personal-notes';
import { LiveCallNotes } from '@/components/LiveCallNotes';
import { LiveCallReply } from '@/components/LiveCallReply';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { callTerms, callTurnKey, decodeCallResult, indexCallSources, mergeCallTurns, prepareCallTurn, suggestWithoutModel, type CallPassage, type CallHighlight, type CallSource } from '@/lib/call-helper';
import { SpeakerHistory, type Speakers } from '@/components/SpeakerIdentity';
import { ConversationCatchUp } from '@/components/ConversationCatchUp';
import { readConversation } from '@/lib/conversation';
import { withConversationAnswer, COMPACT_CALL_CHANNEL, saveLiveCallNotes, type CallNote, type CallReply, type CompactCallAction, type CompactCallSnapshot } from '@/lib/live-call';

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
  noteTarget, notePosition, vocabularyOpen, closeVocabulary, onSeek, onHighlight, view, setView, inlineReplyAnchor, materialsAnchor, notesAnchor, manualNotes, lines, onStar, people, activeSpeaker,
}: {
  noteTarget?: {at: number};
  notePosition: number;
  vocabularyOpen: boolean;
  closeVocabulary: () => void;
  onSeek: (time: number) => void;
  people?: Speakers;
  activeSpeaker?: string;
  onHighlight: (highlight: CallHighlight | null) => void;
  view: CallHelperView;
  setView: (view: CallHelperView) => void;
  inlineReplyAnchor?: HTMLDivElement | null;
  materialsAnchor: HTMLDivElement | null;
  notesAnchor: HTMLElement | null;
  manualNotes?: CallNote[];
  lines: NonNullable<CompactCallSnapshot['lines']>;
  onStar: (id: string) => void;
}) {
  const { transcripts: allTranscripts } = useTranscripts();
  const { isRecording, isPaused, isStopping, recordingId } = useRecordingState();
  const currentMeetingId = recordingId ? 'meeting-' + recordingId : null;
  const transcripts = useMemo(() => allTranscripts.filter(turn => turn.recording_id === recordingId), [allTranscripts, recordingId]);
  const { modelConfig } = useConfig();
  const configuredLiveModel = modelConfig.provider === 'builtin-ai' ? modelConfig.model : '';
  const recording = isRecording && !isStopping;
  const [files, setFiles] = useState<CallSource[]>([]);
  const [project, setProject] = useState<string>();
  const [codex, setCodex] = useState<CallCodexSelection | null>(null);
  const [folderId, setFolderId] = useState<string>();
  const projectId = codex ? 'codex:' + codex.project.id : project ? folderId : undefined;
  const suggestions = useMemo(() => suggestTerms(files), [files]);
  const vocabulary = useVocabulary(currentMeetingId ?? undefined, projectId, codex?.project.name ?? project, suggestions);
  useEffect(() => {
    if (!recording || !currentMeetingId) return;
    try { linkVocabulary(currentMeetingId, projectId); }
    catch { toast.error('Could not attach project vocabulary.'); }
  }, [recording, currentMeetingId, projectId]);
  useLiveVocabulary(recording ? recordingId : undefined, projectId, vocabulary);

  const [codexNotice, setCodexNotice] = useState('');
  const codexRequest = useRef<string | null>(null);
  const cancelCodex = useCallback(() => {
    const id = codexRequest.current;
    if (!id) return;
    codexRequest.current = null;
    inFlight.current = null;
    void invoke('call_codex_cancel', { requestId: id }).catch(() => {});
  }, []);
  useEffect(() => cancelCodex, [cancelCodex]);
  const [fileError, setFileError] = useState('');
  const [model, setModel] = useState<string | null>();
  const [modelRetry, setModelRetry] = useState(0);
  const [paused, setPaused] = useState(false);
  const conversation = useMemo(() => readConversation(transcripts), [transcripts]);
  const [suggestion, setActive] = useState<CallReply | null>(null);
  const active = useMemo(() => withConversationAnswer(suggestion, conversation.notes), [suggestion, conversation]);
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
      setCodex(null);
      setProject(undefined);
      scopedMeeting.current = null;
    } else {
      if (previousRecording.current && scopedMeeting.current === currentMeetingId) return;
      if (previousRecording.current && scopedMeeting.current && currentMeetingId) {
        setFiles([]);
        setCodex(null);
        setProject(undefined);
      }
      previousRecording.current = true;
      scopedMeeting.current = currentMeetingId;
    }
    epoch.current++;
    cancelCodex();
    setCodexNotice('');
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
    if (!recording) {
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
    return () => { cancelled = true; };
  }, [recording, modelRetry, configuredLiveModel]);

  useEffect(() => {
    if (!recording || !currentMeetingId) return;
    const stable = mergeCallTurns(transcripts).filter(turn => !turn.is_partial && turn.text.trim());
    for (const [position, turn] of stable.entries()) {
      const key = callTurnKey(turn);
      const previous = seen.current.get(key);
      const meaning = turn.text.trim();
      if (previous?.text === meaning) continue;
      seen.current.set(key, { text: meaning, id: turn.id });
      if (previous !== undefined) {
        if (inFlight.current?.key === key) cancelCodex();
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
  }, [transcripts, currentMeetingId, recording, paused, isPaused, index]);

  useEffect(() => {
    if (!recording || !currentMeetingId || paused || isPaused) return;
    const timer = window.setInterval(async () => {
      if (inFlight.current) return;
      const request = pending.current[0];
      if (!request) return;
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
      function publishLocalSuggestion() {
        const result = suggestWithoutModel(request.heard, request.sources);
        publish({ ...reply, status: result.kind === 'ask' ? 'incomplete' : 'answer', result });
      }
      if (!model && !codex) {
        publishLocalSuggestion();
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
        if (codex) {
          const id = crypto.randomUUID();
          codexRequest.current = id;
          const answer = await invoke<{ raw: string; sources: CallPassage[] }>('call_codex_answer', {
            requestId: id,
            question: {
              projectId: codex.project.id, chatId: codex.chat?.id ?? null,
              terms: [...new Set([...callTerms(request.heard), ...callTerms(request.context).slice(-8)])].slice(0, 32),
              utterance: request.heard, context: request.context, sources: request.sources,
            },
          });
          if (codexRequest.current !== id || !isCurrent()) return;
          const result = decodeCallResult(answer.raw, answer.sources);
          if (!result) throw new Error('Invalid Codex reply');
          setCodexNotice('');
          publish({ ...reply, provider: 'Codex', status: result.kind === 'ask' ? 'incomplete' : 'answer', result });
          return;
        }
        const raw = await invoke<string>('call_helper_suggest', {
          model, utterance: request.heard, context: request.context, sources: request.sources, manual: false,
        });
        if (!isCurrent()) return;
        const result = decodeCallResult(raw, request.sources);
        if (!result) {
          if (!/"kind"\s*:\s*"quiet"/.test(raw)) publishLocalSuggestion();
          return;
        }
        publish({ ...reply, status: result.kind === 'brief' ? 'answer' : 'incomplete', result });
      } catch {
        if (isCurrent() && inFlight.current === request) {
          if (codex) setCodexNotice('Codex couldn’t answer. Using the call context for this question.');
          publishLocalSuggestion();
        }
      } finally {
        if (inFlight.current === request) { inFlight.current = null; codexRequest.current = null; }
        setChecking(item => item === request ? null : item);
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [recording, currentMeetingId, paused, isPaused, model, codex]);

  useEffect(() => {
    if (!isPaused) return;
    cancelCodex();
    epoch.current++;
    pending.current = [];
    setChecking(null);
  }, [isPaused]);

  // Keep handwritten notes out of the helper prompt and generated notes.
  const [personalRevision, refreshPersonal] = useState(0);
  const personal = useMemo(() => {
    if (!currentMeetingId || !recording) return [];
    try { return readPersonalDraft(currentMeetingId); }
    catch { return []; }
  }, [currentMeetingId, recording, personalRevision]);
  const changePersonal = useCallback(async (change: NoteChange) => {
    const { recording, currentMeetingId } = runtime.current;
    if (!recording || !currentMeetingId) throw new Error('This session ended.');
    const updated = changeNotes(readPersonalDraft(currentMeetingId), change).filter(isPersonal);
    try { sessionStorage.setItem(personalDraftKey(currentMeetingId), JSON.stringify(updated)); }
    catch { throw new Error('Could not store this note. Check your available space.'); }
    refreshPersonal(i => i + 1);
  }, []);

  const notes = useMemo(() => [...conversation.notes, ...saved, ...(manualNotes ?? [])], [conversation, saved, manualNotes]);

  useEffect(() => {
    if (!recording || !currentMeetingId) return;
    saveLiveCallNotes(currentMeetingId, notes);
  }, [recording, currentMeetingId, notes]);

  const presentation: CallReply | null = active ?? (checking ? {
    provider: codex ? 'Codex' : undefined, status: 'checking', key: checking.key, highlight: checking.highlight, heard: checking.heard, at: checking.at,
  } : null);
  useEffect(() => { onHighlight(presentation?.highlight ?? null); }, [active, checking, onHighlight]);

  const act = useCallback((action: CompactCallAction) => {
    switch (action) {
      case 'sync':
        channel.current?.postMessage({ snapshot: snapshot.current });
        break;
      case 'pause':
        cancelCodex();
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
  const starRef = useRef(onStar);
  starRef.current = onStar;
  const actionRef = useRef(act);
  actionRef.current = act;

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const connection = new BroadcastChannel(COMPACT_CALL_CHANNEL);
    channel.current = connection;
    connection.onmessage = ({ data }) => {
      if (data?.noteChange && data.meeting && data.meeting === runtime.current.currentMeetingId) {
        const report = (error?: string) => {
          if (channel.current === connection) connection.postMessage({ noteAck: data.request, error });
        };
        void changePersonal(data.noteChange).then(() => report(), () => report('Could not save. Check the latest notes and retry.'));
        return;
      }
      if (data?.star && data.meeting && data.meeting === snapshot.current.meeting) {
        starRef.current(data.star);
        return;
      }
      if (data?.edit && data.meeting && data.meeting === snapshot.current.meeting && snapshot.current.vocabulary) {
        try {
          const error = editVocabulary(snapshot.current.vocabulary, data.edit);
          if (error) connection.postMessage({ vocabularyError: error });
        } catch { connection.postMessage({ vocabularyError: 'Could not save the term.' }); }
        return;
      }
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
      personal,
      lines: recording ? lines.slice(-30) : [],
      vocabulary: recording ? vocabulary : undefined,
      catchUp: recording ? conversation.catchUp : undefined,
    };
    channel.current?.postMessage({ snapshot: snapshot.current });
  }, [recording, currentMeetingId, active, checking, pinned, queue.length, paused, notes, conversation, vocabulary, lines, personal]);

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
      const id = projectFolder
        ? await invoke<string>('vocabulary_folder_id', { paths: selected.map(file => file.name) })
        : undefined;
      if (runtime.current.currentMeetingId === meeting) {
        setFolderId(id);
        epoch.current++;
        cancelCodex();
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
        <p role="status" className="bearings-helper-status">{paused ? 'Suggestions paused. Notes continue.' : transcripts.length ? 'Listening' : 'No suggestions yet'}</p>
      )}
      {codexNotice && <p role="status">{codexNotice}</p>}
      {model === null && !codex && <Button variant="ghost" size="sm" onClick={() => setModelRetry(value => value + 1)}>Check model again</Button>}
      <div className="flex flex-wrap gap-1">
        {active?.result && <>
          <Button variant="outline" size="sm" onClick={() => act('pin')} aria-pressed={pinned?.key === active.key}><Pin size={14} />{pinned?.key === active.key ? 'Pinned' : 'Pin'}</Button>
          <Button variant="outline" size="sm" onClick={() => act('save')}>{saved.some(note => note.key === active.key) ? 'Saved to notes' : 'Save to notes'}</Button>
        </>}
        {queue.length > 0 && <Button variant="outline" size="sm" onClick={() => act('next')}>Next answer ({queue.length})</Button>}
        {pinned && pinned.key !== active?.key && <Button variant="outline" size="sm" onClick={() => act('pinned')}>Show pinned reply</Button>}
      </div>
      {openPoint && <p className="border-t pt-2"><strong>Open question</strong><br />{openPoint.text}</p>}
    </div>
  );
  const materials = (
    <details className="bearings-materials">
      <summary>{codex ? codex.project.name + ' · ' : project ? project + ' · ' : ''}{files.length ? files.length + ' linked ' + (files.length === 1 ? 'material' : 'materials') : 'Linked materials'}</summary>
      <div className="bearings-materials-menu">
        <label className="block">Link material for this call
          <input className="mt-1 block max-w-full" type="file" multiple accept=".txt,.md,.tex,.csv,.tsv" onChange={event => void loadFiles(event)} />
        </label>
        <label className="mt-2 block">Link project folder
          <input className="mt-1 block max-w-full" type="file" ref={allowDirectorySelection} onChange={event => void loadFiles(event, true)} />
        </label>
        {files.length > 0 && <p className="mt-2">{files.map(file => file.name).join(', ')}{' '}
          <button className="underline" type="button" onClick={() => { epoch.current++; cancelCodex(); pending.current = []; setChecking(null); setActive(null); setPinned(null); setQueue([]); setFiles([]); setProject(undefined); }}>Remove links</button>
        </p>}
        <CallCodexPicker selection={codex} onSelect={value => {
          epoch.current++;
          cancelCodex();
          pending.current = [];
          setChecking(null);
          setCodexNotice('');
          setCodex(value);
        }} />
        {fileError && <p role="status" className="bearings-helper-error mt-2">{fileError}</p>}
      </div>
    </details>
  );
  return <>
    <div hidden={view !== 'notes'} className="space-y-4 p-4">
      {recording && currentMeetingId && <PersonalNotes key={currentMeetingId} notes={personal} position={notePosition}
        target={noteTarget} change={changePersonal} onSeek={onSeek} />}
      <h3 className="border-t pt-3 font-semibold">Call notes</h3>
      <LiveCallNotes notes={notes} onSeek={onSeek} />
    </div>
    {vocabularyOpen ? <div className="p-4">
    {materialsAnchor && createPortal(materials, materialsAnchor)}
    <VocabularyEditor key={currentMeetingId} value={vocabulary} close={closeVocabulary} />
    </div> :
    <section hidden={view === 'notes'} id="live-call-helper" aria-label="Call helper" className="w-full min-w-0 space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          <Image className="bearings-mark" src="/logo.svg" alt="" width={20} height={20} />Call helper
        </h2>
        <Button variant="outline" size="sm" disabled={!recording} onClick={() => act('pause')} aria-pressed={paused}>
          {paused ? 'Resume suggestions' : 'Pause suggestions'}
        </Button>
      </div>
      {recording && currentMeetingId && people && <SpeakerHistory key={currentMeetingId} scope={currentMeetingId}
        data={people} active={activeSpeaker ? people.confirmed[activeSpeaker] : undefined} />}
      {materialsAnchor && createPortal(materials, materialsAnchor)}
      {inlineReplyAnchor ? createPortal(replyPanel, inlineReplyAnchor) : replyPanel}
      {notesAnchor && view === 'recap' && createPortal(
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>Catch me up</h2>
            <Button variant="outline" size="sm" onClick={() => setView('reply')}>Back to conversation</Button>
          </div>
          <ConversationCatchUp key={currentMeetingId} current={conversation.catchUp} onSeek={onSeek} />
        </div>, notesAnchor,
      )}
    </section>}
  </>;
}
