import { invoke } from '@tauri-apps/api/core';
import { callTurnKey, mergeCallTurns, type CallHighlight, type CallResult, type LiveCallTurn } from './call-helper';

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
  kind: 'Decision' | 'Commitment' | 'Open question' | 'Saved suggestion' | 'Starred line';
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
    else if (/^(?:[Ii]['’]ll|[Ii] will|[Ww]e['’]ll|[Ww]e will|[\p{Lu}][\p{L}’-]+ will)\s+(?:send|share|check|follow|confirm|schedule|update|deliver|own|handle|prepare|take)\b/u.test(text)) kind = 'Commitment';
    else if (/\b(?:still (?:need|open|unclear)|to be confirmed|has not been assigned|owner is open)\b/i.test(text) || /^who (?:will |is going to )?(?:own|send|handle|take)\w*\b.*\?$/i.test(text)) kind = 'Open question';
    return kind ? [{ key: key + ':' + index, kind, text, at: turn.audio_start_time }] : [];
  });
}

export function collectCallNotes(transcripts: LiveCallTurn[]): CallNote[] {
  return mergeCallTurns(transcripts).flatMap(turn => captureCallNotes(turn, callTurnKey(turn)));
}

const noteStorageKey = (id: string) => 'bearings-call-notes:' + id;

export function saveLiveCallNotes(recordingId: string, notes: CallNote[]) {
  try { sessionStorage.setItem(noteStorageKey(recordingId), JSON.stringify(notes)); } catch { /* Leave live notes available in memory. */ }
}

export async function retainLiveCallNotes(recordingId: string | null, meetingId: string, transcripts: LiveCallTurn[]) {
  const key = recordingId ? noteStorageKey(recordingId) : null;
  const draft: CallNote[] = key ? JSON.parse(sessionStorage.getItem(key) ?? '[]') : [];
  const notes = [...collectCallNotes(transcripts), ...draft.filter(note => note.kind === 'Saved suggestion' || note.kind === 'Starred line')];
  if (notes.length) {
    await invoke('call_helper_save_notes', { meetingId, notes });
  }
  if (key) sessionStorage.removeItem(key);
}

export function readLiveCallNotes(meetingId: string) {
  return invoke<CallNote[]>('call_helper_read_notes', { meetingId });
}
