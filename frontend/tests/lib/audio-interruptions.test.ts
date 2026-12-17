import { expect, test } from 'bun:test';
import { trackInterruptions, type CallNote } from '../../src/lib/live-call';

test('independent outages retain one marker each, including after quiet recovery', () => {
  const notes: CallNote[] = [{ key: 'a', kind: 'Starred line', text: 'Review' }];
  const quiet = { status: 'quiet', level: 0 } as const;
  const stalled = { status: 'unavailable', interrupted: true, interrupted_for: 6, level: 0 } as const;
  const inputs = { microphone: quiet, system: stalled };
  const first = trackInterruptions(notes, inputs, 10);
  expect(first[1]).toMatchObject({ kind: 'Audio interruption', at: 4, text: 'System audio interrupted.' });
  expect(trackInterruptions(first, inputs, 11)).toBe(first);
  const both = trackInterruptions(first, { microphone: stalled, system: stalled }, 12);
  const restored = trackInterruptions(both, { microphone: stalled, system: quiet }, 20);
  expect(restored).toHaveLength(3);
  expect(restored[0]).toEqual(notes[0]);
  expect(restored[1].text).toContain('Restored at 00:20');
  expect(restored[2].text).toBe('Microphone interrupted.');
  expect(trackInterruptions(restored, { microphone: stalled, system: stalled }, 30)).toHaveLength(4);
});
