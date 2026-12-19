'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Button } from './ui/button';
import type { CohereModelInfo } from '@/hooks/useTranscriptionModels';

export function CohereModelManager() {
  const [models, setModels] = useState<CohereModelInfo[]>([]);
  const [installing, setInstalling] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    void invoke<CohereModelInfo[]>('cohere_get_models').then(result => {
      if (mounted) setModels(result);
    }).catch(() => {
      if (mounted) setError('Could not check Cohere models.');
    });
    const subscription = listen<{ name: string; progress: number }>('cohere-download-progress', ({ payload }) => {
      if (mounted) setProgress(payload.progress);
    });
    return () => {
      mounted = false;
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  async function install(model: CohereModelInfo) {
    setError('');
    setProgress(0);
    setInstalling(model.name);
    try {
      await invoke('cohere_install_model', { name: model.name });
      setModels(current => current.map(item => item.name === model.name ? { ...item, installed: true } : item));
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : 'Could not install the Cohere model.');
    } finally {
      setInstalling(null);
    }
  }

  if (!models.length && !error) return null;
  return (
    <details className="space-y-3 rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-medium">Cohere · Saved audio</summary>
      <p className="text-sm text-muted-foreground">
        Install a model to import audio or retranscribe a saved session on this Mac.
      </p>
      {models.map(model => (
        <div key={model.name} className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">{model.display_name}</p>
            <p className="text-xs text-muted-foreground">{model.size_mb.toLocaleString()} MB</p>
          </div>
          {model.installed ? (
            <span className="text-sm text-muted-foreground">Installed</span>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={installing === model.name ? undefined : `Install ${model.display_name}`}
              disabled={installing !== null}
              onClick={() => void install(model)}
            >
              {installing === model.name ? `Installing… ${progress}%` : 'Install'}
            </Button>
          )}
        </div>
      ))}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </details>
  );
}
