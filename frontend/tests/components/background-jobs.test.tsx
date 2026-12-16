import React from 'react';
import { afterAll, afterEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const boundaries = ['@tauri-apps/api/core', '@tauri-apps/api/event', '../../src/components/Sidebar/SidebarProvider'];
const originals = await Promise.all(boundaries.map(async path => [path, { ...await import(path) }] as const));
afterAll(() => { for (const [path, original] of originals) mock.module(path, () => original); });

let receive: (event: { payload: unknown }) => void;
let initial: (snapshot: unknown) => void;
const unlisten = mock(() => {});
mock.module('@tauri-apps/api/core', () => ({
  invoke: async (name: string) => {
    expect(name).toBe('list_background_jobs');
    return new Promise(resolve => { initial = resolve; });
  },
}));
mock.module('@tauri-apps/api/event', () => ({
  listen: async (name: string, callback: typeof receive, options: unknown) => {
    expect(name).toBe('background-jobs-changed');
    expect(options).toEqual({ target: 'main' });
    receive = callback;
    return unlisten;
  },
}));
mock.module('../../src/components/Sidebar/SidebarProvider', () => ({
  useSidebar: () => ({ meetings: [{ id: 'one', title: 'Weekly review' }] }),
}));

const { BackgroundJobs } = await import('../../src/app/_components/BackgroundJobs');
const running = { id: 'a', kind: 'finalTranscript', subject: 'one', queued: false, progress: 42 };
const queued = { id: 'b', kind: 'speakerLabels', subject: 'one', queued: true, progress: null };
let view: ReactTestRenderer;
afterEach(async () => {
  await act(async () => view.unmount());
  expect(unlisten).toHaveBeenCalledTimes(1);
  unlisten.mockClear();
});

test('restores existing work on Home, showing spinners only for running jobs', async () => {
  await act(async () => { view = create(<BackgroundJobs />); });
  await act(async () => initial({ revision: 2, jobs: [queued, running] }));
  const bars = () => view.root.findAllByProps({ role: 'progressbar' });
  const spinners = () => view.root.findAllByType('svg').filter(svg => svg.props.className.includes('animate-spin'));
  expect(bars().map(bar => bar.props['aria-valuenow'])).toEqual([42, 0]);
  expect(bars()[0].props['aria-label']).toBe('Final transcript, Weekly review, Running');
  expect(bars()[1].props['aria-label']).toBe('Speaker labeling, Weekly review, Queued');
  expect(spinners()).toHaveLength(1);

  act(() => receive({ payload: { revision: 3, jobs: [{ ...queued, queued: false }] } }));
  expect(bars()[0].props['aria-valuenow']).toBeUndefined();
  expect(spinners()).toHaveLength(1);
  act(() => receive({ payload: { revision: 4, jobs: [] } }));
  expect(view.toJSON()).toBeNull();
});

test('late snapshots cannot undo progress or restore completed work', async () => {
  await act(async () => { view = create(<BackgroundJobs />); });
  expect(view.toJSON()).toBeNull();
  const download = { ...running, kind: 'download', subject: 'Whisper Large', progress: 63 };
  act(() => receive({ payload: { revision: 5, jobs: [download] } }));
  await act(async () => initial({ revision: 4, jobs: [] }));
  const bar = view.root.findByProps({ role: 'progressbar' });
  expect(bar.props['aria-label']).toBe('Model download, Whisper Large, Running');
  expect(bar.props['aria-valuenow']).toBe(63);
  act(() => receive({ payload: { revision: 7, jobs: [] } }));
  act(() => receive({ payload: { revision: 6, jobs: [download] } }));
  expect(view.toJSON()).toBeNull();
});
