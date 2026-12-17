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
let route = '';
const planned = [{ id: 'plan-one', title: 'Planned sample', scheduledDate: null }];
let importEnabled = true;
let displayName = '';
const openImportDialog = mock(() => {});
const pending = new Map<string, (results: unknown[]) => void>();
const invoke = mock(async (command: string, args?: { query: string }) => {
  if (command === 'doodle_sync') return null;
  if (command === 'api_get_meetings') return saved;
  if (command === 'list_planned_sessions') return planned;
  if (command === 'api_search_transcripts' && args) return new Promise(resolve => pending.set(args.query, resolve));
  throw new Error(`Unexpected native command ${command}`);
});
mock.module('@tauri-apps/api/core', () => ({ invoke }));
mock.module('next/navigation', () => ({
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(route), useRouter: () => ({ push() {} }),
}));
mock.module('next/link', () => ({ default: React.forwardRef<HTMLAnchorElement, React.AnchorHTMLAttributes<HTMLAnchorElement>>((props, ref) => <a ref={ref} {...props} />) }));
mock.module('../../src/contexts/RecordingStateContext', () => ({ useRecordingState: () => ({ isRecording: recording, recordingId: recording ? 'active' : undefined }) }));
mock.module('../../src/contexts/TranscriptContext', () => ({ useTranscripts: () => ({ meetingTitle: 'Live meeting', transcripts: [{ recording_id: 'active', text: 'A live sample.' }] }) }));
mock.module('../../src/contexts/ImportDialogContext', () => ({ useImportDialog: () => ({ openImportDialog }) }));
mock.module('../../src/contexts/ConfigContext', () => ({
  useConfig: () => ({ betaFeatures: { importAndRetranscribe: importEnabled }, displayName }),
}));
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
  route = '';
  importEnabled = true;
  displayName = '';
  Object.defineProperty(globalThis, 'document', { configurable: true, value: new EventTarget() });
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: Object.assign(new EventTarget(), {
      clearTimeout, setTimeout,
      matchMedia: () => Object.assign(new EventTarget(), {
        matches: viewport <= 580,
      }),
    }),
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

test('import sits between New Session and Library, with feedback out of the sidebar', async () => {
  await mount();
  const sidebar = renderer.root.findByType('aside');
  const navigation = sidebar.findByType('nav');
  const importButton = navigation.findByProps({ 'aria-label': 'Import Audio' });
  expect(navigation.children.indexOf(importButton)).toBe(
    navigation.children.findIndex(child => typeof child !== 'string' && child.props['aria-label'] === 'New Session') + 1,
  );
  const library = navigation.findAllByType('a').find(link => link.props['aria-label'] === 'Library')!;
  expect(library.props.href).toBe('/?view=library');
  expect(navigation.children.indexOf(library.parent!)).toBe(navigation.children.indexOf(importButton) + 1);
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

test('profile replaces the Settings row and keeps the initials linked to Settings in the rail', async () => {
  displayName = 'Alex Morgan';
  await mount();
  const footer = renderer.root.findByType('footer');
  const links = footer.findAllByType('a');
  expect(links.map(link => [link.props.href, link.props['aria-label']])).toEqual([
    ['/settings', 'Alex Morgan, Settings'],
  ]);
  expect(footer.findByProps({ className: 'bearings-side-name' }).children).toEqual(['Alex Morgan']);
  expect(footer.findByProps({ className: 'bearings-side-profile-label' }).children).toEqual(['Settings']);

  await act(async () => renderer.root.findByProps({ id: 'bearings-sidebar-toggle' }).props.onClick());
  const profile = footer.findByType('a');
  expect(profile.props.href).toBe('/settings');
  expect(profile.props['aria-label']).toBe('Alex Morgan, Settings');
  expect(profile.findByProps({ className: 'bearings-side-avatar' }).children).toEqual(['AM']);
  expect(profile.findAllByProps({ className: 'bearings-side-name' })).toHaveLength(0);
});

test('an unset name still shows a profile shortcut to Settings', async () => {
  await mount();
  const profile = renderer.root.findByType('footer').findByType('a');
  expect(profile.props.href).toBe('/settings');
  expect(profile.props['aria-label']).toBe('Profile, Settings');
  expect(profile.findByProps({ className: 'bearings-side-name' }).children).toEqual(['Profile']);
});

test('shows Planned and Past Sessions under Library without rendering saved sessions in the sidebar', async () => {
  route = 'view=library&section=planned';
  await mount();
  const group = renderer.root.findByProps({ 'aria-label': 'Library sections' });
  const links = group.findAllByType('a');
  expect(links.map(link => link.props.href)).toEqual(['/?view=library&section=planned', '/?view=library&section=past']);
  expect(links.map(link => link.props['aria-current'])).toEqual(['page', undefined]);
  expect(renderer.root.findAllByType('li')).toHaveLength(0);
});

test('search shows a single result list and discards out-of-order excerpts', async () => {
  await mount();
  const input = renderer.root.findByType('input');
  await act(async () => input.props.onChange({ target: { value: 'older query' } }));
  await act(async () => input.props.onChange({ target: { value: 'fresh query' } }));
  await act(async () => pending.get('fresh query')!([{ id: 'D', matchContext: 'fresh excerpt' }]));
  await act(async () => pending.get('older query')!([{ id: 'A', matchContext: 'old excerpt' }]));
  expect(titles('Search results')).toEqual(['D']);
  expect(renderer.root.findByProps({ className: 'bearings-side-match' }).children).toEqual(['fresh excerpt']);
  await act(async () => input.props.onChange({ target: { value: '' } }));
  expect(renderer.root.findAllByProps({ 'aria-label': 'Search results' })).toHaveLength(0);
});

test('rail keeps Library accessible, and New Session uses setup without dispatching a recording command', async () => {
  recording = true;
  await mount();
  const aside = () => renderer.root.findByType('aside');
  const toggle = renderer.root.findByProps({ id: 'bearings-sidebar-toggle' });
  expect(toggle.props['aria-controls']).toBe(aside().props.id);
  expect(toggle.props['aria-expanded']).toBe(true);
  await act(async () => toggle.props.onClick());
  expect(aside().props['data-collapsed']).toBe(true);
  expect(toggle.props['aria-expanded']).toBe(false);
  expect(aside().findAllByType('a').find(link => link.props['aria-label'] === 'Library')?.props.href).toBe('/?view=library');
  await act(async () => aside().findByProps({ 'aria-label': 'Search library' }).props.onClick());
  expect(aside().props['data-collapsed']).toBe(false);
  expect(toggle.props['aria-expanded']).toBe(true);
  expect(aside().findAllByType('li')).toHaveLength(0);
  expect(aside().findByProps({ 'aria-label': 'Recording' }).parent!.props.href).toBe('/?view=live');
  const newMeeting = aside().findAllByType('a').find(link => link.props['aria-label'] === 'New Session')!;
  expect(newMeeting.props.href).toBe('/?setup=1');
  await act(async () => newMeeting.props.onClick());
  expect(invoke.mock.calls.map(call => call[0])).toEqual(['doodle_sync', 'api_get_meetings']);
  await act(async () => aside().findByType('input').props.onChange({ target: { value: 'sample' } }));
  expect(titles('Search results')).toEqual(['Planned sample', 'Live meeting']);
  expect(aside().findByProps({ className: 'bearings-side-match' }).children).toEqual(['A live sample.']);
});
