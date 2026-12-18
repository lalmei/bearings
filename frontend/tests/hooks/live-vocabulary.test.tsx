import { test, expect } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { mockIPC } from '@tauri-apps/api/mocks';
import { useLiveVocabulary } from '../../src/hooks/useLiveVocabulary';
import { recordingService } from '../../src/services/recordingService';
import { editVocabulary, loadVocabulary } from '../../src/lib/vocabulary';

test('recording starts with prepared terms and applies edits in order, including removal', async () => {
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  function storage() {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
  }
  let view: ReactTestRenderer | undefined;
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const calls: Array<[string, unknown]> = [];
  function Session({ id, term }: { id?: string; term?: string }) {
    const v = loadVocabulary(id, 'project');
    if (term) v.session.push(term);
    useLiveVocabulary(id, 'project', v);
    return null;
  }
  try {
    for (const [key, value] of Object.entries({window: new EventTarget(), localStorage: storage(), sessionStorage: storage()})) {
      descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    mockIPC(async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === 'update_live_vocabulary' && calls.length === 2) await waiting;
    });
    const v = loadVocabulary(undefined, 'project');
    editVocabulary(v, {scope: 'personal', term: 'Maya', remove: false});
    editVocabulary(v, {scope: 'project', projectId: 'project', term: 'Bearings', remove: false});
    await act(async () => { view = create(<Session />); });
    await recordingService.startRecordingWithDevices(null, null, 'Synthetic');
    expect(calls[0][0]).toBe('start_recording_with_devices_and_meeting');
    expect(calls[0][1]).toMatchObject({ vocabulary: ['Bearings', 'Maya'] });
    await act(async () => { view!.update(<Session id="a" term="Jon" />); });
    await act(async () => { view!.update(<Session id="a" />); });
    expect(calls).toHaveLength(2);
    await act(async () => { release(); await waiting; });
    expect(calls.slice(1)).toEqual([
      ['update_live_vocabulary', { recordingId: 'a', vocabulary: ['Jon', 'Bearings', 'Maya'] }],
      ['update_live_vocabulary', { recordingId: 'a', vocabulary: ['Bearings', 'Maya'] }],
    ]);
  } finally {
    release();
    act(() => view?.unmount());
    for (const [key, value] of descriptors) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
