'use client';

import Link from 'next/link';
import { invoke } from '@tauri-apps/api/core';
import { ArrowUpRight, LibraryBig, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSidebar, type TranscriptSearchResult } from '@/components/Sidebar/SidebarProvider';
import { SavedSessionButtons, useSavedSessionActions } from '@/components/SavedSessionActions';
import { WorkspaceEmptyState } from '@/components/WorkspaceEmptyState';
import { Button } from '@/components/ui/button';
import { useConfig } from '@/contexts/ConfigContext';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { LIBRARY_HREF, PLAN_SESSION_HREF, usePlannedSessions, type PlannedSession } from '@/lib/planned-sessions';
import { PlannedSessionList } from './PlannedSessionList';

export function SessionLibrary({
  full, onStart, startDisabled, recording, section = 'all', plannedId, onStartPlanned,
}: {
  full: boolean;
  onStart: () => void;
  startDisabled: boolean;
  recording: boolean;
  section?: 'all' | 'planned' | 'past';
  plannedId?: string | null;
  onStartPlanned?: (plan: PlannedSession) => void;
}) {
  const { meetings, setCurrentMeeting, meetingListState, refetchMeetings } = useSidebar();
  const { betaFeatures } = useConfig();
  const { openImportDialog } = useImportDialog();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<{ query: string; results: TranscriptSearchResult[]; failed?: boolean }>();
  const input = useRef<HTMLInputElement>(null);
  const libraryHeading = useRef<HTMLHeadingElement>(null);
  const { dialog, openAction } = useSavedSessionActions(undefined, () => {
    if (input.current) input.current.focus();
    else libraryHeading.current?.focus();
  });
  const needle = query.trim();
  const showPlanned = full && section !== 'past';
  const showPast = !full || section !== 'planned';
  const overview = full && section === 'all';
  const selectedId = section === 'planned' ? plannedId : null;
  const plans = usePlannedSessions(showPlanned);
  const selectedPlan = selectedId && plans.status === 'ready' ? plans.sessions.find(plan => plan.id === selectedId) : null;
  const hasSearchableSessions = (showPast && meetings.length > 0) || (showPlanned && plans.sessions.length > 0);
  const heading = selectedPlan?.title ?? (section === 'planned' ? 'Planned' : section === 'past' ? 'Past Sessions' : 'Library');

  useEffect(() => {
    if (full && showPast) void refetchMeetings();
  }, [full, showPast, refetchMeetings]);

  useEffect(() => {
    if (!showPast || !needle || meetingListState !== 'ready') return;
    let current = true;
    const timer = window.setTimeout(() => {
      void invoke<TranscriptSearchResult[]>('api_search_transcripts', { query: needle }).then(
        results => { if (current) setSearch({ query: needle, results }); },
        () => { if (current) setSearch({ query: needle, results: [], failed: true }); },
      );
    }, 180);
    return () => { current = false; window.clearTimeout(timer); };
  }, [showPast, needle, meetings, meetingListState]);

  const activeSearch = needle && search?.query === needle ? search : undefined;
  const matches = new Map(activeSearch?.results.map(result => [result.id, result.matchContext]));
  const entries = needle
    ? meetings.filter(session => matches.has(session.id) || session.title.toLocaleLowerCase().includes(needle.toLocaleLowerCase()))
    : full ? meetings : meetings.slice(0, 3);

  function clearSearch() {
    setQuery('');
    setSearch(undefined);
    input.current?.focus();
  }

  return (
    <section className="bearings-library" aria-label={full ? heading : 'Recent library sessions'}>
      <div className="bearings-library-heading">
        {full ? <h1 tabIndex={-1} ref={libraryHeading}>{heading}</h1> : <h2>Library</h2>}
        {!full && <Link href={LIBRARY_HREF} className="bearings-library-all">View all <ArrowUpRight size={15} aria-hidden="true" /></Link>}
        {showPlanned && !selectedId && (
          <Button asChild variant="outline"><Link href={PLAN_SESSION_HREF}>Plan a Session</Link></Button>
        )}
        {!selectedId && hasSearchableSessions && (
          <label className="bearings-library-search">
            <Search size={17} aria-hidden="true" />
            <input ref={input} type="search" aria-label="Search library" placeholder="Search library"
              value={query} onChange={event => { setQuery(event.target.value); setSearch(undefined); }} />
          </label>
        )}
      </div>
      {showPlanned && (
        <div className="bearings-library-section">
          {overview && <h2>Planned</h2>}
          <PlannedSessionList plans={plans} query={needle} selectedId={selectedId} onStart={onStartPlanned}
            startDisabled={startDisabled} recording={recording} />
        </div>
      )}
      {overview && <h2 className="bearings-library-subheading">Past Sessions</h2>}
      {showPast && (meetingListState === 'loading' ? <p role="status" className="bearings-library-status">Loading library…</p> :
        meetingListState === 'error' && !meetings.length ? (
          <WorkspaceEmptyState icon={LibraryBig} title="Library unavailable"
            description="Bearings couldn’t load your saved sessions."
            actions={<Button type="button" variant="outline" onClick={() => void refetchMeetings()}>Try again</Button>} />
        ) : !meetings.length ? (
          <WorkspaceEmptyState icon={LibraryBig} title={full ? 'No past sessions yet' : 'Your library is empty'}
            description="Start a session to keep the transcript, notes, and summary together."
            actions={<>
              <Button type="button" onClick={onStart} disabled={!recording && startDisabled}>{recording ? 'Back to live session' : 'Start listening'}</Button>
              {betaFeatures.importAndRetranscribe && <Button type="button" variant="outline" onClick={() => openImportDialog()}>Import audio</Button>}
            </>} />
        ) : entries.length ? (
          <ul className="bearings-library-list">
            {entries.map(session => (
              <li key={session.id} className={full ? 'bearings-library-session' : undefined}>
                <Link href={`/meeting-details?id=${encodeURIComponent(session.id)}`} onClick={() => setCurrentMeeting(session)}>
                  <span className="bearings-library-row-mark" aria-hidden="true"><ArrowUpRight size={16} /></span>
                  <span className="min-w-0">
                    <strong>{session.title}</strong>
                    {matches.get(session.id) && <span className="bearings-library-snippet">{matches.get(session.id)}</span>}
                  </span>
                </Link>
                {full && <SavedSessionButtons meeting={session} openAction={openAction} />}
              </li>
            ))}
          </ul>
        ) : !activeSearch ? <p role="status" className="bearings-library-status">Searching library…</p> : (
          <div aria-live="polite">
            <WorkspaceEmptyState icon={Search} title={activeSearch.failed ? 'Couldn’t search transcripts' : 'No matching sessions'}
              description={activeSearch.failed ? 'Try a different search or browse the library.' : 'Try another title or a phrase you remember.'}
              actions={<Button type="button" variant="outline" onClick={clearSearch}>Clear search</Button>} />
          </div>
        ))}
      {full && dialog}
    </section>
  );
}
