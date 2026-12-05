import React from 'react';
import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const boundaries = [
  '@tauri-apps/api/core', 'next/navigation', 'next/link',
  '../../src/contexts/RecordingStateContext', '../../src/contexts/TranscriptContext',
  '../../src/contexts/ImportDialogContext', '../../src/contexts/ConfigContext', '../../src/components/Logo',
];
const originals = await Promise.all(boundaries.map(async path => [path, { ...await import(path) }] as const));
afterAll(() => { for (const [path, original] of originals) mock.module(path, () => original); });

const saved = ['A', 'B', 'C', 'D', 'E'].map(title => ({ id: title, title }));
let recording = false;
let importEnabled = true;
const openImportDialog = mock(() => {});
const pending = new Map<string, (results: unknown[]) => void>();
const invoke = mock(async (command: string, args?: { query: string }) => {
  if (command === 'doodle_sync') return null;
  if (command === 'api_get_meetings') return saved;
  if (command === 'api_search_transcripts' && args) return new Promise(resolve => pending.set(args.query, resolve));
  throw new Error(`Unexpected native command ${command}`);
});
mock.module('@tauri-apps/api/core', () => ({ invoke }));
mock.module('next/navigation', () => ({
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push() {} }),
}));
mock.module('next/link', () => ({ default: React.forwardRef<HTMLAnchorElement, React.AnchorHTMLAttributes<HTMLAnchorElement>>((props, ref) => <a ref={ref} {...props} />) }));
mock.module('../../src/contexts/RecordingStateContext', () => ({ useRecordingState: () => ({ isRecording: recording, recordingId: recording ? 'active' : undefined }) }));
mock.module('../../src/contexts/TranscriptContext', () => ({ useTranscripts: () => ({ meetingTitle: 'Live meeting', transcripts: [{ recording_id: 'active', text: 'A live sample.' }] }) }));
mock.module('../../src/contexts/ImportDialogContext', () => ({ useImportDialog: () => ({ openImportDialog }) }));
mock.module('../../src/contexts/ConfigContext', () => ({ useConfig: () => ({ betaFeatures: { importAndRetranscribe: importEnabled } }) }));
mock.module('../../src/components/Logo', () => ({ default: () => <button>Bearings</button> }));

const { default: Sidebar } = await import('../../src/components/Sidebar');
const { SidebarProvider } = await import('../../src/components/Sidebar/SidebarProvider');
const { TooltipProvider } = await import('../../src/components/ui/tooltip');
const browserWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const browserDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
let renderer: ReactTestRenderer;
let viewport = 1000;

beforeEach(() => {
  pending.clear();
  invoke.mockClear();
  openImportDialog.mockClear();
  viewport = 1000;
  recording = false;
  importEnabled = true;
  Object.defineProperty(globalThis, 'document', { configurable: true, value: new EventTarget() });
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: {
      clearTimeout, setTimeout,
      matchMedia: () => Object.assign(new EventTarget(), {
        matches: viewport <= 580,
      }),
    },
  });
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  if (browserWindow) Object.defineProperty(globalThis, 'window', browserWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (browserDocument) Object.defineProperty(globalThis, 'document', browserDocument);
  else Reflect.deleteProperty(globalThis, 'document');
});
async function mount() {
  await act(async () => {
    renderer = create(<SidebarProvider><TooltipProvider><Sidebar /></TooltipProvider></SidebarProvider>);
  });
}
function titles(label: string) {
  return renderer.root.findByProps({ 'aria-label': label }).findAllByType('li').map(row => row.findByType('a').findAllByType('span')[0].children[0]);
}

test('import sits between New Meeting and Meeting Notes, with feedback out of the sidebar', async () => {
  await mount();
  const sidebar = renderer.root.findByType('aside');
  const navigation = sidebar.findByType('nav');
  const importButton = navigation.findByProps({ 'aria-label': 'Import Audio' });
  expect(navigation.children.indexOf(importButton)).toBe(
    navigation.children.findIndex(child => typeof child !== 'string' && child.props['aria-label'] === 'New Meeting') + 1,
  );
  await act(async () => importButton.props.onClick());
  expect(openImportDialog).toHaveBeenCalledTimes(1);
  expect(sidebar.findAllByProps({ 'aria-label': 'Send Feedback' })).toHaveLength(0);

  await act(async () => sidebar.findByProps({ id: 'bearings-sidebar' }).parent!.findByProps({ id: 'bearings-sidebar-toggle' }).props.onClick());
  expect(navigation.findByProps({ 'aria-label': 'Import Audio' }).props.title).toBe('Import Audio');
});

test('import stays hidden while its beta feature is disabled', async () => {
  importEnabled = false;
  await mount();
  expect(renderer.root.findAllByProps({ 'aria-label': 'Import Audio' })).toHaveLength(0);
});

test('search retains the original Recent and Earlier groups and discards out-of-order excerpts', async () => {
  await mount();
  expect(titles('Recent')).toEqual(['A', 'B', 'C']);
  expect(titles('Earlier')).toEqual(['D', 'E']);
  const input = renderer.root.findByType('input');
  await act(async () => input.props.onChange({ target: { value: 'older query' } }));
  await act(async () => input.props.onChange({ target: { value: 'fresh query' } }));
  await act(async () => pending.get('fresh query')!([{ id: 'D', matchContext: 'fresh excerpt' }]));
  await act(async () => pending.get('older query')!([{ id: 'A', matchContext: 'old excerpt' }]));
  expect(renderer.root.findAllByProps({ 'aria-label': 'Recent' })).toHaveLength(0);
  expect(titles('Earlier')).toEqual(['D']);
  expect(renderer.root.findByProps({ className: 'bearings-side-match' }).children).toEqual(['fresh excerpt']);
  await act(async () => input.props.onChange({ target: { value: '' } }));
  expect(titles('Recent')).toEqual(['A', 'B', 'C']);
  expect(renderer.root.findAllByProps({ className: 'bearings-side-match' })).toHaveLength(0);
});

test('rail opens meeting notes, and new meeting uses setup without dispatching a recording command', async () => {
  recording = true;
  await mount();
  const aside = () => renderer.root.findByType('aside');
  const toggle = renderer.root.findByProps({ id: 'bearings-sidebar-toggle' });
  expect(toggle.props['aria-controls']).toBe(aside().props.id);
  expect(toggle.props['aria-expanded']).toBe(true);
  await act(async () => toggle.props.onClick());
  expect(aside().props['data-collapsed']).toBe(true);
  expect(toggle.props['aria-expanded']).toBe(false);
  await act(async () => aside().findByProps({ 'aria-label': 'Meeting Notes' }).props.onClick());
  expect(aside().props['data-collapsed']).toBe(false);
  expect(toggle.props['aria-expanded']).toBe(true);
  expect(titles('Recent')).toEqual(['Live meeting', 'A', 'B']);
  expect(aside().findByProps({ 'aria-label': 'Recording' }).parent!.props.href).toBe('/');
  const newMeeting = aside().findAllByType('a').find(link => link.props['aria-label'] === 'New Meeting')!;
  expect(newMeeting.props.href).toBe('/?setup=1');
  await act(async () => newMeeting.props.onClick());
  expect(invoke.mock.calls.map(call => call[0])).toEqual(['doodle_sync', 'api_get_meetings']);
  await act(async () => aside().findByType('input').props.onChange({ target: { value: 'sample' } }));
  expect(titles('Recent')).toEqual(['Live meeting']);
  expect(aside().findByProps({ className: 'bearings-side-match' }).children).toEqual(['A live sample.']);
});
