'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { setTheme as setNativeTheme } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

const STORAGE_KEY = 'bearings:appearance';
const SYSTEM_DARK = '(prefers-color-scheme: dark)';

export type ThemePreference = 'system' | 'light' | 'dark' | 'contrast' | 'soft';
export type CaptionAppearance = {
  size: number;
  spacing: 'standard' | 'relaxed' | 'wide';
  palette: 'standard' | 'blue-orange' | 'mono';
};
const CAPTIONS_KEY = 'bearings:caption-appearance';
const defaultCaptions: CaptionAppearance = { size: 19, spacing: 'standard', palette: 'standard' };

function readCaptionAppearance(): CaptionAppearance {
  const value: Partial<CaptionAppearance> | null = JSON.parse(localStorage.getItem(CAPTIONS_KEY) ?? 'null');
  return {
    size: typeof value?.size === 'number' && value.size >= 16 && value.size <= 36 ? value.size : defaultCaptions.size,
    spacing: value?.spacing === 'relaxed' || value?.spacing === 'wide' ? value.spacing : defaultCaptions.spacing,
    palette: value?.palette === 'blue-orange' || value?.palette === 'mono' ? value.palette : defaultCaptions.palette,
  };
}

function applyCaptionAppearance(value: CaptionAppearance) {
  const root = document.documentElement;
  root.style.setProperty('--bearings-caption-size', `${value.size}px`);
  root.style.setProperty('--bearings-caption-leading', { standard:'1.48', relaxed:'1.75', wide:'2' }[value.spacing]);
  root.dataset.speakerPalette = value.palette;
}

function parsePreference(value: string | null): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'contrast' || value === 'soft' ? value : 'system';
}

function applyAppearance(preference: ThemePreference, systemDark: boolean) {
  const dark = preference === 'dark' || preference === 'contrast' || (preference === 'system' && systemDark);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.dataset.appearance = preference;
}

const ThemeContext = createContext<{
  preference: ThemePreference;
  setPreference: (value: ThemePreference) => void;
  captions: CaptionAppearance;
  setCaptions: (value: CaptionAppearance) => void;
} | null>(null);

export function ThemeBootstrap() {
  // eslint-disable-next-line @next/next/no-sync-scripts
  return <script src="/theme-init.js" />;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference | null>(null);
  const [captions, setCaptions] = useState(defaultCaptions);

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

    const syncCaptions = () => {
      let value = defaultCaptions;
      try { value = readCaptionAppearance(); } catch { /* Keep the defaults if storage is unavailable. */ }
      applyCaptionAppearance(value);
      setCaptions(value);
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) syncPreference();
      if (event.key === CAPTIONS_KEY || event.key === null) syncCaptions();
    };

    syncPreference();
    syncCaptions();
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

    void setNativeTheme(preference === 'system' ? null : preference === 'dark' || preference === 'contrast' ? 'dark' : 'light').catch(error => {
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

  const changeCaptions = useCallback((value: CaptionAppearance) => {
    setCaptions(value);
    applyCaptionAppearance(value);
    try { window.localStorage.setItem(CAPTIONS_KEY, JSON.stringify(value)); } catch { /* Keep changes for this session. */ }
  }, []);

  return (
    <ThemeContext.Provider value={{ preference: preference ?? 'system', setPreference: changePreference, captions, setCaptions: changeCaptions }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
