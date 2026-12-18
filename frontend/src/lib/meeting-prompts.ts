export const callApps = ['Zoom', 'Teams', 'Browser'] as const;
export type CallApp = typeof callApps[number];
export type CalendarEvent = { key: string; title: string; start: number; end: number; attendees: number };
export type PromptPreferences = {
  calendar: boolean;
  titles: boolean;
  detect: boolean;
  ignored: CallApp[];
  autoStop: boolean;
};
const storageKey = 'bearings:meeting-prompts';
export const defaultPrompts: PromptPreferences = {
  calendar: false, titles: false, detect: false, ignored: [], autoStop: false,
};

export function loadPrompts(): PromptPreferences {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return {
      calendar: data.calendar === true,
      titles: data.calendar === true && data.titles === true,
      detect: data.detect === true,
      ignored: callApps.filter(app => Array.isArray(data.ignored) && data.ignored.includes(app)),
      autoStop: data.detect === true && data.autoStop === true,
    };
  } catch {
    return defaultPrompts;
  }
}

export function savePrompts(settings: PromptPreferences) {
  localStorage.setItem(storageKey, JSON.stringify(settings));
  window.dispatchEvent(new Event(storageKey));
}

export function subscribePrompts(listener: () => void) {
  window.addEventListener(storageKey, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(storageKey, listener);
    window.removeEventListener('storage', listener);
  };
}

export function upcoming(events: CalendarEvent[], now: number, agenda: boolean) {
  return events.filter(event => event.end > now && (agenda ||
    (event.start >= now - 60_000 && event.start <= now + 5 * 60_000)));
}

export type Watch = { id: string; app: CallApp; missing: number; deadline?: number };
export function observeCall(watch: Watch, active: CallApp[] | undefined, now: number): Watch {
  // A single lost poll, a read failure or another active call cannot end a session.
  if (!active || active.length) return { id: watch.id, app: watch.app, missing: 0 };
  if (watch.deadline) return watch;
  const missing = watch.missing + 1;
  return { ...watch, missing, deadline: missing >= 3 ? now + 15_000 : undefined };
}

export function canStop(watch: Watch, id: string | undefined, active: CallApp[] | undefined, now: number) {
  return watch.id === id && active?.length === 0 && !!watch.deadline && now >= watch.deadline;
}
