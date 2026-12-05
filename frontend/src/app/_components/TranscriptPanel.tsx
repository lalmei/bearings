import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { RecordingAudioInputs } from '@/components/RecordingAudioInputs';
import { PermissionWarning } from '@/components/PermissionWarning';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { FileText, GlobeIcon, Minimize2 } from 'lucide-react';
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
import { mergeCallTurns, type CallHighlight } from '@/lib/call-helper';
import { CallHelper } from './CallHelper';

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
  showModal: (name: ModalType, message?: string) => void;
}

export function TranscriptPanel({
  isProcessingStop,
  isStopping,
  setup,
  onBackFromSetup,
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
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!workspace) return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width <= 610));
    observer.observe(workspace);
    return () => observer.disconnect();
  }, [workspace]);
  const openReply = useCallback(() => setCallView('reply'), []);

  const segments = useMemo(() => {
    const visible = isRecording && recordingId
      ? mergeCallTurns(transcripts.filter(turn => turn.recording_id === recordingId))
      : transcripts;
    return visible.map(turn => ({
      id: turn.id,
      timestamp: turn.audio_start_time ?? 0,
      endTime: turn.audio_end_time,
      text: turn.text,
      confidence: turn.confidence,
      speakerLabel: turn.recording_id === recordingId && turn.sequence_id !== undefined && !turn.is_partial
        ? liveSpeakerLabels.get(turn.sequence_id) ?? turn.speaker_label
        : turn.speaker_label,
    }));
  }, [transcripts, isRecording, recordingId, liveSpeakerLabels]);

  const title = meetingTitle === '+ New Call' ? 'New Meeting' : meetingTitle;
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
          <h1>New Meeting</h1>
          <div className="bearings-workspace-actions">
            <button className="bearings-chrome-button" type="button" onClick={onBackFromSetup}>Back to call</button>
            {compactButton}
          </div>
        </div>
        <p>
          {isRecording ? 'A recording is already in progress.' : 'Select the microphone when you’re ready to record.'}
        </p>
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
        <div className="bearings-workspace-inputs"><RecordingAudioInputs /></div>
        {!isRecording && !isChecking && !isLinux && (
          <PermissionWarning hasMicrophone={hasMicrophone} hasSystemAudio={hasSystemAudio} onRecheck={checkPermissions} isRechecking={isChecking} />
        )}
        <nav className="bearings-workspace-tabs" aria-label="Meeting views">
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
              inlineReplyRef={narrow ? setInlineReplyAnchor : undefined}
              enableStreaming={isRecording}
              showConfidence={true}
              workspaceScrollRef={transcriptContainerRef}
              emptyState={<section className="bearings-empty-transcript" aria-label="No transcript yet">
                <div className="bearings-empty-icon" aria-hidden="true"><FileText size={15} /></div>
                <h2>No transcript yet</h2>
                <p>The words appear here once the recording has been transcribed.</p>
              </section>}
            />
          </div>
          <aside className="bearings-call-helper-column">
            <CallHelper onHighlight={setHighlight} view={callView} setView={setCallView}
              inlineReplyAnchor={narrow ? inlineReplyAnchor : null}
              materialsAnchor={materialsAnchor}
              notesAnchor={notesAnchor}
            />
          </aside>
        </div>
        <section className="bearings-workspace-pane" ref={setNotesAnchor} hidden={callView === 'reply'} />
      </div>
    </>
  );
}
