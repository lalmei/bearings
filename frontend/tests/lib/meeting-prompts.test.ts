import { expect, test } from 'bun:test';
import { canStop, defaultPrompts, loadPrompts, observeCall, upcoming, type Watch } from '../../src/lib/meeting-prompts';

test('meeting reminders use a five-minute lead and leave the planned list intact', () => {
  const now = 500_000;
  const events = [-90_000, -45_000, 295_000, 310_000].map(offset => ({
    key: String(offset), title: 'Sample', start: now + offset, end: now + offset + 90_000, attendees: 0,
  }));
  expect(upcoming(events, now, false)).toEqual(events.slice(1, 3));
  expect(upcoming(events, now, true)).toEqual(events.slice(1));
});

test('corrupt preferences cannot opt in to polling, titles or automatic stop', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    for (const value of ['bad', '{}', '{"titles":true,"autoStop":true}', '{"calendar":1,"detect":"on"}']) {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => value } });
      expect(loadPrompts()).toEqual(defaultPrompts);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('auto stop requires repeated clear reads, a full countdown and the original recording', () => {
  const start: Watch = { id: 'first', app: 'Teams', missing: 0 };
  const first = observeCall(start, [], 0);
  const second = observeCall(first, [], 2500);
  expect(second.deadline).toBeUndefined();
  const third = observeCall(second, [], 5000);
  expect(third.deadline).toBe(20_000);
  expect(canStop(third, start.id, [], 19_999)).toBe(false);
  expect(canStop(third, start.id, [], 20_000)).toBe(true);
  expect(canStop(third, 'another', [], 20_000)).toBe(false);
  expect(canStop(third, start.id, undefined, 20_000)).toBe(false);
  expect(canStop(third, start.id, ['Browser'], 20_000)).toBe(false);
  expect(observeCall(third, ['Teams'], 10_000)).toEqual(start);
  expect(observeCall(third, ['Zoom'], 12_000)).toEqual(start);
  expect(observeCall(third, undefined, 14_000)).toEqual(start);
});
