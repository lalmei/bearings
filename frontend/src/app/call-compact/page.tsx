'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import Image from 'next/image';
import { PersonalNotes } from '@/components/PersonalNotes';
import type { NoteChange } from '@/lib/personal-notes';
import { InterruptionMarker, LiveCallNotes } from '@/components/LiveCallNotes';
import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { VocabularyEditor } from '@/components/Vocabulary';
import { TranscriptPlayback, useTranscriptPlayback } from '@/components/TranscriptPlayback';
import { BookOpen, Rewind, ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConversationCatchUp } from '@/components/ConversationCatchUp';
import { LiveCallReply } from '@/components/LiveCallReply';
import { RecordingAudioInputs } from '@/components/RecordingAudioInputs';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { COMPACT_CALL_CHANNEL, formatCallTime, type CallReply, type CompactCallAction, type CompactCallSnapshot } from '@/lib/live-call';

const replyStatus: Record<CallReply['status'], string> = {
  checking: 'Checking…',
  answer: 'Reply ready',
  missing: 'Material needed',
  incomplete: 'Evidence incomplete',
  unavailable: 'Search unavailable',
};

export default function CompactCallHelper() {
  const { isRecording, isPaused, activeDuration, recordingId } = useRecordingState();
  const player = useTranscriptPlayback({recordingId: isRecording ? recordingId : undefined});
  const [vocabulary, setVocabulary] = useState(false);
  const [state, setState] = useState<CompactCallSnapshot | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState('Call Helper');
  const scroll = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ at: number }>();
  const [error, setError] = useState('');
  const connection = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    const channel = new BroadcastChannel(COMPACT_CALL_CHANNEL);
    connection.current = channel;
    channel.onmessage = ({ data }) => {
      if (data?.vocabularyError) setError(data.vocabularyError);
      if (data?.snapshot) setState(data.snapshot);
    };
    channel.postMessage({ action: 'sync' });
    return () => { connection.current = null; channel.close(); };
  }, []);

  useEffect(() => {
    setExpanded(false);
    setTarget(undefined);
    setTab('Call Helper');
    setVocabulary(false);
  }, [state?.meeting]);

  function changePersonal(noteChange: NoteChange) {
    const channel = connection.current;
    return new Promise<void>((resolve, reject) => {
      if (!channel || !state?.meeting) return reject(new Error('Session unavailable.'));
      const request = crypto.getRandomValues(new Uint32Array(4)).join('-');
      const finish = (error?: string) => {
        clearTimeout(timeout);
        channel.removeEventListener('message', receive);
        if (error) reject(new Error(error));
        else resolve();
      };
      const receive = ({data}: MessageEvent) => { if (data?.noteAck === request) finish(data.error); };
      const timeout = setTimeout(() => finish('Save unconfirmed. Check the main window.'), 4000);
      channel.addEventListener('message', receive);
      channel.postMessage({meeting: state.meeting, noteChange, request});
    });
  }

  function act(action: CompactCallAction) {
    connection.current?.postMessage({ action, meeting: state?.meeting });
  }

  const activeReply = state?.active;
  const recordingStatus = isPaused ? 'Recording paused' : isRecording ? 'Recording' : 'Recording off';

  return (
    <main aria-label="Bearings compact helper" className="flex h-dvh flex-col bg-muted text-sm text-foreground">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Image src="/logo.svg" alt="" width={20} height={20} className="dark:invert" />
          <div className={`flex items-center gap-1.5 font-semibold ${isRecording ? 'text-destructive' : 'text-muted-foreground'}`}>
            {isRecording && <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--bearings-record-dot)]" />}
            <span>{recordingStatus}</span>
            {isRecording && activeDuration !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span role="timer" aria-label="Elapsed recording time" className="tabular-nums">{formatCallTime(activeDuration)}</span>
              </>
            )}
          </div>
        </div>
        <Button variant="outline" size="sm" className="bg-card shadow-none" aria-controls="compact-call-body" aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>{collapsed ? 'Expand' : 'Collapse'}</Button>
      </header>
      <div className="shrink-0 border-b px-4 py-2">
        <RecordingAudioInputs />
      </div>
      <div id="compact-call-body" hidden={collapsed} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {isRecording && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={player.pending} onClick={() => void player.replay()}><Rewind />Replay 15s</Button>
          <Button size="sm" variant="outline" aria-pressed={vocabulary} onClick={() => setVocabulary(v => !v)}><BookOpen />Vocabulary</Button>
        </div>}
        {state?.meeting && !vocabulary && <nav aria-label="Compact session" className="flex flex-wrap gap-1">
          {['Call Helper', 'Transcript', 'Notes'].map(label =>
            <Button key={label} size="sm" variant="ghost" aria-pressed={tab === label}
              className="aria-pressed:bg-card aria-pressed:text-primary" onClick={() => setTab(label)}>{label}</Button>)}
        </nav>}
        <TranscriptPlayback player={player} onReturn={() => {
          setTab('Transcript');
          requestAnimationFrame(() => {
            if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
          });
        }} />
        {state?.meeting && <div hidden={tab !== 'Notes' || vocabulary}>
          <PersonalNotes key={state.meeting} notes={state.personal ?? []} position={player.clip.end ? player.clip.position : activeDuration ?? 0}
            target={target} change={changePersonal} onSeek={at => { setTab('Transcript'); player.seek(at); }} />
        </div>}
        {vocabulary ? <VocabularyEditor value={state?.vocabulary} close={() => setVocabulary(false)}
          send={edit => { setError(''); connection.current?.postMessage({meeting: state?.meeting, edit}); }} /> : tab === 'Transcript' ? (
          <div className="flex h-[45vh] flex-col rounded-lg bg-card">
            <VirtualizedTranscriptView segments={state?.lines ?? []} workspaceScrollRef={scroll}
              isRecording={isRecording} isPaused={isPaused} disableAutoScroll={!!player.clip.end}
              onSeek={player.seek} playbackTime={player.clip.end ? player.clip.position : undefined}
              onNote={at => { setTarget({ at }); setTab('Notes'); }}
              onStar={star => connection.current?.postMessage({meeting: state?.meeting, star})} />
            <InterruptionMarker notes={state?.notes} onSeek={player.seek} />
          </div>
        ) : tab === 'Notes' ? (
          <LiveCallNotes notes={state?.notes ?? []} onSeek={at => { setTab('Transcript'); player.seek(at); }} />
        ) : tab === 'Catch me up' ? (
          <>
            <Button size="sm" variant="outline" className="bg-card shadow-none" onClick={() => setTab('Call Helper')}>Back to conversation</Button>
            <ConversationCatchUp onSeek={player.seek} key={state?.meeting} current={state?.catchUp ?? {}} />
          </>
        ) : (
          <>
            {activeReply ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="ml-auto font-semibold text-primary" aria-live="polite">{replyStatus[activeReply.status]}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setExpanded(value => !value)}
                  aria-controls="compact-call-reply"
                  aria-expanded={expanded}
                  className="rounded bg-[var(--bearings-highlight-bg)] px-1.5 py-1 text-left text-[var(--bearings-highlight-fg)] hover:underline"
                >
                  {activeReply.heard}
                </button>
              </>
            ) : <p className="text-muted-foreground">{state?.paused ? 'Suggestions paused' : isRecording ? 'Listening' : 'No active call'}</p>}
            <div id="compact-call-reply" hidden={!expanded || !activeReply}>
              {activeReply && <LiveCallReply reply={activeReply} />}
            </div>
            <div className="flex flex-wrap gap-2">
              {state && expanded && activeReply?.result && <>
                <Button variant="outline" size="sm" className="bg-card shadow-none aria-pressed:bg-secondary aria-pressed:text-primary" aria-pressed={state.pinned?.key === activeReply.key} onClick={() => act('pin')}>{state.pinned?.key === activeReply.key ? 'Pinned' : 'Pin'}</Button>
                <Button variant="outline" size="sm" className="bg-card shadow-none" onClick={() => act('save')}>{state.notes.some(note => note.kind === 'Saved suggestion' && note.key === activeReply.key) ? 'Saved to notes' : 'Save to notes'}</Button>
              </>}
              {Boolean(state?.queued) && <Button variant="outline" size="sm" className="bg-card shadow-none" onClick={() => { act('next'); setExpanded(true); }}>Next answer ({state?.queued})</Button>}
              {state?.pinned && state.pinned.key !== activeReply?.key && <Button variant="outline" size="sm" className="bg-card shadow-none" onClick={() => { act('pinned'); setExpanded(true); }}>Show pinned reply</Button>}
              {state?.meeting && <>
                <Button variant="outline" size="sm" className="bg-card shadow-none aria-pressed:bg-secondary aria-pressed:text-primary" aria-pressed={state.paused} onClick={() => act('pause')}>{state.paused ? 'Resume suggestions' : 'Pause suggestions'}</Button>
                <Button variant="outline" size="sm" className="bg-card shadow-none" onClick={() => setTab('Catch me up')}>Catch me up</Button>
              </>}
            </div>
          </>
        )}
      </div>
      <footer className="shrink-0 border-t px-4 py-2.5">
        <Button variant="outline" size="sm" className="bg-card shadow-none" onClick={() => invoke('call_helper_window', { compact: false }).catch(() => setError('Could not open the meeting window.'))}>Open session <ArrowUpRight size={14} aria-hidden="true" /></Button>
        {error && <p role="status" className="mt-2 text-destructive">{error}</p>}
      </footer>
    </main>
  );
}
