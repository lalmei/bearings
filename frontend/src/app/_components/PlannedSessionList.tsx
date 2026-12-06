import Link from 'next/link';
import { CalendarDays, Mic } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { WorkspaceEmptyState } from '@/components/WorkspaceEmptyState';
import {
  PLANNED_SESSIONS_HREF, plannedSessionDate, plannedSessionHref, type PlannedSession, type usePlannedSessions,
} from '@/lib/planned-sessions';

interface PlannedSessionListProps {
  plans: ReturnType<typeof usePlannedSessions>;
  query: string;
  selectedId?: string | null;
  onStart?: (plan: PlannedSession) => void;
  startDisabled: boolean;
  recording: boolean;
}

export function PlannedSessionList({
  plans, query, selectedId, onStart, startDisabled, recording,
}: PlannedSessionListProps) {
  if (plans.status === 'loading') {
    return <p role="status" className="bearings-library-status">Loading planned sessions…</p>;
  }
  if (plans.status === 'error') {
    return <WorkspaceEmptyState icon={CalendarDays} title="Planned sessions unavailable" description="Bearings couldn’t load your plans."
      actions={<Button variant="outline" onClick={plans.retry}>Try again</Button>} />;
  }
  if (selectedId) {
    const plan = plans.sessions.find(session => session.id === selectedId);
    return (
      <div className="bearings-plan-detail">
        <p className="bearings-library-snippet">{plan ? plannedSessionDate(plan.scheduledDate) : 'This session is no longer planned.'}</p>
        {plan && recording && <p>A recording is already in progress.</p>}
        <div className="bearings-workspace-actions">
          {plan && <Button type="button" disabled={startDisabled} onClick={() => onStart?.(plan)}>
            <Mic aria-hidden="true" />Start Session
          </Button>}
          <Button asChild variant="outline"><Link href={PLANNED_SESSIONS_HREF}>Back to Planned</Link></Button>
        </div>
      </div>
    );
  }

  const entries = plans.sessions.filter(plan => plan.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  if (!entries.length) {
    return <p className="bearings-library-status" role="status">{query ? 'No matching planned sessions.' : 'No planned sessions yet.'}</p>;
  }
  return (
    <ul className="bearings-library-list">
      {entries.map(plan => (
        <li key={plan.id}>
          <Link href={plannedSessionHref(plan.id)}>
            <span className="bearings-library-row-mark" aria-hidden="true"><CalendarDays size={16} /></span>
            <span className="min-w-0">
              <strong>{plan.title}</strong>
              <span className="bearings-library-snippet">{plannedSessionDate(plan.scheduledDate)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
