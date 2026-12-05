'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { FileText, House, Pencil, Plus, Search, Settings, SquarePen, Trash2, Upload, X } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { useSidebar, type CurrentMeeting } from './SidebarProvider';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { useConfig } from '@/contexts/ConfigContext';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { SidebarPanel } from '@/components/ui/animated-icons';
import Logo from '../Logo';
import packageInfo from '../../../package.json';
import './sidebar.css';

type MeetingAction = { type: 'rename' | 'delete'; meeting: CurrentMeeting };

function SidebarNavigation() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const {
    isCollapsed, isNarrow, toggleCollapse, doodlePath, doodleDate, meetings, setMeetings,
    currentMeeting, setCurrentMeeting, searchTranscripts, searchResults, isSearching,
  } = useSidebar();
  const { isRecording, recordingId } = useRecordingState();
  const { meetingTitle, transcripts } = useTranscripts();
  const { openImportDialog } = useImportDialog();
  const { betaFeatures } = useConfig();
  const [query, setQuery] = useState('');
  const [action, setAction] = useState<MeetingAction | null>(null);
  const [title, setTitle] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const actionTrigger = useRef<HTMLButtonElement | null>(null);
  const expandToSearch = useRef(false);

  const setupOpen = pathname === '/' && params.get('setup') === '1';
  const toggleLabel = isCollapsed ? 'Show sidebar' : 'Hide sidebar';
  const detailId = pathname === '/meeting-details' ? params.get('id') : null;
  const liveMeeting = isRecording
    ? { id: recordingId ? `meeting-${recordingId}` : 'live-recording', title: meetingTitle || 'Current meeting' }
    : null;
  const ordered = liveMeeting ? [liveMeeting, ...meetings.filter(m => m.id !== liveMeeting.id)] : meetings;
  // api_get_meetings orders persisted meetings by creation time, newest first.
  const needle = query.trim().toLocaleLowerCase();
  const liveId = liveMeeting?.id;
  const matches = useMemo(() => {
    const excerpts = new Map<string, string>();
    for (const result of searchResults) {
      if (!excerpts.has(result.id)) excerpts.set(result.id, result.matchContext);
    }
    if (needle && liveId && recordingId) {
      // The active call is searchable before it is saved to the meetings database.
      const turn = transcripts.find(turn => turn.recording_id === recordingId && turn.text.toLocaleLowerCase().includes(needle));
      if (turn) {
        const index = turn.text.toLocaleLowerCase().indexOf(needle);
        const start = Math.max(0, index - 60);
        const end = Math.min(turn.text.length, index + needle.length + 60);
        excerpts.set(liveId, (start > 0 ? '…' : '') + turn.text.slice(start, end) + (end < turn.text.length ? '…' : ''));
      }
    }
    return excerpts;
  }, [searchResults, transcripts, needle, liveId, recordingId]);
  const visible = (meeting: CurrentMeeting) => !needle || matches.has(meeting.id) || meeting.title.toLocaleLowerCase().includes(needle);
  const groups = [
    { label: 'Recent', rows: ordered.slice(0, 3).filter(visible) },
    { label: 'Earlier', rows: ordered.slice(3).filter(visible) },
  ];

  useEffect(() => {
    if (expandToSearch.current && !isCollapsed) {
      searchInput.current?.focus();
      expandToSearch.current = false;
    }
  }, [isCollapsed]);

  useEffect(() => {
    const appWindow = window as Window & { openSettings?: () => void };
    appWindow.openSettings = () => router.push('/settings');
    return () => { delete appWindow.openSettings; };
  }, [router]);

  function closeNarrowSidebar() {
    if (isNarrow && !isCollapsed) {
      toggleCollapse();
      sidebarToggle.current?.focus();
    }
  }

  function openSidebarSearch() {
    expandToSearch.current = true;
    toggleCollapse();
  }

  function changeSearch(value: string) {
    setQuery(value);
    void searchTranscripts(value.trim());
  }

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
        toast.success('Meeting title updated successfully');
      } else {
        await invoke('api_delete_meeting', { meetingId: meeting.id });
        setMeetings(previous => previous.filter(row => row.id !== meeting.id));
        if (detailId === meeting.id) {
          setCurrentMeeting(null);
          router.push('/');
        }
        toast.success('Meeting deleted successfully');
      }
      setAction(null);
    } catch (error) {
      toast.error(type === 'rename' ? 'Failed to update meeting title' : 'Failed to delete meeting', { description: String(error) });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      <div className="bearings-sidebar-slot" data-collapsed={isCollapsed}>
        {isNarrow && !isCollapsed && <div className="bearings-sidebar-scrim" onClick={closeNarrowSidebar} aria-hidden="true" />}
        <div className="bearings-sidebar-panel" onKeyDown={event => {
          if (event.key === 'Escape') closeNarrowSidebar();
        }}>
          <button
            ref={sidebarToggle}
            id="bearings-sidebar-toggle"
            className="bearings-sidebar-toggle"
            type="button"
            aria-expanded={!isCollapsed}
            aria-controls="bearings-sidebar"
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={toggleCollapse}
          >
            <SidebarPanel size={18} />
          </button>
          <aside
            className="bearings-sidebar"
            data-collapsed={isCollapsed}
            id="bearings-sidebar"
            aria-label="Bearings sidebar"
          >
            <div className="bearings-side-top">
              <Logo isCollapsed={isCollapsed} doodlePath={doodlePath} doodleDate={doodleDate} />
              {isCollapsed ? (
                <button type="button" className="bearings-side-link" aria-label="Search meeting content"
                  title="Search meeting content" onClick={openSidebarSearch}>
                  <Search aria-hidden="true" />
                </button>
              ) : (
                <div className="bearings-side-search">
                  <Search aria-hidden="true" />
                  <input ref={searchInput} type="search" aria-label="Search meeting content" placeholder="Search meeting content…" value={query}
                    onChange={event => changeSearch(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Escape' && query) {
                        event.preventDefault();
                        event.stopPropagation();
                        changeSearch('');
                      }
                    }} />
                  {query && (
                    <button type="button" className="bearings-side-icon" aria-label="Clear search" onClick={() => { changeSearch(''); searchInput.current?.focus(); }}>
                      <X aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
            <nav className="bearings-side-nav" aria-label="Meetings">
              <Link className="bearings-side-link" href="/" aria-label="Home" title={isCollapsed ? 'Home' : undefined}
                aria-current={pathname === '/' && !setupOpen && !liveMeeting ? 'page' : undefined} onClick={closeNarrowSidebar}>
                <House aria-hidden="true" />{!isCollapsed && 'Home'}
              </Link>
              <Link className="bearings-side-link bearings-side-new" href="/?setup=1" aria-label="New Meeting" title={isCollapsed ? 'New Meeting' : undefined}
                aria-current={setupOpen ? 'page' : undefined} onClick={closeNarrowSidebar}>
                <Plus aria-hidden="true" />{!isCollapsed && 'New Meeting'}
              </Link>
              {betaFeatures.importAndRetranscribe && (
                <button type="button" className="bearings-side-link" aria-label="Import Audio" title={isCollapsed ? 'Import Audio' : undefined} onClick={() => openImportDialog()}>
                  <Upload aria-hidden="true" />{!isCollapsed && 'Import Audio'}
                </button>
              )}
              {isCollapsed && (
                <button type="button" className="bearings-side-link" aria-label="Meeting Notes" title="Meeting Notes"
                  onClick={openSidebarSearch}>
                  <SquarePen aria-hidden="true" />
                </button>
              )}
              {!isCollapsed && (
                <>
                  <h2 className="bearings-side-heading"><SquarePen aria-hidden="true" />Meeting Notes</h2>
                  <div className="bearings-side-list" aria-busy={isSearching}>
                    {groups.filter(group => group.rows.length > 0).map(group => (
                      <section key={group.label} aria-label={group.label}>
                        <h3>{group.label}</h3>
                        <ul>
                          {group.rows.map(meeting => {
                            const live = meeting === liveMeeting;
                            const snippet = needle && matches.get(meeting.id);
                            return (
                              <li key={meeting.id} className="bearings-side-row">
                                <Link className="bearings-side-link" href={live ? '/' : `/meeting-details?id=${encodeURIComponent(meeting.id)}`}
                                  aria-current={(live ? pathname === '/' && !setupOpen : detailId === meeting.id) ? 'page' : undefined}
                                  onClick={() => { if (!live) setCurrentMeeting(meeting); closeNarrowSidebar(); }}>
                                  <FileText aria-hidden="true" /><span>{meeting.title}</span>
                                  {live && <span className="bearings-side-live" role="img" aria-label="Recording" />}
                                </Link>
                                {!live && (
                                  <div className="bearings-side-actions">
                                    <button type="button" className="bearings-side-icon" aria-label={`Rename ${meeting.title}`} title="Rename"
                                      onClick={event => openAction('rename', meeting, event.currentTarget)}><Pencil aria-hidden="true" /></button>
                                    <button type="button" className="bearings-side-icon bearings-side-delete" aria-label={`Delete ${meeting.title}`} title="Delete"
                                      onClick={event => openAction('delete', meeting, event.currentTarget)}><Trash2 aria-hidden="true" /></button>
                                  </div>
                                )}
                                {snippet && <p className="bearings-side-match">{snippet}</p>}
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ))}
                    {groups.every(group => !group.rows.length) && (
                      <p role="status" className="bearings-side-empty">{isSearching ? 'Searching…' : needle ? 'No matching meetings.' : 'No meetings yet.'}</p>
                    )}
                  </div>
                </>
              )}
            </nav>
            <footer className="bearings-side-footer">
              <Link href="/settings" className="bearings-side-link" aria-label="Settings" title={isCollapsed ? 'Settings' : undefined}
                aria-current={pathname === '/settings' ? 'page' : undefined} onClick={closeNarrowSidebar}>
                <Settings aria-hidden="true" />{!isCollapsed && 'Settings'}
              </Link>
              {!isCollapsed && <span className="bearings-side-version">v{packageInfo.version}</span>}
            </footer>
          </aside>
        </div>
      </div>

      <Dialog open={Boolean(action)} onOpenChange={open => { if (!open && !isSaving) setAction(null); }}>
        <DialogContent className="bearings-side-dialog" onCloseAutoFocus={event => {
          event.preventDefault();
          const target = actionTrigger.current;
          if (target?.isConnected) target.focus();
          else searchInput.current?.focus();
        }}>
          <DialogTitle>{action?.type === 'delete' ? 'Delete meeting?' : 'Edit Meeting Title'}</DialogTitle>
          <form onSubmit={event => { event.preventDefault(); void confirmAction(); }}>
            {action?.type === 'delete' ? (
              <DialogDescription>Delete “{action.meeting.title}” and its associated data? This action cannot be undone.</DialogDescription>
            ) : (
              <label>Meeting title<input value={title} onChange={event => setTitle(event.target.value)} autoFocus required /></label>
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
    </>
  );
}

export default function Sidebar() {
  return <Suspense fallback={null}><SidebarNavigation /></Suspense>;
}
