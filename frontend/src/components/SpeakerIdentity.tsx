'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';

type Person = { id: string; name: string; remembered: boolean };
export type Speakers = {
  people: Person[];
  confirmed: Record<string, string>;
  suggested: Record<string, string>;
  ready: string[];
  available: boolean;
};
type Selection = { scope: string; track: string; trigger: HTMLButtonElement };
type Quote = { title: string; date: string; at: number | null; text: string; commitment: boolean };

function personLabel(person: Person, people: Person[]) {
  return people.some(p => p.id !== person.id && p.name === person.name)
    ? person.name + ' · ' + person.id.slice(0, 6) : person.name;
}

export function speakerName(data: Speakers | undefined, track: string) {
  if (!data) return track;
  const confirmed = data.confirmed[track];
  const person = data.people.find(p => p.id === (confirmed || data.suggested[track]));
  return person ? personLabel(person, data.people) + (confirmed ? '' : '?') : track;
}

export function useSpeakerIdentity(scope?: string, live = false, onSaved?: () => Promise<void>) {
  const [result, setResult] = useState<{ scope: string; data: Speakers }>();
  const [selection, setSelection] = useState<Selection>();
  const generation = useRef(0);
  const data = scope === result?.scope ? result?.data : undefined;
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    if (!scope) return;
    try {
      const next = await invoke<Speakers>('speaker_state', { scope });
      if (request === generation.current) setResult({ scope, data: next });
    } catch {
      if (request === generation.current) toast.error('Couldn’t load speaker names.');
    }
  }, [scope]);

  useEffect(() => {
    setSelection(undefined);
    let disposed = false;
    const subscription = live && scope ? listen<string>('speaker-voice-ready', event => {
      if (!disposed && event.payload === scope) void refresh();
    }) : undefined;
    void refresh();
    return () => {
      disposed = true;
      generation.current++;
      void subscription?.then(stop => stop()).catch(() => {});
    };
  }, [refresh, live, scope]);

  const open = useCallback((track: string, trigger: HTMLButtonElement) => {
    if (scope) {
      setSelection({ track, scope, trigger });
      void refresh();
    }
  }, [scope, refresh]);
  const editor = selection && selection.scope === scope && data && (
    <SpeakerEditor selection={selection} data={data} live={live}
      close={() => setSelection(undefined)}
      saved={async () => {
        setSelection(undefined);
        await refresh();
        await onSaved?.();
      }} />
  );
  return { data, open, editor, refresh };
}

function SpeakerEditor({ selection, data, live, close, saved }: {
  selection: Selection; data: Speakers; live: boolean; close: () => void; saved: () => Promise<void>;
}) {
  const { track, scope, trigger } = selection;
  const initial = data.confirmed[track] || data.suggested[track];
  const [person, setPerson] = useState(initial || '');
  const [name, setName] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = !live || data.ready.includes(track);
  const selected = data.people.find(p => p.id === person);

  async function submit(clear: boolean) {
    setBusy(true);
    setError('');
    try {
      await invoke('identify_speaker', {
        scope, track, personId: clear ? null : person || null,
        name: clear || person ? null : name.trim(), remember: !clear && remember,
      });
      await saved();
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="bearings-quick-show" onCloseAutoFocus={event => {
      if (trigger.isConnected) { event.preventDefault(); trigger.focus(); }
    }}>
      <DialogTitle>Identify speaker</DialogTitle>
      <DialogDescription>Apply a name to {track} throughout this session. Choose an existing person to connect their previous conversations.</DialogDescription>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void submit(false); }}>
        {data.people.length > 0 && <label className="grid gap-1">Person
          <select className="rounded-md border bg-background p-2" value={person} onChange={e => {
            setPerson(e.target.value);
            setRemember(false);
          }}>
            <option value="">New person</option>
            {data.people.map(p => <option key={p.id} value={p.id}>{personLabel(p, data.people)}
              {data.suggested[track] === p.id ? ' (suggested)' : ''}</option>)}
          </select>
        </label>}
        {!person && <label className="grid gap-1">Speaker name
          <input className="rounded-md border bg-background p-2" value={name} maxLength={64} required
            onChange={event => setName(event.target.value)} />
        </label>}
        {data.available && <div className="grid gap-1">
          <label><input type="checkbox" disabled={!ready} checked={remember} onChange={e => setRemember(e.target.checked)} />{' '}
            {selected?.remembered ? 'Add this voice sample' : 'Remember voice on this Mac'}</label>
          <p className="text-sm text-muted-foreground">{ready
            ? 'With permission, save a local voiceprint for future suggestions. Forget voices in Settings.'
            : 'Waiting for four seconds of clear speech. You can save the name now.'}</p>
        </div>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <DialogFooter>
          {initial && <Button type="button" variant="ghost" disabled={busy} onClick={() => void submit(true)}>Use {track}</Button>}
          <Button type="submit" disabled={busy || !(selected || (!person && name.trim()))}>{busy ? 'Saving…' : 'Save name'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function SpeakerHistory({ data, scope, active }: { data?: Speakers; scope: string; active?: string }) {
  const people = data?.people.filter(p => Object.values(data.confirmed).includes(p.id)) ?? [];
  const [selected, setSelected] = useState('');
  // An unknown speaker must not silently select somebody else's history.
  const pinned = people.find(p => p.id === selected);
  const person = pinned ?? people.find(p => p.id === active);
  const id = person?.id;
  const [history, setHistory] = useState<{ id: string; quotes?: Quote[]; failed?: boolean }>();
  useEffect(() => {
    if (!id) { setHistory(undefined); return; }
    let valid = true;
    void invoke<Quote[]>('speaker_history', { scope, personId: id }).then(quotes => {
      if (valid) setHistory({ id, quotes });
    }).catch(() => { if (valid) setHistory({ id, failed: true }); });
    return () => { valid = false; };
  }, [id, scope]);

  if (!people.length || !data) return null;
  const current = history?.id === id ? history : undefined;
  return <details className="border-t pt-3">
    <summary className="cursor-pointer font-medium">{person ? 'Previously with ' + personLabel(person, data.people) : 'Previous conversations'}</summary>
    <select aria-label="Previous conversations with" className="mt-2 w-full rounded-md border bg-background p-1"
      value={pinned?.id ?? ''} onChange={e => setSelected(e.target.value)}>
      <option value="">Follow speaker</option>
      {people.map(p => <option key={p.id} value={p.id}>{personLabel(p, data.people)}</option>)}
    </select>
    {!person ? <p>Choose a person or confirm the current speaker.</p>
      : !current ? <p>Looking up conversations…</p> : current.failed ? <p>Couldn’t load past sessions.</p>
      : !current.quotes?.length ? <p>No earlier conversations with this person.</p>
      : current.quotes.map((quote, i) => <blockquote className="mt-3 break-words" key={i}>
        <p className="text-xs text-muted-foreground">{quote.title} · {quote.date.slice(0, 10)}
          {quote.at != null && ' · ' + Math.floor(quote.at / 60) + ':' + String(Math.floor(quote.at % 60)).padStart(2, '0')}</p>
        {quote.commitment && <strong className="block">Possible commitment</strong>}
        “{quote.text}”
      </blockquote>)}
  </details>;
}

export function RememberedVoices() {
  const { data, refresh } = useSpeakerIdentity('settings');
  const [confirm, setConfirm] = useState('');
  const remembered = data?.people.filter(p => p.remembered) ?? [];
  if (!data || !remembered.length) return null;
  return <section className="grid gap-3 rounded-lg border bg-card p-6 text-card-foreground">
    <h2 className="text-lg font-semibold">Remembered voices</h2>
    <p className="text-sm">Forgetting a voice removes all its local voiceprints. Names in saved transcripts stay in place.</p>
    {remembered.map(person => <div className="flex flex-wrap items-center justify-between gap-2" key={person.id}>
      <span>{personLabel(person, data.people)}</span>
      {confirm === person.id && <Button variant="ghost" onClick={() => setConfirm('')}>Cancel</Button>}
      <Button variant="outline" onClick={async () => {
        if (confirm !== person.id) return setConfirm(person.id);
        try {
          await invoke('forget_voice', { personId: person.id });
          await refresh();
          setConfirm('');
        } catch { toast.error('Couldn’t forget this voice.'); }
      }}>{confirm === person.id ? 'Confirm forget' : 'Forget voice'}</Button>
    </div>)}
  </section>;
}
