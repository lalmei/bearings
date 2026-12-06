'use client';

import { invoke } from '@tauri-apps/api/core';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { useSidebar, type CurrentMeeting } from '@/components/Sidebar/SidebarProvider';
import { useTranscripts } from '@/contexts/TranscriptContext';

export function CompletedSessionReview({ session, open, onClose }: {
  session: CurrentMeeting;
  open: boolean;
  onClose: () => void;
}) {
  const [name, setName] = useState(session.title);
  const [saving, setSaving] = useState(false);
  const { setMeetings, setCurrentMeeting } = useSidebar();
  const { transcripts, copyTranscript, setMeetingTitle } = useTranscripts();

  async function saveName() {
    const title = name.trim();
    if (!title || saving) return;
    if (title === session.title) {
      onClose();
      return;
    }

    setSaving(true);
    try {
      await invoke('api_save_meeting_title', { meetingId: session.id, title });
      setMeetings(rows => rows.map(row => row.id === session.id ? { ...row, title } : row));
      setCurrentMeeting({ ...session, title });
      setMeetingTitle(title);
      onClose();
    } catch {
      toast.error('Couldn’t rename the session. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !saving) onClose(); }}>
      <DialogContent className="bearings-quick-show" onCloseAutoFocus={event => {
        event.preventDefault();
        document.getElementById('bearings-recording-start')?.focus();
      }}>
        <DialogTitle>Session complete</DialogTitle>
        <DialogDescription>Your session is saved to Library.</DialogDescription>
        <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void saveName(); }}>
          <label className="grid gap-2">
            Session name
            <input value={name} onChange={event => setName(event.target.value)} required maxLength={100}
              className="rounded-md border bg-background p-2" />
          </label>
          <DialogFooter>
            <Button asChild type="button" variant="outline"><Link href={`/meeting-details?id=${encodeURIComponent(session.id)}`}>View session</Link></Button>
            <Button type="button" variant="outline" onClick={copyTranscript} disabled={!transcripts.some(turn => turn.text.trim())}>Copy transcript</Button>
            <Button type="submit" disabled={!name.trim() || saving}>{saving ? 'Saving…' : 'Save & name'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
