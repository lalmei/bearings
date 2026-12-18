import { personalDraftKey, readPersonalDraft, type PersonalNote } from './personal-notes';
import type { RecordingInputLevels } from '@/services/recordingService';
import type { TranscriptSegmentData } from '@/types';
import type { Vocabulary } from './vocabulary';
import { invoke } from '@tauri-apps/api/core';
import type { CallHighlight, CallResult, LiveCallTurn } from './call-helper';

import { readConversation, type CatchUp } from './conversation';

export const COMPACT_CALL_CHANNEL = 'bearings-live-call';
export type CallReply = {
  key: string;
  highlight: CallHighlight;
  heard: string;
  at?: number;
  status: 'checking' | 'answer' | 'missing' | 'incomplete' | 'unavailable';
  provider?: 'Codex';
  answeredInConversation?: boolean;
  result?: CallResult;
};
export type CallNote = {
  key: string;
  kind: 'Decision' | 'Commitment' | 'Open question' | 'Answered question' | 'Saved suggestion' | 'Starred line' | 'Audio interruption' | 'Personal note';
  interruptedInput?: keyof RecordingInputLevels;
  text: string;
  at?: number;
  answer?: { text: string; at?: number };
  reply?: CallReply;
};
export type CompactCallSnapshot = {
  meeting: string | null;
  active: CallReply | null;
  pinned: CallReply | null;
  queued: number;
  paused: boolean;
  notes: CallNote[];
  catchUp?: CatchUp;
  vocabulary?: Vocabulary;
  lines?: TranscriptSegmentData[];
  personal?: PersonalNote[];
};
export type CompactCallAction = 'sync' | 'next' | 'pin' | 'pinned' | 'pause' | 'save';

export function formatCallTime(at: number) {
  return [Math.floor(at / 60), Math.floor(at % 60)].map(value => String(value).padStart(2, '0')).join(':');
}

// Repeated polls for the same outage should produce a single saved note.
export function trackInterruptions(notes: CallNote[], inputs: RecordingInputLevels, elapsed: number) {
  let result = notes;
  for (const source of ['microphone', 'system'] as const) {
    const input = inputs[source];
    const pending = result.find(note => note.interruptedInput === source);
    if (input.interrupted && !pending) {
      const at = Math.max(0, elapsed - (input.interrupted_for ?? 0));
      const name = source === 'microphone' ? 'Microphone' : 'System audio';
      result = [...result, {
        key: `interruption:${source}:${at}`, kind: 'Audio interruption',
        text: name + ' interrupted.', at, interruptedInput: source,
      }];
    } else if (pending && !input.interrupted && (input.status === 'quiet' || input.status === 'receiving')) {
      result = result.map(note => note !== pending ? note : {
        ...note, interruptedInput: undefined, text: note.text + ' Restored at ' + formatCallTime(elapsed) + '.',
      });
    }
  }
  return result;
}

export function withConversationAnswer(reply: CallReply | null, notes: CallNote[]): CallReply | null {
  if (!reply) return null;
  const note = notes.find(item => item.answer && item.key.slice(0, item.key.lastIndexOf(':')) === reply.key
    && item.text === reply.heard);
  if (!note?.answer) return reply;
  const { text, at } = note.answer;
  return { ...reply, provider: undefined, status: 'answer', answeredInConversation: true, result: {
    kind: 'brief', topic: 'Answered in the conversation', advice: text, sources: [{
      id: 1, name: 'Conversation', line: 1, heading: at === undefined ? 'Later reply' : formatCallTime(at), excerpt: text,
    }],
  } };
}

const noteStorageKey = (id: string) => 'bearings-call-notes:' + id;

export function saveLiveCallNotes(recordingId: string, notes: CallNote[]) {
  try { sessionStorage.setItem(noteStorageKey(recordingId), JSON.stringify(notes)); } catch { /* Leave live notes available in memory. */ }
}

export async function retainLiveCallNotes(
  recordingId: string | null, meetingId: string, transcripts: LiveCallTurn[],
  save = (notes: CallNote[]) => invoke<void>('call_helper_save_notes', { meetingId, notes }),
  storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage,
) {
  const key = recordingId ? noteStorageKey(recordingId) : null;
  const draft: CallNote[] = key ? JSON.parse(storage.getItem(key) ?? '[]') : [];
  const personal = recordingId ? readPersonalDraft(recordingId, storage) : [];
  const notes = [...personal, ...readConversation(transcripts).notes, ...draft.filter(note => note.kind === 'Saved suggestion' || note.kind === 'Starred line' || note.kind === 'Audio interruption')];
  if (notes.length) {
    await save(notes);
  }
  if (key) storage.removeItem(key);
  if (recordingId) storage.removeItem(personalDraftKey(recordingId));
}

export function readLiveCallNotes(meetingId: string) {
  return invoke<CallNote[]>('call_helper_read_notes', { meetingId });
}
