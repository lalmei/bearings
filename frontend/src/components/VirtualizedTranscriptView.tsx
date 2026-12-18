'use client';

import { useCallback, useRef, useReducer, startTransition, useEffect, useState, memo, type ReactNode, type RefCallback, type RefObject } from "react";
import { Play, Star, NotebookPen } from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useAutoScroll } from "@/hooks/useAutoScroll";
import { ConfidenceIndicator } from "./ConfidenceIndicator";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { RecordingStatusBar } from "./RecordingStatusBar";
import { motion, AnimatePresence } from "framer-motion";
import { TranscriptSegmentData } from "@/types";
import type { CallHighlight } from "@/lib/call-helper";

export interface VirtualizedTranscriptViewProps {
    /** Transcript segments to display */
    segments: TranscriptSegmentData[];
    playbackTime?: number;
    onSeek?: (time: number) => void;
    onStar?: (id: string) => void;
    onNote?: (time: number) => void;
    highlight?: CallHighlight | null;
    onOpenHighlight?: () => void;
    onRenameSpeaker?: (label: string, trigger: HTMLButtonElement) => void;
    inlineReplyRef?: RefCallback<HTMLDivElement>;
    workspaceScrollRef?: RefObject<HTMLDivElement>;
    emptyState?: ReactNode;
    /** Whether recording is in progress */
    isRecording?: boolean;
    /** Whether recording is paused */
    isPaused?: boolean;
    /** Whether processing/finalizing transcription */
    isProcessing?: boolean;
    /** Whether stopping */
    isStopping?: boolean;
    /** Show confidence indicators */
    showConfidence?: boolean;
    /** Completely disable auto-scroll behavior (for meeting details page) */
    disableAutoScroll?: boolean;

    // Pagination props (infinite scroll)
    hasMore?: boolean;
    isLoadingMore?: boolean;
    totalCount?: number;
    loadedCount?: number;
    onLoadMore?: () => void;
}

// Threshold for enabling virtualization (below this, use simple rendering)
const VIRTUALIZATION_THRESHOLD = 10;

// Helper function to format seconds as recording-relative time [MM:SS]
function formatRecordingTime(seconds: number | undefined): string {
    if (seconds === undefined) return '[--:--]';

    const totalSeconds = Math.floor(seconds);
    const minutes = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;

    return `[${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}]`;
}

// Helper function to remove filler words and repetitions
function cleanStopWords(text: string): string {
    const stopWords = ['uh', 'um', 'er', 'ah', 'hmm', 'hm', 'eh', 'oh'];

    let cleanedText = text;
    stopWords.forEach(word => {
        const pattern = new RegExp(`\\b${word}\\b[,\\s]*`, 'gi');
        cleanedText = cleanedText.replace(pattern, ' ');
    });

    return cleanedText.replace(/\s+/g, ' ').trim();
}

// Memoized transcript segment component
const TranscriptSegment = memo(function TranscriptSegment({
    id,
    timestamp,
    text,
    confidence,
    showConfidence,
    speakerLabel,
    speakerIdentity,
    starred, playing, onSeek, onStar, onNote,
    highlight,
    onOpenHighlight,
    onRenameSpeaker,
    inlineReplyRef,
    workspace = false,
}: {
    id: string;
    timestamp: number;
    text: string;
    confidence?: number;
    showConfidence: boolean;
    speakerLabel?: string;
    starred?: boolean;
    playing: boolean;
    onSeek?: (time: number) => void;
    onStar?: (id: string) => void;
    onNote?: (time: number) => void;
    speakerIdentity?: string;
    highlight?: CallHighlight | null;
    onOpenHighlight?: () => void;
    onRenameSpeaker?: (label: string, trigger: HTMLButtonElement) => void;
    inlineReplyRef?: RefCallback<HTMLDivElement>;
    workspace?: boolean;
}) {
    const displayText = cleanStopWords(text) || (text.trim() === '' ? '[Silence]' : text);

    const identity = speakerIdentity ?? speakerLabel;
    const speakerNumber = identity?.match(/(\d+)$/)?.[1];
    const speakerTone = identity ? (speakerNumber ? Number(speakerNumber) - 1 : identity.charCodeAt(0)) % 2 : undefined;
    const time = formatRecordingTime(timestamp).slice(1, -1);
    const clock = <Tooltip>
        <TooltipTrigger asChild>
            {onSeek ? <button type="button" aria-label={'Play from ' + time} onClick={() => onSeek(timestamp)}
                className="inline-flex shrink-0 items-center gap-1 rounded py-1 text-xs tabular-nums text-primary hover:underline">
                <Play size={12} aria-hidden />{time}
            </button> : <time className="text-xs text-muted-foreground">{time}</time>}
        </TooltipTrigger>
        {confidence !== undefined && showConfidence && <TooltipContent>
            <ConfidenceIndicator confidence={confidence} showIndicator />
        </TooltipContent>}
    </Tooltip>;
    const star = onStar && <button type="button" aria-label={(starred ? 'Unstar' : 'Star') + ' line at ' + time}
        aria-pressed={!!starred} className="ml-auto shrink-0 rounded p-1 text-muted-foreground hover:bg-muted aria-pressed:text-amber-600"
        onClick={() => onStar(id)}><Star size={16} fill={starred ? 'currentColor' : 'none'} /></button>;
    const annotate = onNote && <button type="button" aria-label={'Add note at ' + time}
        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted"
        onClick={() => onNote(timestamp)}><NotebookPen size={16} /></button>;
    if (workspace) return (
        <article id={`segment-${id}`} className="bearings-live-turn" aria-current={playing ? "time" : undefined} data-highlighted={Boolean(highlight)}>
            <div className="flex items-center gap-2 text-xs">
                {speakerIdentity && onRenameSpeaker ? (
                    <button type="button" className="bearings-speaker bearings-speaker-rename" data-speaker-tone={speakerTone}
                        aria-label={'Rename ' + speakerLabel} onClick={event => onRenameSpeaker(speakerIdentity, event.currentTarget)}>
                        {speakerLabel}
                    </button>
                ) : <strong className="bearings-speaker" data-speaker-tone={speakerTone}>{speakerLabel || 'Speaker'}</strong>}
                {clock}{star}{annotate}
            </div>
            <p className="mt-1 leading-relaxed">
                {highlight ? <>
                    {text.slice(0, highlight.start)}
                    <a href="#live-call-reply" onClick={onOpenHighlight}>{text.slice(highlight.start, highlight.end)}</a>
                    {text.slice(highlight.end)}
                </> : displayText}
            </p>
            {highlight && inlineReplyRef && <div className="mt-2 empty:hidden" ref={inlineReplyRef} />}
        </article>
    );

    return (
        <div id={`segment-${id}`} aria-current={playing ? "time" : undefined} className={highlight ? "mb-3 rounded-r-md border-l-2 border-indigo-600 bg-violet-50 p-2" : "mb-3"}>
            <div className="flex items-start gap-2">
                {clock}
                <div className="flex-1">
                    {speakerIdentity && onRenameSpeaker ? (
                        <button type="button" className="bearings-speaker bearings-speaker-rename mb-0.5 text-sm font-medium"
                            data-speaker-tone={speakerTone} aria-label={'Rename ' + speakerLabel}
                            onClick={event => onRenameSpeaker(speakerIdentity, event.currentTarget)}>
                            {speakerLabel}
                        </button>
                    ) : speakerLabel && <div className="bearings-speaker mb-0.5 text-xs font-medium" data-speaker-tone={speakerTone}>{speakerLabel}</div>}
                    {highlight ? (
                        <p className="text-base leading-relaxed text-gray-800">
                            {text.slice(0, highlight.start)}
                            <a href="#live-call-reply" onClick={onOpenHighlight} className="rounded bg-violet-200 text-indigo-950 underline decoration-indigo-500 underline-offset-2">
                                {text.slice(highlight.start, highlight.end)}
                            </a>
                            {text.slice(highlight.end)}
                        </p>
                    ) : (
                        <p className="bearings-saved-transcript-text text-foreground">{displayText}</p>
                    )}
                </div>
                {star}{annotate}
            </div>
            {highlight && inlineReplyRef && <div className="mt-2 empty:hidden" ref={inlineReplyRef} />}
        </div>
    );
});

export const VirtualizedTranscriptView: React.FC<VirtualizedTranscriptViewProps> = ({
    segments, playbackTime, onSeek, onStar, onNote,
    highlight,
    onOpenHighlight,
    onRenameSpeaker,
    inlineReplyRef,
    workspaceScrollRef,
    emptyState,
    isRecording = false,
    isPaused = false,
    isProcessing = false,
    isStopping = false,
    showConfidence = true,
    disableAutoScroll = false,
    hasMore = false,
    isLoadingMore = false,
    totalCount = 0,
    loadedCount = 0,
    onLoadMore,
}) => {
    // Create scroll ref first - shared between virtualizer and auto-scroll hook
    const localScrollRef = useRef<HTMLDivElement>(null);
    const scrollRef = workspaceScrollRef ?? localScrollRef;
    const workspace = Boolean(workspaceScrollRef);
    // Ref for infinite scroll trigger element
    const loadMoreTriggerRef = useRef<HTMLDivElement>(null);

    // Force re-render without flushSync (avoids React warning)
    const [, rerender] = useReducer((x: number) => x + 1, 0);

    // Setup virtualizer for efficient rendering of large lists
    const virtualizer = useVirtualizer({
        count: segments.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => 60, // Estimated height per segment
        overscan: 10, // Render extra items above/below viewport
        onChange: () => {
            startTransition(() => {
                rerender();
            });
        },
    });

    // Custom hook for auto-scrolling (supports both virtualized and non-virtualized)
    useAutoScroll({
        scrollRef,
        segments,
        isRecording,
        isPaused,
        virtualizer,
        virtualizationThreshold: VIRTUALIZATION_THRESHOLD,
        disableAutoScroll,
    });

    // Infinite scroll: IntersectionObserver to trigger loading more
    useEffect(() => {
        if (!onLoadMore || !hasMore || isLoadingMore || isRecording || segments.length === 0) {
            return;
        }

        const triggerElement = loadMoreTriggerRef.current;
        if (!triggerElement) return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting && hasMore && !isLoadingMore) {
                    onLoadMore();
                }
            },
            {
                root: null,
                rootMargin: '100px',
                threshold: 0,
            }
        );

        observer.observe(triggerElement);

        return () => observer.disconnect();
    }, [hasMore, isLoadingMore, onLoadMore, isRecording, segments.length]);

    // Scroll-based fallback for fast scrolling
    useEffect(() => {
        if (!onLoadMore || !hasMore || isLoadingMore || isRecording) return;

        const scrollElement = scrollRef.current;
        if (!scrollElement) return;

        let ticking = false;

        const handleScroll = () => {
            if (ticking || isLoadingMore || !hasMore) return;

            ticking = true;
            requestAnimationFrame(() => {
                const { scrollTop, scrollHeight, clientHeight } = scrollElement;
                const scrollBottom = scrollHeight - scrollTop - clientHeight;

                // Trigger load when within 200px of bottom
                if (scrollBottom < 200 && hasMore && !isLoadingMore) {
                    onLoadMore();
                }
                ticking = false;
            });
        };

        scrollElement.addEventListener('scroll', handleScroll, { passive: true });
        return () => scrollElement.removeEventListener('scroll', handleScroll);
    }, [onLoadMore, hasMore, isLoadingMore, isRecording]);

    // Use simple rendering for small lists, virtualization for large lists
    const useVirtualization = segments.length >= VIRTUALIZATION_THRESHOLD;

    const current = playbackTime === undefined ? -1 : segments.findLastIndex(s => !s.untimed && s.timestamp <= playbackTime);
    const currentId = segments[current]?.id;
    const needPage = hasMore && current === segments.length - 1 && playbackTime !== undefined;
    useEffect(() => {
        if (!needPage || !onLoadMore || isLoadingMore) return;
        const timer = setTimeout(onLoadMore, 120);
        return () => clearTimeout(timer);
    }, [needPage, onLoadMore, isLoadingMore, segments.length]);
    useEffect(() => {
        if (!currentId || needPage) return;
        if (useVirtualization) virtualizer.scrollToIndex(current, { align: 'center' });
        else scrollRef.current?.ownerDocument.getElementById('segment-' + currentId)?.scrollIntoView?.({block: 'nearest'});
    }, [currentId, current, needPage, useVirtualization, virtualizer, scrollRef]);

    return (
        <div ref={scrollRef} className={workspace ? "bearings-transcript-scroll" : "flex flex-col h-full overflow-y-auto px-4 py-2"}>
            {/* Recording Status Bar - Sticky at top, always visible when recording */}
            <AnimatePresence>
                {isRecording && !workspace && (
                    <div className="sticky top-0 z-10 bg-white pb-2">
                        <RecordingStatusBar isPaused={isPaused} />
                    </div>
                )}
            </AnimatePresence>

            {/* Content - add padding when recording to prevent overlap */}
            <div className={isRecording && !workspace ? 'pt-2' : ''}>
            {segments.length === 0 ? (
                // Empty state
                emptyState ?? <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="text-center text-gray-500 mt-8"
                >
                    {isRecording ? (
                        <>
                            <div className="flex items-center justify-center mb-3">
                                <div className={`w-3 h-3 rounded-full ${isPaused ? 'bg-orange-500' : 'bg-blue-500 animate-pulse'}`}></div>
                            </div>
                            <p className="text-sm text-gray-600">
                                {isPaused ? 'Recording paused' : 'Listening for speech...'}
                            </p>
                            <p className="text-xs mt-1 text-gray-400">
                                {isPaused ? 'Click resume to continue recording' : 'Speak to see live transcription'}
                            </p>
                        </>
                    ) : (
                        <>
                            <p className="text-lg font-semibold">Welcome to Bearings!</p>
                            <p className="text-xs mt-1">Start recording to see live transcription</p>
                        </>
                    )}
                </motion.div>
            ) : useVirtualization ? (
                // Virtualized rendering for large lists
                <>
                    <div
                        style={{
                            height: virtualizer.getTotalSize(),
                            width: "100%",
                            position: "relative",
                        }}
                    >
                        {virtualizer.getVirtualItems().map((virtualRow) => {
                            const segment = segments[virtualRow.index];
                            return (
                                <div
                                    key={segment.id}
                                    data-index={virtualRow.index}
                                    ref={virtualizer.measureElement}
                                    style={{
                                        position: "absolute",
                                        top: 0,
                                        left: 0,
                                        width: "100%",
                                        transform: `translateY(${virtualRow.start}px)`,
                                    }}
                                >
                                    <TranscriptSegment
                                        workspace={workspace}
                                        playing={segment.id === currentId}
                                        onSeek={segment.untimed ? undefined : onSeek}
                                        onStar={segment.partial ? undefined : onStar}
                                        onNote={segment.untimed || segment.partial ? undefined : onNote}
                                        id={segment.id}
                                        timestamp={segment.timestamp}
                                        text={segment.text}
                                        highlight={highlight?.turnId === segment.id ? highlight : null}
                                        onOpenHighlight={onOpenHighlight}
                                        inlineReplyRef={inlineReplyRef}
                                        speakerLabel={segment.speakerLabel}
                                        starred={segment.starred}
                                        speakerIdentity={segment.speakerIdentity}
                                        onRenameSpeaker={onRenameSpeaker}
                                        confidence={segment.confidence}
                                        showConfidence={showConfidence}
                                    />
                                </div>
                            );
                        })}
                    </div>

                    {/* Infinite scroll trigger and loading indicator */}
                    {(hasMore || isLoadingMore) && !isRecording && segments.length > 0 && (
                        <div ref={loadMoreTriggerRef} className="flex justify-center items-center py-4 mt-2">
                            {isLoadingMore ? (
                                <div className="flex items-center gap-2 text-gray-500">
                                    <div className="w-4 h-4 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                                    <span className="text-sm">Loading more...</span>
                                </div>
                            ) : hasMore && totalCount > 0 ? (
                                <span className="text-sm text-gray-400">
                                    Showing {loadedCount} of {totalCount} segments
                                </span>
                            ) : null}
                        </div>
                    )}

                    {/* Listening indicator when recording */}
                    {!workspace && !isStopping && isRecording && !isPaused && !isProcessing && segments.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="flex items-center gap-2 mt-4 text-gray-500"
                        >
                            <div className="w-2 h-2 bg-blue-500 rounded-full animate-pulse"></div>
                            <span className="text-sm">Listening...</span>
                        </motion.div>
                    )}
                </>
            ) : (
                // Simple rendering for small lists (better animations)
                <>
                    <div className="space-y-1">
                        {segments.map((segment) => {
                            return (
                                <motion.div
                                    key={segment.id}
                                    initial={isRecording ? false : { opacity: 0, y: 5 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.15 }}
                                >
                                    <TranscriptSegment
                                        workspace={workspace}
                                        playing={segment.id === currentId}
                                        onSeek={segment.untimed ? undefined : onSeek}
                                        onStar={segment.partial ? undefined : onStar}
                                        onNote={segment.untimed || segment.partial ? undefined : onNote}
                                        id={segment.id}
                                        timestamp={segment.timestamp}
                                        text={segment.text}
                                        highlight={highlight?.turnId === segment.id ? highlight : null}
                                        onOpenHighlight={onOpenHighlight}
                                        inlineReplyRef={inlineReplyRef}
                                        speakerLabel={segment.speakerLabel}
                                        starred={segment.starred}
                                        speakerIdentity={segment.speakerIdentity}
                                        onRenameSpeaker={onRenameSpeaker}
                                        confidence={segment.confidence}
                                        showConfidence={showConfidence}
                                    />
                                </motion.div>
                            );
                        })}
                    </div>

                    {/* Infinite scroll trigger (for small lists that grow) */}
                    {(hasMore || isLoadingMore) && !isRecording && segments.length > 0 && (
                        <div ref={loadMoreTriggerRef} className="flex justify-center items-center py-4 mt-2">
                            {isLoadingMore ? (
                                <div className="flex items-center gap-2 text-gray-500">
                                    <div className="w-4 h-4 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                                    <span className="text-sm">Loading more...</span>
                                </div>
                            ) : hasMore && totalCount > 0 ? (
                                <span className="text-sm text-gray-400">
                                    Showing {loadedCount} of {totalCount} segments
                                </span>
                            ) : null}
                        </div>
                    )}

                    {/* Listening indicator when recording */}
                    {!workspace && !isStopping && isRecording && !isPaused && !isProcessing && segments.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="flex items-center gap-2 mt-4 text-gray-500"
                        >
                            <div className="w-2 h-2 bg-blue-500 rounded-full animate-pulse"></div>
                            <span className="text-sm">Listening...</span>
                        </motion.div>
                    )}
                </>
            )}
            </div>
        </div>
    );
};
