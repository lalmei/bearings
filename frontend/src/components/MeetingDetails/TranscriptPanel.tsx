"use client";

import { Transcript, TranscriptSegmentData } from '@/types';
import { FileText } from 'lucide-react';
import { WorkspaceEmptyState } from '@/components/WorkspaceEmptyState';
import { Button } from '@/components/ui/button';
import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { TranscriptButtonGroup } from './TranscriptButtonGroup';
import { useSpeakerIdentity } from '@/components/SpeakerIdentity';
import { useMemo } from 'react';

interface TranscriptPanelProps {
  playbackTime?: number;
  onSeek?: (at: number) => void;
  onNote?: (at: number) => void;
  onStar?: (id: string) => void;
  stars?: Set<string>;
  transcripts: Transcript[];
  customPrompt: string;
  onPromptChange: (value: string) => void;
  onCopyTranscript: () => void;
  onOpenMeetingFolder: () => Promise<void>;
  isRecording: boolean;
  disableAutoScroll?: boolean;

  // Optional pagination props (when using virtualization)
  usePagination?: boolean;
  segments?: TranscriptSegmentData[];
  hasMore?: boolean;
  isLoadingMore?: boolean;
  totalCount?: number;
  loadedCount?: number;
  onLoadMore?: () => void;

  // Retranscription props
  meetingId?: string;
  meetingFolderPath?: string | null;
  onRefetchTranscripts?: () => Promise<void>;
}

export function TranscriptPanel({
  playbackTime, onSeek, onStar, onNote, stars,
  transcripts,
  customPrompt,
  onPromptChange,
  onCopyTranscript,
  onOpenMeetingFolder,
  isRecording,
  disableAutoScroll = false,
  usePagination = false,
  segments,
  hasMore,
  isLoadingMore,
  totalCount,
  loadedCount,
  onLoadMore,
  meetingId,
  meetingFolderPath,
  onRefetchTranscripts,
}: TranscriptPanelProps) {
  const speakers = useSpeakerIdentity(meetingId, false, onRefetchTranscripts);
  // Convert transcripts to segments if pagination is not used but we want virtualization
  const convertedSegments = useMemo(() => {
    if (usePagination && segments) {
      return segments.map(s => ({...s, starred: stars?.has(s.id)}));
    }
    // Convert transcripts to segments for virtualization
    return transcripts.map(t => ({
      id: t.id,
      starred: stars?.has(t.id),
      untimed: t.audio_start_time == null,
      timestamp: t.audio_start_time ?? 0,
      endTime: t.audio_end_time,
      text: t.text,
      speakerLabel: t.speaker_label,
      speakerIdentity: t.speaker_key,
      confidence: t.confidence,
    }));
  }, [transcripts, usePagination, segments, stars]);

  return (
    <div className="flex h-full min-w-0 w-full bg-background flex-col relative @container">
      {speakers.editor}
      {/* Title area */}
      <div className="p-4 border-b border-border">
        <TranscriptButtonGroup
          transcriptCount={usePagination ? (totalCount ?? convertedSegments.length) : (transcripts?.length || 0)}
          onCopyTranscript={onCopyTranscript}
          onOpenMeetingFolder={onOpenMeetingFolder}
          meetingId={meetingId}
          meetingFolderPath={meetingFolderPath}
          onRefetchTranscripts={onRefetchTranscripts}
          isRecording={isRecording}
        />
      </div>

      {/* Transcript content - use virtualized view for better performance */}
      <div className="flex-1 overflow-hidden pb-4">
        <VirtualizedTranscriptView
          segments={convertedSegments}
          playbackTime={playbackTime} onSeek={onSeek} onStar={onStar} onNote={onNote}
          onRenameSpeaker={meetingId ? speakers.open : undefined}
          isRecording={isRecording}
          isPaused={false}
          isProcessing={false}
          isStopping={false}
          emptyState={<WorkspaceEmptyState icon={FileText} title="No saved transcript"
            description={meetingFolderPath ? 'There’s no text saved for this session. Check the recording folder for audio.'
              : 'There’s no transcript saved for this session.'}
            actions={meetingFolderPath && <Button type="button" variant="outline" onClick={() => void onOpenMeetingFolder()}>Open recording folder</Button>} />}
          showConfidence={true}
          disableAutoScroll={disableAutoScroll}
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
          totalCount={totalCount}
          loadedCount={loadedCount}
          onLoadMore={onLoadMore}
        />
      </div>

      {/* Custom prompt input at bottom of transcript section */}
      {!isRecording && convertedSegments.length > 0 && (
        <div className="p-1 border-t border-border">
          <textarea
            placeholder="Add context for AI summary. For example people involved, meeting overview, objective etc..."
            className="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 bg-background shadow-sm min-h-[80px] resize-y"
            value={customPrompt}
            onChange={(e) => onPromptChange(e.target.value)}
          />
        </div>
      )}
    </div>
  );
}
