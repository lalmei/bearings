//! In-memory view of user-facing batch work. Workers own their entries, so
//! returning early, failing, or dropping a cancelled future removes the job.
use serde::Serialize;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use uuid::Uuid;

#[derive(Clone, Serialize)]
#[serde(tag = "kind", content = "subject", rename_all = "camelCase")]
pub enum Task {
    FinalTranscript(String),
    Retranscription(String),
    SpeakerLabels(String),
    Summary(String),
    Import(String),
    Download(String),
}

#[derive(Clone, Serialize)]
struct Entry {
    id: Uuid,
    #[serde(flatten)]
    task: Task,
    queued: bool,
    progress: Option<u32>,
}

#[derive(Clone, Default, Serialize)]
pub struct Snapshot {
    revision: u64,
    jobs: Vec<Entry>,
}

#[derive(Clone, Default)]
pub struct Jobs(Arc<Mutex<Snapshot>>);

#[tauri::command]
pub fn list_background_jobs(jobs: tauri::State<'_, Jobs>) -> Snapshot {
    jobs.snapshot()
}

impl Jobs {
    fn snapshot(&self) -> Snapshot {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub(crate) fn track(
        &self,
        task: Task,
        queued: bool,
        notify: impl Fn(Snapshot) + Send + Sync + 'static,
    ) -> Arc<Job> {
        let job = Arc::new(Job {
            id: Uuid::new_v4(),
            jobs: self.clone(),
            notify: Box::new(notify),
        });
        job.change(|entries| {
            entries.push(Entry {
                id: job.id,
                task,
                queued,
                progress: None,
            });
            true
        });
        job
    }
}

pub struct Job {
    id: Uuid,
    jobs: Jobs,
    notify: Box<dyn Fn(Snapshot) + Send + Sync>,
}

impl Job {
    pub fn start<R: Runtime>(app: &AppHandle<R>, task: Task, queued: bool) -> Arc<Self> {
        let handle = app.clone();
        app.state::<Jobs>().track(task, queued, move |snapshot| {
            let _ = handle.emit_to("main", "background-jobs-changed", snapshot);
        })
    }

    // Emit outside the lock. Revisions let Home ignore a late initial snapshot
    // and out-of-order notifications from concurrent workers.
    fn change(&self, update: impl FnOnce(&mut Vec<Entry>) -> bool) {
        let snapshot = {
            let mut state = self.jobs.0.lock().unwrap_or_else(|e| e.into_inner());
            if !update(&mut state.jobs) {
                return;
            }
            state.revision += 1;
            state.clone()
        };
        (self.notify)(snapshot);
    }

    fn update(&self, update: impl FnOnce(&mut Entry)) {
        self.change(|entries| {
            let Some(entry) = entries.iter_mut().find(|entry| entry.id == self.id) else {
                return false;
            };
            let before = (entry.queued, entry.progress);
            update(entry);
            before != (entry.queued, entry.progress)
        });
    }

    #[cfg(test)]
    pub(crate) fn is_queued(&self) -> bool {
        self.jobs
            .snapshot()
            .jobs
            .iter()
            .find(|entry| entry.id == self.id)
            .unwrap()
            .queued
    }

    pub fn set_queued(&self, queued: bool) {
        self.update(|entry| entry.queued = queued);
    }

    pub fn progress(&self, percent: u32) {
        self.update(|entry| entry.progress = Some(percent.min(100)));
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        self.change(|entries| {
            entries.retain(|entry| entry.id != self.id);
            true
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn independent_jobs_keep_progress_across_waits_and_leave_on_drop() {
        let jobs = Jobs::default();
        let first = jobs.track(Task::FinalTranscript("one".into()), false, |_| {});
        let next = jobs.track(Task::FinalTranscript("two".into()), true, |_| {});
        first.progress(42);
        first.progress(42);
        first.set_queued(true);
        let snapshot = jobs.snapshot();
        assert_eq!(snapshot.revision, 4);
        assert!(snapshot.jobs.iter().all(|j| j.queued));
        assert_eq!(snapshot.jobs[0].progress, Some(42));
        first.set_queued(false);
        drop(first);
        next.set_queued(false);
        let snapshot = serde_json::to_value(jobs.snapshot()).unwrap();
        assert_eq!(snapshot["jobs"].as_array().unwrap().len(), 1);
        assert_eq!(snapshot["jobs"][0]["subject"], "two");
        assert_eq!(snapshot["jobs"][0]["kind"], "finalTranscript");
        assert_eq!(snapshot["jobs"][0]["queued"], false);
        assert!(snapshot["jobs"][0]["progress"].is_null());
        drop(next);
        assert!(jobs.snapshot().jobs.is_empty());
    }
}
