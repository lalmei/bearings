import { invoke } from '@tauri-apps/api/core';
import type { MeetingSummary, PaginatedTranscriptsResponse, Transcript } from '@/types';
import { formatCallTime, type CallNote } from './live-call';
import { isPersonal } from './personal-notes';

export const defaultExport = {
  properties: true, summary: true, actions: true, questions: true, personal: false, transcript: false,
};

export async function allTranscriptPages(
  meetingId: string,
  fetchPage = (offset: number): Promise<Pick<PaginatedTranscriptsResponse, 'total_count' | 'transcripts'>> =>
    invoke('api_get_meeting_transcripts', { meetingId, offset, limit: 500 }),
): Promise<Transcript[]> {
  const results: Transcript[] = [];
  let total: number | undefined;
  do {
    const page = await fetchPage(results.length);
    total ??= page.total_count;
    if (total !== page.total_count || (!page.transcripts.length && results.length < total)) {
      throw new Error('Transcript changed during export.');
    }
    results.push(...page.transcripts);
  } while (results.length < total);
  if (results.length !== total || new Set(results.map(t => t.id)).size !== total) {
    throw new Error('Transcript changed during export.');
  }
  return results;
}

export function localDate(createdAt: string) {
  const date = new Date(createdAt);
  if (!Number.isFinite(date.valueOf())) return '';
  return [date.getFullYear(), date.getMonth()+1, date.getDate()].map(v => String(v).padStart(2, '0')).join('-');
}

export function noteFilename(date: string, title: string) {
  const safe = title.replace(/[/\\:*?"<>|#^[\]\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return [date, [...safe].slice(0, 52).join('') || 'Session'].filter(Boolean).join(' ');
}

export function fallbackSummary(summary: MeetingSummary | null): string {
  if (!summary) return '';
  if (typeof summary.markdown === 'string') return summary.markdown;
  return Object.values(summary).flatMap(section =>
    Array.isArray(section?.blocks)
      ? ['### ' + section.title, ...section.blocks.map((block: {content: string}) => '- ' + block.content), '']
      : []).join('\n');
}

// Speech is untrusted plain text. It cannot add vault embeds or Markdown links.
function literal(text: string) {
  return text.replace(/\s+/g,' ').replace(/([\\`*_{}\[\]()<>#!|~^$%])/g, '\\$1');
}

export function meetingMarkdown(input: {
  id: string; title: string; date: string; summary: string; rows: Transcript[];
  notes: CallNote[]; links: boolean;
}, include: typeof defaultExport): string {
  const { id, title, date, summary, rows, notes, links } = input;
  const url = (at: number) => 'bearings://session/' + encodeURIComponent(id) + '?ms=' + Math.round(at * 1000);
  const stamp = (at?: number) => {
    if (at == null || !Number.isFinite(at) || at < 0) return '';
    const time = formatCallTime(at);
    return links ? `[${time}](${url(at)}) · ` : time + ' · ';
  };
  const out: string[] = [];
  if (include.properties) {
    const speakers = new Set(rows.map(row => row.speaker_label).filter(Boolean));
    out.push('---', 'date: ' + date, 'participants: ' + JSON.stringify([...speakers]), 'tags: [meeting]', '---', '');
  }
  out.push('# ' + literal(title), '');
  if (links) out.push('[Open in Bearings](' + url(0) + ')', '');
  function section(name: string, items: string[]) {
    if (items.length) out.push('## ' + name, '', ...items, '');
  }
  if (include.summary && summary.trim()) section('Summary', [summary.trim()]);
  if (include.actions) {
    section('Decisions', notes.filter(n => n.kind === 'Decision').map(n => '- ' + stamp(n.at) + literal(n.text)));
    section('Action items', notes.filter(n => n.kind === 'Commitment').map(n => '- [ ] ' + stamp(n.at) + literal(n.text)));
  }
  if (include.questions) {
    section('Questions & answers', notes.filter(n => n.kind === 'Open question' || n.kind === 'Answered question')
      .map(n => '- ' + stamp(n.at) + literal(n.text) + (n.answer ? '\n  - ' + stamp(n.answer.at) + literal(n.answer.text) : '')));
  }
  if (include.personal) {
    section('Personal notes', notes.filter(isPersonal).sort((a,b) => a.at - b.at)
      .map(n => stamp(n.at) + 'Personal note\n\n' + n.text.trim() + '\n'));
  }
  if (include.transcript) {
    section('Transcript', rows.map(row => stamp(row.audio_start_time) +
      (row.speaker_label ? '**' + literal(row.speaker_label) + '** · ' : '') + literal(row.text) + '\n'));
  }
  return out.join('\n').trimEnd() + '\n';
}
