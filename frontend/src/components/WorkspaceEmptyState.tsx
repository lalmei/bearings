import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface WorkspaceEmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
  className?: string;
}

export function WorkspaceEmptyState({
  icon: Icon, title, description, actions, compact, className,
}: WorkspaceEmptyStateProps) {
  return (
    <section aria-label={title} className={cn('bearings-empty-state', className)} data-compact={compact || undefined}>
      <Icon className="bearings-empty-state-icon" aria-hidden="true" />
      <h2>{title}</h2>
      <p>{description}</p>
      {actions && <div className="bearings-empty-state-actions">{actions}</div>}
    </section>
  );
}
