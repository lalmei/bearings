import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';

export const LIBRARY_HREF = '/?view=library';
export const PLANNED_SESSIONS_HREF = '/?view=library&section=planned';
export const PAST_SESSIONS_HREF = '/?view=library&section=past';
export const NEW_SESSION_HREF = '/?setup=1';
export const PLAN_SESSION_HREF = '/?setup=plan';

export interface PlannedSession {
  id: string;
  title: string;
  scheduledDate: string | null;
}

export function plannedSessionHref(id: string) {
  return `${PLANNED_SESSIONS_HREF}&plan=${encodeURIComponent(id)}`;
}

export function plannedSessionDate(date: string | null) {
  return date ? new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'No date set';
}

export function usePlannedSessions(enabled: boolean) {
  const [sessions, setSessions] = useState<PlannedSession[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [request, setRequest] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setStatus('loading');
    void invoke<PlannedSession[]>('list_planned_sessions').then(
      rows => {
        if (!current) return;
        setSessions(rows);
        setStatus('ready');
      },
      () => { if (current) setStatus('error'); },
    );
    return () => { current = false; };
  }, [enabled, request]);

  return { sessions, status, retry: () => setRequest(previous => previous + 1) };
}
