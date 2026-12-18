'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CalendarDays, Video } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { RecordingStartControl } from '@/components/RecordingControls';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { usePlatform } from '@/hooks/usePlatform';
import {
  callApps, canStop, defaultPrompts, loadPrompts, observeCall, savePrompts, subscribePrompts, upcoming,
  type CalendarEvent, type CallApp, type Watch,
} from '@/lib/meeting-prompts';

// Kept only until the window closes. No titles, attendees or URLs.
const dismissed = new Map<string, number>();
const dateTime = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export function MeetingPrompts({ control, disabled, agenda }: {
  control: RefObject<RecordingStartControl | null>; disabled: boolean; agenda: boolean;
}) {
  const platform = usePlatform();
  const { isRecording, isPaused, isStopping, recordingId, pendingControl } = useRecordingState();
  const [prefs, setPrefs] = useState(defaultPrompts);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [apps, setApps] = useState<CallApp[]>([]);
  const [calendarError, setCalendarError] = useState(false);
  const [appError, setAppError] = useState(false);
  const [now, setNow] = useState(0);
  const watched = useRef<Watch | undefined>(undefined);
  const [seconds, setSeconds] = useState<number>();
  const mac = platform === 'macos';
  const checkApps = mac && prefs.detect;
  const checkCalendar = mac && prefs.calendar && !isRecording;

  function keepListening() {
    watched.current = undefined;
    setSeconds(undefined);
  }

  useEffect(() => {
    const refresh = () => setPrefs(loadPrompts());
    refresh();
    return subscribePrompts(refresh);
  }, []);

  useEffect(() => {
    if (!checkCalendar) { setEvents([]); return; }
    let live = true;
    let timer: number;
    async function poll() {
      try {
        const data = await invoke<CalendarEvent[]>('upcoming_calendar_events', { request: false, titles: prefs.titles });
        if (!live) return;
        setEvents(data);
        setCalendarError(false);
      } catch {
        if (!live) return;
        setEvents([]);
        setCalendarError(true);
      }
      setNow(Date.now());
      timer = window.setTimeout(poll, 30_000);
    }
    void poll();
    return () => { live = false; window.clearTimeout(timer); };
  }, [checkCalendar, prefs.titles]);

  useEffect(() => {
    if (!checkApps || !prefs.autoStop || !isRecording || isPaused || isStopping ||
        watched.current?.id !== recordingId || (watched.current && prefs.ignored.includes(watched.current.app))) {
      keepListening();
    }
    if (!checkApps || (isRecording && !prefs.autoStop)) { setApps([]); return; }
    let live = true;
    let timer: number;
    const absent = new Map<CallApp, number>();
    let last = 0;
    async function poll() {
      const active = await invoke<CallApp[]>('detected_meeting_apps').catch(() => undefined);
      if (!live) return;
      const current = Date.now();
      setAppError(!active);
      setApps(active ?? []);
      setNow(current);
      if (active) {
        for (const app of callApps) {
          const misses = active.includes(app) ? 0 : (absent.get(app) ?? 0) + 1;
          absent.set(app, misses);
          if (misses >= 3 && dismissed.get(app) === Infinity) dismissed.delete(app);
        }
      }
      const watch = watched.current;
      if (watch && watch.id === recordingId && isRecording && !isPaused && !isStopping) {
        // Restart the warning after sleep, focus loss, a failed read or renewed audio.
        const available = document.visibilityState === 'visible' && document.hasFocus()
          && current - last < 5000 && !pendingControl;
        const next = observeCall(watch, available ? active : undefined, current);
        watched.current = next;
        if (canStop(next, recordingId, active, current)) {
          keepListening();
          control.current?.stopIfCurrent(next.id);
        } else {
          setSeconds(next.deadline ? Math.ceil((next.deadline - current) / 1000) : undefined);
        }
      }
      last = current;
      timer = window.setTimeout(poll, watched.current?.deadline ? 1000 : 2500);
    }
    void poll();
    return () => { live = false; window.clearTimeout(timer); };
  }, [checkApps, prefs, recordingId, isRecording, isPaused, isStopping, pendingControl, control]);

  function dismiss(key: string, until: number) {
    const stamp = Date.now();
    for (const [k, deadline] of dismissed) if (deadline <= stamp) dismissed.delete(k);
    dismissed.set(key, until);
    setNow(stamp);
  }

  function startCall(app: CallApp) {
    control.current?.start(undefined, {
      onStarted: id => {
        dismiss(app, Infinity);
        if (prefs.autoStop) watched.current = { app, id, missing: 0 };
      },
    });
  }

  const available = (key: string) => (dismissed.get(key) ?? 0) <= now;
  const app = checkApps && !isRecording && apps.find(a => !prefs.ignored.includes(a) && available(a));
  const calendar = checkCalendar ? upcoming(events, now, agenda).filter(event => agenda || available(event.key)) : [];
  const visibleEvents = app && !agenda ? [] : calendar.slice(0, agenda ? calendar.length : 1);
  if (!mac) return null;
  if (isRecording) {
    if (seconds === undefined || !watched.current || watched.current.id !== recordingId || isPaused || isStopping) return null;
    const id = watched.current.id;
    return <aside role="alert" className="mx-5 my-2 flex flex-wrap items-center gap-3 rounded-xl border bg-muted p-3 text-sm">
      <p className="flex-1 font-medium">{watched.current.app} microphone activity ended. Recording stops in <span role="timer">{seconds}s</span>.</p>
      <Button size="sm" onClick={keepListening}>Keep listening</Button>
      <Button size="sm" variant="outline" onClick={() => { keepListening(); control.current?.stopIfCurrent(id); }}>Stop &amp; save</Button>
    </aside>;
  }
  if (!app && !visibleEvents.length && !(checkCalendar && calendarError) && !(checkApps && appError)) return null;
  return <section aria-label="Meeting prompts" className="mx-5 my-2 max-h-[40vh] shrink-0 space-y-2 overflow-y-auto text-sm">
    {app && <div className="space-y-2 rounded-xl border bg-muted p-3">
      <h2 className="flex items-center gap-2 font-semibold"><Video size={16} />
        {app === 'Browser' ? 'A browser is using the microphone. In a Meet call?' : app + ' is using the microphone'}
      </h2>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled} onClick={() => startCall(app)}>Start listening</Button>
        <Button variant="outline" size="sm" onClick={() => dismiss(app, Date.now() + 300_000)}>Snooze 5 min</Button>
        <Button variant="ghost" size="sm" onClick={() => dismiss(app, Infinity)}>Dismiss</Button>
        <Button variant="ghost" size="sm" onClick={() => {
          try { savePrompts({ ...prefs, ignored: [...prefs.ignored, app] }); }
          catch { toast.error('Could not save ignored apps.'); }
        }}>Ignore {app === 'Browser' ? 'browsers' : app}</Button>
      </div>
    </div>}
    {visibleEvents.map(event => (
      <div key={event.key} className="flex flex-wrap items-center gap-3 rounded-xl border bg-muted p-3">
        <CalendarDays size={18} aria-hidden />
        <div className="min-w-[130px] flex-1">
          <h2 className="break-words font-semibold">{prefs.titles ? event.title : 'Calendar event'}</h2>
          <p className="text-xs text-muted-foreground">Apple Calendar · {dateTime(event.start)}
            {event.attendees > 0 && ' · ' + event.attendees + ' invited'}
          </p>
        </div>
        <Button size="sm" disabled={disabled} onClick={() => {
          control.current?.start(undefined, { title: prefs.titles ? event.title : undefined });
          dismiss(event.key, event.end);
        }}>Start listening</Button>
        {!agenda && <Button size="sm" variant="ghost" onClick={() => dismiss(event.key, event.end)}>Dismiss</Button>}
      </div>
    ))}
    {checkCalendar && calendarError && <p role="status">Calendar unavailable. Check access under System Settings → Privacy &amp; Security → Calendars.</p>}
    {checkApps && appError && <p role="status">Meeting detection unavailable. Requires macOS 14.2 or later.</p>}
  </section>;
}
