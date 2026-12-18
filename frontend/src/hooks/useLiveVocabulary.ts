import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { effectiveTerms, prepareVocabulary, type Vocabulary } from '@/lib/vocabulary';

export function useLiveVocabulary(recordingId?: string, projectId?: string, vocabulary?: Vocabulary) {
  useEffect(() => {
    if (!recordingId) return prepareVocabulary(projectId);
  }, [recordingId, projectId]);

  // Use a single writer for both windows. Serialize edits to keep a slow IPC
  // response from restoring an older set of terms after a removal.
  const updates = useRef(Promise.resolve());
  useEffect(() => {
    if (!recordingId || !vocabulary) return;
    let current = true;
    updates.current = updates.current.then(async () => {
      if (!current) return;
      try {
        await invoke('update_live_vocabulary', { recordingId, vocabulary: effectiveTerms(vocabulary) });
      } catch {
        if (current) toast.error('Could not update live vocabulary. Your terms are still saved.');
      }
    });
    return () => { current = false; };
  }, [recordingId, vocabulary]);
}
