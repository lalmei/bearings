'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatCallTime } from '@/lib/live-call';
import type { CatchUp } from '@/lib/conversation';

export function ConversationCatchUp({ current }: { current: CatchUp }) {
  const [snapshot, setSnapshot] = useState(current);
  // Keep the first available snapshot still while someone reads it.
  if (!snapshot.now && current.now) setSnapshot(current);
  if (!snapshot.now) return <p>No conversation to catch up on yet.</p>;
  const sections = [
    { title: 'Right now', lines: [snapshot.lead, snapshot.now] },
    { title: 'Just before', lines: [snapshot.earlierLead, snapshot.earlier] },
    { title: 'Still open', lines: [snapshot.open] },
  ];
  return <div className="space-y-3">
    {sections.map(({ title, lines }) => lines.some(Boolean) && <section key={title}>
      <h3 className="font-semibold">{title}</h3>
      {lines.map((line, i) => line && <p key={i}>
        {line.at !== undefined && <time className="mr-2 text-xs tabular-nums">{formatCallTime(line.at)}</time>}
        {line.text}
      </p>)}
    </section>)}
    {Boolean(snapshot.more?.length) && <details>
      <summary className="cursor-pointer">More from the conversation</summary>
      {snapshot.more?.map((line, i) => <p key={i}>
        {line.at !== undefined && <time className="mr-2 text-xs tabular-nums">{formatCallTime(line.at)}</time>}{line.text}
      </p>)}
    </details>}
    <Button variant="outline" size="sm" disabled={JSON.stringify(current) === JSON.stringify(snapshot)}
      onClick={() => setSnapshot(current)}>Update catch-up</Button>
  </div>;
}
