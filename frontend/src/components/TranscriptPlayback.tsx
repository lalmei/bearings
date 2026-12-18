'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Pause, Play, Radio, RotateCcw, RotateCw } from 'lucide-react';
import { formatCallTime } from '@/lib/live-call';
import { Button } from './ui/button';

const labels = { mixed: 'Mixed recording', microphone: 'Microphone', system: 'System audio' };
type AudioTrack = keyof typeof labels;
type Clip = { start: number; end: number; position: number; playing: boolean };
const empty: Clip = { start: 0, end: 0, position: 0, playing: false };

export function useTranscriptPlayback({ meetingId, recordingId }: { meetingId?: string; recordingId?: string }) {
  const [levels, setLevels] = useState<number[]>([]);
  const [clip, setClip] = useState(empty);
  const [error, setError] = useState('');
  const [speed, setSpeed] = useState(1);
  const [pending, setPending] = useState(false);
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [selection, setSelection] = useState<{ meeting: string; track: AudioTrack }>();
  const track = selection && selection.meeting === meetingId ? selection.track : 'mixed';
  const resume = useRef<{ meeting: string; position: number; playing: boolean }>();
  const owner = useRef('');
  const media = useRef<HTMLAudioElement | null>(null);
  const rate = useRef(1);

  const stop = useCallback(() => {
    const token = owner.current;
    owner.current = '';
    if (token && recordingId) void invoke('stop_live_replay', { recordingId, owner: token }).catch(() => {});
    const audio = media.current;
    if (audio) {
      media.current = null;
      audio.pause();
      if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
      audio.removeAttribute('src');
      audio.load();
    }
  }, [recordingId]);

  const load = useCallback((url: string, start: number, autoplay: boolean, position = 0) => {
    const audio = new Audio();
    media.current = audio;
    const fail = () => {
      if (media.current !== audio) return;
      setPending(false);
      setClip(empty);
      setError('Playback unavailable. Check the audio file and output device.');
    };
    audio.onerror = fail;
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      if (media.current !== audio) return;
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) return fail();
      audio.playbackRate = rate.current;
      if (position > 0) audio.currentTime = Math.min(position, audio.duration);
      setClip({ start, position: start + audio.currentTime, end: start + audio.duration, playing: false });
      setPending(false);
      if (autoplay) void audio.play().catch(fail);
    };
    const sync = () => {
      if (media.current === audio) setClip(c => ({ ...c, position: start + audio.currentTime, playing: !audio.paused }));
    };
    audio.ontimeupdate = audio.onplay = audio.onpause = audio.onended = sync;
    audio.src = url;
  }, []);

  useEffect(() => {
    let current = true;
    setTracks([]);
    setSelection(undefined);
    if (meetingId) {
      invoke<AudioTrack[]>('meeting_audio_tracks', { meetingId }).then(available => {
        if (!current || !available?.length) return;
        setTracks(available);
        if (!available.includes('mixed')) setSelection({ meeting: meetingId, track: available[0] });
      }).catch(() => {}); // Older recordings can still use the mixed recording.
    }
    return () => { current = false; };
  }, [meetingId]);

  useEffect(() => {
    let current = true;
    setClip(empty);
    setLevels([]);
    setError('');
    setPending(false);
    if (meetingId) {
      setPending(true);
      const previous = resume.current?.meeting === meetingId ? resume.current : undefined;
      resume.current = undefined;
      invoke<string>('meeting_audio_path', { meetingId, track }).then(path => {
        if (current) load(convertFileSrc(path), 0, !!previous?.playing, previous?.position);
      }).catch(() => {
        if (current) { setPending(false); setError('Saved recording unavailable.'); }
      });
    }
    const events = recordingId ? listen<[string, number, boolean]>('live-replay-position', ({ payload: [token, position, ended] }) => {
      if (current && owner.current === token) {
        setClip(c => ({ ...c, position, playing: !ended }));
        if (ended) owner.current = '';
      }
    }) : null;
    return () => {
      current = false;
      stop();
      void events?.then(remove => remove()).catch(() => {});
    };
  }, [recordingId, meetingId, track, load, stop]);

  useEffect(() => {
    if (!meetingId || !clip.end) return;
    let current = true;
    void invoke<number[]>('meeting_waveform', { meetingId, track, duration: clip.end }).then(values => {
      if (current) setLevels(values);
    }).catch(() => {}); // A decoder failure should leave the scrubber usable.
    return () => { current = false; };
  }, [meetingId, track, clip.end]);

  const replay = useCallback(async (at?: number, bounds?: [number, number]) => {
    if (!recordingId) return;
    stop();
    const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
    owner.current = token;
    setError('');
    setPending(true);
    try {
      const bytes = await invoke<ArrayBuffer>('live_replay', {
        recordingId, owner: token, at: at ?? null, speed: rate.current, bounds: bounds ?? null,
      });
      if (owner.current !== token) {
        void invoke('stop_live_replay', { recordingId, owner: token }).catch(() => {});
        return;
      }
      const header = new DataView(bytes);
      const start = header.getFloat64(0, true);
      // Two little-endian timestamps, up to 128 RMS levels, then optional PCM WAV.
      const end = header.getFloat64(8, true);
      setLevels(Array.from(new Uint8Array(bytes.slice(16,144))));
      if (end > 0) {
        setClip({ start, end, position: at ?? start, playing: true });
        setPending(false);
      } else {
        load(URL.createObjectURL(new Blob([bytes.slice(144)], {type:'audio/wav'})), start, true);
      }
    } catch (e) {
      if (owner.current !== token) return;
      setPending(false);
      setClip(empty);
      setError(typeof e === 'string' ? e : 'Replay unavailable.');
    }
  }, [recordingId, stop, load]);

  function selectTrack(next: AudioTrack) {
    if (!meetingId || pending || next === track || !tracks.includes(next)) return;
    resume.current = { meeting: meetingId, position: clip.position, playing: clip.playing };
    setSelection({ meeting: meetingId, track: next });
  }

  const cue = useCallback((position: number) => {
    const audio = media.current;
    if (!meetingId || !audio || !Number.isFinite(audio.duration) || !Number.isFinite(position)) return false;
    audio.pause();
    audio.currentTime = Math.max(0, Math.min(position, audio.duration));
    setClip(c => ({ ...c, position: audio.currentTime, playing: false }));
    return true;
  }, [meetingId]);

  const seek = useCallback((position: number) => {
    if (!Number.isFinite(position)) return;
    const audio = media.current;
    if (recordingId && (!audio || position < clip.start || position >= clip.end)) {
      void replay(position, [clip.start, clip.end]);
      return;
    }
    if (!audio || !Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(position - clip.start, audio.duration));
    setClip(c => ({ ...c, position: clip.start + audio.currentTime }));
    void audio.play().catch(() => setError('Could not start playback.'));
  }, [recordingId, replay, clip.start, clip.end]);

  function toggle() {
    if (media.current) {
      if (clip.playing) media.current.pause();
      else seek(clip.position >= clip.end ? clip.start : clip.position);
    } else if (clip.playing) {
      stop();
      setClip(c => ({...c, playing:false}));
    } else seek(clip.position >= clip.end ? clip.start : clip.position);
  }

  function changeSpeed(value: number) {
    setSpeed(value);
    rate.current = value;
    if (media.current) media.current.playbackRate = value;
    else if (clip.playing) seek(clip.position);
  }

  const close = useCallback(() => {
    stop();
    setError('');
    setPending(false);
    setClip(empty);
  }, [stop]);

  return {clip, levels, track, tracks, selectTrack, cue, error, pending, speed, toggle, changeSpeed, seek, replay, close, live: Boolean(recordingId)};
}

export type Playback = ReturnType<typeof useTranscriptPlayback>;

export function TranscriptPlayback({player, onReturn}: {player: Playback; onReturn?: () => void}) {
  const {clip, error, pending, live, speed, seek} = player;
  const [scrub, setScrub] = useState<number>();
  const pos = scrub ?? clip.position;
  if (!clip.end && !error && !pending) return null;
  function finish() {
    if (scrub === undefined) return;
    setScrub(undefined);
    seek(scrub);
  }
  return <section aria-label={live ? 'Instant replay' : 'Recording playback'} className="shrink-0 space-y-1 border-t bg-background px-4 py-2 text-xs">
    {!live && player.tracks.some(t => t !== 'mixed') && (
      <div className="flex flex-wrap items-center justify-center gap-1" role="group" aria-label="Playback track">
        {player.tracks.map(t => <Button key={t} size="sm" variant="ghost" disabled={pending}
          aria-pressed={player.track === t} className="aria-pressed:bg-secondary aria-pressed:text-primary"
          onClick={() => { setScrub(undefined); player.selectTrack(t); }}>
          {labels[t]}
        </Button>)}
      </div>
    )}
    {error && <p role="status" className="text-destructive">{error}</p>}
    {pending && <span role="status">Opening audio…</span>}
    {clip.end > 0 && <>
      <div className="flex items-center gap-3 tabular-nums">
        <span>{formatCallTime(pos)}</span>
        <div className="relative flex h-9 min-w-0 flex-1 items-center gap-px overflow-hidden">
        {player.levels.map((level,i) => <span key={i} aria-hidden="true" className="min-w-0 flex-1 rounded-full"
          style={{height: 3 + level * 0.28, background: i / player.levels.length < (pos-clip.start)/(clip.end-clip.start) ? 'var(--bearings-indigo)' : 'var(--bearings-level-track)'}} />)}
        {!!player.levels.length && <span aria-hidden className="pointer-events-none absolute h-full w-0.5 bg-foreground"
          style={{ left: `${100 * (pos - clip.start) / (clip.end - clip.start)}%` }} />}
        <input type="range" min={clip.start} max={clip.end} step="0.1" value={pos} aria-label="Playback position"
          className={'absolute inset-0 h-full w-full accent-[var(--bearings-indigo)] ' + (player.levels.length ? 'opacity-0 focus-visible:opacity-100' : '')} aria-valuetext={formatCallTime(pos)}
          onChange={e => setScrub(e.currentTarget.valueAsNumber)} onPointerUp={finish} onKeyUp={finish}
          onBlur={finish} onPointerCancel={() => setScrub(undefined)} />
        </div>
        <span>{formatCallTime(clip.end)}</span>
      </div>
      {live && <p className="text-muted-foreground">Replaying · Use headphones to avoid microphone echo.</p>}
    </>}
    <div className="flex flex-wrap items-center justify-center gap-1">
      {clip.end > 0 && <>
        <Button size="sm" variant="ghost" disabled={pending} aria-label="Back 10 seconds"
          onClick={() => seek(Math.max(live ? clip.end - 119 : 0, 0, pos - 10))}><RotateCcw /> 10s</Button>
        <Button size="icon" className="rounded-full" disabled={pending} aria-label={clip.playing ? 'Pause playback' : 'Play'} onClick={player.toggle}>
          {clip.playing ? <Pause /> : <Play />}
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} aria-label="Forward 10 seconds"
          onClick={() => seek(Math.min(clip.end - 0.1, pos + 10))}><RotateCw /> 10s</Button>
        <select aria-label="Playback speed" className="rounded border bg-background p-1" value={speed} onChange={e => player.changeSpeed(+e.target.value)}>
          {[0.75,1,1.25,1.5,2].map(n => <option key={n} value={n}>{n}×</option>)}
        </select>
      </>}
      {live && <Button size="sm" variant="ghost" onClick={() => {player.close(); onReturn?.();}}><Radio /> Back to live</Button>}
    </div>
  </section>;
}
