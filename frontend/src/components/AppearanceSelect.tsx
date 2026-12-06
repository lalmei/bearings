'use client';

import { useTheme, type ThemePreference } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

export function AppearanceSelect({ id, descriptionId, className }: {
  id?: string;
  descriptionId?: string;
  className?: string;
}) {
  const { preference, setPreference } = useTheme();

  return (
    <select
      id={id}
      aria-label="Appearance"
      aria-describedby={descriptionId}
      className={cn(
        'rounded-md border border-input bg-card px-2 py-1.5 text-sm text-card-foreground hover:border-[var(--bearings-control-hover)]',
        'focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-primary',
        className,
      )}
      value={preference}
      onChange={event => setPreference(event.currentTarget.value as ThemePreference)}
    >
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
      <option value="contrast">High contrast · yellow on black</option>
      <option value="soft">Soft contrast</option>
    </select>
  );
}
