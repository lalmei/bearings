'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import Image from 'next/image';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LiveCallNotes } from '@/components/LiveCallNotes';
import { LiveCallReply } from '@/components/LiveCallReply';
import { RecordingAudioInputs } from '@/components/RecordingAudioInputs';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { COMPACT_CALL_CHANNEL, type CompactCallAction, type CompactCallSnapshot } from '@/lib/live-call';

export default function CompactCallHelper() {
  const { isRecording, isPaused } = useRecordingState();
  const [state, setState] = useState<CompactCallSnapshot | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [recap, setRecap] = useState(false);
  const [error, setError] = useState('');
  const connection = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    const channel = new BroadcastChannel(COMPACT_CALL_CHANNEL);
    connection.current = channel;
    channel.onmessage = ({ data }) => {
      if (data?.snapshot) setState(data.snapshot);
    };
    channel.postMessage({ action: 'sync' });
    return () => { connection.current = null; channel.close(); };
  }, []);

  useEffect(() => {
    setExpanded(false);
    setRecap(false);
  }, [state?.meeting]);

  function act(action: CompactCallAction) {
    connection.current?.postMessage({ action, meeting: state?.meeting });
  }

  return (
    <main className="min-h-screen space-y-3 bg-gray-50 p-3 text-sm text-gray-900">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Image src="/logo.svg" alt="Bearings" width={20} height={20} />
          <span className="font-medium">{isPaused ? 'Recording paused' : isRecording ? '● Recording' : 'Recording off'}</span>
        </div>
        <Button variant="ghost" size="sm" aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>{collapsed ? 'Expand' : 'Collapse'}</Button>
      </header>
      <RecordingAudioInputs />
      {!collapsed && (
        <div className="space-y-2 border-t pt-2">
          {recap ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => setRecap(false)}>Back to call</Button>
              <LiveCallNotes notes={state?.notes ?? []} recap />
            </>
          ) : (
            <>
              {state?.active ? (
                <button type="button" onClick={() => setExpanded(value => !value)} aria-expanded={expanded} className="w-full rounded bg-violet-50 px-2 py-1.5 text-left text-indigo-900 hover:bg-violet-100">
                  <span className="block max-h-[4.5em] overflow-hidden">{state.active.heard}</span>
                  <span className="block text-xs font-semibold" aria-live="polite">{state.active.status === 'checking' ? 'Checking…' : state.active.result ? 'Reply ready' : 'Lookup update'}</span>
                </button>
              ) : <p className="text-gray-600">{state?.paused ? 'Suggestions paused' : isRecording ? 'Listening' : 'No active call'}</p>}
              <div hidden={!expanded || !state?.active}>
                {state?.active && <LiveCallReply reply={state.active} />}
              </div>
              <div className="flex flex-wrap gap-1">
                {expanded && state?.active?.result && <>
                  <Button variant="outline" size="sm" aria-pressed={state.pinned?.key === state.active.key} onClick={() => act('pin')}>{state.pinned?.key === state.active.key ? 'Pinned' : 'Pin'}</Button>
                  <Button variant="outline" size="sm" onClick={() => act('save')}>{state.notes.some(note => note.kind === 'Saved suggestion' && note.key === state.active?.key) ? 'Saved to notes' : 'Save to notes'}</Button>
                </>}
                {Boolean(state?.queued) && <Button variant="outline" size="sm" onClick={() => { act('next'); setExpanded(true); }}>Next answer ({state?.queued})</Button>}
                {state?.pinned && state.pinned.key !== state.active?.key && <Button variant="outline" size="sm" onClick={() => { act('pinned'); setExpanded(true); }}>Show pinned reply</Button>}
                {state?.meeting && <>
                  <Button variant="ghost" size="sm" aria-pressed={state.paused} onClick={() => act('pause')}>{state.paused ? 'Resume suggestions' : 'Pause suggestions'}</Button>
                  <Button variant="ghost" size="sm" onClick={() => setRecap(true)}>Catch me up</Button>
                </>}
              </div>
            </>
          )}
        </div>
      )}
      <Button variant="ghost" size="sm" onClick={() => invoke('call_helper_window', { compact: false }).catch(() => setError('Could not open the meeting window.'))}>Open meeting <ArrowUpRight size={14} /></Button>
      {error && <p role="status" className="text-red-800">{error}</p>}
    </main>
  );
}
