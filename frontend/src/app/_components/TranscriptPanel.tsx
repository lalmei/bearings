import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { RecordingAudioInputs } from '@/components/RecordingAudioInputs';
import { PermissionWarning } from '@/components/PermissionWarning';
import Link from 'next/link';
import { PLAN_SESSION_HREF } from '@/lib/planned-sessions';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { CalendarPlus, FileText, GlobeIcon, Mic, Minimize2, Rewind, BookOpen } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { RecordingPauseButton } from '@/components/RecordingControls';
import { Copy } from '@/components/ui/animated-icons';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { usePermissionCheck } from '@/hooks/usePermissionCheck';
import { ModalType } from '@/hooks/useModalState';
import { useIsLinux } from '@/hooks/usePlatform';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { callTurnKey, mergeCallTurns, type CallHighlight } from '@/lib/call-helper';
import { CallHelper } from './CallHelper';
import { AudioSourceDialog } from './AudioSourceDialog';
import { useTranscriptPlayback, TranscriptPlayback } from '@/components/TranscriptPlayback';
import { InterruptionMarker } from '@/components/LiveCallNotes';
import { QuickShow } from './QuickShow';
import { WorkspaceEmptyState } from '@/components/WorkspaceEmptyState';
import { trackInterruptions, type CallNote } from '@/lib/live-call';
import { speakerName, useSpeakerIdentity } from '@/components/SpeakerIdentity';

/**
 * TranscriptPanel Component
 *
 * Displays transcript content with controls for copying and language settings.
 * Uses TranscriptContext, ConfigContext, and RecordingStateContext internally.
 */

interface TranscriptPanelProps {
  // indicates stop-processing state for transcripts; derived from backend statuses.
  isProcessingStop: boolean;
  isStopping: boolean;
  setup: boolean;
  onBackFromSetup: () => void;
  onStartNow: () => void;
  startUnavailable: boolean;
  showModal: (name: ModalType, message?: string) => void;
}

export function TranscriptPanel({
  isProcessingStop,
  isStopping,
  setup,
  onBackFromSetup,
  onStartNow,
  startUnavailable,
  showModal
}: TranscriptPanelProps) {
  // Contexts
  const { transcripts, transcriptContainerRef, copyTranscript, liveSpeakerLabels, meetingTitle } = useTranscripts();
  const { transcriptModelConfig } = useConfig();
  const { isRecording, isPaused, recordingId, audioInputs, activeDuration } = useRecordingState();
  const { checkPermissions, isChecking, hasSystemAudio, hasMicrophone } = usePermissionCheck();
  const isLinux = useIsLinux();
  const [highlight, setHighlight] = useState<CallHighlight | null>(null);
  const [callView, setCallView] = useState<'reply' | 'notes' | 'recap'>('reply');
  const [noteTarget, setNoteTarget] = useState<{at: number}>();
  const [vocabulary, setVocabulary] = useState(false);
  const player = useTranscriptPlayback({recordingId: isRecording && !isStopping ? recordingId : undefined});
  useEffect(() => { setVocabulary(false); setNoteTarget(undefined); }, [recordingId]);
  const [inlineReplyAnchor, setInlineReplyAnchor] = useState<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [materialsAnchor, setMaterialsAnchor] = useState<HTMLDivElement | null>(null);
  const [notesAnchor, setNotesAnchor] = useState<HTMLElement | null>(null);
  const [readingPosition, setReadingPosition] = useState<{ recording: string | undefined; paused: boolean }>();
  const [annotations, setAnnotations] = useState<{ recording: string | undefined; notes: CallNote[] }>();
  const scrollPaused = readingPosition?.recording === recordingId && readingPosition?.paused === true;
  const manualNotes = annotations?.recording === recordingId ? annotations?.notes : undefined;
  useEffect(() => {
    if (!recordingId || !isRecording || isStopping || isPaused || !audioInputs || activeDuration == null) return;
    setAnnotations(previous => {
      const notes = previous?.recording === recordingId ? previous.notes : [];
      const next = trackInterruptions(notes, audioInputs, activeDuration);
      return notes === next ? previous : { recording: recordingId, notes: next };
    });
  }, [recordingId, isRecording, isStopping, isPaused, audioInputs, activeDuration]);

  const { data: people, open: openSpeakerRename, editor } = useSpeakerIdentity(
    recordingId ? 'meeting-' + recordingId : undefined, true,
  );
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!workspace) return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width <= 610));
    observer.observe(workspace);
    return () => observer.disconnect();
  }, [workspace]);
  const openReply = useCallback(() => { setCallView('reply'); setVocabulary(false); }, []);
  const seek = useCallback((at: number) => {
    openReply();
    player.seek(at);
  }, [openReply, player.seek]);

  const visibleTurns = useMemo(() => isRecording && recordingId
    ? mergeCallTurns(transcripts.filter(turn => turn.recording_id === recordingId))
    : transcripts, [transcripts, isRecording, recordingId]);
  const segments = useMemo(() => visibleTurns.map(turn => {
    const label = turn.recording_id === recordingId && turn.sequence_id !== undefined && !turn.is_partial
      ? liveSpeakerLabels.get(turn.sequence_id) ?? turn.speaker_label
      : turn.speaker_label;
    return {
      id: turn.id, timestamp: turn.audio_start_time ?? 0, endTime: turn.audio_end_time,
      text: turn.text, confidence: turn.confidence,
      speakerLabel: label && speakerName(people, label),
      speakerIdentity: label || undefined,
      partial: turn.is_partial, untimed: turn.audio_start_time == null,
      starred: manualNotes?.some(note => note.key === callTurnKey(turn)),
    };
  }), [visibleTurns, liveSpeakerLabels, recordingId, manualNotes, people]);

  const lastIndex = visibleTurns.findLastIndex(turn => !turn.is_partial && turn.text.trim());
  const toggleStar = useCallback((id: string) => {
    const turn = visibleTurns.find(item => item.id === id);
    if (!turn || turn.is_partial) return;
    const key = callTurnKey(turn);
    setAnnotations(previous => {
      const notes = previous?.recording === recordingId ? previous?.notes ?? [] : [];
      return { recording: recordingId, notes: notes.some(note => note.key === key)
        ? notes.filter(note => note.key !== key)
        : [...notes, { key, kind: 'Starred line', text: turn.text, at: turn.audio_start_time }] };
    });
  }, [visibleTurns, recordingId]);

  function toggleScroll() {
    setReadingPosition({ recording: recordingId, paused: !scrollPaused });
    if (scrollPaused) {
      const container = transcriptContainerRef.current;
      if (container) container.scrollTop = container.scrollHeight;
    }
  }

  const title = meetingTitle === '+ New Call' ? 'New Session' : meetingTitle;
  const compactButton = (
    <button className="bearings-chrome-button" type="button"
      onClick={() => void invoke('call_helper_window', { compact: true }).catch(() => toast.error('Could not open the compact helper.'))}>
      <Minimize2 size={15} aria-hidden="true" /> Compact
    </button>
  );
  return (
    <>
      {setup && <section className="bearings-setup-pane">
        <div className="bearings-workspace-title">
          <h1>New Session</h1>
          <div className="bearings-workspace-actions">
            {isRecording && <button className="bearings-chrome-button" type="button" onClick={onBackFromSetup}>Back to live session</button>}
            {compactButton}
          </div>
        </div>
        <div className="bearings-setup-actions bearings-workspace-actions">
          <Button type="button" onClick={onStartNow} disabled={startUnavailable}>
            <Mic aria-hidden="true" />Start Now
          </Button>
          <Button asChild variant="outline">
            <Link href={PLAN_SESSION_HREF}><CalendarPlus aria-hidden="true" />Plan for Later</Link>
          </Button>
        </div>
        {!isRecording && !isChecking && !isLinux && (
          <PermissionWarning hasMicrophone={hasMicrophone} hasSystemAudio={hasSystemAudio} onRecheck={checkPermissions} isRechecking={isChecking} />
        )}
      </section>}
      <div className="bearings-call-view" ref={setWorkspace} hidden={setup}>
        <header className="bearings-workspace-title">
          <div>
            <h1>{title}</h1>
            <div ref={setMaterialsAnchor} />
          </div>
          <div className="bearings-workspace-actions">
            {isRecording && <>
              <span className="bearings-record-label">{isPaused ? 'Recording paused' : 'Recording'}</span>
              <RecordingPauseButton />
            </>}
            {compactButton}
          </div>
        </header>
        <div className="bearings-workspace-inputs"><AudioSourceDialog compact /><RecordingAudioInputs /></div>
        {!isRecording && !isChecking && !isLinux && (
          <PermissionWarning hasMicrophone={hasMicrophone} hasSystemAudio={hasSystemAudio} onRecheck={checkPermissions} isRechecking={isChecking} />
        )}
        <nav className="bearings-workspace-tabs" aria-label="Session views">
          <button type="button" aria-pressed={callView === 'reply' && !vocabulary} onClick={openReply}>Transcript</button>
          <button type="button" aria-pressed={callView === 'notes'} onClick={() => { setVocabulary(false); setCallView('notes'); }}>Notes</button>
          <button type="button" aria-pressed={callView === 'recap'} onClick={() => { setVocabulary(false); setCallView('recap'); }}>Catch me up</button>
          <button type="button" aria-pressed={vocabulary} onClick={() => { setCallView('reply'); setVocabulary(v => !v); }}>
            <BookOpen size={15} className="mr-1 inline" />Vocabulary</button>
          <div className="bearings-tab-tools">
            <ButtonGroup>
              {segments.length > 0 && <Button variant="ghost" size="sm" onClick={copyTranscript}><Copy />Copy</Button>}
              {transcriptModelConfig.provider === 'localWhisper' && (
                <Button variant="ghost" size="sm" onClick={() => showModal('languageSettings')}><GlobeIcon />Language</Button>
              )}
            </ButtonGroup>
          </div>
        </nav>
        <div className="bearings-transcript-grid" data-vocabulary={vocabulary || callView === 'notes'} hidden={callView === 'recap'}>
          <div className="bearings-transcript-column">
            <VirtualizedTranscriptView
              segments={segments}
              isRecording={isRecording}
              isPaused={isPaused}
              isProcessing={isProcessingStop}
              isStopping={isStopping}
              highlight={highlight}
              onOpenHighlight={openReply}
              onRenameSpeaker={isRecording ? openSpeakerRename : undefined}
              inlineReplyRef={narrow ? setInlineReplyAnchor : undefined}
              playbackTime={player.clip.end ? player.clip.position : undefined}
              onSeek={isRecording && !isStopping ? seek : undefined}
              onNote={isRecording && !isStopping ? at => {
                setNoteTarget({ at }); setVocabulary(false); setCallView('notes');
              } : undefined}
              onStar={isRecording ? toggleStar : undefined}
              disableAutoScroll={scrollPaused || !!player.clip.end}
              showConfidence={true}
              workspaceScrollRef={transcriptContainerRef}
              emptyState={<WorkspaceEmptyState icon={FileText} title="No transcript yet"
                description={isPaused ? 'Resume recording to pick up the conversation.'
                  : isRecording ? 'Captions will appear when speech reaches the selected input.'
                  : 'Start listening to see the words as they’re spoken.'}
                actions={isPaused ? <RecordingPauseButton /> : undefined} />}
            />
            <InterruptionMarker notes={manualNotes} onSeek={seek} />
            <div className="bearings-live-tools">
              {isRecording && <Button type="button" variant="outline" disabled={isStopping || player.pending} onClick={() => void player.replay()}>
                <Rewind aria-hidden="true" />Replay 15s
              </Button>}
              <QuickShow />
              {isRecording && <Button type="button" variant="outline" aria-pressed={scrollPaused} onClick={toggleScroll}>
                {scrollPaused ? 'Resume scroll' : 'Pause scroll'}
              </Button>}
            </div>
          </div>
          <aside className="bearings-call-helper-column">
            <CallHelper vocabularyOpen={vocabulary} closeVocabulary={openReply} onSeek={seek} people={people} activeSpeaker={segments[lastIndex]?.speakerIdentity}
              onHighlight={setHighlight} view={callView} setView={setCallView}
              inlineReplyAnchor={narrow ? inlineReplyAnchor : null}
              materialsAnchor={materialsAnchor}
              notesAnchor={notesAnchor} noteTarget={noteTarget}
              notePosition={player.clip.end ? player.clip.position : activeDuration ?? 0}
              manualNotes={manualNotes} lines={segments} onStar={toggleStar}
            />
          </aside>
        </div>
        <section className="bearings-workspace-pane" ref={setNotesAnchor} hidden={callView !== 'recap'} />
        <TranscriptPlayback player={player} onReturn={() => {
          openReply();
          setReadingPosition(undefined);
          requestAnimationFrame(() => {
            const container = transcriptContainerRef.current;
            if (container) container.scrollTop = container.scrollHeight;
          });
        }} />
        {editor}
      </div>
    </>
  );
}
