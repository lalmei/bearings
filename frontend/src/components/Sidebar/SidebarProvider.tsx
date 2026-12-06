'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { invoke } from '@tauri-apps/api/core';
import type { SummaryProcessResponse } from '@/types';


export interface CurrentMeeting {
  id: string;
  title: string;
}

// Search result type for transcript search
export interface TranscriptSearchResult {
  id: string;
  title: string;
  matchContext: string;
  timestamp: string;
}

interface SummaryPoll {
  processId: string;
  timer: NodeJS.Timeout;
  inFlight: boolean;
}

interface SidebarContextType {
  currentMeeting: CurrentMeeting | null;
  setCurrentMeeting: (meeting: CurrentMeeting | null) => void;
  isCollapsed: boolean;
  isNarrow: boolean;
  doodlePath: string | null;
  doodleDate: string | null;
  toggleCollapse: () => void;
  meetings: CurrentMeeting[];
  meetingListState: 'loading' | 'ready' | 'error';
  setMeetings: React.Dispatch<React.SetStateAction<CurrentMeeting[]>>;
  isMeetingActive: boolean;
  setIsMeetingActive: (active: boolean) => void;
  searchTranscripts: (query: string) => Promise<void>;
  searchResults: TranscriptSearchResult[];
  isSearching: boolean;
  setServerAddress: (address: string) => void;
  serverAddress: string;
  transcriptServerAddress: string;
  setTranscriptServerAddress: (address: string) => void;
  // Summary polling management
  startSummaryPolling: (
    meetingId: string,
    processId: string,
    onUpdate: (result: SummaryProcessResponse) => void | Promise<void>
  ) => void;
  stopSummaryPolling: (meetingId: string, processId?: string) => void;
  // Refetch meetings from backend
  refetchMeetings: () => Promise<void>;

}

const SidebarContext = createContext<SidebarContextType | null>(null);

export const useSidebar = () => {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider');
  }
  return context;
};

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  const [currentMeeting, setCurrentMeeting] = useState<CurrentMeeting | null>({ id: 'intro-call', title: '+ New Call' });
  const [isNarrow, setIsNarrow] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [narrowCollapsed, setNarrowCollapsed] = useState(true);
  const isCollapsed = isNarrow ? narrowCollapsed : desktopCollapsed;
  const [doodlePath, setDoodlePath] = useState<string | null>(null);
  const [doodleDate, setDoodleDate] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<CurrentMeeting[]>([]);
  const [meetingListState, setMeetingListState] = useState<'loading' | 'ready' | 'error'>('loading');
  const meetingRequest = React.useRef(0);
  const [isMeetingActive, setIsMeetingActive] = useState(false);
  const [searchResults, setSearchResults] = useState<TranscriptSearchResult[]>([]);
  const searchSequence = React.useRef(0);
  const [isSearching, setIsSearching] = useState(false);
  const [serverAddress, setServerAddress] = useState('');
  const [transcriptServerAddress, setTranscriptServerAddress] = useState('');
  const summaryPollsRef = React.useRef(new Map<string, SummaryPoll>());

  const pathname = usePathname();

  useEffect(() => {
    const sync = () => {
      invoke<string | null>('doodle_sync').then(path => {
        setDoodlePath(path);
        setDoodleDate(new Date().toISOString().slice(0, 10));
      }).catch(() => setDoodlePath(null));
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') sync(); };
    sync();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Extract fetchMeetings as a reusable function
  const fetchMeetings = React.useCallback(async () => {
    if (!serverAddress) return;
    const request = ++meetingRequest.current;
    try {
      const rows = await invoke<CurrentMeeting[]>('api_get_meetings');
      if (request !== meetingRequest.current) return;
      setMeetings(rows.map(({ id, title }) => ({ id, title })));
      setMeetingListState('ready');
    } catch (error) {
      if (request !== meetingRequest.current) return;
      console.error('Error fetching sessions:', error);
      setMeetingListState('error');
    }
  }, [serverAddress]);

  useEffect(() => {
    fetchMeetings();
  }, [serverAddress, fetchMeetings]);

  useEffect(() => {
    const fetchSettings = async () => {
      setServerAddress('http://localhost:5167');
      setTranscriptServerAddress('http://127.0.0.1:8178/stream');
    };
    fetchSettings();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const narrow = window.matchMedia('(max-width: 580px)');
    const updateViewport = () => {
      setIsNarrow(narrow.matches);
      setNarrowCollapsed(true);
    };
    updateViewport();
    narrow.addEventListener('change', updateViewport);
    return () => narrow.removeEventListener('change', updateViewport);
  }, []);

  const toggleCollapse = () => {
    const setCollapsed = isNarrow ? setNarrowCollapsed : setDesktopCollapsed;
    setCollapsed(previous => !previous);
  };

  // Update current meeting when on home page
  useEffect(() => {
    if (pathname === '/') {
      setCurrentMeeting({ id: 'intro-call', title: '+ New Call' });
    }
  }, [pathname]);

  const searchTranscripts = async (query: string) => {
    const sequence = ++searchSequence.current;
    setSearchResults([]);
    setIsSearching(Boolean(query.trim()));
    if (!query.trim()) return;
    try {
      const results = await invoke<TranscriptSearchResult[]>('api_search_transcripts', { query });
      if (sequence === searchSequence.current) setSearchResults(results);
    } catch (error) {
      console.error('Error searching transcripts:', error);
    } finally {
      if (sequence === searchSequence.current) setIsSearching(false);
    }
  };

  // Summary polling management
  const stopSummaryPolling = React.useCallback((meetingId: string, processId?: string) => {
    const poll = summaryPollsRef.current.get(meetingId);
    if (!poll || (processId && poll.processId !== processId)) {
      return;
    }
    clearInterval(poll.timer);
    summaryPollsRef.current.delete(meetingId);
  }, []);

  const startSummaryPolling = React.useCallback((
    meetingId: string,
    processId: string,
    onUpdate: (result: SummaryProcessResponse) => void | Promise<void>
  ) => {
    stopSummaryPolling(meetingId);
    let pollCount = 0;
    const maxPolls = 200;
    const poll = async () => {
      const entry = summaryPollsRef.current.get(meetingId);
      if (!entry || entry.processId !== processId || entry.inFlight) {
        return;
      }
      entry.inFlight = true;
      try {
        pollCount += 1;
        if (pollCount >= maxPolls) {
          await onUpdate({
            status: 'error',
            meetingName: null,
            meeting_id: meetingId,
            start: processId,
            end: null,
            data: null,
            error: 'Summary generation timed out after 15 minutes. Please try again or check your model configuration.',
          });
          if (summaryPollsRef.current.get(meetingId) === entry) {
            stopSummaryPolling(meetingId, processId);
          }
          return;
        }

        const result = await invoke<SummaryProcessResponse>('api_get_summary', { meetingId });
        const current = summaryPollsRef.current.get(meetingId);
        if (current !== entry || result.start !== processId) {
          return;
        }
        await onUpdate(result);
        if (summaryPollsRef.current.get(meetingId) !== entry) return;
        if (
          result.status === 'completed'
          || result.status === 'error'
          || result.status === 'failed'
          || result.status === 'cancelled'
          || (result.status === 'idle' && pollCount > 1)
        ) {
          stopSummaryPolling(meetingId, processId);
        }
      } catch (error) {
        const current = summaryPollsRef.current.get(meetingId);
        if (current !== entry) {
          return;
        }
        try {
          await onUpdate({
            status: 'error',
            meetingName: null,
            meeting_id: meetingId,
            start: processId,
            end: null,
            data: null,
            error: error instanceof Error ? error.message : 'Unknown error',
          });
        } catch (callbackError) {
          console.error('Failed to handle summary polling error:', callbackError);
        } finally {
          if (summaryPollsRef.current.get(meetingId) === entry) {
            stopSummaryPolling(meetingId, processId);
          }
        }
      } finally {
        const current = summaryPollsRef.current.get(meetingId);
        if (current === entry) {
          current.inFlight = false;
        }
      }
    };

    const timer = setInterval(() => void poll(), 5000);
    summaryPollsRef.current.set(meetingId, { processId, timer, inFlight: false });
  }, [stopSummaryPolling]);

  useEffect(() => () => {
    summaryPollsRef.current.forEach(({ timer }) => clearInterval(timer));
    summaryPollsRef.current.clear();
  }, []);



  return (
    <SidebarContext.Provider value={{
      currentMeeting,
      setCurrentMeeting,
      isCollapsed,
      isNarrow,
      doodlePath,
      doodleDate,
      toggleCollapse,
      meetings,
      meetingListState,
      setMeetings,
      isMeetingActive,
      setIsMeetingActive,
      searchTranscripts,
      searchResults,
      isSearching,
      setServerAddress,
      serverAddress,
      transcriptServerAddress,
      setTranscriptServerAddress,
      startSummaryPolling,
      stopSummaryPolling,
      refetchMeetings: fetchMeetings,

    }}>
      {children}
    </SidebarContext.Provider>
  );
}
