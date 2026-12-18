'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CalendarDays } from 'lucide-react';
import { usePlatform } from '@/hooks/usePlatform';
import { callApps, defaultPrompts, loadPrompts, savePrompts, type PromptPreferences } from '@/lib/meeting-prompts';

export function MeetingPromptSettings() {
  const platform = usePlatform();
  const [prefs, setPrefs] = useState(defaultPrompts);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setPrefs(loadPrompts()), []);
  if (platform !== 'macos') return null;

  async function change(patch: Partial<PromptPreferences>) {
    if (waiting) return;
    setError('');
    setWaiting(true);
    try {
      if (patch.calendar) {
        await invoke('upcoming_calendar_events', { request: true, titles: false });
      }
      const next = { ...prefs, ...patch };
      savePrompts(next);
      setPrefs(next);
    } catch (e) {
      setError(typeof e === 'string' ? e : 'Could not update meeting prompts.');
    } finally { setWaiting(false); }
  }

  return <section className="space-y-3 rounded-xl border bg-background p-5 text-sm" aria-label="Meeting prompts">
    <h2 className="flex items-center gap-2 text-base font-semibold"><CalendarDays size={18} /> Meeting prompts</h2>
    <p className="text-muted-foreground">Get prompts in the Bearings workspace. Listening starts only when you choose it.</p>
    <fieldset disabled={waiting} className="space-y-3 [&_label]:flex [&_label]:items-start [&_label]:gap-2 [&_input]:mt-1">
      <label><input type="checkbox" checked={prefs.calendar} onChange={e => void change({ calendar: e.target.checked, titles: false })} />
        <span>Apple Calendar<span className="block text-xs text-muted-foreground">Read the next 24 hours in Planned and remind me five minutes before events. Requires full Calendar access. Bearings does not edit events.</span></span>
      </label>
      {prefs.calendar && <label className="pl-5"><input type="checkbox" checked={prefs.titles} onChange={e => void change({ titles: e.target.checked })} />
        Show event titles and use them for sessions started from Calendar
      </label>}
      <label><input type="checkbox" checked={prefs.detect} onChange={e => void change({ detect: e.target.checked, autoStop: false })} />
        <span>Ask when a meeting app uses the microphone<span className="block text-xs text-muted-foreground">Requires macOS 14.2 or later. Browser activity can be Meet or another site. Bearings does not read your tabs.</span></span>
      </label>
      {prefs.detect && <div className="space-y-3 pl-5">
        <div className="flex flex-wrap gap-4">{callApps.map(app =>
          <label key={app}><input type="checkbox" checked={prefs.ignored.includes(app)}
            onChange={e => void change({ ignored: e.target.checked ? [...prefs.ignored, app] : prefs.ignored.filter(item => item !== app) })} />
            Ignore {app === 'Browser' ? 'browsers' : app}
          </label>
        )}</div>
        <label><input type="checkbox" checked={prefs.autoStop} onChange={e => void change({ autoStop: e.target.checked })} />
          <span>Stop after a detected call ends<span className="block text-xs text-muted-foreground">Only for sessions started from a detected call prompt. The 15-second countdown runs while the Bearings workspace is in focus. Muting can look like an ended call. Choose Keep listening to continue.</span></span>
        </label>
      </div>}
    </fieldset>
    {waiting && <p role="status">Checking access…</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
