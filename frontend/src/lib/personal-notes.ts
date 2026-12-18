import type { CallNote } from './live-call';

export type PersonalNote = CallNote & { kind: 'Personal note'; at: number };
export type NoteChange = { note: PersonalNote; previous?: string; remove?: boolean };
export type ChangePersonalNote = (change: NoteChange) => Promise<void>;
export const personalDraftKey = (id: string) => 'bearings:personal-notes:' + id;

export function isPersonal(note: CallNote): note is PersonalNote {
  return note.kind === 'Personal note' && typeof note.text === 'string' && typeof note.key === 'string'
    && Number.isFinite(note.at) && note.at! >= 0;
}

export function readPersonalDraft(id: string, storage: Pick<Storage, 'getItem'> = sessionStorage): PersonalNote[] {
  const parsed = JSON.parse(storage.getItem(personalDraftKey(id)) ?? '[]');
  return parsed.filter(isPersonal);
}

// Reject stale edits from a compact window rather than overwriting a newer note.
export function changeNotes(notes: CallNote[], { note, previous, remove }: NoteChange): CallNote[] {
  if (!note || !isPersonal(note) || !note.key.startsWith('personal:') || !note.text.trim() || note.text.length > 4000) {
    throw new Error('Check the note and try again.');
  }
  const existing = notes.find(item => item.key === note.key);
  if (existing?.text !== previous || (remove && !existing) || (existing && existing.at !== note.at)) {
    throw new Error('This note changed. Check the latest version and try again.');
  }
  if (remove) return notes.filter(item => item !== existing);
  const next: PersonalNote = { kind: 'Personal note', text: note.text, key: note.key, at: note.at };
  return existing ? notes.map(item => item === existing ? next : item) : [...notes, next];
}
