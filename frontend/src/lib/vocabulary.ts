export type Scope = 'personal' | 'project' | 'session';
export type Vocabulary = Record<Scope, string[]> & {
  projectName?: string;
  projectId?: string;
  meeting?: string;
  suggestions: string[];
};
export type VocabularyEdit = { scope: Scope; term: string; remove: boolean; projectId?: string };

const prefix = 'bearings:vocabulary:';
const projectKey = (meeting: string) => prefix + 'linked:' + meeting;
const personalKey = prefix + 'personal';
const sessionKey = (meeting: string) => prefix + 'session:' + meeting;
const termsKey = (id: string) => prefix + 'project:' + id;
export const vocabularyChanged = 'bearings-vocabulary-changed';

export function normalizeTerm(value: string) {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

export function effectiveTerms(v: Pick<Vocabulary, Scope>) {
  const seen = new Set<string>();
  const result: string[] = [];
  let bytes = 0;
  for (const term of [...v.session, ...v.project, ...v.personal]) {
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    bytes += new TextEncoder().encode(term).length + (result.length ? 2 : 0);
    if (bytes > 384 || result.length === 40) break;
    result.push(term);
  }
  return result;
}

export function suggestTerms(files: {text: string}[]) {
  const terms = new Set<string>();
  for (const { text } of files) {
    // Only inspect a short local excerpt. Never automatically add extracted text.
    const candidates = text.slice(0, 16000).match(/\b\p{Lu}[\p{L}\d-]{2,35}\b/gu) ?? [];
    for (const term of candidates) {
      if (/[A-Z]/.test(term.slice(1)) || /\d/.test(term)) terms.add(term);
      if (terms.size === 10) return [...terms];
    }
  }
  return [...terms];
}

function read(storage: Storage, key: string): string[] {
  const values: unknown = JSON.parse(storage.getItem(key) ?? '[]');
  return Array.isArray(values) ? values.filter((word): word is string => typeof word === 'string') : [];
}

export function loadVocabulary(meeting?: string, projectId?: string, projectName?: string, suggestions: string[] = []): Vocabulary {
  return {
    personal: read(localStorage, personalKey),
    session: meeting ? read(sessionStorage, sessionKey(meeting)) : [],
    project: projectId ? read(localStorage, termsKey(projectId)) : [],
    meeting, projectId, projectName, suggestions,
  };
}

// A linked project can be picked before the recording has an ID. Keep this
// selection in the main window only and release it when Call Helper unmounts.
let preparedProject: string | undefined;

export function prepareVocabulary(projectId?: string) {
  preparedProject = projectId;
  return () => { preparedProject = undefined; };
}

export function startingVocabulary(): string[] {
  try {
    return effectiveTerms(loadVocabulary(undefined, preparedProject));
  } catch {
    // A storage failure must not prevent recording.
    return [];
  }
}

export function linkVocabulary(meeting: string, projectId?: string) {
  if (projectId) sessionStorage.setItem(projectKey(meeting), projectId);
  else sessionStorage.removeItem(projectKey(meeting));
}

export function editVocabulary(v: Vocabulary, edit: VocabularyEdit) {
  const { scope, remove } = edit;
  const term = normalizeTerm(edit.term);
  if (!term || term.length > 50 || /\p{Cc}/u.test(term)) return 'Enter a term of 1–50 characters.';
  const location: [Storage, string] | null =
    scope === 'personal' ? [localStorage, personalKey]
    : scope === 'project' && v.projectId && edit.projectId === v.projectId ? [localStorage, termsKey(v.projectId)]
    : scope === 'session' && v.meeting ? [sessionStorage, sessionKey(v.meeting)] : null;
  if (!location) return 'This vocabulary is unavailable.';
  const [storage, key] = location;
  const words = read(storage, key);
  if (!remove && words.some(w => w.toLowerCase() === term.toLowerCase())) return 'This term is already here.';
  if (!remove && words.length >= 40) return 'This list already has 40 terms.';
  storage.setItem(key, JSON.stringify(remove ? words.filter(w => w !== term) : [...words, term]));
  window.dispatchEvent(new Event(vocabularyChanged));
}

export function finishVocabulary(meeting: string | null): string[] {
  try {
    const project = meeting && sessionStorage.getItem(projectKey(meeting));
    const words = effectiveTerms(loadVocabulary(meeting ?? undefined, project || undefined));
    if (meeting) {
      sessionStorage.removeItem(sessionKey(meeting));
      sessionStorage.removeItem(projectKey(meeting));
    }
    return words;
  } catch {
    // Storage failures must never prevent automatic transcription.
    return [];
  }
}
