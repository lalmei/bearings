import { callTerms, callTurnKey, mergeCallTurns, type LiveCallTurn } from './call-helper';
import type { CallNote } from './live-call';

type Line = { text: string; at?: number };
export type CatchUp = { earlier?: Line; earlierLead?: Line; now?: Line; lead?: Line; open?: Line; more?: Line[] };
type QuestionType = 'person' | 'time' | 'place' | 'choice' | 'yesNo' | 'other';
type Pending = { note: CallNote; type: QuestionType; terms: Set<string>; position: number };

const filler = /^(?:(?:oh|um|uh|hmm|yeah|yep|yes|no|okay|ok|right|sure|thanks|cool|got it|sounds good|uh huh|mm hmm)[\s,.!?-]*)+$/i;
const uncertain = /\b(?:maybe|might|not sure|no idea|don't know|do not know|probably|possibly|not yet|depends|if we|still deciding|haven't decided)\b/i;
const timeValue = /\b(?:noon|midnight|today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}:\d\d|(?:at|around|by|after|before) (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\b/i;
const volunteering = /\b(?:[Ii](?:'ll| will| can)|[Ww](?:'ll| will)|[\p{Lu}][\p{L}'-]+ (?:will|can|is going to))\s+(?:bring|take|own|handle|drive|pick|send|book|make|get|carry|cook|lead|do|organize|cover)\b/u;
const generic = new Set(['time','place','meet','meeting','will','bring','handle','take','own','owns','owner','there','anyone','someone','need','still','are','was','does','want','going','should','would','any','one','which','what','where','when','who','can','shall','about','could','start','starts']);
const termsOf = (text: string) => callTerms(text).filter(term => !generic.has(term));
const spoken = (text: string) => text.replace(/’/g, "'");

function questionType(text: string): QuestionType | undefined {
  text = text.replace(/^(?:does anyone know|do you know|can (?:you|anyone) remember)\s+/i, '');
  if (!text.endsWith('?') && /^(?:when|where|what|how) (?:we|i|you|they|he|she)\b/i.test(text)) return;
  if (/^who\b|\b(?:owner is open|still need someone to)\b/i.test(text)) return 'person';
  if (/^(?:when\b|what (?:time|day|date)\b)/i.test(text)) return 'time';
  if (/^(?:where\b|which (?:place|park|station)\b)/i.test(text)) return 'place';
  if (/\bor\b/i.test(text) && (text.endsWith('?') || /^which\b/i.test(text))) return 'choice';
  if (/^(?:can|could|will|would|should|shall|did|do|does|is|are|have|has) (?:we|you|they|it|the|there)\b/i.test(text)) return 'yesNo';
  if (text.endsWith('?') || /^(?:what|how|which)\b/i.test(text) || /\b(?:still (?:need|open|unclear)|to be confirmed|has not been assigned)\b/i.test(text)) return 'other';
}

function answerScore(q: Pending, text: string, terms: Set<string>, position: number): number {
  if (q.type !== 'yesNo' && /\b(?:no|not|never|can't|cannot|won't|don't|doesn't|isn't|couldn't|hasn't)\b/i.test(text)) return 0;
  const hits = [...q.terms].filter(term => terms.has(term)).length;
  const next = position === q.position + 1;
  if (!next && !hits) return 0;
  let supported = false;
  switch (q.type) {
    case 'person':
      supported = (hits > 0 && (volunteering.test(text) || /^(?:[\p{Lu}][\p{L}'-]+ )+(?:owns|leads|handles|is bringing|is driving|is responsible for)\b/u.test(text)))
        || (next && /^(?:i(?:'ll| will| can) (?:do (?:it|that)|take (?:it|that)|bring (?:it|them))|i can|i do|me)[.!]?$/i.test(text));
      break;
    case 'time':
      if (next && /^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})(?: o'clock| (?:am|pm))?[.!]?$/i.test(text)) return 2;
      supported = timeValue.test(text) && (hits > 0 || (next && /^(?:at |around |by |after |before |on |this |next |\d|noon|midnight|tomorrow|tonight|today|mon|tues|wed|thurs|fri|sat|sun)/i.test(text)));
      break;
    case 'place':
      supported = (next && /^(?:(?:let's|we'll) meet |(?:they're|it's|it is) )?(?:at|in|on|under|outside|inside|by|near) (?!\d|noon|midnight|least\b)/i.test(text) && !timeValue.test(text))
        || (hits > 0 && /\b(?:meet|meeting|it's|it is|is|will be) (?:at|in|outside|inside|by|near)\b/i.test(text));
      break;
    case 'choice': {
      // Require an option to be named, rather than matching just the subject.
      const options = q.note.text.replace(/[?!.]+$/, '').split(/\bor\b/i);
      const lastOption = options.at(-1)?.trim().toLowerCase();
      const firstOption = options[0].trim().split(/\s+/).at(-1)?.toLowerCase();
      const lower = text.toLowerCase().replace(/[.!]+$/, '');
      supported = [firstOption, lastOption].some(option => option && (lower === option || lower.startsWith(option + ',') || lower.endsWith(' ' + option)));
      break;
    }
    case 'yesNo':
      supported = next && /^(?:yes|yep|yeah|no|nope)\b/i.test(text);
      break;
    case 'other':
      supported = (next && /^why\b/i.test(q.note.text) && /^because\b/i.test(text))
        || (hits >= 2 && /\b(?:because|means|is called|is named)\b/i.test(text));
      break;
  }
  // A shared topic alone cannot distinguish two competing questions.
  return supported ? 1 + hits * 2 : 0;
}

function noteKind(text: string): CallNote['kind'] | undefined {
  if (/^(?:agreed[, ]|we (?:agreed|decided)|(?:okay[, ]+)?let's (?:use|go with|start|keep))\b/i.test(text)) return 'Decision';
  if (/^(?:i'll|i will|we'll|we will|[\p{Lu}][\p{L}'-]+ will)\s+(?:send|share|check|follow|confirm|schedule|update|deliver|own|handle|prepare|take|bring|drive|book)\b/iu.test(text)) return 'Commitment';
}

// Work from the corrected, finalized captions every time. A correction removes
// the old evidence just as it does in the transcript.
export function readConversation(turns: LiveCallTurn[]): { notes: CallNote[]; catchUp: CatchUp } {
  const notes: CallNote[] = [];
  const pending: Pending[] = [];
  const recent: Line[] = [];
  let position = 0;
  let latestPair: { question: Line; answer: Line } | undefined;
  for (const turn of mergeCallTurns(turns)) {
    if (turn.is_partial) continue;
    const clauses = turn.text.match(/[^!?]+?(?:[!?]+|\.+(?=\s|$)|$)/g) ?? [];
    for (const [index, clause] of clauses.entries()) {
      const text = clause.trim();
      if (!text) continue;
      const normalized = spoken(text);
      const line = { text, at: turn.audio_start_time };
      const key = callTurnKey(turn) + ':' + index;
      const type = questionType(normalized);
      position++;
      let resolved = false;
      if (type) {
        const note: CallNote = { ...line, key, kind: 'Open question' };
        notes.push(note);
        const terms = new Set(termsOf(text));
        const prior = recent.at(-1);
        if (terms.size === 0 && prior && /\b(?:it|that|them)\b/i.test(text)) {
          for (const term of termsOf(prior.text)) terms.add(term);
        }
        pending.push({ note, type, position, terms });
      } else {
        if (pending.length && !uncertain.test(normalized)) {
          const terms = new Set(termsOf(text));
          let best: Pending | undefined;
          let score = 0;
          for (const q of pending.slice(-32)) {
            const candidate = answerScore(q, normalized, terms, position);
            if (candidate > score) { best = q; score = candidate; }
            else if (candidate === score) best = undefined;
          }
          if (best) {
            best.note.kind = 'Answered question';
            best.note.answer = line;
            pending.splice(pending.indexOf(best), 1);
            latestPair = { question: { text: best.note.text, at: best.note.at }, answer: line };
            resolved = true;
          }
        }
        const kind = noteKind(normalized);
        if (kind) notes.push({ ...line, key, kind });
      }
      if (resolved || !filler.test(text)) {
        recent.push(line);
        if (recent.length > 12) recent.shift();
      }
    }
  }
  const now = recent.at(-1);
  if (!now) return { notes, catchUp: {} };
  const withinWindow = (line: Line) => now.at === undefined || line.at === undefined || now.at - line.at <= 120;
  const question = latestPair?.answer === now ? latestPair.question : undefined;
  const earlierLines = recent.slice(0, -1).filter(line => withinWindow(line) && line.text !== question?.text);
  // Prefer the last grounded exchange before the current remark, including an
  // answer that arrived several turns after its question.
  const shift = recent.map(line => /^(?:anyway|speaking of|on another note|changing (?:the )?subject|back to|as for)\b/i.test(line.text)).lastIndexOf(true);
  const lead = shift >= 0 && recent[shift] !== now && withinWindow(recent[shift]) ? recent[shift] : undefined;
  const earlier = shift > 0 && withinWindow(recent[shift - 1]) ? recent[shift - 1]
    : latestPair && latestPair.answer !== now && earlierLines.includes(latestPair.answer)
      ? latestPair.answer : earlierLines.at(-1);
  const beforeEarlier = earlier ? recent[recent.indexOf(earlier) - 1] : undefined;
  const earlierLead = latestPair && earlier === latestPair.answer ? latestPair.question
    : earlier && /^(?:she|he|they|it|that|those)\b/i.test(earlier.text) && beforeEarlier && withinWindow(beforeEarlier) ? beforeEarlier : undefined;
  const open = pending.at(-1)?.note;
  const catchUp: CatchUp = { now, lead: question ?? lead, earlier: earlier === lead ? undefined : earlier, earlierLead };
  const displayed = new Set([now.text, catchUp.lead?.text, catchUp.earlier?.text, earlierLead?.text]);
  if (open && withinWindow(open) && !displayed.has(open.text)) {
    catchUp.open = { text: open.text, at: open.at };
    displayed.add(open.text);
  }
  catchUp.more = recent.filter(line => withinWindow(line) && !displayed.has(line.text)).slice(-4);
  return { notes, catchUp };
}
