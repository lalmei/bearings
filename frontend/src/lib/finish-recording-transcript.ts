import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import type { RawModelInfo } from '@/hooks/useTranscriptionModels';

const FINAL_MODELS = ['large-v3', 'large-v3-q5_0', 'large-v3-turbo', 'large-v3-turbo-q5_0'];

export async function finishRecordingTranscript(
  meetingId: string,
  folderPath: string | null,
  hasTranscript: boolean,
  vocabulary: string[] = [],
) {
  if (!folderPath) {
    toast.warning('No saved audio was available for the Whisper pass. The live transcript was kept.');
    return;
  }

  try {
    const models = await invoke<RawModelInfo[]>('whisper_get_available_models');
    const model = FINAL_MODELS.find(name => models.some(item => item.name === name && item.status === 'Available'));
    if (model) {
      toast.info('Preparing the final transcript with Whisper.');
      await invoke('whisper_init');
      await invoke('call_helper_finalize', { meetingId, model, ...(vocabulary.length ? { vocabulary } : {}) });
      hasTranscript = true;
      toast.success('Whisper final transcript is ready.');
    } else {
      toast.info('Install a Whisper Large model to enable automatic final transcripts.');
    }
  } catch {
    toast.warning('Final transcription did not finish. The live transcript was kept.');
  }

  if (!hasTranscript) return;
  try {
    if (await invoke<boolean>('supports_local_speaker_labels')) {
      const notification = toast.loading('Labeling speakers on this Mac…');
      try {
        const count = await invoke<number>('label_meeting_speakers', { meetingId, automatic: true });
        toast.success(`Labeled ${count} transcript ${count === 1 ? 'segment' : 'segments'}`, { id: notification });
      } catch (error) {
        toast.warning('Could not label speakers automatically', { id: notification, description: String(error) });
      }
    }
  } catch {
    // Checking optional support should never interrupt saving a recording.
  }
}
