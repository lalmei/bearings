'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CalendarDays, FileText, History, House, LibraryBig, Plus, Search, Settings, Upload, UserRound, X } from 'lucide-react';
import { useSidebar } from './SidebarProvider';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { useConfig } from '@/contexts/ConfigContext';
import { SavedSessionButtons, useSavedSessionActions } from '@/components/SavedSessionActions';
import { SidebarPanel } from '@/components/ui/animated-icons';
import { WorkspaceEmptyState } from '@/components/WorkspaceEmptyState';
import {
  LIBRARY_HREF, NEW_SESSION_HREF, PAST_SESSIONS_HREF, PLANNED_SESSIONS_HREF,
  plannedSessionHref, usePlannedSessions,
} from '@/lib/planned-sessions';
import { PersonalVocabulary } from '../Vocabulary';
import Logo from '../Logo';
import packageInfo from '../../../package.json';
import './sidebar.css';

function SidebarNavigation() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const {
    isCollapsed, isNarrow, toggleCollapse, doodlePath, doodleDate, meetings,
    setCurrentMeeting, searchTranscripts, searchResults, isSearching, meetingListState,
  } = useSidebar();
  const { isRecording, recordingId } = useRecordingState();
  const { meetingTitle, transcripts } = useTranscripts();
  const { openImportDialog } = useImportDialog();
  const { betaFeatures, displayName } = useConfig();
  const profileName = displayName || 'Profile';
  const profileLabel = `${profileName}, Settings`;
  const initials = displayName.split(/\s+/u).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const expandToSearch = useRef(false);

  const view = params.get('view');
  const setup = params.get('setup');
  const setupOpen = pathname === '/' && (setup === '1' || setup === 'plan');
  const libraryOpen = pathname === '/' && view === 'library';
  const section = libraryOpen ? params.get('section') : null;
  const toggleLabel = isCollapsed ? 'Show sidebar' : 'Hide sidebar';
  const detailId = pathname === '/meeting-details' ? params.get('id') : null;
  const { dialog, openAction } = useSavedSessionActions(meeting => {
    if (detailId === meeting.id) router.push(PAST_SESSIONS_HREF);
  }, () => searchInput.current?.focus());
  const liveMeeting = isRecording
    ? { id: recordingId ? `meeting-${recordingId}` : 'live-recording', title: meetingTitle || 'Current session' }
    : null;
  const ordered = liveMeeting ? [liveMeeting, ...meetings.filter(m => m.id !== liveMeeting.id)] : meetings;
  // api_get_meetings orders persisted meetings by creation time, newest first.
  const needle = query.trim().toLocaleLowerCase();
  const plans = usePlannedSessions(Boolean(needle) && !isCollapsed);
  const matchingPlans = needle && plans.status === 'ready'
    ? plans.sessions.filter(plan => plan.title.toLocaleLowerCase().includes(needle))
    : [];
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
  const matchingMeetings = needle ? ordered.filter(meeting =>
    matches.has(meeting.id) || meeting.title.toLocaleLowerCase().includes(needle)) : [];
  const searching = isSearching || plans.status === 'loading' || meetingListState === 'loading';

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
                <button type="button" className="bearings-side-link" aria-label="Search library"
                  title="Search library" onClick={openSidebarSearch}>
                  <Search aria-hidden="true" />
                </button>
              ) : (
                <div className="bearings-side-search">
                  <Search aria-hidden="true" />
                  <input ref={searchInput} type="search" aria-label="Search library" placeholder="Search library…" value={query}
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
            <nav className="bearings-side-nav" aria-label="Bearings">
              <Link className="bearings-side-link" href="/?view=home" aria-label="Home" title={isCollapsed ? 'Home' : undefined}
                aria-current={pathname === '/' && !setupOpen && !libraryOpen && view !== 'live' && !liveMeeting ? 'page' : undefined} onClick={closeNarrowSidebar}>
                <House aria-hidden="true" />{!isCollapsed && 'Home'}
              </Link>
              <Link className="bearings-side-link bearings-side-new" href={NEW_SESSION_HREF} aria-label="New Session" title={isCollapsed ? 'New Session' : undefined}
                aria-current={setupOpen ? 'page' : undefined} onClick={closeNarrowSidebar}>
                <Plus aria-hidden="true" />{!isCollapsed && 'New Session'}
              </Link>
              {betaFeatures.importAndRetranscribe && (
                <button type="button" className="bearings-side-link" aria-label="Import Audio" title={isCollapsed ? 'Import Audio' : undefined} onClick={() => openImportDialog()}>
                  <Upload aria-hidden="true" />{!isCollapsed && 'Import Audio'}
                </button>
              )}
              <Link href={LIBRARY_HREF} className="bearings-side-link bearings-library-link" aria-label="Library"
                title={isCollapsed ? 'Library' : undefined} aria-current={libraryOpen && (!section || isCollapsed) ? 'page' : undefined} onClick={closeNarrowSidebar}>
                <LibraryBig aria-hidden="true" />{!isCollapsed && 'Library'}
              </Link>
              {!isCollapsed && (
                <div className="bearings-side-sublinks" role="group" aria-label="Library sections">
                  <Link className="bearings-side-link" href={PLANNED_SESSIONS_HREF}
                    aria-current={section === 'planned' ? 'page' : undefined} onClick={closeNarrowSidebar}>
                    <CalendarDays aria-hidden="true" />Planned
                  </Link>
                  <Link className="bearings-side-link" href={PAST_SESSIONS_HREF}
                    aria-current={section === 'past' ? 'page' : undefined} onClick={closeNarrowSidebar}>
                    <History aria-hidden="true" />Past Sessions
                  </Link>
                </div>
              )}
              {liveMeeting && (!needle || isCollapsed) && (
                <Link className="bearings-side-link" href="/?view=live" aria-label="Live Session"
                  title={isCollapsed ? 'Live Session' : undefined} onClick={closeNarrowSidebar}
                  aria-current={pathname === '/' && !setupOpen && !libraryOpen ? 'page' : undefined}>
                  <span className="bearings-side-live" role="img" aria-label="Recording" />
                  {!isCollapsed && 'Live Session'}
                </Link>
              )}
              {!isCollapsed && needle && (
                <section className="bearings-side-list" aria-label="Search results" aria-busy={searching}>
                  <h3>Search results</h3>
                  <ul>
                    {matchingPlans.map(plan => (
                      <li key={plan.id}>
                        <Link className="bearings-side-link" href={plannedSessionHref(plan.id)} onClick={closeNarrowSidebar}>
                          <CalendarDays aria-hidden="true" /><span>{plan.title}</span>
                        </Link>
                      </li>
                    ))}
                    {matchingMeetings.map(meeting => {
                      const live = meeting === liveMeeting;
                      const snippet = matches.get(meeting.id);
                      return (
                        <li key={meeting.id} className="bearings-side-row">
                          <Link className="bearings-side-link" href={live ? '/?view=live' : `/meeting-details?id=${encodeURIComponent(meeting.id)}`}
                            aria-current={(live ? pathname === '/' && !setupOpen && !libraryOpen : detailId === meeting.id) ? 'page' : undefined}
                            onClick={() => { if (!live) setCurrentMeeting(meeting); closeNarrowSidebar(); }}>
                            <FileText aria-hidden="true" /><span>{meeting.title}</span>
                            {live && <span className="bearings-side-live" role="img" aria-label="Recording" />}
                          </Link>
                          {!live && <SavedSessionButtons meeting={meeting} openAction={openAction} />}
                          {snippet && <p className="bearings-side-match">{snippet}</p>}
                        </li>
                      );
                    })}
                  </ul>
                  {!matchingPlans.length && !matchingMeetings.length && (
                    searching ? <p role="status" className="bearings-side-empty">Searching…</p> : (
                      <div aria-live="polite">
                        <WorkspaceEmptyState compact icon={Search} title="No matches" description="Try a different search."
                          actions={<button type="button" className="bearings-chrome-button" onClick={() => {
                            changeSearch('');
                            searchInput.current?.focus();
                          }}>Clear search</button>} />
                      </div>
                    )
                  )}
                </section>
              )}
            </nav>
            <footer className="bearings-side-footer">
              <PersonalVocabulary collapsed={isCollapsed} />
              <Link href="/settings" className="bearings-side-link bearings-side-profile" aria-label={profileLabel} title={profileLabel}
                aria-current={pathname === '/settings' ? 'page' : undefined} onClick={closeNarrowSidebar}>
                <span className="bearings-side-avatar" aria-hidden="true">
                  {initials || <UserRound />}
                </span>
                {!isCollapsed && (
                  <>
                    <span className="bearings-side-identity">
                      <span className="bearings-side-name">{profileName}</span>
                      <span className="bearings-side-profile-label">Settings</span>
                    </span>
                    <Settings aria-hidden="true" />
                  </>
                )}
              </Link>
              {!isCollapsed && <span className="bearings-side-version">v{packageInfo.version}</span>}
            </footer>
          </aside>
        </div>
      </div>

      {dialog}
    </>
  );
}

export default function Sidebar() {
  return <Suspense fallback={null}><SidebarNavigation /></Suspense>;
}
