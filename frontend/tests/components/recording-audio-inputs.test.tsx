import { afterAll, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { RecordingInputLevels } from '../../src/services/recordingService';

const core = { ...await import('@tauri-apps/api/core') };
const events = { ...await import('@tauri-apps/api/event') };
const recording = { ...await import('../../src/contexts/RecordingStateContext') };
const inputs: RecordingInputLevels = {
  microphone: { status: 'quiet', level: 0 },
  system: { status: 'unavailable', interrupted: true, level: 0 },
};
const invoke = mock(async (command: string, _args: unknown) => {
  if (command === 'meeting_audio_tracks') return ['mixed', 'microphone', 'system'];
  if (command === 'meeting_audio_path') return 'session/' + (_args as { track: string }).track;
  if (command === 'meeting_waveform') return [5, 10, 20];
  if (command !== 'live_replay') return;
  const bytes = new ArrayBuffer(144);
  const header = new DataView(bytes);
  header.setFloat64(0, 15, true);
  header.setFloat64(8, 30, true);
  return bytes;
});
mock.module('@tauri-apps/api/core', () => ({ ...core, invoke, convertFileSrc: (path: string) => path }));
mock.module('@tauri-apps/api/event', () => ({ ...events, listen: async () => () => {} }));
mock.module('../../src/contexts/RecordingStateContext', () => ({
  ...recording, useRecordingState: () => ({ isRecording: true, recordingId: 'session', audioInputs: inputs }),
}));
afterAll(() => {
  mock.module('@tauri-apps/api/core', () => core);
  mock.module('@tauri-apps/api/event', () => events);
  mock.module('../../src/contexts/RecordingStateContext', () => recording);
});

const { RecordingAudioInputs } = await import('../../src/components/RecordingAudioInputs');
const { useTranscriptPlayback } = await import('../../src/components/TranscriptPlayback');

test('retry targets only a stalled source in the current recording', async () => {
  let view!: ReactTestRenderer;
  act(() => { view = create(<RecordingAudioInputs />); });
  try {
    expect(JSON.stringify(view.toJSON())).toContain('is still recording.');
    const buttons = view.root.findAllByType('button');
    expect(buttons).toHaveLength(1);
    await act(async () => { await buttons[0].props.onClick(); });
    expect(invoke).toHaveBeenCalledWith('retry_audio_input', { recordingId: 'session', microphone: false });
    inputs.system = { status: 'quiet', level: 0 };
    act(() => view.update(<RecordingAudioInputs />));
    expect(view.root.findAllByType('button')).toHaveLength(0);
  } finally {
    act(() => view.unmount());
  }
});

test('instant replay keeps its time range through a seek and releases playback on return', async () => {
  let player!: ReturnType<typeof useTranscriptPlayback>;
  function Reader() {
    player = useTranscriptPlayback({ recordingId: 'session' });
    return null;
  }
  let view!: ReactTestRenderer;
  act(() => { view = create(<Reader />); });
  try {
    await act(async () => { await player.replay(); });
    expect(player.clip).toEqual({ start: 15, position: 15, end: 30, playing: true });
    await act(async () => { player.seek(23); });
    expect(player.clip.position).toBe(23);
    const [cmd, args] = invoke.mock.calls.at(-1)!;
    expect(cmd).toBe('live_replay');
    expect(args).toMatchObject({ at: 23, bounds: [15, 30], recordingId: 'session' });
    act(() => player.close());
    expect(invoke.mock.calls.at(-1)).toEqual(['stop_live_replay', {
      recordingId: 'session', owner: (args as { owner: string }).owner,
    }]);
    expect(player.clip.playing).toBe(false);
  } finally {
    act(() => view.unmount());
  }
});

test('source switching preserves speed, position and play state, and cue pauses without autoplay', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  class FakeAudio {
    paused = true;
    currentTime = 0;
    duration = 30;
    playbackRate = 1;
    onloadedmetadata?: () => void;
    onplay?: () => void;
    onpause?: () => void;
    private url = '';
    set src(url: string) {
      this.url = url;
      queueMicrotask(() => this.onloadedmetadata?.());
    }
    get src() { return this.url; }
    async play() { this.paused = false; this.onplay?.(); }
    pause() { this.paused = true; this.onpause?.(); }
    removeAttribute() {}
    load() {}
  }
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  let player!: ReturnType<typeof useTranscriptPlayback>;
  function Reader({ meetingId }: { meetingId: string }) {
    player = useTranscriptPlayback({ meetingId });
    return null;
  }
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(<Reader meetingId="saved" />); });
    expect(player.track).toBe('mixed');
    expect(player.tracks).toEqual(['mixed', 'microphone', 'system']);
    act(() => { player.changeSpeed(1.25); player.seek(8); });
    await act(async () => { player.selectTrack('microphone'); });
    expect(player.speed).toBe(1.25);
    expect(player.clip).toMatchObject({ position: 8, playing: true });
    expect(invoke).toHaveBeenCalledWith('meeting_waveform', { meetingId: 'saved', track: 'microphone', duration: 30 });
    act(() => { expect(player.cue(13)).toBe(true); });
    await act(async () => { player.selectTrack('system'); });
    expect(player.track).toBe('system');
    expect(player.clip).toMatchObject({ position: 13, playing: false });
    expect(invoke).toHaveBeenCalledWith('meeting_audio_path', { meetingId: 'saved', track: 'system' });
    await act(async () => { view.update(<Reader meetingId="other" />); });
    expect(player.track).toBe('mixed');
    expect(player.clip).toMatchObject({ position: 0, playing: false });
    act(() => player.close());
    expect(player.cue(5)).toBe(false);
  } finally {
    act(() => view?.unmount());
    if (original) Object.defineProperty(globalThis, 'Audio', original);
    else Reflect.deleteProperty(globalThis, 'Audio');
  }
});
