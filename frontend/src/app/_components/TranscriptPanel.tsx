import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { RecordingAudioInputs } from '@/components/RecordingAudioInputs';
import { PermissionWarning } from '@/components/PermissionWarning';
import Link from 'next/link';
import { PLAN_SESSION_HREF } from '@/lib/planned-sessions';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { CalendarPlus, FileText, GlobeIcon, Mic, Minimize2, Star } from 'lucide-react';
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callTurnKey, mergeCallTurns, type CallHighlight } from '@/lib/call-helper';
import { CallHelper } from './CallHelper';
import { AudioSourceDialog } from './AudioSourceDialog';
import { QuickShow } from './QuickShow';
import { WorkspaceEmptyState } from '@/components/WorkspaceEmptyState';
import type { CallNote } from '@/lib/live-call';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';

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
  const { isRecording, isPaused, recordingId } = useRecordingState();
  const { checkPermissions, isChecking, hasSystemAudio, hasMicrophone } = usePermissionCheck();
  const isLinux = useIsLinux();
  const [highlight, setHighlight] = useState<CallHighlight | null>(null);
  const [callView, setCallView] = useState<'reply' | 'notes' | 'recap'>('reply');
  const [inlineReplyAnchor, setInlineReplyAnchor] = useState<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [materialsAnchor, setMaterialsAnchor] = useState<HTMLDivElement | null>(null);
  const [notesAnchor, setNotesAnchor] = useState<HTMLElement | null>(null);
  const [readingPosition, setReadingPosition] = useState<{ recording: string | undefined; paused: boolean }>();
  const [starred, setStarred] = useState<{ recording: string | undefined; notes: CallNote[] }>();
  const scrollPaused = readingPosition?.recording === recordingId && readingPosition?.paused === true;
  const starredNotes = starred?.recording === recordingId ? starred?.notes : undefined;
  const [speakerNames, setSpeakerNames] = useState<{ recording: string | undefined; names: Record<string, string> }>();
  const [speakerToRename, setSpeakerToRename] = useState<string>();
  const [speakerDraft, setSpeakerDraft] = useState('');
  const renameTrigger = useRef<HTMLButtonElement | null>(null);
  const activeNames = speakerNames?.recording === recordingId ? speakerNames?.names : undefined;
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!workspace) return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width <= 610));
    observer.observe(workspace);
    return () => observer.disconnect();
  }, [workspace]);
  const openReply = useCallback(() => setCallView('reply'), []);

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
      speakerLabel: label && (activeNames?.[label] ?? label),
      speakerIdentity: label || undefined,
      starred: starredNotes?.some(note => note.key === callTurnKey(turn)),
    };
  }), [visibleTurns, liveSpeakerLabels, recordingId, starredNotes, activeNames]);

  function openSpeakerRename(label: string, trigger: HTMLButtonElement) {
    renameTrigger.current = trigger;
    setSpeakerToRename(label);
    setSpeakerDraft(activeNames?.[label] ?? label);
  }

  function renameSpeaker() {
    const name = speakerDraft.trim();
    if (!speakerToRename || !name) return;
    setSpeakerNames({ recording: recordingId, names: { ...activeNames, [speakerToRename]: name } });
    setSpeakerToRename(undefined);
  }

  const lastTurn = visibleTurns.filter(turn => !turn.is_partial && turn.text.trim()).at(-1);
  const lastKey = lastTurn && callTurnKey(lastTurn);
  const lastStarred = starredNotes?.some(note => note.key === lastKey) ?? false;

  function toggleStar() {
    if (!lastTurn || !lastKey) return;
    setStarred(previous => {
      const notes = previous?.recording === recordingId ? previous?.notes ?? [] : [];
      return { recording: recordingId, notes: notes.some(note => note.key === lastKey)
        ? notes.filter(note => note.key !== lastKey)
        : [...notes, { key: lastKey, kind: 'Starred line', text: lastTurn.text, at: lastTurn.audio_start_time }] };
    });
  }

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
          <button type="button" aria-pressed={callView === 'reply'} onClick={openReply}>Transcript</button>
          <button type="button" aria-pressed={callView === 'notes'} onClick={() => setCallView('notes')}>Notes</button>
          <button type="button" aria-pressed={callView === 'recap'} onClick={() => setCallView('recap')}>Catch me up</button>
          <div className="bearings-tab-tools">
            <ButtonGroup>
              {segments.length > 0 && <Button variant="ghost" size="sm" onClick={copyTranscript}><Copy />Copy</Button>}
              {transcriptModelConfig.provider === 'localWhisper' && (
                <Button variant="ghost" size="sm" onClick={() => showModal('languageSettings')}><GlobeIcon />Language</Button>
              )}
            </ButtonGroup>
          </div>
        </nav>
        <div className="bearings-transcript-grid" hidden={callView !== 'reply'}>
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
              enableStreaming={isRecording}
              disableAutoScroll={scrollPaused}
              showConfidence={true}
              workspaceScrollRef={transcriptContainerRef}
              emptyState={<WorkspaceEmptyState icon={FileText} title="No transcript yet"
                description={isPaused ? 'Resume recording to pick up the conversation.'
                  : isRecording ? 'Captions will appear when speech reaches the selected input.'
                  : 'Start listening to see the words as they’re spoken.'}
                actions={isPaused ? <RecordingPauseButton /> : undefined} />}
            />
            <div className="bearings-live-tools">
              {isRecording && <Button type="button" variant="outline" disabled={!lastTurn} aria-pressed={lastStarred} onClick={toggleStar}>
                <Star aria-hidden="true" />{lastStarred ? 'Unstar last line' : 'Star last line'}
              </Button>}
              <QuickShow />
              {isRecording && <Button type="button" variant="outline" aria-pressed={scrollPaused} onClick={toggleScroll}>
                {scrollPaused ? 'Resume scroll' : 'Pause scroll'}
              </Button>}
            </div>
          </div>
          <aside className="bearings-call-helper-column">
            <CallHelper onHighlight={setHighlight} view={callView} setView={setCallView}
              inlineReplyAnchor={narrow ? inlineReplyAnchor : null}
              materialsAnchor={materialsAnchor}
              notesAnchor={notesAnchor}
              starredNotes={starredNotes}
            />
          </aside>
        </div>
        <section className="bearings-workspace-pane" ref={setNotesAnchor} hidden={callView === 'reply'} />
        <Dialog open={Boolean(speakerToRename)} onOpenChange={open => { if (!open) setSpeakerToRename(undefined); }}>
          <DialogContent className="bearings-quick-show" onCloseAutoFocus={event => {
            if (renameTrigger.current?.isConnected) {
              event.preventDefault();
              renameTrigger.current.focus();
            }
          }}>
            <DialogTitle>Rename speaker</DialogTitle>
            <DialogDescription>Apply this name to the speaker’s captions in this live session.</DialogDescription>
            <form className="grid gap-4" onSubmit={event => { event.preventDefault(); renameSpeaker(); }}>
              <label className="grid gap-2">
                Speaker name
                <input className="rounded-md border bg-background p-2" value={speakerDraft} maxLength={36} required
                  onChange={event => setSpeakerDraft(event.target.value)} onFocus={event => event.target.select()} />
              </label>
              <DialogFooter><Button type="submit" disabled={!speakerDraft.trim()}>Save name</Button></DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}
