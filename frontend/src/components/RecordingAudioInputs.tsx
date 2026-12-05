'use client';

import { Mic, Volume2 } from 'lucide-react';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import type { RecordingInputLevel } from '@/services/recordingService';

const labels = {
  receiving: 'Receiving',
  quiet: 'Quiet',
  unavailable: 'Unavailable',
  paused: 'Paused',
  off: 'Off',
} as const;

export function RecordingAudioInputs() {
  const { isRecording, isPaused, audioInputs } = useRecordingState();
  const inputStatus = (input: RecordingInputLevel | undefined) => {
    if (!isRecording) return 'off';
    if (isPaused) return 'paused';
    return input?.status ?? 'unavailable';
  };

  return (
    <div role="group" aria-label="Recording audio inputs" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs">
      {([
        { name: 'Microphone', Icon: Mic, input: audioInputs?.microphone },
        { name: 'System audio', Icon: Volume2, input: audioInputs?.system },
      ]).map(({ name, Icon, input }) => {
        const status = inputStatus(input);
        return (
          <div className="inline-flex items-center gap-2" key={name}>
            <Icon size={14} aria-hidden="true" />
            <span className="font-medium">{name}</span>
            <span aria-hidden="true" className="h-1.5 w-8 overflow-hidden rounded-full bg-[var(--bearings-level-track)]">
              <span className="block h-full rounded-full bg-[var(--bearings-level-fill)]" style={{ width: `${status === 'receiving' ? (input?.level ?? 0) * 100 : 0}%` }} />
            </span>
            <span className={status === 'unavailable' ? 'text-[var(--bearings-record-fg)]' : status === 'receiving' ? 'text-[var(--bearings-positive)]' : 'text-[var(--bearings-muted)]'}>
              {labels[status]}
            </span>
          </div>
        );
      })}
    </div>
  );
}
