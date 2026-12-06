'use client';

import { useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useSidebar, type CurrentMeeting } from '@/components/Sidebar/SidebarProvider';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';

type MeetingAction = { type: 'rename' | 'delete'; meeting: CurrentMeeting };

export function useSavedSessionActions(onDeleted?: (meeting: CurrentMeeting) => void, focusFallback?: () => void) {
  const { currentMeeting, setCurrentMeeting, setMeetings } = useSidebar();
  const [action, setAction] = useState<MeetingAction | null>(null);
  const [title, setTitle] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const actionTrigger = useRef<HTMLButtonElement | null>(null);

  function openAction(type: MeetingAction['type'], meeting: CurrentMeeting, trigger: HTMLButtonElement) {
    actionTrigger.current = trigger;
    setTitle(meeting.title);
    setAction({ type, meeting });
  }

  async function confirmAction() {
    if (!action || isSaving) return;
    const { meeting, type } = action;
    const newTitle = title.trim();
    if (type === 'rename' && !newTitle) return;
    setIsSaving(true);
    try {
      if (type === 'rename') {
        await invoke('api_save_meeting_title', { meetingId: meeting.id, title: newTitle });
        setMeetings(previous => previous.map(row => row.id === meeting.id ? { ...row, title: newTitle } : row));
        if (currentMeeting?.id === meeting.id) setCurrentMeeting({ ...meeting, title: newTitle });
        toast.success('Session renamed');
      } else {
        await invoke('api_delete_meeting', { meetingId: meeting.id });
        setMeetings(previous => previous.filter(row => row.id !== meeting.id));
        if (currentMeeting?.id === meeting.id) setCurrentMeeting(null);
        onDeleted?.(meeting);
        toast.success('Session deleted');
      }
      setAction(null);
    } catch (error) {
      toast.error(type === 'rename' ? 'Could not rename session' : 'Could not delete session', { description: String(error) });
    } finally {
      setIsSaving(false);
    }
  }

  return {
    openAction,
    dialog: (
      <Dialog open={Boolean(action)} onOpenChange={open => { if (!open && !isSaving) setAction(null); }}>
        <DialogContent className="bearings-side-dialog" onCloseAutoFocus={event => {
          event.preventDefault();
          const target = actionTrigger.current;
          if (target?.isConnected) target.focus();
          else focusFallback?.();
        }}>
          <DialogTitle>{action?.type === 'delete' ? 'Delete session?' : 'Rename session'}</DialogTitle>
          <form onSubmit={event => { event.preventDefault(); void confirmAction(); }}>
            {action?.type === 'delete' ? (
              <DialogDescription>Delete “{action.meeting.title}” and its associated data? This action cannot be undone.</DialogDescription>
            ) : (
              <>
                <DialogDescription className="sr-only">Change the name shown in Library.</DialogDescription>
                <label>Session name<input value={title} onChange={event => setTitle(event.target.value)} autoFocus required /></label>
              </>
            )}
            <DialogFooter>
              <button type="button" disabled={isSaving} onClick={() => setAction(null)}>Cancel</button>
              <button type="submit" className="bearings-side-confirm" data-danger={action?.type === 'delete'}
                disabled={isSaving || (action?.type === 'rename' && !title.trim())}>
                {action?.type === 'delete' ? 'Delete' : 'Save'}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    ),
  };
}

interface SavedSessionButtonsProps {
  meeting: CurrentMeeting;
  openAction: ReturnType<typeof useSavedSessionActions>['openAction'];
}

export function SavedSessionButtons({ meeting, openAction }: SavedSessionButtonsProps) {
  return (
    <div className="bearings-session-actions">
      <button type="button" className="bearings-side-icon" aria-label={`Rename ${meeting.title}`} title="Rename"
        onClick={event => openAction('rename', meeting, event.currentTarget)}><Pencil size={15} aria-hidden="true" /></button>
      <button type="button" className="bearings-side-icon bearings-side-delete" aria-label={`Delete ${meeting.title}`} title="Delete"
        onClick={event => openAction('delete', meeting, event.currentTarget)}><Trash2 size={15} aria-hidden="true" /></button>
    </div>
  );
}
