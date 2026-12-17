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
  if (command !== 'live_replay') return;
  const bytes = new ArrayBuffer(144);
  const header = new DataView(bytes);
  header.setFloat64(0, 15, true);
  header.setFloat64(8, 30, true);
  return bytes;
});
mock.module('@tauri-apps/api/core', () => ({ ...core, invoke }));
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
