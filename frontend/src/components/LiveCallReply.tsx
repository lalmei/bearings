'use client';

import { FileText } from 'lucide-react';
import type { CallReply } from '@/lib/live-call';

export function LiveCallReply({ reply }: { reply: CallReply }) {
  const { result } = reply;
  return (
    <section aria-label="Suggested reply" className="space-y-2 rounded-lg bg-violet-50 p-3 text-sm text-gray-900">
      <p role="status">
        {reply.status === 'checking' && 'Checking linked materials…'}
        {reply.status === 'missing' && 'Link material for this question.'}
        {reply.status === 'unavailable' && 'Couldn’t check the material. Check the Built-in AI model in Settings.'}
        {reply.status === 'incomplete' && 'The linked material only answers part of this question.'}
      </p>
      {result && <p className="font-medium">{result.advice}</p>}
      {result?.followup && <p><strong>Ask next</strong> · {result.followup}</p>}
      {result?.sources.map(source => (
        <details key={source.id} className="text-xs">
          <summary className="cursor-pointer break-words text-indigo-800">
            <FileText className="mr-1 inline" size={13} aria-hidden="true" />
            {source.name} · {source.heading || ('line ' + source.line)}
          </summary>
          <blockquote className="mt-2 whitespace-pre-wrap break-words border-l-2 border-indigo-400 pl-2 text-gray-700">
            {source.excerpt}
          </blockquote>
        </details>
      ))}
    </section>
  );
}
