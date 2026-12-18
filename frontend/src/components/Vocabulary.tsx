'use client';

import { useEffect, useMemo, useState } from 'react';
import { BookOpen, LockKeyhole, Plus, X } from 'lucide-react';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './ui/dialog';
import { Input } from './ui/input';
import { editVocabulary, effectiveTerms, loadVocabulary, vocabularyChanged, type Vocabulary, type VocabularyEdit, type Scope } from '@/lib/vocabulary';

export function useVocabulary(meeting?: string, projectId?: string, name?: string, suggestions?: string[]) {
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(n => n + 1);
    window.addEventListener(vocabularyChanged, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(vocabularyChanged, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return useMemo(() => {
    if (typeof window === 'undefined') return;
    try { return loadVocabulary(meeting, projectId, name, suggestions); }
    catch { return undefined; }
  }, [meeting, projectId, name, suggestions, revision]);
}

export function VocabularyEditor({ value, send, close }: {
  value?: Vocabulary;
  send?: (edit: VocabularyEdit) => void;
  close?: () => void;
}) {
  const [scope, setScope] = useState<Scope>('personal');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  if (!value) return <p role="status">Local vocabulary unavailable.</p>;
  const terms = effectiveTerms(value);
  const active = new Set(terms.map(t => t.toLowerCase()));
  const all = new Set([...value.personal, ...value.project, ...value.session].map(t => t.toLowerCase()));
  const suggestions = value.suggestions.filter(t => !all.has(t.toLowerCase()));
  function update(term: string, remove = false) {
    if (!value) return;
    try {
      const edit = { scope, term, remove, projectId: value.projectId };
      const message = send ? send(edit) : editVocabulary(value, edit);
      setError(message || '');
      if (!message && !remove) setDraft('');
    } catch { setError('Could not save vocabulary on this device.'); }
  }
  return <section className="space-y-3 text-sm" aria-label="Custom vocabulary">
    {close && <div className="flex items-center justify-between"><h2 className="flex gap-2 items-center font-semibold"><BookOpen size={17} />Vocabulary</h2>
      <Button size="icon" variant="ghost" aria-label="Close vocabulary" onClick={close}><X /></Button></div>}
    <p>Help Parakeet and Whisper spell names and specialized terms in live captions and the final transcript.</p>
    {(value.meeting || value.projectId) && <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
      {(['personal','project','session'] as const).filter(s => s !== 'session' || value.meeting).map(s => <Button key={s} variant="ghost" size="sm"
        className="flex-1 capitalize aria-pressed:bg-background aria-pressed:text-primary" aria-pressed={scope === s}
        onClick={() => {setScope(s); setDraft(''); setError('');}}>{s}</Button>)}
    </div>}
    <p className="break-words">{scope === 'personal' ? 'For every session on this device.' : scope === 'session' ? 'Only for this session. Changes apply to upcoming captions.'
      : value.projectId ? 'For sessions linked to ' + value.projectName + '.' : 'Link a project folder or a Codex project in Linked materials first.'}</p>
    {(scope !== 'project' || value.projectId) && <>
      <form className="flex gap-2" onSubmit={event => {event.preventDefault(); update(draft);}}>
        <Input aria-label="New term" placeholder="Name or term" maxLength={50} value={draft} onChange={e => setDraft(e.target.value)} />
        <Button type="submit" disabled={!draft.trim()}>Add</Button>
      </form>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {value[scope].map(t => <button type="button" className="flex max-w-full items-center gap-2 rounded-lg border bg-background px-2 py-1.5" key={t}
          aria-label={'Remove ' + t} onClick={() => update(t, true)}><span className="break-all">{t}{!active.has(t.toLowerCase()) && ' (inactive)'}</span><X size={14} className="shrink-0" /></button>)}
      </div>
    </>}
    {scope === 'session' && suggestions.length > 0 && <><h3 className="font-semibold">From linked materials</h3>
      <div className="flex flex-wrap gap-1">{suggestions.map(t => <Button key={t} size="sm" variant="outline"
        className="h-auto max-w-full whitespace-normal break-all" onClick={() => update(t)}><Plus size={14} />{t}</Button>)}</div></>}
    <p className="flex items-center gap-2 border-t pt-3 text-xs" role="status"><LockKeyhole size={14} />{terms.length} of {all.size} terms active · On this device</p>
    {terms.length < all.size && <p>The active vocabulary is full. Session terms take priority, then project and personal terms.</p>}
  </section>;
}

export function PersonalVocabulary({collapsed}: {collapsed: boolean}) {
  const value = useVocabulary();
  return <Dialog><DialogTrigger asChild>
    <button type="button" className="bearings-side-link" aria-label="Vocabulary"><BookOpen />{!collapsed && 'Vocabulary'}</button>
  </DialogTrigger><DialogContent className="max-h-[85vh] overflow-auto">
    <DialogTitle>Personal vocabulary</DialogTitle><VocabularyEditor value={value} />
  </DialogContent></Dialog>;
}
