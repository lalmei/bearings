'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { setTheme as setNativeTheme } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

const STORAGE_KEY = 'bearings:appearance';
const SYSTEM_DARK = '(prefers-color-scheme: dark)';

export type ThemePreference = 'system' | 'light' | 'dark';

function parsePreference(value: string | null): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function applyAppearance(preference: ThemePreference, systemDark: boolean) {
  const dark = preference === 'dark' || (preference === 'system' && systemDark);
  document.documentElement.classList.toggle('dark', dark);
}

const ThemeContext = createContext<{
  preference: ThemePreference;
  setPreference: (value: ThemePreference) => void;
} | null>(null);

export function ThemeBootstrap() {
  // eslint-disable-next-line @next/next/no-sync-scripts
  return <script src="/theme-init.js" />;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference | null>(null);

  useEffect(() => {
    const media = window.matchMedia(SYSTEM_DARK);
    const syncPreference = () => {
      let saved: ThemePreference = 'system';
      try {
        saved = parsePreference(window.localStorage.getItem(STORAGE_KEY));
      } catch {
        // The system preference remains available without storage.
      }
      applyAppearance(saved, media.matches);
      setPreference(saved);
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) syncPreference();
    };

    syncPreference();
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  useEffect(() => {
    if (preference === null) return;

    const media = window.matchMedia(SYSTEM_DARK);
    applyAppearance(preference, media.matches);
    if (preference !== 'system') return;

    const handleSystemAppearance = (event: MediaQueryListEvent) => applyAppearance('system', event.matches);
    media.addEventListener('change', handleSystemAppearance);
    return () => media.removeEventListener('change', handleSystemAppearance);
  }, [preference]);

  useEffect(() => {
    if (preference === null || !isTauri() || getCurrentWindow().label !== 'main') return;

    void setNativeTheme(preference === 'system' ? null : preference).catch(error => {
      console.error('[Appearance] Failed to update the native window theme:', error);
    });
  }, [preference]);

  const changePreference = useCallback((value: ThemePreference) => {
    applyAppearance(value, window.matchMedia(SYSTEM_DARK).matches);
    setPreference(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Keep the chosen appearance for this session.
    }
  }, []);

  return (
    <ThemeContext.Provider value={{ preference: preference ?? 'system', setPreference: changePreference }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
