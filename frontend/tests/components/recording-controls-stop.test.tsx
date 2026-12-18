import React from 'react';
import type { RecordingInputLevels } from '../../src/services/recordingService';
import { afterAll, afterEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
const originals = await Promise.all(['@tauri-apps/api/core', '@tauri-apps/api/path', '@tauri-apps/api/event', '../../src/contexts/RecordingStateContext'].map(async path =>
  [path, { ...await import(path) }] as const));
afterAll(() => { for (const [path, exports] of originals) mock.module(path, () => exports); });


let outcome = 'stopped';
let globalStopping = false;
let isPaused = false;
let activeDuration: number | null = null;
let audioInputs: RecordingInputLevels | undefined;
let releaseStop: (() => void) | undefined;
const invoke = mock(async (command: string) => {
  if (command !== 'stop_recording') return true;
  if (outcome === 'pending') {
    await new Promise<void>(resolve => { releaseStop = resolve; });
    return 'stopped';
  }
  if (outcome === 'failure') throw new Error('Save failed');
  return outcome;
});
mock.module('@tauri-apps/api/core', () => ({ invoke }));
mock.module('@tauri-apps/api/path', () => ({ appDataDir: async () => '/tmp' }));
mock.module('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
mock.module('../../src/contexts/RecordingStateContext', () => ({
  useRecordingState: () => ({
    isRecording: true, recordingId: 'active', isPaused, isStartingRecording: false, isStopping: globalStopping,
    activeDuration, audioInputs, pendingControl: null,
    runControlAction: (_action: string, run: () => Promise<void>) => run(),
  }),
}));
const { RecordingControls, RecordingPauseButton } = await import('../../src/components/RecordingControls');
let renderer: ReactTestRenderer | undefined;
afterEach(async () => { if (renderer) await act(async () => renderer!.unmount()); });

test('the meeting countdown cannot stop a different recording', async () => {
  outcome = 'stopped';
  const control = React.createRef<import('../../src/components/RecordingControls').RecordingStartControl>();
  const postprocess = mock(() => {});
  await act(async () => {
    renderer = create(<RecordingControls isRecording startControlRef={control} onRecordingStop={postprocess}
      onRecordingStart={() => {}} isRecordingDisabled={false} isParentProcessing={false} />);
  });
  invoke.mockClear();
  await act(async () => control.current!.stopIfCurrent('stale'));
  expect(invoke).not.toHaveBeenCalled();
  await act(async () => control.current!.stopIfCurrent('active'));
  expect(invoke).toHaveBeenCalledWith('stop_recording', { args: expect.objectContaining({ recording_id: 'active' }) });
  expect(postprocess).toHaveBeenCalledWith(true);
});

for (const result of ['stopped', 'already_stopping', 'not_active']) {
  test(`Stop outcome ${result} only processes the owning shutdown`, async () => {
    outcome = result;
    const postprocess = mock(() => {});
    const initiate = mock(() => {});
    await act(async () => {
      renderer = create(<RecordingControls isRecording onRecordingStop={postprocess}
        onRecordingStart={() => {}}
        isRecordingDisabled={false} isParentProcessing={false} onStopInitiated={initiate} />);
    });
    await act(async () => {
      renderer!.root.findByProps({ 'aria-label': 'Stop recording' }).props.onClick();
    });
    if (result === 'stopped') expect(postprocess).toHaveBeenCalledWith(true);
    else expect(postprocess).not.toHaveBeenCalled();
    expect(initiate).toHaveBeenCalledTimes(result === 'stopped' ? 1 : 0);
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('Processing recording...');
  });
}

test('owner completion waits for the native stop and preserves errors', async () => {
  for (const result of ['pending', 'failure']) {
    outcome = result;
    releaseStop = undefined;
    const postprocess = mock(() => {});
    await act(async () => {
      renderer = create(<RecordingControls isRecording onRecordingStop={postprocess}
        onRecordingStart={() => {}}
        isRecordingDisabled={false} isParentProcessing={false} />);
    });
    await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Stop recording' }).props.onClick(); });
    if (result === 'pending') {
      expect(postprocess).not.toHaveBeenCalled();
      expect(releaseStop).toBeDefined();
      await act(async () => releaseStop!());
      expect(postprocess).toHaveBeenCalledWith(true);
    } else expect(postprocess).toHaveBeenCalledWith(false);
    await act(async () => renderer!.unmount());
    renderer = undefined;
  }
});

for (const message of [
  'Your saved audio selection needs updating. Choose a device in Recording Settings.',
  'Your saved microphone selection needs updating. Choose a device in Recording Settings.',
  'Your saved system-audio selection needs updating. Choose a device in Recording Settings.',
]) {
  test(`Start preserves migration repair guidance: ${message}`, async () => {
    await act(async () => {
      renderer = create(<RecordingControls isRecording={false} onRecordingStop={() => {}}
        onRecordingStart={() => { throw new Error(message); }}
        isRecordingDisabled={false} isParentProcessing={false} />);
    });
    await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Start listening' }).props.onClick(); });
    expect(JSON.stringify(renderer!.toJSON())).toContain(message);
  });
}

test('global stopping keeps the processing indicator after a losing Stop', async () => {
  outcome = 'already_stopping';
  globalStopping = false;
  const postprocess = mock(() => {});
  const props = { isRecording: true, onRecordingStop: postprocess,
    onRecordingStart: () => {},
    isRecordingDisabled: false, isParentProcessing: false };
  await act(async () => { renderer = create(<RecordingControls {...props} />); });
  await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Stop recording' }).props.onClick(); });
  globalStopping = true;
  await act(async () => { renderer!.update(<RecordingControls {...props} />); });
  expect(JSON.stringify(renderer!.toJSON())).toContain('Processing recording...');
  expect(postprocess).not.toHaveBeenCalled();
  globalStopping = false;
});


test('capture keeps one button as native levels, elapsed time and pause state change', async () => {
  const controls = { onRecordingStart: () => {}, onRecordingStop: () => {},
    isRecordingDisabled: false, isParentProcessing: false };
  const render = (recording: boolean) => <RecordingControls {...controls} isRecording={recording} />;
  await act(async () => { renderer = create(render(false)); });
  const button = renderer!.root.findByType('button');

  try {
    activeDuration = 65.9;
    audioInputs = { microphone: { status: 'quiet', level: 0 }, system: { status: 'receiving', level: 0.75 } };
    await act(async () => { renderer!.update(render(true)); });
    expect(renderer!.root.findByType('button')).toBe(button);
    expect(button.props['aria-label']).toBe('Stop recording');
    expect(renderer!.root.findByProps({ role: 'timer' }).children).toEqual(['1:05']);
    const bars = () => renderer!.root.findByProps({ className: 'recording-wave' }).findAllByType('span').map(bar => bar.props.style.height);
    expect(bars().filter(height => height > 2)).toEqual([26]);

    isPaused = true;
    audioInputs = { microphone: { status: 'paused', level: 0 }, system: { status: 'paused', level: 0 } };
    await act(async () => { renderer!.update(render(true)); });
    expect(bars().slice(-1)).toEqual([26]);
    expect(button.props['aria-disabled']).toBe(false);
    await act(async () => { renderer!.update(render(false)); });
    expect(renderer!.root.findByType('button')).toBe(button);
    expect(button.props['aria-label']).toBe('Start listening');
  } finally {
    isPaused = false;
    audioInputs = undefined;
    activeDuration = null;
  }
});

test('header pause and resume invoke the capture commands', async () => {
  try {
    await act(async () => { renderer = create(<RecordingPauseButton />); });
    await act(async () => { await renderer!.root.findByType('button').props.onClick(); });
    expect(invoke).toHaveBeenCalledWith('pause_recording');
    isPaused = true;
    await act(async () => { renderer!.update(<RecordingPauseButton />); });
    expect(JSON.stringify(renderer!.toJSON())).toContain('Resume recording');
    await act(async () => { await renderer!.root.findByType('button').props.onClick(); });
    expect(invoke).toHaveBeenCalledWith('resume_recording');
  } finally {
    isPaused = false;
  }
});
