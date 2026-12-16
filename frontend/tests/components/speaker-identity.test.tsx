import { afterEach, expect, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import { SpeakerHistory, speakerName, type Speakers } from '../../src/components/SpeakerIdentity';

const data: Speakers = {
  people: [{ id: 't', name: 'Taylor', remembered: true }],
  confirmed: {}, suggested: { 'Speaker 1': 't' }, ready: ['Speaker 1'], available: true,
};
const original = globalThis.window;
afterEach(() => {
  clearMocks();
  globalThis.window = original;
});

test('voice suggestions are tentative and cannot retrieve history until confirmed', async () => {
  globalThis.window = {} as Window & typeof globalThis;
  const requests: unknown[] = [];
  mockIPC(async (name, args) => {
    requests.push([name, args]);
    return [{ title: 'Design review', date: '2026-12-08', at: 65, text: 'I will send it.', commitment: true }];
  });
  expect(speakerName(data, 'Speaker 1')).toBe('Taylor?');
  expect(speakerName(data, 'Speaker 2')).toBe('Speaker 2');
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<SpeakerHistory scope="live" data={data} />); });
  expect(requests).toEqual([]);
  const confirmed = { ...data, confirmed: { 'Speaker 1': 't' } };
  expect(speakerName(confirmed, 'Speaker 1')).toBe('Taylor');
  await act(async () => { view.update(<SpeakerHistory scope="live" data={confirmed} active="t" />); });
  expect(requests).toEqual([['speaker_history', { scope: 'live', personId: 't' }]]);
  expect(view.root.findByType('strong').children).toEqual(['Possible commitment']);
  expect(JSON.stringify(view.toJSON())).toContain('Design review');
  await act(async () => { view.update(<SpeakerHistory scope="live" data={data} />); });
  expect(view.toJSON()).toBeNull();
  act(() => view.unmount());
});

test('follow speaker hides past quotes during an unknown turn and allows manual selection', async () => {
  globalThis.window = {} as Window & typeof globalThis;
  const requests: unknown[] = [];
  mockIPC(async (_, args) => {
    requests.push(args);
    return [{ title: 'Planning', date: '2026-12-01', at: 2, text: 'A private quote.', commitment: false }];
  });
  const confirmed = { ...data, confirmed: { 'Speaker 1': 't' } };
  let view!: ReactTestRenderer;
  const render = (active?: string) => <SpeakerHistory scope="live" data={confirmed} active={active} />;
  await act(async () => { view = create(render()); });
  expect(requests).toEqual([]);
  await act(async () => { view.update(render('t')); });
  expect(JSON.stringify(view.toJSON())).toContain('A private quote.');
  await act(async () => { view.update(render()); });
  expect(JSON.stringify(view.toJSON())).not.toContain('A private quote.');
  await act(async () => { view.root.findByType('select').props.onChange({ target: { value: 't' } }); });
  expect(JSON.stringify(view.toJSON())).toContain('A private quote.');
  expect(requests).toHaveLength(2);
  act(() => view.unmount());
});
