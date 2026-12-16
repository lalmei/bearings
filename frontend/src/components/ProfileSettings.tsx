'use client';

import { useId, useState } from 'react';
import { useConfig } from '@/contexts/ConfigContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function ProfileSettings() {
  const { displayName, saveDisplayName } = useConfig();
  const [draftName, setDraftName] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'error' | null>(null);
  const nameId = useId();
  const name = draftName ?? displayName;

  return (
    <section className="grid gap-3 rounded-lg border bg-card p-6 text-card-foreground">
      <h2 className="text-lg font-semibold">Profile</h2>
      <form
        className="grid gap-2"
        onSubmit={event => {
          event.preventDefault();
          const saved = saveDisplayName(name);
          setSaveStatus(saved ? 'saved' : 'error');
          if (saved) setDraftName(null);
        }}
      >
        <label htmlFor={nameId} className="text-sm font-medium">Display name</label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={nameId}
            className="w-full max-w-72"
            autoComplete="off"
            placeholder="Your name"
            maxLength={80}
            value={name}
            onChange={event => {
              setDraftName(event.currentTarget.value);
              setSaveStatus(null);
            }}
          />
          <Button type="submit" className="shrink-0" disabled={name.trim() === displayName}>Save</Button>
        </div>
        {saveStatus === 'error' ? (
          <p role="alert" className="text-sm text-destructive">Couldn’t save your name. Try again.</p>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">{saveStatus === 'saved' && 'Name saved.'}</p>
        )}
      </form>
    </section>
  );
}
