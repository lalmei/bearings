import { expect, test } from 'bun:test';
import { changeNotes, personalDraftKey, type PersonalNote } from '../../src/lib/personal-notes';
import { retainLiveCallNotes, type CallNote } from '../../src/lib/live-call';
import { allTranscriptPages, defaultExport, meetingMarkdown, noteFilename } from '../../src/lib/obsidian';

const personal: PersonalNote = { kind: 'Personal note', text: '**private**', at: 16.25, key: 'personal:one' };
const star: CallNote = { kind: 'Starred line', text: 'Star', at: 1, key: 'turn123' };

test('edit, remove and undo leave auto notes alone and reject stale changes', () => {
  const added = changeNotes([star], { note: personal });
  const note = { ...personal, text: 'Revised' };
  const edited = changeNotes(added, { note, previous: personal.text });
  expect(edited).toEqual([star, note]);
  expect(() => changeNotes(edited, { note, previous: personal.text })).toThrow();
  expect(() => changeNotes(edited, { note: { ...note, at: 1 }, previous: note.text })).toThrow();
  const removed = changeNotes(edited, { note, remove: true, previous: note.text });
  expect(removed).toEqual([star]);
  expect(changeNotes(removed, { note })).toEqual(edited);
});

test('export is opt-in for private text and transcript, with timestamp links and escaped speech', () => {
  const source = {
    id: 'meeting-42', title: 'Review', date: '2026-12-17', summary: 'Summary text',
    rows: [{ id: 'turn', timestamp: '0', audio_start_time: 5, speaker_label: 'Maya', text: 'Secret ![[Embed]]' }],
    notes: [personal, star, { kind: 'Commitment', key: 'a', text: 'Send file', at: 2 },
      { kind: 'Answered question', key: 'b', text: 'When?', at: 3, answer: { at: 4, text: 'Thursday' } }] as CallNote[],
    links: true,
  };
  const standard = meetingMarkdown(source, defaultExport);
  expect(standard).toContain('participants: ["Maya"]');
  expect(standard).toContain('bearings://session/meeting-42?ms=4000');
  expect(standard).toContain('- [ ] [00:02]');
  expect(standard).not.toContain('private');
  expect(standard).not.toContain('Secret');
  expect(standard).not.toContain('Star');
  const complete = meetingMarkdown(source, { ...defaultExport, personal: true, transcript: true });
  expect(complete).toContain('**private**');
  expect(complete).toContain('ms=16250');
  expect(complete).toContain('Secret');
  expect(complete).not.toContain('![[Embed]]');
  const basic = meetingMarkdown({ ...source, links: false }, {
    ...defaultExport, properties: false, summary: false, actions: false, questions: false,
  });
  expect(basic).toBe('# Review\n');
  expect(noteFilename(source.date, 'Report: sales / Q1')).toBe('2026-12-17 Report sales Q1');
});

test('saving a recording retains only this session’s personal draft until the write succeeds', async () => {
  const data = new Map<string,string>([[personalDraftKey('live'), JSON.stringify([personal])], [personalDraftKey('other'), '[]']]);
  const storage = {
    getItem: (key: string) => data.get(key) ?? null, removeItem: (key: string) => data.delete(key),
  };
  const saved: CallNote[][] = [];
  await expect(retainLiveCallNotes('live', 'saved', [], async () => { throw Error('write failed'); }, storage)).rejects.toThrow();
  expect(data.has(personalDraftKey('live'))).toBe(true);
  await retainLiveCallNotes('live', 'saved', [], async notes => { saved.push(notes); }, storage);
  expect(saved).toEqual([[personal]]);
  expect(data.has(personalDraftKey('live'))).toBe(false);
  expect(data.has(personalDraftKey('other'))).toBe(true);
});

test('export reads every transcript page and rejects duplicate rows', async () => {
  const row = (id: string) => ({ id, timestamp: '0', text: 'sample' });
  const pages = await allTranscriptPages('saved', async offset => ({
    transcripts: [row('row-' + offset)], total_count: 3,
  }));
  expect(pages.map(t => t.id)).toEqual(['row-0', 'row-1', 'row-2']);
  await expect(allTranscriptPages('saved', async () => ({
    transcripts: [row('duplicate')], total_count: 2,
  }))).rejects.toThrow();
});
