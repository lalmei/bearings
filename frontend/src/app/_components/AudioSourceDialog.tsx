'use client';

import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { DeviceSelection } from '@/components/DeviceSelection';
import { RecordingAudioInputs } from '@/components/RecordingAudioInputs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import type { SelectedDevices } from '@/lib/audioDevices';

export function AudioSourceDialog({ compact = false }: { compact?: boolean }) {
  const { selectedDevices, setSelectedDevices } = useConfig();
  const { isRecording, isStartingRecording, isStopping, isProcessing, isSaving, pendingControl } = useRecordingState();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SelectedDevices>(selectedDevices);
  const locked = isRecording || isStartingRecording || isStopping || isProcessing || isSaving || Boolean(pendingControl);

  return (
    <Dialog open={open} onOpenChange={next => {
      if (next) setDraft(selectedDevices);
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <button type="button" className="bearings-chrome-button bearings-audio-picker">
          {compact && <SlidersHorizontal size={15} aria-hidden="true" />}
          Audio source <ChevronDown size={15} aria-hidden="true" />
        </button>
      </DialogTrigger>
      <DialogContent className="bearings-audio-dialog">
        <DialogTitle>Audio source</DialogTitle>
        <DialogDescription>{locked
          ? 'Finish this recording before changing audio devices.'
          : 'Choose the microphone and system audio devices for your next session.'}</DialogDescription>
        {locked ? <RecordingAudioInputs details /> : <DeviceSelection selectedDevices={draft} onDeviceChange={setDraft} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>{locked ? 'Close' : 'Cancel'}</Button>
          {!locked && <Button type="button" onClick={() => {
            setSelectedDevices(draft);
            setOpen(false);
          }}>Apply</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
