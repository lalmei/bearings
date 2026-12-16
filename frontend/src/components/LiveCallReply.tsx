'use client';

import { FileText } from 'lucide-react';
import type { CallReply } from '@/lib/live-call';

export function LiveCallReply({ reply }: { reply: CallReply }) {
  const { result } = reply;
  const status = {
    checking: reply.provider ? 'Asking Codex…' : 'Checking the conversation…',
    missing: 'Link material for this question.',
    unavailable: 'Couldn’t check the material. Check the Built-in AI model in Settings.',
    incomplete: 'The available evidence is incomplete.',
    answer: '',
  }[reply.status];
  return (
    <section aria-label={reply.answeredInConversation ? 'Answered in the conversation' : 'Suggested reply'} className="space-y-2 rounded-lg border border-[var(--bearings-control-line)] bg-[var(--bearings-lavender)] p-3 text-sm text-foreground">
      {result && <h3 className="font-semibold text-primary">{reply.answeredInConversation ? 'Answered in the conversation' : reply.provider ? 'Suggested reply from Codex' : 'Suggested reply'}</h3>}
      {status && <p role="status" className={reply.status === 'unavailable' ? 'text-destructive' : undefined}>{status}</p>}
      {result && <p className="font-medium">{result.advice}</p>}
      {result?.sources.map(source => (
        <details key={source.id} className="text-xs">
          <summary className="cursor-pointer break-words text-primary hover:underline">
            <FileText className="mr-1 inline" size={13} aria-hidden="true" />
            {source.name} · {source.heading || ('line ' + source.line)}
          </summary>
          <blockquote className="mt-2 whitespace-pre-wrap break-words border-l-2 border-primary bg-[var(--bearings-subtle-accent)] p-2 text-foreground">
            {source.excerpt}
          </blockquote>
        </details>
      ))}
      {result?.followup && <p><strong>Ask next</strong> · {result.followup}</p>}
    </section>
  );
}
