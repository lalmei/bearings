import type { CallHighlight, CallResult, LiveCallTurn } from './call-helper';

export const COMPACT_CALL_CHANNEL = 'bearings-live-call';
export type CallReply = {
  key: string;
  highlight: CallHighlight;
  heard: string;
  at?: number;
  status: 'checking' | 'answer' | 'missing' | 'incomplete' | 'unavailable';
  result?: CallResult;
};
export type CallNote = {
  key: string;
  kind: 'Decision' | 'Commitment' | 'Open question' | 'Saved suggestion';
  text: string;
  at?: number;
  reply?: CallReply;
};
export type CompactCallSnapshot = {
  meeting: string | null;
  active: CallReply | null;
  pinned: CallReply | null;
  queued: number;
  paused: boolean;
  notes: CallNote[];
};
export type CompactCallAction = 'sync' | 'next' | 'pin' | 'pinned' | 'pause' | 'save';

export function formatCallTime(at: number) {
  return [Math.floor(at / 60), Math.floor(at % 60)].map(value => String(value).padStart(2, '0')).join(':');
}

export function captureCallNotes(turn: LiveCallTurn, key: string): CallNote[] {
  if (turn.is_partial) return [];
  return Array.from(turn.text.matchAll(/[^.!?]+[.!?]?/g)).flatMap((clause, index) => {
    const text = clause[0].trim();
    let kind: CallNote['kind'] | undefined;
    if (/^(?:agreed[, ]|we (?:agreed|decided)|(?:okay[, ]+)?let['’]s (?:use|go with|start|keep))\b/i.test(text)) kind = 'Decision';
    else if (/^(?:i['’]ll|i will|we['’]ll|we will|[\p{Lu}][\p{L}’-]+ will)\s+(?:send|share|check|follow|confirm|schedule|update|deliver|own|handle|prepare|take)\b/u.test(text)) kind = 'Commitment';
    else if (/\b(?:still (?:need|open|unclear)|to be confirmed|has not been assigned|owner is open)\b/i.test(text)) kind = 'Open question';
    return kind ? [{ key: key + ':' + index, kind, text, at: turn.audio_start_time }] : [];
  });
}

const noteStorageKey = (id: string) => 'bearings-call-notes:' + id;

export function saveLiveCallNotes(recordingId: string, notes: CallNote[]) {
  try { sessionStorage.setItem(noteStorageKey(recordingId), JSON.stringify(notes)); } catch { /* Leave live notes available in memory. */ }
}

export function retainLiveCallNotes(recordingId: string | null, meetingId: string) {
  if (!recordingId) return;
  try {
    const key = noteStorageKey(recordingId);
    const notes = sessionStorage.getItem(key);
    if (notes) {
      localStorage.setItem(noteStorageKey(meetingId), notes);
      sessionStorage.removeItem(key);
    }
  } catch { /* Storage errors must not interrupt meeting persistence. */ }
}

export function readLiveCallNotes(meetingId: string): CallNote[] {
  try {
    const result = JSON.parse(localStorage.getItem(noteStorageKey(meetingId)) ?? '[]');
    return Array.isArray(result) ? result : [];
  } catch { return []; }
}
