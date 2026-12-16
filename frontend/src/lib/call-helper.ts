const STOP_WORDS = new Set("about after also and are can could does for from had has have how into just may more now our please she should some than that the their them then there these they this those was were what when where which who will with would you your".split(" "));

export const clip = (text: string, length: number) => Array.from(text).slice(0, length).join("");

export function isAdviceTrigger(text: string): boolean {
  if (/^(?:how are you(?: doing)?|how['’]s it going|can you hear me|you know what)[?.!]*$/i.test(text.trim())) return false;
  const words = text.trim().split(/\s+/);
  if (words.length < 4) return /^(?:who|what|when|where|why|how|which)\b.+\?$/i.test(text.trim()) && words.length >= 2;
  return text.includes("?") || /(?:^|[.!]\s+)\s*(?:(?:and|so|but)\s+)?(?:what|how|why|when|where|who|which|can you|could (?:you|we)|do (?:you|we)|should we|would you|we (?:need to|should)|i(?:'m| am) not sure|let'?s (?:decide|check|look up))\b/i.test(text.trim());
}

function tokens(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(word => !STOP_WORDS.has(word)));
}

export function retrieveNote(notes: string, utterance: string, context = ""): string | undefined {
  // Rank snippets rather than sending the entire note. Query matches dominate
  // recent context, and a context-only match cannot create a citation.
  const query = tokens(utterance);
  const nearby = tokens(context);
  let best: string | undefined;
  let max = 0;
  for (const paragraph of notes.split(/\n\s*\n/)) {
    const words = paragraph.trim().split(/\s+/);
    for (let i = 0; i < words.length; i += 55) {
      const excerpt = clip(words.slice(i, i + 75).join(" "), 560);
      const terms = tokens(excerpt);
      const direct = [...query].filter(word => terms.has(word)).length;
      if (!direct) continue;
      const score = direct * 5 + Math.min(3, [...nearby].filter(word => terms.has(word)).length);
      if (score > max) {
        max = score;
        best = excerpt;
      }
    }
  }
  return best;
}

export type CallSource = { name: string; text: string };
export type CallPassage = { id: number; name: string; line: number; excerpt: string; heading?: string };
type IndexedPassage = CallPassage & { terms: Set<string>; nameTerms: Set<string>; exact: string };
export type CallIndex = { passages: IndexedPassage[]; frequency: Map<string, number> };
type Lookup = { query: string; sources: CallPassage[] };
export type CallResult = {
  kind: 'brief' | 'ask';
  topic: string;
  advice: string;
  followup?: string;
  sources: CallPassage[];
};

const stop = new Set('about after again also and are been but can could did does doing for from had has have here how into just know like let now only our out please really say see she should some take tell than that the their them then there these they thank thanks okay thing think this those too use very was were what when where which who will with would yeah yes you your'.split(' '));
const canonical = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[‐‑‒–—−]/g, '-')
  .replace(/\b(appendix|section)\s*([a-z])(?:[.\s-])*(\d+)\b/g, '$1 $2.$3 $1$2.$3');
export function callTerms(text: string): string[] {
  return [...new Set((canonical(text).match(/[\p{L}\p{N}]+(?:[-./][\p{L}\p{N}]+)*/gu) ?? [])
    .filter(word => (word.length >= 3 || /\d/.test(word)) && !stop.has(word))
    .flatMap(word => [word, ...word.split(/[-./]/).filter(part => part.length >= 3)])
    .filter(word => word.length <= 60))];
}

export function indexCallSources(sources: CallSource[]): CallIndex {
  const passages: IndexedPassage[] = [];
  const frequency = new Map<string, number>();
  const add = (name: string, line: number, excerpt: string, heading?: string) => {
    const terms = new Set(callTerms((heading || "") + " " + excerpt));
    if (!terms.size) return;
    for (const term of terms) frequency.set(term, (frequency.get(term) ?? 0) + 1);
    passages.push({ id: passages.length + 1, name: clip(name, 160), line, heading, excerpt, exact: canonical((heading || "") + " " + excerpt), terms, nameTerms: new Set(callTerms(name.replace(/[_-]/g, ' '))) });
  };
  for (const { name, text } of sources) {
    const rows = text.split(/\r?\n/);
    const isTable = /\.(csv|tsv)$/i.test(name);
    const header = isTable ? clip(rows[0] ?? '', 200) : '';
    if (isTable) {
      for (let i = 1; i < rows.length; i++) {
        if (rows[i].trim()) add(name, i + 1, clip(header + '\n' + rows[i], 560));
      }
      continue;
    }
    let block = '';
    let start = 1;
    let heading: string | undefined;
    for (const [i, row] of rows.entries()) {
      const title = row.match(/^#{1,6}\s+(.+)/)?.[1] ?? row.match(/^\\(?:sub)*section\*?\{([^}]+)/)?.[1];
      if (!row.trim() || block.length + row.length > 540 || title) {
        if (block.trim()) add(name, start, block.trim(), heading);
        block = '';
        start = i + 1;
      }
      if (title) { heading = clip(title.trim(), 120); start = i + 2; continue; }
      if (!row.trim()) { start = i + 2; continue; }
      if (row.length > 540) {
        for (let offset = 0; offset < row.length; offset += 460) {
          add(name, i + 1, row.slice(offset, offset + 540), heading);
        }
        start = i + 2;
      } else {
        block += (block ? '\n' : '') + row;
      }
    }
    if (block.trim()) add(name, start, block.trim(), heading);
  }
  return { passages, frequency };
}

export function lookupCallContext(index: CallIndex, utterance: string, recent: string, focus?: string): Lookup {
  const generic = new Set(['document', 'report', 'file', 'paper', 'section', 'appendix', 'page', 'find', 'say', 'cover', 'mention', 'talk']);
  const query = callTerms(utterance).filter(term => !generic.has(term));
  const nearby = callTerms(recent).filter(term => !generic.has(term)).slice(-32);
  const namedSection = query.find(term => /^(appendix|section)[a-z]\.\d+$/.test(term));
  const documentRequest = /\b(?:brief|document|report|file|paper|section|appendix|page|cite|source|where (?:is|does|did|can))\b/i.test(utterance);
  const contextNamesMaterial = /\b(?:brief|document|report|file|paper|policy|notes)\b/i.test(recent);
  const borrowContext = documentRequest || (contextNamesMaterial && isAdviceTrigger(utterance)) || (/\b(?:it|that|this)\b/i.test(utterance) && isAdviceTrigger(utterance));
  const queryText = canonical(utterance);
  const phrase = [...new Set([...query, ...(borrowContext ? nearby.slice(-7) : [])])].slice(0, 14).join(' ');
  const ranked = index.passages.flatMap(passage => {
    if (focus && focus !== passage.name) return [];
    const matched = query.filter(term => passage.terms.has(term));
    const contextHits = nearby.filter(term => passage.terms.has(term));
    const nameHits = [...new Set([...query, ...nearby])].filter(term => passage.nameTerms.has(term));
    // Prior speech can resolve "where in the report?" but only with distinct
    // context words or explicit source selection. Never return a random page.
    const identifier = matched.some(term => /[a-z]/i.test(term) && /\d/.test(term)
      && queryText.includes(term) && passage.exact.includes(term));
    const contextSupports = borrowContext && Boolean(contextHits.length >= 2 || (matched.length && (contextHits.length || focus)));
    if (matched.length < 2 && !identifier && !contextSupports) return [];
    const phraseHit = ['real-virtual', 'double-real', 'double-virtual'].some(term => borrowContext && canonical(recent).includes(term) && passage.exact.includes(term));
    const score = (identifier ? 10 : 0) + (phraseHit ? 6 : 0) + matched.reduce((n, term) =>
      n + 2 + Math.log1p(index.passages.length / (index.frequency.get(term) || 1)), 0)
      + contextHits.slice(0, 6).reduce((n, term) => n + (borrowContext ? 1.0 + Math.log1p(index.passages.length / (index.frequency.get(term) || 1)) * 0.6 : 0.3), 0)
      + Math.min(nameHits.length, 2) * (documentRequest ? 1.2 : 0.3);
    return [{ passage, score }];
  }).sort((a, b) => b.score - a.score);
  let selected = ranked.slice(0, 3).map(item => item.passage);
  const anchored = namedSection && selected.find(p => p.terms.has(namedSection));
  if (anchored) {
    const adjacents = index.passages.filter(p => p.name === anchored.name && p.id > anchored.id && p.id <= anchored.id + 2);
    selected = [anchored, ...adjacents];
  }
  return { query: phrase, sources: selected.map(({ id, name, line, excerpt, heading }) => ({ id, name, line, excerpt, heading })) };
}

export function shouldReviewCallTurn(text: string, hasSources: boolean): boolean {
  return hasSources || isAdviceTrigger(text) || callTerms(text).length >= 3;
}

export function decodeCallResult(raw: string, candidates: CallPassage[]): CallResult | undefined {
  try {
    const value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
    if (value.kind !== 'brief' && value.kind !== 'ask') return;
    if (typeof value.topic !== 'string' || !value.topic.trim() || typeof value.advice !== 'string' || !value.advice.trim()) return;
    const ids: unknown[] = Array.isArray(value.sources) ? value.sources : [];
    const sources = candidates.filter(candidate => ids.includes(candidate.id));
    if (value.kind === 'brief' && !sources.length) return;
    const followup = typeof value.followup === 'string' && value.followup.trim() ? clip(value.followup.trim(), 240) : undefined;
    return { kind: followup ? 'ask' : value.kind, topic: clip(value.topic.trim(), 80), advice: clip(value.advice.trim(), 500), sources, ...(followup ? { followup } : {}) };
  } catch { return; }
}

export type LiveCallTurn = {
  id: string;
  text: string;
  audio_start_time?: number;
  is_partial?: boolean;
};

export type CallHighlight = {
  turnId: string;
  start: number;
  end: number;
};

export function callTurnKey(turn: LiveCallTurn): string {
  return turn.audio_start_time === undefined ? turn.id : String(turn.audio_start_time);
}

export function mergeCallTurns<T extends LiveCallTurn>(turns: T[]): T[] {
  const unique = new Map<string, T>();
  for (const turn of turns) {
    const key = callTurnKey(turn);
    const previous = unique.get(key);
    if (!previous || previous.is_partial || (!turn.is_partial && turn.text.trim() !== previous.text.trim())) {
      unique.set(key, turn);
    }
  }
  return Array.from(unique.values());
}

export function prepareCallTurn(
  index: CallIndex,
  turn: LiveCallTurn,
  earlier: LiveCallTurn[],
  focus?: string,
): (Lookup & { highlight: CallHighlight; heard: string; context: string }) | undefined {
  if (turn.is_partial || !turn.text.trim()) return;
  const clauses = Array.from(turn.text.matchAll(/[^.!?]+[.!?]?/g));
  const question = clauses.find(clause => isAdviceTrigger(clause[0]));
  const topicReturn = /\b(?:go back to|return to|revisit|pull up|check)\b/i;
  const reference = clauses.find(clause => topicReturn.test(clause[0]) && callTerms(clause[0]).length >= 2);
  const blocker = clauses.find(clause => /\b(?:we(?:'re|’re| are) (?:blocked|stuck)|still (?:unclear|undecided)|no one has (?:confirmed|decided|assigned))\b/i.test(clause[0]));
  const trigger = question ?? reference ?? blocker;
  if (!trigger) return;

  const start = (trigger.index ?? 0) + trigger[0].length - trigger[0].trimStart().length;
  const end = start + trigger[0].trim().length;
  const heard = clip(turn.text.slice(start, end), 580);
  const finalizedEarlier = earlier.filter(item => !item.is_partial);
  const leadIn = turn.text.slice(0, start).trim();
  if (leadIn) finalizedEarlier.push({ ...turn, text: leadIn });
  const context = clip(finalizedEarlier.slice(-4).map(item => item.text).join('\n'), 960);
  const lookup = lookupCallContext(index, heard, context, focus);
  // Look up what participants actually said, including ordinary statements
  // such as “The venue opens at nine.” Keep the most recent match on ties.
  const onCall = finalizedEarlier.slice().reverse().map(item => {
    const at = item.audio_start_time;
    const label = at === undefined ? 'Earlier in this call' :
      [Math.floor(at / 60), Math.floor(at % 60)].map(value => String(value).padStart(2, '0')).join(':');
    return { name: 'Call transcript', text: '## ' + label + '\n' + clip(item.text.trim(), 440) };
  });
  const callPassage = lookupCallContext(indexCallSources(onCall), heard, context).sources[0];
  if (callPassage) {
    const nextId = Math.max(0, ...lookup.sources.map(source => source.id)) + 1;
    lookup.sources = [...lookup.sources.slice(0, 2), { ...callPassage, id: nextId }];
  }
  return { ...lookup, highlight: { turnId: turn.id, start, end }, heard, context };
}

export function suggestWithoutModel(heard: string, sources: CallPassage[]): CallResult {
  const passage = sources[0];
  if (passage) {
    return { kind: 'brief', topic: 'Related passage', advice: '“' + passage.excerpt + '”', sources: [passage] };
  }
  let advice = 'What would help us settle that?';
  if (/\b(?:who|owner|ownership)\b/i.test(heard)) advice = 'Who can take that on and confirm with the group?';
  else if (/\b(?:when|deadline|due|schedule)\b/i.test(heard)) advice = 'Is there a date we can confirm now?';
  else if (/\b(?:blocked|stuck)\b/i.test(heard)) advice = 'What needs to happen first so we can move forward?';
  else if (/\b(?:choose|decide|which|should we)\b/i.test(heard)) advice = 'What matters most when we choose between the options?';
  return { kind: 'ask', topic: 'Clarify', advice, sources: [] };
}
