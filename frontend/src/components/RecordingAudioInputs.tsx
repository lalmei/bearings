'use client';

import { Mic, Volume2, TriangleAlert, RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { Button } from './ui/button';

const labels = { receiving: 'Receiving', quiet: 'Quiet', unavailable: 'Waiting', paused: 'Paused', off: 'Off' };
const roles = ['microphone', 'system'] as const;
const names = { microphone: 'Microphone', system: 'System audio' };

export function RecordingAudioInputs({ details = false }: { details?: boolean }) {
  const { isRecording, isPaused, audioInputs, recordingId, isStopping } = useRecordingState();
  const [pending, setPending] = useState('');
  const [failure, setFailure] = useState('');
  const active = isRecording && !isPaused && !isStopping;

  const failed = failure === 'microphone' ? audioInputs?.microphone : audioInputs?.system;
  useEffect(() => {
    if (!active || !failed?.interrupted) setFailure('');
  }, [active, recordingId, failed?.interrupted]);

  async function retry(role: typeof roles[number]) {
    if (!recordingId || pending) return;
    setPending(role);
    setFailure('');
    try { await invoke('retry_audio_input', { recordingId, microphone: role === 'microphone' }); }
    catch { setFailure(role); }
    finally { setPending(''); }
  }

  return <div role="group" aria-label="Recording audio inputs" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-2 text-xs">
    {roles.map(role => {
      const input = audioInputs?.[role];
      const status = !isRecording ? 'off' : isPaused ? 'paused' : input?.status ?? 'unavailable';
      const Icon = role === 'microphone' ? Mic : Volume2;
      return <div className={details ? 'w-full' : ''} key={role}>
        <div className="inline-flex items-center gap-2">
          <Icon size={14} aria-hidden="true" />
          <span className="font-medium">{names[role]}</span>
          <span aria-hidden="true" className="h-1.5 w-8 overflow-hidden rounded-full bg-[var(--bearings-level-track)]">
            <span className="block h-full rounded-full bg-[var(--bearings-level-fill)]" style={{ width: `${status === 'receiving' ? (input?.level ?? 0) * 100 : 0}%` }} />
          </span>
          <span className={input?.interrupted ? 'text-[var(--bearings-record-fg)]' : status === 'receiving' ? 'text-[var(--bearings-positive)]' : 'text-[var(--bearings-muted)]'}>
            {active && input?.interrupted ? input.recovering ? 'Reconnecting…' : 'Interrupted' : labels[status]}
          </span>
        </div>
        {details && input?.device && <p className="break-all pl-5 text-muted-foreground">{input.device}</p>}
      </div>;
    })}
    {active && roles.map(role => {
      const input = audioInputs?.[role];
      if (!input?.interrupted) return null;
      const other = role === 'system' ? 'microphone' : 'system';
      const alive = ['receiving', 'quiet'].includes(audioInputs?.[other]?.status ?? '');
      return <div role="status" key={role} className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
        <TriangleAlert size={16} aria-hidden />
        <div className="min-w-[130px] flex-1">
          <strong>{names[role]} {input.recovering || pending === role ? 'is reconnecting…' : 'interrupted'}</strong>
          {alive && <p>{names[other]} is still recording.</p>}
          {failure === role && <p>Check your audio device and try again.</p>}
        </div>
        <Button size="sm" variant="outline" className="text-foreground" disabled={!!pending || input.recovering} onClick={() => void retry(role)}>
          <RefreshCw size={14} /> Retry
        </Button>
      </div>;
    })}
    {details && <p className="text-muted-foreground">Quiet means the source is connected but has little or no sound.</p>}
  </div>;
}
