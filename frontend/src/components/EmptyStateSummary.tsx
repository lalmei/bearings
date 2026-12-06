'use client';

import { FileQuestion, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { WorkspaceEmptyState } from '@/components/WorkspaceEmptyState';

interface EmptyStateSummaryProps {
  onGenerate: () => void;
  onOpenSettings?: () => void;
  hasModel: boolean;
  hasTranscripts: boolean;
  error?: string | null;
}

export function EmptyStateSummary({
  onGenerate, onOpenSettings, hasModel, hasTranscripts, error,
}: EmptyStateSummaryProps) {
  return (
    <div className="p-4">
      {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
      <WorkspaceEmptyState icon={FileQuestion} title="No summary yet"
        description={!hasTranscripts ? 'A summary becomes available when this session has a transcript.'
          : hasModel ? 'Generate a summary to review key points, decisions, and next steps.'
          : 'Choose a summary model to generate key points and next steps.'}
        actions={hasTranscripts && (hasModel ? (
          <Button type="button" onClick={onGenerate}><Sparkles aria-hidden="true" />{error ? 'Retry summary' : 'Generate summary'}</Button>
        ) : onOpenSettings && <Button type="button" variant="outline" onClick={onOpenSettings}>Model settings</Button>)} />
    </div>
  );
}
