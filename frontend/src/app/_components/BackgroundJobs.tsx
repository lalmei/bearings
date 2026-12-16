'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Clock3, Loader2 } from 'lucide-react';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';

const labels = {
  finalTranscript: 'Final transcript',
  retranscription: 'Retranscription',
  speakerLabels: 'Speaker labeling',
  summary: 'Summary',
  import: 'Audio import',
  download: 'Model download',
};

interface Job {
  id: string;
  kind: keyof typeof labels;
  subject: string;
  queued: boolean;
  progress: number | null;
}

interface Snapshot {
  revision: number;
  jobs: Job[];
}

export function BackgroundJobs() {
  const { meetings } = useSidebar();
  const [{ jobs }, setSnapshot] = useState<Snapshot>({ revision: -1, jobs: [] });

  useEffect(() => {
    let active = true;
    const receive = (next: Snapshot) => {
      if (active) setSnapshot(current => next.revision > current.revision ? next : current);
    };

    // Subscribe before reading so jobs that start while opening Home aren't missed.
    const subscription = listen<Snapshot>('background-jobs-changed', event => receive(event.payload), { target: 'main' });
    void subscription.then(async () => {
      if (active) receive(await invoke<Snapshot>('list_background_jobs'));
    }).catch(() => console.warn('Could not load background activity.'));

    return () => {
      active = false;
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  if (!jobs.length) return null;

  return (
    <section className="bearings-jobs" aria-labelledby="background-jobs-title">
      <h2 id="background-jobs-title">Background activity</h2>
      <ul>
        {[...jobs].sort((a, b) => Number(a.queued) - Number(b.queued)).map(job => {
          const subject = job.kind === 'download' || job.kind === 'import'
            ? job.subject : meetings.find(meeting => meeting.id === job.subject)?.title;
          const label = labels[job.kind];
          const value = job.progress ?? (job.queued ? 0 : undefined);
          const status = job.queued ? 'Queued' : 'Running';
          return (
            <li key={job.id}>
              <div className="bearings-job-row">
                <span className="bearings-job-name" title={subject}>
                  <strong>{label}</strong>{subject && <> · {subject}</>}
                </span>
                <span className="bearings-job-status">
                  {job.queued ? <Clock3 size={15} aria-hidden /> : <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden />}
                  {status}
                  {job.progress !== null && <strong>{job.progress}%</strong>}
                </span>
              </div>
              <div className="bearings-job-track" role="progressbar" aria-valuenow={value}
                aria-label={[label, subject, status].filter(Boolean).join(', ')}>
                <div style={value === undefined ? undefined : { width: `${value}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
