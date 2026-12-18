'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AudioLines, Mic, Volume2 } from 'lucide-react';
import { usePlatform } from '@/hooks/usePlatform';
import { Switch } from './ui/switch';

type Settings = { separate: boolean; echo: boolean };

export function AudioTrackSettings() {
  const platform = usePlatform();
  const [settings, setSettings] = useState<Settings>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    invoke<Settings>('audio_track_settings').then(value => {
      if (current) setSettings(value);
    }).catch(() => {
      if (current) setError('Could not load audio track settings.');
    });
    return () => { current = false; };
  }, []);

  async function change(key: keyof Settings, checked: boolean) {
    if (!settings || saving) return;
    const updated = { ...settings, [key]: checked };
    setSaving(true);
    setError('');
    try {
      await invoke('set_audio_track_settings', { settings: updated });
      setSettings(updated);
    } catch {
      setError('Could not save the change. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return <section aria-labelledby="track-preferences" className="space-y-4 py-2 text-sm">
    <div>
      <h3 id="track-preferences" className="flex items-center gap-2 font-semibold">
        <AudioLines size={17} /> Recording and playback
      </h3>
      <p className="text-xs text-muted-foreground">Changes apply to new sessions.</p>
    </div>
    <div className="flex items-start justify-between gap-4">
      <div>
        <label className="font-medium" htmlFor="save-source-tracks">Save separate tracks</label>
        <p id="track-info" className="text-xs text-muted-foreground">
          Keep microphone and system audio alongside the mix. Requires both inputs and audio saving. Uses up to about 90 MB more per hour.
        </p>
      </div>
      <Switch id="save-source-tracks" aria-describedby="track-info" disabled={!settings || saving}
        checked={!!settings?.separate} onCheckedChange={value => void change('separate', value)} />
    </div>
    {platform === 'macos' && <div className="flex items-start justify-between gap-4">
      <div>
        <label className="font-medium" htmlFor="reduce-mic-echo">Reduce microphone echo</label>
        <p id="echo-info" className="text-xs text-muted-foreground">
          Use macOS voice processing on the default microphone when supported. If unavailable or interrupted, Bearings tries standard capture on your chosen microphone.
        </p>
      </div>
      <Switch id="reduce-mic-echo" aria-describedby="echo-info" disabled={!settings || saving}
        checked={!!settings?.echo} onCheckedChange={value => void change('echo', value)} />
    </div>}
    {settings?.separate && <div className="space-y-2 rounded-lg border p-3 text-xs">
      <h4 className="font-medium">Recording files</h4>
      <p className="flex items-center gap-2"><AudioLines size={14} />audio.mp4</p>
      <p className="flex items-center gap-2"><Mic size={14} />tracks/microphone.m4a</p>
      <p className="flex items-center gap-2"><Volume2 size={14} />tracks/system.m4a</p>
      <p className="text-muted-foreground">Live captions and the final transcript use the mix. Select a track during playback to listen to one source.</p>
    </div>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
