'use client';

import { invoke } from '@tauri-apps/api/core';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NEW_SESSION_HREF, PLANNED_SESSIONS_HREF } from '@/lib/planned-sessions';

export function PlanSessionForm() {
  const router = useRouter();
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = title.trim();
    if (!name || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await invoke('create_planned_session', { title: name, scheduledDate: date || null });
      router.replace(PLANNED_SESSIONS_HREF);
    } catch (cause) {
      setError(typeof cause === 'string' ? cause : 'Bearings couldn’t save the plan. Try again.');
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="bearings-dashboard">
      <h1>Plan a Session</h1>
      <form className="bearings-plan-form" onSubmit={save}>
        <label>
          Session name
          <Input name="title" value={title} onChange={event => setTitle(event.target.value)}
            maxLength={80} required disabled={saving} />
        </label>
        <label>
          Date (optional)
          <Input name="date" type="date" max="9999-12-31" value={date} onChange={event => setDate(event.target.value)} disabled={saving} />
        </label>
        {error && <p role="alert" className="bearings-helper-error">{error}</p>}
        <div className="bearings-workspace-actions">
          <Button type="submit" disabled={saving || !title.trim()}>{saving ? 'Saving…' : 'Save to Planned'}</Button>
          {!saving && <Button asChild variant="outline"><Link href={NEW_SESSION_HREF}>Cancel</Link></Button>}
        </div>
      </form>
    </div>
  );
}
