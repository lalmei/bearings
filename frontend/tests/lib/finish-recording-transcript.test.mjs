import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mockIPC } from '@tauri-apps/api/mocks';
import { finishRecordingTranscript } from '../../src/lib/finish-recording-transcript.ts';

const discover = 'whisper_get_available_models';
const initialize = 'whisper_init';
const finalize = 'call_helper_finalize';
const supports = 'supports_local_speaker_labels';
const label = 'label_meeting_speakers';
const installed = { name: 'large-v3-q5_0', status: 'Available' };

for (const scenario of [
  { name: 'sends selected vocabulary only to the final Whisper pass', live: true, vocabulary: ['Terreaux'],
    models: [installed], expected: [discover, initialize, finalize, supports, label] },
  { name: 'runs Whisper before labeling even with no live text', live: false,
    models: [{ name: 'large-v3-turbo', status: 'Available' }, installed, { name: 'large-v3', status: 'Missing' }],
    expected: [discover, initialize, finalize, supports, label] },
  { name: 'labels live text if the final pass fails', live: true, fail: true,
    models: [installed], expected: [discover, initialize, finalize, supports, label] },
  { name: 'labels live text if no large model is installed', live: true,
    models: [{ name: 'small', status: 'Available' }], expected: [discover, supports, label] },
  { name: 'skips audio processing when the recording has no saved audio', live: true,
    folder: null, expected: [] },
]) {
  test(scenario.name, async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: {} });
    const calls = [];
    mockIPC(async (command, args) => {
      calls.push([command, args]);
      if (command === discover) return scenario.models;
      if (command === finalize && scenario.fail) throw new Error('synthetic failure');
      if (command === supports) return true;
      if (command === label) return 1;
    });
    try {
      await finishRecordingTranscript('meeting-a', scenario.folder === null ? null : '/synthetic', scenario.live, scenario.vocabulary);
      assert.deepEqual(calls.map(([command]) => command), scenario.expected);
      for (const [command, args] of calls) {
        if (command === finalize) assert.deepEqual(args, { meetingId: 'meeting-a', model: installed.name, ...(scenario.vocabulary ? { vocabulary: scenario.vocabulary } : {}) });
        if (command === label) assert.deepEqual(args, { meetingId: 'meeting-a', automatic: true });
      }
    } finally {
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else delete globalThis.window;
    }
  });
}
