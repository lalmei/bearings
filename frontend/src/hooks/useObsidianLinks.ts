import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { formatCallTime } from '@/lib/live-call';

export function useObsidianLinks() {
  const router = useRouter();
  const state = useRecordingState();
  const busy = useRef(false);
  busy.current = state.isRecording || state.isStartingRecording || state.isStopping ||
    state.isProcessing || state.isSaving || !!state.pendingControl;

  useEffect(() => {
    let active = true;
    async function open(id: string, ms: number) {
      try {
        const status = await invoke<{is_recording: boolean}>('get_recording_state');
        if (!active) return;
        if (status.is_recording || busy.current) {
          toast.info('Finish the current recording before opening a saved session.');
          return;
        }
        await invoke('api_get_meeting_metadata', { meetingId: id });
        if (!busy.current && active) {
          router.push('/meeting-details?' + new URLSearchParams({ id, ms: String(ms), cue: String(Date.now()) }).toString());
        }
      } catch { toast.error('This session is unavailable.'); }
    }

    async function consume() {
      if (!active) return;
      const link = await invoke<[string, number] | null>('take_obsidian_link').catch(() => null);
      if (!link || !active) return;
      const [id, ms] = link;
      // Even a valid external URL should never start audio or navigate without consent.
      toast('Open the linked session at ' + formatCallTime(ms / 1000) + '?', {
        id: 'obsidian-session-link', duration: 15000,
        action: { label: 'Open', onClick: () => void open(id, ms) },
      });
    }
    const subscription = listen('obsidian-session-link', consume);
    void subscription.then(consume).catch(() => {});
    return () => {
      active = false;
      void subscription.then(remove => remove()).catch(() => {});
    };
  }, [router]);
}
