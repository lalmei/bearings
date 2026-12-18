'use client';

import type { PlannedSession } from '@/lib/planned-sessions';
import { appDataDir } from '@tauri-apps/api/path';
import { AlertCircle, Mic, Pause, Play, Square, X } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { recordingService, type RecordingInputLevels } from '@/services/recordingService';
import { transcriptService } from '@/services/transcriptService';
import './recording-controls.css';

export interface RecordingStartControl {
  start: (plan?: PlannedSession, prompt?: MeetingStart) => void;
  stopIfCurrent: (id: string) => void;
}

interface MeetingStart {
  title?: string;
  onStarted?: (recordingId: string) => void;
}

interface RecordingControlsProps {
  startControlRef?: Ref<RecordingStartControl>;
  isRecording: boolean;
  onRecordingStop: (callApi: boolean) => void;
  onRecordingStart: (plan?: PlannedSession, title?: string) => void | Promise<boolean | void>;
  showPill?: boolean;
  onTranscriptionError?: (message: string) => void;
  onStopInitiated?: () => void;
  isRecordingDisabled: boolean;
  isParentProcessing: boolean;
}

function describeStartError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith('Your saved ') && message.includes('Choose a device in Recording Settings.')) {
    return { title: 'Update Audio Device Selection', message };
  }
  if (message.includes('system audio') || message.includes('speaker') || message.includes('output')) {
    return { title: 'System Audio Not Available', message: 'Check your system audio device and grant the app permission to capture system audio.' };
  }
  if (message.includes('microphone') || message.includes('mic') || message.includes('input')) {
    return { title: 'Microphone Not Available', message: 'Check that your microphone is connected, available, and accessible to Bearings in your system permissions.' };
  }
  if (message.includes('permission')) {
    return { title: 'Permission Required', message: 'Grant microphone and system audio capture permissions in your system settings, then restart Bearings.' };
  }
  return { title: 'Recording Failed', message: 'Unable to start recording. Check your audio device settings and try again.' };
}

const quietWave = Array<number>(48).fill(0);

function RecordingWave({ inputs, paused }: { inputs?: RecordingInputLevels; paused: boolean }) {
  const [history, setHistory] = useState(quietWave);
  useEffect(() => {
    if (!inputs || paused) return;
    const latest = Math.max(
      inputs.microphone.status === 'receiving' ? inputs.microphone.level : 0,
      inputs.system.status === 'receiving' ? inputs.system.level : 0,
    );
    setHistory(samples => [...samples.slice(1), latest]);
  }, [inputs, paused]);

  return (
    <div className="recording-wave" aria-hidden="true">
      {history.map((level, index) => <span key={index} style={{ height: 2 + 32 * level }} />)}
    </div>
  );
}

export function RecordingPauseButton() {
  const { isRecording, isPaused, isStopping, isProcessing, isSaving, pendingControl, runControlAction } = useRecordingState();
  if (!isRecording) return null;

  const action = isPaused ? 'resume' : 'pause';
  const Icon = isPaused ? Play : Pause;
  async function togglePause() {
    await runControlAction(action, async () => {
      try {
        if (isPaused) await recordingService.resumeRecording();
        else await recordingService.pauseRecording();
      } catch (error) {
        console.error('Recording pause/resume failed:', error);
        toast.error(`Could not ${action} recording. Try again.`);
      }
    });
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={togglePause}
      disabled={Boolean(pendingControl) || isStopping || isProcessing || isSaving}>
      <Icon aria-hidden="true" />
      {isPaused ? 'Resume recording' : 'Pause recording'}
    </Button>
  );
}

export function RecordingControls({
  isRecording, onRecordingStop, onRecordingStart, onTranscriptionError,
  onStopInitiated, isRecordingDisabled, isParentProcessing, startControlRef, showPill = true,
}: RecordingControlsProps) {
  const { isPaused, isStartingRecording, isStopping, isSaving, activeDuration, audioInputs, recordingId,
    pendingControl, runControlAction } = useRecordingState();
  const [deviceError, setDeviceError] = useState<ReturnType<typeof describeStartError> | null>(null);
  const callbacks = useRef({ onRecordingStop, onTranscriptionError });
  useEffect(() => { callbacks.current = { onRecordingStop, onTranscriptionError }; }, [onRecordingStop, onTranscriptionError]);

  useEffect(() => {
    let cancelled = false;
    const subscriptions = [
      transcriptService.onTranscriptError(message => {
        if (cancelled) return;
        callbacks.current.onRecordingStop(false);
        callbacks.current.onTranscriptionError?.(message);
      }),
      transcriptService.onTranscriptionError(error => {
        if (!cancelled && error.phase === 'active') callbacks.current.onRecordingStop(false);
      }),
    ];
    const listeners: (() => void)[] = [];
    for (const subscription of subscriptions) {
      void subscription.then(unlisten => {
        if (cancelled) unlisten();
        else listeners.push(unlisten);
      }).catch(error => console.error('Recording listener setup failed:', error));
    }
    return () => {
      cancelled = true;
      listeners.forEach(unlisten => unlisten());
    };
  }, []);

  async function start(plan?: PlannedSession, prompt?: MeetingStart) {
    setDeviceError(null);
    let release: (() => void) | undefined;
    let firstRecording: string | undefined;
    try {
      if (prompt?.onStarted) {
        release = await recordingService.onRecordingStarted(id => { firstRecording ??= id; });
      }
      const started = await onRecordingStart(plan, prompt?.title);
      if (started && firstRecording) prompt?.onStarted?.(firstRecording);
    } catch (error) {
      setDeviceError(describeStartError(error));
    } finally {
      release?.();
    }
  }

  async function stop(expected?: string) {
    try {
      const dataDir = await appDataDir();
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const outcome = await recordingService.stopRecording(`${dataDir}/recording-${timestamp}.wav`, expected);
      if (outcome !== 'stopped') return;
      onStopInitiated?.();
      onRecordingStop(true);
    } catch (error) {
      if (String(error).includes('No recording in progress')) return;
      console.error('Failed to stop recording:', error);
      onRecordingStop(false);
    }
  }

  const starting = pendingControl === 'start' || isStartingRecording;
  const stopping = pendingControl === 'stop' || isStopping;
  const busy = Boolean(pendingControl) || starting || stopping || isParentProcessing || isSaving;
  const disabled = busy || (!isRecording && isRecordingDisabled);
  const requestStart = (plan?: PlannedSession, prompt?: MeetingStart) => {
    if (!disabled && !isRecording) void runControlAction('start', () => start(plan, prompt));
  };
  useImperativeHandle(startControlRef, () => ({
    start: requestStart,
    stopIfCurrent: id => {
      if (id && isRecording && recordingId === id && !disabled) void runControlAction('stop', () => stop(id));
    },
  }));
  const label = isRecording ? 'Stop recording' : 'Start listening';
  const seconds = Math.floor(activeDuration ?? 0);
  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <div className="recording-dock" role="group" aria-label="Recording controls">
      {deviceError && (
        <Alert variant="destructive" className="recording-device-error">
          <AlertCircle aria-hidden="true" className="h-4 w-4" />
          <AlertTitle>{deviceError.title}</AlertTitle>
          <AlertDescription>{deviceError.message}</AlertDescription>
          <button type="button" onClick={() => setDeviceError(null)} className="absolute right-2 top-2 p-1" aria-label="Close alert">
            <X size={16} aria-hidden="true" />
          </button>
        </Alert>
      )}
      <div className="recording-pill" hidden={!showPill} data-phase={!isRecording ? 'idle' : isPaused ? 'paused' : 'recording'}>
        <button type="button" id="bearings-recording-start" className="recording-primary" aria-label={label} title={label}
          aria-disabled={disabled} aria-busy={starting || stopping}
          onClick={() => {
            if (isRecording && !disabled) void runControlAction('stop', stop);
            else requestStart();
          }}>
          <Mic data-capture-icon="idle" aria-hidden="true" size={17} />
          <Square data-capture-icon="stop" aria-hidden="true" size={17} />
        </button>
        <div className="recording-details" aria-hidden={!isRecording}>
          {isRecording && <RecordingWave key={recordingId} inputs={audioInputs} paused={isPaused} />}
          <span className="recording-elapsed" role="timer" aria-label="Elapsed recording time">{elapsed}</span>
        </div>
      </div>
      <span className="recording-control-status" role="status">
        {starting && 'Starting recording…'}
        {stopping && !isParentProcessing && 'Processing recording...'}
      </span>
    </div>
  );
}
