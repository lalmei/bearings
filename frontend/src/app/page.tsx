'use client';

import { Suspense, useState, useEffect, useRef } from 'react';
import { Mic } from 'lucide-react';
import Link from 'next/link';
import { RecordingControls, type RecordingStartControl } from '@/components/RecordingControls';
import { Button } from '@/components/ui/button';
import { PermissionWarning } from '@/components/PermissionWarning';
import { useIsLinux } from '@/hooks/usePlatform';
import { AudioSourceDialog } from './_components/AudioSourceDialog';
import { BackgroundJobs } from './_components/BackgroundJobs';
import { CompletedSessionReview } from './_components/CompletedSessionReview';
import { SessionLibrary } from './_components/SessionLibrary';
import { MeetingPrompts } from './_components/MeetingPrompts';
import { PlanSessionForm } from './_components/PlanSessionForm';
import type { PlannedSession } from '@/lib/planned-sessions';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { usePermissionCheck } from '@/hooks/usePermissionCheck';
import { useRecordingState, RecordingStatus } from '@/contexts/RecordingStateContext';
import { useConfig } from '@/contexts/ConfigContext';
import { StatusOverlays } from '@/app/_components/StatusOverlays';
import { SettingsModals } from './_components/SettingsModal';
import { TranscriptPanel } from './_components/TranscriptPanel';
import { useModalState } from '@/hooks/useModalState';
import { useRecordingStateSync } from '@/hooks/useRecordingStateSync';
import { useRecordingStart } from '@/hooks/useRecordingStart';
import { useRecordingStop } from '@/hooks/useRecordingStop';
import { useTranscriptRecovery } from '@/hooks/useTranscriptRecovery';
import { TranscriptRecovery } from '@/components/TranscriptRecovery';
import { indexedDBService } from '@/services/indexedDBService';
import { toast } from 'sonner';
import { useRouter, useSearchParams } from 'next/navigation';

export default function Home() {
  return <Suspense><MeetingWorkspace /></Suspense>;
}

function MeetingWorkspace() {
  const [isRecording, setIsRecordingState] = useState(false);
  const [showRecoveryDialog, setShowRecoveryDialog] = useState(false);

  // Use contexts for state management
  const { transcriptModelConfig } = useConfig();
  const recordingState = useRecordingState();

  // Extract status from global state
  const { status, isStopping, isProcessing } = recordingState;

  // Hooks
  const { hasMicrophone, hasSystemAudio, isChecking, checkPermissions } = usePermissionCheck();
  const isLinux = useIsLinux();
  const { setIsMeetingActive, refetchMeetings, currentMeeting } = useSidebar();
  const { modals, messages, showModal, hideModal } = useModalState(transcriptModelConfig);
  const { isRecordingDisabled, setIsRecordingDisabled } = useRecordingStateSync(isRecording, setIsRecordingState, setIsMeetingActive);
  const { handleRecordingStart } = useRecordingStart(isRecording, setIsRecordingState, showModal);

  // Get handleRecordingStop function and setIsStopping (state comes from global context)
  const { handleRecordingStop, setIsStopping } = useRecordingStop(
    setIsRecordingState,
    setIsRecordingDisabled
  );

  // Recovery hook
  const {
    recoverableMeetings,
    isLoading: isLoadingRecovery,
    isRecovering,
    checkForRecoverableTranscripts,
    recoverMeeting,
    loadMeetingTranscripts,
    deleteRecoverableMeeting
  } = useTranscriptRecovery();

  const router = useRouter();
  const params = useSearchParams();
  const setup = params.get('setup') === '1';
  const planForm = params.get('setup') === 'plan';
  const library = params.get('view') === 'library';
  const librarySection = params.get('section');
  const showHome = !library && !setup && !planForm && params.get('view') !== 'live' && !recordingState.isRecording && !isStopping && !isProcessing
    && status !== RecordingStatus.SAVING && (params.get('view') === 'home' || status !== RecordingStatus.COMPLETED);
  const startControl = useRef<RecordingStartControl>(null);
  const [reviewedSession, setReviewedSession] = useState<string>();
  const completedSession = status === RecordingStatus.COMPLETED && currentMeeting?.id !== 'intro-call' ? currentMeeting : null;
  const showReview = Boolean(completedSession && completedSession.id !== reviewedSession && !library && !showHome && !setup && !planForm);

  const startDisabled = isRecordingDisabled || (!isChecking && !hasMicrophone);
  const startUnavailable = startDisabled || recordingState.isRecording || recordingState.isStartingRecording
    || Boolean(recordingState.pendingControl) || isStopping || isProcessing || status === RecordingStatus.SAVING;
  const beginListening = () => {
    if (recordingState.isRecording) router.replace('/?view=live');
    else startControl.current?.start();
  };
  const startPlanned = (plan: PlannedSession) => startControl.current?.start(plan);

  // Startup recovery check
  useEffect(() => {
    const performStartupChecks = async () => {
      try {
        // Skip recovery check if currently recording or processing stop
        // This prevents the recovery dialog from showing when:
        if (recordingState.isRecording ||
          status === RecordingStatus.STOPPING ||
          status === RecordingStatus.PROCESSING_TRANSCRIPTS ||
          status === RecordingStatus.SAVING) {
          console.log('Skipping recovery check - recording in progress or processing');
          return;
        }

        // 1. Clean up old meetings (7+ days)
        try {
          await indexedDBService.deleteOldMeetings(7);
        } catch (error) {
          console.warn('⚠️ Failed to clean up old meetings:', error);
        }

        // 2. Clean up saved meetings (24+ hours after save)
        try {
          await indexedDBService.deleteSavedMeetings(24);
        } catch (error) {
          console.warn('⚠️ Failed to clean up saved meetings:', error);
        }

        // 3. Always check for recoverable meetings on startup
        // Don't skip based on sessionStorage - we need to check every time
        await checkForRecoverableTranscripts();
      } catch (error) {
        console.error('Failed to perform startup checks:', error);
      }
    };

    performStartupChecks();
  }, [checkForRecoverableTranscripts, recordingState.isRecording, status]);

  // Watch for recoverable meetings changes and show dialog once per session
  useEffect(() => {
    // Only show dialog if we have meetings and haven't shown it yet this session
    if (recoverableMeetings.length > 0) {
      const shownThisSession = sessionStorage.getItem('recovery_dialog_shown');
      if (!shownThisSession) {
        setShowRecoveryDialog(true);
        sessionStorage.setItem('recovery_dialog_shown', 'true');
      }
    }
  }, [recoverableMeetings]);

  // Handle recovery with toast notifications and navigation
  const handleRecovery = async (meetingId: string) => {
    try {
      const result = await recoverMeeting(meetingId);

      if (result.success) {
        toast.success('Meeting recovered successfully!', {
          description: result.audioRecoveryStatus?.status === 'success'
            ? 'Transcripts and audio recovered'
            : 'Transcripts recovered (no audio available)',
          action: result.meetingId ? {
            label: 'View session',
            onClick: () => {
              router.push(`/meeting-details?id=${result.meetingId}`);
            }
          } : undefined,
          duration: 10000,
        });

        // Refresh sidebar to show the newly recovered meeting
        await refetchMeetings();

        // If no more recoverable meetings, clear session flag so dialog can show again
        if (recoverableMeetings.length === 0) {
          sessionStorage.removeItem('recovery_dialog_shown');
        }

        // Auto-navigate after a short delay
        if (result.meetingId) {
          setTimeout(() => {
            router.push(`/meeting-details?id=${result.meetingId}`);
          }, 2000);
        }
      }
    } catch (error) {
      toast.error('Failed to recover meeting', {
        description: error instanceof Error ? error.message : 'Unknown error occurred',
      });
      throw error;
    }
  };

  // Handle dialog close - clear session flag if no meetings left
  const handleDialogClose = () => {
    setShowRecoveryDialog(false);
    // If user closes dialog and there are no more meetings, clear the flag
    // This allows the dialog to show again next session if new meetings appear
    if (recoverableMeetings.length === 0) {
      sessionStorage.removeItem('recovery_dialog_shown');
    }
  };

  // Computed values using global status
  const isProcessingStop = status === RecordingStatus.PROCESSING_TRANSCRIPTS || isProcessing;

  return (
    <div className="bearings-workspace">
      {/* All Modals supported*/}
      <SettingsModals
        modals={modals}
        messages={messages}
        onClose={hideModal}
      />

      {/* Recovery Dialog */}
      <TranscriptRecovery
        isOpen={showRecoveryDialog}
        onClose={handleDialogClose}
        recoverableMeetings={recoverableMeetings}
        onRecover={handleRecovery}
        onDelete={deleteRecoverableMeeting}
        onLoadPreview={loadMeetingTranscripts}
      />
      <MeetingPrompts control={startControl} disabled={startUnavailable || showRecoveryDialog}
        agenda={library && librarySection === 'planned' && !params.get('plan')} />
      {showHome && (
        <div className="bearings-dashboard">
          <h1>Home</h1>
          <section aria-labelledby="bearings-start-title" className="bearings-start-card">
            <div className="bearings-start-top">
              <span>{recordingState.isStartingRecording ? 'Starting recording…' : 'Ready to listen'}</span>
              <AudioSourceDialog />
            </div>
            <div className="bearings-start-message">
              <span className="bearings-start-icon" aria-hidden="true"><Mic size={20} /></span>
              <div>
                <h2 id="bearings-start-title">Start a session</h2>
                <p>Follow the conversation live. Keep notes and catch up when you lose your place.</p>
              </div>
            </div>
            <Button type="button" className="bearings-start-button" disabled={startDisabled || recordingState.isStartingRecording}
              onClick={beginListening}>Start listening</Button>
            <Link href="/?view=live" className="bearings-helper-setup-link">Set up Call Helper</Link>
          </section>
          {!isChecking && !isLinux && <PermissionWarning hasMicrophone={hasMicrophone} hasSystemAudio={hasSystemAudio} onRecheck={checkPermissions} isRechecking={isChecking} />}
          <BackgroundJobs />
          <SessionLibrary full={false} recording={false} startDisabled={startDisabled} onStart={beginListening} />
        </div>
      )}
      {planForm && <PlanSessionForm />}
      {library && (
        <div className="bearings-dashboard bearings-dashboard-library">
          {recordingState.isRecording && <Button type="button" variant="outline" onClick={beginListening}>Back to live session</Button>}
          <SessionLibrary full recording={recordingState.isRecording} startDisabled={startUnavailable}
            section={librarySection === 'planned' ? 'planned' : librarySection === 'past' ? 'past' : 'all'}
            plannedId={params.get('plan')} onStart={beginListening} onStartPlanned={startPlanned} />
        </div>
      )}
      <div className="bearings-live-surface" hidden={showHome || library || planForm}>
        <TranscriptPanel
          isProcessingStop={isProcessingStop}
          isStopping={isStopping}
          setup={setup}
          onBackFromSetup={() => router.replace('/?view=live')}
          onStartNow={beginListening}
          startUnavailable={startUnavailable}
          showModal={showModal}
        />
      </div>
      {completedSession && <CompletedSessionReview key={completedSession.id} session={completedSession}
        open={showReview} onClose={() => setReviewedSession(completedSession.id)} />}
      <div className="bearings-recording-dock">
        <StatusOverlays
          isProcessing={status === RecordingStatus.PROCESSING_TRANSCRIPTS && !recordingState.isRecording}
          isSaving={status === RecordingStatus.SAVING}
        />
        <RecordingControls
          startControlRef={startControl}
          isRecording={recordingState.isRecording}
          onRecordingStop={(callApi = true) => handleRecordingStop(callApi)}
          showPill={!library && !planForm && (!setup || recordingState.isRecording)}
          onRecordingStart={async (plan, title) => {
            const started = await handleRecordingStart(plan, title);
            if (started && (setup || planForm || library)) router.replace('/?view=live');
            return started;
          }}
          onStopInitiated={() => setIsStopping(true)}
          onTranscriptionError={(message) => showModal('errorAlert', message)}
          isRecordingDisabled={startDisabled && !recordingState.isRecording}
          isParentProcessing={isProcessingStop || status === RecordingStatus.SAVING}
        />
      </div>
    </div>
  );
}
