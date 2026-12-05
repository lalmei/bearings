import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { RecordingAudioInputs } from '@/components/RecordingAudioInputs';
import { PermissionWarning } from '@/components/PermissionWarning';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { GlobeIcon } from 'lucide-react';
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
  showModal: (name: ModalType, message?: string) => void;
}

export function TranscriptPanel({
  isProcessingStop,
  isStopping,
  showModal
}: TranscriptPanelProps) {
  // Contexts
  const { transcripts, transcriptContainerRef, copyTranscript } = useTranscripts();
  const { transcriptModelConfig } = useConfig();
  const { isRecording, isPaused, recordingId } = useRecordingState();
  const { checkPermissions, isChecking, hasSystemAudio, hasMicrophone } = usePermissionCheck();
  const isLinux = useIsLinux();
  const [highlight, setHighlight] = useState<CallHighlight | null>(null);
  const [callView, setCallView] = useState<'reply' | 'notes' | 'recap'>('reply');
  const [inlineReplyAnchor, setInlineReplyAnchor] = useState<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const layout = window.matchMedia('(max-width: 1023px)');
    const update = () => setNarrow(layout.matches);
    update();
    layout.addEventListener('change', update);
    return () => layout.removeEventListener('change', update);
  }, []);
  const openReply = useCallback(() => setCallView('reply'), []);

  // Convert transcripts to segments for virtualized view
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
    }));
  }, [transcripts, isRecording, recordingId]);

  return (
    <div ref={transcriptContainerRef} className="w-full border-r border-gray-200 bg-white flex flex-col overflow-y-auto">
      {/* Title area - Sticky header */}
      <div className="sticky top-0 z-10 bg-white p-4 border-gray-200">
        <div className="flex flex-col space-y-3">
          <div className="flex  flex-col space-y-2">
            <div className="flex justify-center  items-center space-x-2">
              <ButtonGroup>
                {transcripts?.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={copyTranscript}
                    title="Copy Transcript"
                  >
                    <Copy />
                    <span className='hidden md:inline'>
                      Copy
                    </span>
                  </Button>
                )}
                {transcriptModelConfig.provider === "localWhisper" &&
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => showModal('languageSettings')}
                    title="Language"
                  >
                    <GlobeIcon />
                    <span className='hidden md:inline'>
                      Language
                    </span>
                  </Button>
                }
              </ButtonGroup>
            </div>
          </div>
        </div>
        {isRecording && <div className="mt-3"><RecordingAudioInputs /></div>}
      </div>

      {/* Permission Warning - Not needed on Linux */}
      {!isRecording && !isChecking && !isLinux && (
        <div className="flex justify-center px-4 pt-4">
          <PermissionWarning
            hasMicrophone={hasMicrophone}
            hasSystemAudio={hasSystemAudio}
            onRecheck={checkPermissions}
            isRechecking={isChecking}
          />
        </div>
      )}

      {/* Transcript content */}
      <div className="grid items-start pb-20 lg:grid-cols-[minmax(0,3fr)_minmax(280px,2fr)]">
        <div className="order-2 flex justify-center lg:order-1">
          <div className="w-full max-w-[750px] px-3">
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
            />
          </div>
        </div>
        <div className="order-1 min-w-0 border-b bg-violet-50/30 lg:sticky lg:top-24 lg:order-2 lg:border-b-0 lg:border-l">
          <CallHelper onHighlight={setHighlight} view={callView} setView={setCallView} inlineReplyAnchor={narrow ? inlineReplyAnchor : null} />
        </div>
      </div>
    </div>
  );
}
