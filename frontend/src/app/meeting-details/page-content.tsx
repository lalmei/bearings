"use client";
import { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { changeNotes, isPersonal } from '@/lib/personal-notes';
import { PersonalNotes } from '@/components/PersonalNotes';
import { ObsidianExport } from '@/components/MeetingDetails/ObsidianExport';
import { motion } from 'framer-motion';
import { MeetingSummary, SummaryProcessResponse } from '@/types';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import type { TranscriptProvenance, TranscriptSegmentData } from '@/types';
import { TranscriptPlayback, useTranscriptPlayback } from '@/components/TranscriptPlayback';
import { LiveCallNotes } from '@/components/LiveCallNotes';
import { readLiveCallNotes, type CallNote } from '@/lib/live-call';
import { TranscriptPanel } from '@/components/MeetingDetails/TranscriptPanel';
import { SummaryPanel } from '@/components/MeetingDetails/SummaryPanel';
import { MeetingDetailsSplitView, type MeetingDetailsTab } from '@/components/MeetingDetails/MeetingDetailsSplitView';
import { ModelConfig } from '@/components/ModelSettingsModal';

// Custom hooks
import { useMeetingData } from '@/hooks/meeting-details/useMeetingData';
import { useSummaryGeneration } from '@/hooks/meeting-details/useSummaryGeneration';
import { useTemplates } from '@/hooks/meeting-details/useTemplates';
import { useCopyOperations } from '@/hooks/meeting-details/useCopyOperations';
import { useMeetingOperations } from '@/hooks/meeting-details/useMeetingOperations';
import { useConfig } from '@/contexts/ConfigContext';

const transcriptPassLabels: Record<TranscriptProvenance['pass'], string> = {
  live: 'Live transcription',
  final: 'Final transcription',
  manual: 'Retranscription',
  import: 'Imported audio',
};

export default function PageContent({
  meeting,
  summaryData,
  initialSummary,
  shouldAutoGenerate = false,
  onAutoGenerateComplete,
  onMeetingUpdated,
  onRefetchTranscripts,
  // Pagination props for efficient transcript loading
  segments,
  hasMore,
  isLoadingMore,
  totalCount,
  loadedCount,
  onLoadMore,
}: {
  meeting: any;
  summaryData: MeetingSummary | null;
  initialSummary: SummaryProcessResponse | null;
  shouldAutoGenerate?: boolean;
  onAutoGenerateComplete?: () => void;
  onMeetingUpdated?: () => Promise<void>;
  onRefetchTranscripts?: () => Promise<void>;
  // Pagination props
  segments?: TranscriptSegmentData[];
  hasMore?: boolean;
  isLoadingMore?: boolean;
  totalCount?: number;
  loadedCount?: number;
  onLoadMore?: () => void;
}) {
  console.log('📄 PAGE CONTENT: Initializing with data:', {
    meetingId: meeting.id,
    summaryDataKeys: summaryData ? Object.keys(summaryData) : null,
    transcriptsCount: meeting.transcripts?.length
  });

  // State
  const [customPrompt, setCustomPrompt] = useState<string>('');
  const isRecording = false;
  const [activeTab, setActiveTab] = useState<MeetingDetailsTab>('transcript');

  // Ref to store the modal open function from SummaryGeneratorButtonGroup
  const openModelSettingsRef = useRef<(() => void) | null>(null);
  const autoSwitchedSummaryMeetingIdsRef = useRef(new Set<string>());
  const manuallySelectedTabMeetingIdsRef = useRef(new Set<string>());
  const autoGenerationStartedMeetingIdRef = useRef<string | null>(null);

  // Sidebar context
  const { serverAddress } = useSidebar();

  // Get model config from ConfigContext
  const { modelConfig, setModelConfig, isModelConfigLoading } = useConfig();

  // Custom hooks
  const meetingData = useMeetingData({ meeting, summaryData, onMeetingUpdated });
  const templates = useTemplates(meeting.id);
  const provenance: TranscriptProvenance | null | undefined = meeting.transcript_provenance;

  // Callback to register the modal open function
  const handleRegisterModalOpen = (openFn: () => void) => {
    console.log('📝 Registering modal open function in PageContent');
    openModelSettingsRef.current = openFn;
  };

  // Callback to trigger modal open (called from error handler)
  const handleOpenModelSettings = () => {
    console.log('🔔 Opening model settings from PageContent');
    if (openModelSettingsRef.current) {
      openModelSettingsRef.current();
    } else {
      console.warn('⚠️ Modal open function not yet registered');
    }
  };

  // Save model config to backend database and sync via event
  const handleSaveModelConfig = async (config?: ModelConfig) => {
    if (!config) return;
    try {
      await invoke('api_save_model_config', {
        provider: config.provider,
        model: config.model,
        whisperModel: config.whisperModel,
        apiKey: config.apiKey ?? null,
        ollamaEndpoint: config.ollamaEndpoint ?? null,
      });

      // Emit event so ConfigContext and other listeners stay in sync
      const { emit } = await import('@tauri-apps/api/event');
      await emit('model-config-updated', config);

      toast.success('Model settings saved successfully');
    } catch (error) {
      console.error('Failed to save model config:', error);
      toast.error('Failed to save model settings');
    }
  };

  const summaryGeneration = useSummaryGeneration({
    initialSummary,
    meeting,
    transcripts: meetingData.transcripts,
    modelConfig: modelConfig,
    isModelConfigLoading,
    selectedTemplate: templates.selectedTemplate,
    onMeetingUpdated,
    updateMeetingTitle: meetingData.updateMeetingTitle,
    setAiSummary: meetingData.setAiSummary,
    onOpenModelSettings: handleOpenModelSettings,
  });

  const copyOperations = useCopyOperations({
    meeting,
    transcripts: meetingData.transcripts,
    meetingTitle: meetingData.meetingTitle,
    aiSummary: meetingData.aiSummary,
    blockNoteSummaryRef: meetingData.blockNoteSummaryRef,
  });

  const [liveNotes, setLiveNotes] = useState<CallNote[]>([]);
  const meetingId = meeting.id as string;
  const player = useTranscriptPlayback({meetingId: meeting.folder_path ? meetingId : undefined});
  const seek = player.clip.end ? player.seek : undefined;
  const [noteTarget, setNoteTarget] = useState<{ at: number }>();
  const notesPanel = useRef<HTMLDetailsElement>(null);
  const generated = useMemo(() => liveNotes.filter(note => !isPersonal(note)), [liveNotes]);
  const params = useSearchParams();
  const linkedMs = params.get('id') === meetingId ? params.get('ms') : null;
  const linkedAt = linkedMs && /^\d{1,8}$/.test(linkedMs) && Number(linkedMs) <= 86400000 ? Number(linkedMs) / 1000 : undefined;
  const cueKey = linkedAt === undefined ? undefined : JSON.stringify([meetingId, linkedAt, params.get('cue')]);
  const lastCue = useRef<string>();

  useEffect(() => {
    if (!cueKey) { lastCue.current = undefined; return; }
    manuallySelectedTabMeetingIdsRef.current.add(meetingId);
    setActiveTab('transcript');
  }, [cueKey, meetingId]);

  useEffect(() => {
    if (!cueKey || lastCue.current === cueKey || linkedAt === undefined || player.pending || player.clip.end <= 0) return;
    if (player.cue(linkedAt)) lastCue.current = cueKey;
  }, [cueKey, linkedAt, player.pending, player.clip.end, player.cue]);

  const [notesReady, setNotesReady] = useState<string>();
  const savingNotes = useRef(false);
  const stars = useMemo(() => {
    const keys = new Map<string,string>();
    for (const note of liveNotes) {
      if (note.kind !== 'Starred line') continue;
      const turn = segments?.find(t => t.id === note.key || (note.at !== undefined &&
        !t.untimed && (t.timestamp === note.at || (t.timestamp < note.at && t.endTime != null && note.at < t.endTime))));
      if (turn) keys.set(turn.id, note.key);
    }
    return keys;
  }, [segments, liveNotes]);
  const starIds = useMemo(() => new Set(stars.keys()), [stars]);
  async function toggleStar(id: string) {
    const turn = segments?.find(s => s.id === id);
    if (!turn || savingNotes.current || notesReady !== meetingId) return;
    const existing = stars.get(id);
    const updated: CallNote[] = existing ? liveNotes.filter(n => n.kind !== 'Starred line' || n.key !== existing)
      : [...liveNotes, {key: id, kind: 'Starred line', text: turn.text, at: turn.untimed ? undefined : turn.timestamp}];
    try { await storeNotes(updated); }
    catch { toast.error('Could not save this star.'); }
  }
  async function storeNotes(updated: CallNote[]) {
    if (savingNotes.current || notesReady !== meetingId) throw new Error('Wait for the previous save and try again.');
    try {
      savingNotes.current = true;
      await invoke('call_helper_save_notes', {meetingId, notes: updated});
      if (currentMeeting.current === meetingId) setLiveNotes(updated);
    } finally { savingNotes.current = false; }
  }
  const currentMeeting = useRef(meetingId);
  currentMeeting.current = meetingId;
  useEffect(() => {
    let current = true;
    setLiveNotes([]);
    setNotesReady(undefined);
    readLiveCallNotes(meetingId).then(notes => {
      if (current) {setLiveNotes(notes); setNotesReady(meetingId);}
    }).catch(() => { if (current) toast.error('Could not load session notes.'); });
    return () => { current = false; };
  }, [meetingId]);

  const meetingOperations = useMeetingOperations({
    meeting,
  });

  useEffect(() => {
    if (
      (meetingData.aiSummary || summaryGeneration.summaryStatus === 'completed')
      && !autoSwitchedSummaryMeetingIdsRef.current.has(meeting.id)
      && !manuallySelectedTabMeetingIdsRef.current.has(meeting.id)
    ) {
      autoSwitchedSummaryMeetingIdsRef.current.add(meeting.id);
      setActiveTab('summary');
    }
  }, [meeting.id, meetingData.aiSummary, summaryGeneration.summaryStatus]);

  // Auto-generate only after the model configuration has settled.
  useEffect(() => {
    if (
      !shouldAutoGenerate
      || summaryGeneration.summaryStatus !== 'idle'
      || isModelConfigLoading
      || templates.isLoading
      || meetingData.transcripts.length === 0
      || autoGenerationStartedMeetingIdRef.current === meeting.id
    ) {
      return;
    }

    autoGenerationStartedMeetingIdRef.current = meeting.id;
    console.log(`🤖 Auto-generating summary with ${modelConfig.provider}/${modelConfig.model}...`);
    onAutoGenerateComplete?.();
    void summaryGeneration.handleGenerateSummary('');
  }, [
    shouldAutoGenerate,
    meeting.id,
    meetingData.transcripts.length,
    isModelConfigLoading,
    templates.isLoading,
    modelConfig.provider,
    modelConfig.model,
    summaryGeneration.handleGenerateSummary,
    summaryGeneration.summaryStatus,
    onAutoGenerateComplete,
  ]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      className="flex flex-col h-screen min-w-0 bg-background text-foreground"
    >
      <header className="bearings-workspace-title bearings-saved-header">
        <h1>{meetingData.meetingTitle}</h1>
        {notesReady === meetingId && <ObsidianExport id={meetingId} title={meetingData.meetingTitle}
          createdAt={meeting.created_at} notes={liveNotes} summary={meetingData.aiSummary}
          getMarkdown={() => meetingData.blockNoteSummaryRef.current?.getMarkdown()} />}
        <Link href="/?view=library" className="bearings-chrome-button">Back to library</Link>
      </header>
      <div className="flex flex-1 min-w-0 overflow-hidden">
        <MeetingDetailsSplitView
          activeTab={activeTab}
          onTabChange={(tab) => {
            manuallySelectedTabMeetingIdsRef.current.add(meeting.id);
            setActiveTab(tab);
          }}
          transcript={
            <div className="flex h-full min-h-0 flex-col">
              <div className="shrink-0 border-b px-4 py-3">
                <h2 className="text-sm font-semibold">Transcript</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {provenance
                    ? <><strong className="font-semibold text-foreground">{provenance.provider} {provenance.model}</strong> · {transcriptPassLabels[provenance.pass]}</>
                    : meetingData.transcripts.length > 0 ? 'Transcription model unavailable for this session' : 'No transcript saved'}
                </p>
              </div>
              {notesReady === meetingId && <details ref={notesPanel} className="shrink-0 border-b px-4 py-2 text-sm">
                <summary className="cursor-pointer font-semibold">Notes ({liveNotes.length})</summary>
                <div className="mt-2 max-h-[36vh] space-y-4 overflow-auto">
                  <PersonalNotes notes={liveNotes} position={player.clip.position} target={noteTarget}
                    change={change => storeNotes(changeNotes(liveNotes, change))} onSeek={seek} />
                  {generated.length > 0 && <LiveCallNotes notes={generated} onSeek={seek} />}
                </div>
              </details>}
              <div className="min-h-0 flex-1">
                <TranscriptPanel
                  onNote={notesReady === meetingId ? at => {
                    if (notesPanel.current) notesPanel.current.open = true;
                    setNoteTarget({ at });
                  } : undefined}
                  onSeek={seek} stars={starIds} onStar={notesReady === meetingId ? toggleStar : undefined}
                  playbackTime={seek && (player.clip.playing || player.clip.position > 0 || linkedAt !== undefined) ? player.clip.position : linkedAt}
                  transcripts={meetingData.transcripts}
                  customPrompt={customPrompt}
                  onPromptChange={setCustomPrompt}
                  onCopyTranscript={copyOperations.handleCopyTranscript}
                  onOpenMeetingFolder={meetingOperations.handleOpenMeetingFolder}
                  isRecording={isRecording}
                  disableAutoScroll={true}
                  usePagination={true}
                  segments={segments}
                  hasMore={hasMore}
                  isLoadingMore={isLoadingMore}
                  totalCount={totalCount}
                  loadedCount={loadedCount}
                  onLoadMore={onLoadMore}
                  meetingId={meeting.id}
                  meetingFolderPath={meeting.folder_path}
                  onRefetchTranscripts={onRefetchTranscripts}
                />
              </div>
            </div>
          }
          summary={
            <SummaryPanel
              meeting={meeting}
              meetingTitle={meetingData.meetingTitle}
              summaryRef={meetingData.blockNoteSummaryRef}
              isSaving={meetingData.isSaving}
              isSummaryDirty={meetingData.isSummaryDirty}
              onSaveAll={meetingData.saveAllChanges}
              onCopySummary={copyOperations.handleCopySummary}
              aiSummary={meetingData.aiSummary}
              summaryStatus={summaryGeneration.summaryStatus}
              transcripts={meetingData.transcripts}
              modelConfig={modelConfig}
              setModelConfig={setModelConfig}
              onSaveModelConfig={handleSaveModelConfig}
              onGenerateSummary={summaryGeneration.handleGenerateSummary}
              onStopGeneration={summaryGeneration.handleStopGeneration}
              customPrompt={customPrompt}
              onSaveSummary={meetingData.handleSaveSummary}
              onSummaryChange={meetingData.handleSummaryChange}
              onDirtyChange={meetingData.setIsSummaryDirty}
              summaryError={summaryGeneration.summaryError}
              onRegenerateSummary={summaryGeneration.handleRegenerateSummary}
              getSummaryStatusMessage={summaryGeneration.getSummaryStatusMessage}
              availableTemplates={templates.availableTemplates}
              selectedTemplate={templates.selectedTemplate}
              templateSections={templates.templateSections}
              templateError={templates.templateError}
              templateDetailsError={templates.detailsError}
              isTemplateLoading={templates.isLoading}
              onTemplateSelect={templates.handleTemplateSelection}
              isModelConfigLoading={isModelConfigLoading}
              onOpenModelSettings={handleRegisterModalOpen}
            />
          }
        />
      </div>
      <TranscriptPlayback player={player} />
    </motion.div>
  );
}
