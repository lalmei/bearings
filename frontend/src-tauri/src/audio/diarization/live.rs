use serde::Deserialize;
use std::{path::PathBuf, process::Stdio, time::Duration};
use tauri::{AppHandle, Emitter, Listener, Runtime};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::mpsc,
};

use super::alignment::{Timeline, Turn};
use super::voice;

const MAX_TRACK_AGE: f64 = 120.0;

#[derive(Deserialize)]
struct SpeakerWindow {
    end: f64,
    turns: Vec<Turn>,
}

#[derive(Deserialize)]
struct TimedTranscript {
    recording_id: uuid::Uuid,
    sequence_id: u64,
    is_partial: bool,
    audio_start_time: f64,
    audio_end_time: f64,
}

pub(super) fn start<R: Runtime>(
    app: AppHandle<R>,
    recording_id: uuid::Uuid,
    executable: PathBuf,
    models: PathBuf,
) -> mpsc::Sender<Vec<f32>> {
    let (audio_tx, audio_rx) = mpsc::channel(400);
    let (turn_tx, turn_rx) = mpsc::channel(128);
    let listener = app.listen("transcript-update", move |event| {
        let Ok(turn) = serde_json::from_str::<TimedTranscript>(event.payload()) else {
            return;
        };
        if turn.recording_id == recording_id && !turn.is_partial {
            let _ = turn_tx.try_send(turn);
        }
    });
    tauri::async_runtime::spawn(async move {
        let result = run(&app, recording_id, executable, models, audio_rx, turn_rx).await;
        app.unlisten(listener);
        if result.is_err() {
            log::warn!("Live speaker labeling stopped for this recording.");
        }
    });
    audio_tx
}

async fn run<R: Runtime>(
    app: &AppHandle<R>,
    recording_id: uuid::Uuid,
    executable: PathBuf,
    models: PathBuf,
    mut audio: mpsc::Receiver<Vec<f32>>,
    mut turns: mpsc::Receiver<TimedTranscript>,
) -> anyhow::Result<()> {
    let scope = format!("meeting-{recording_id}");
    let capture = std::sync::Arc::new(std::sync::Mutex::new(voice::Capture::new(scope.clone())));
    let incoming = capture.clone();
    let (jobs, mut queue) = mpsc::channel::<(usize, Vec<f32>)>(16);
    let helper = executable.clone();
    let voice_dir = models.with_file_name("campplus-v2");
    let events = app.clone();
    let recognition = tokio::spawn(async move {
        while let Some((i, samples)) = queue.recv().await {
            if let Some(vector) = voice::extract(&helper, &voice_dir, samples).await {
                if voice::remember_result(&scope, i, vector) {
                    let _ = events.emit("speaker-voice-ready", &scope);
                }
            }
        }
    });
    let mut child = Command::new(executable)
        .arg("--live")
        .arg(models)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| anyhow::anyhow!("No speaker audio stream"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow::anyhow!("No speaker result stream"))?;
    let mut lines = BufReader::new(stdout).lines();

    let mut writer = tokio::spawn(async move {
        let mut bytes = Vec::new();
        while let Some(samples) = audio.recv().await {
            incoming.lock().unwrap().append(&samples);
            bytes.clear();
            bytes.extend(samples.into_iter().flat_map(f32::to_le_bytes));
            stdin.write_all(&bytes).await?;
        }
        stdin.shutdown().await
    });
    let mut writer_finished = false;
    let finish_timeout = tokio::time::sleep(Duration::ZERO);
    tokio::pin!(finish_timeout);
    let mut pending = Vec::new();
    let mut timeline = SpeakerTimeline::default();
    loop {
        tokio::select! {
            outcome = &mut writer, if !writer_finished => {
                outcome??;
                writer_finished = true;
                finish_timeout.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(3));
            }
            _ = &mut finish_timeout, if writer_finished => break,
            line = lines.next_line() => {
                let Some(line) = line? else { break };
                if let Ok(window) = serde_json::from_str::<SpeakerWindow>(&line) {
                    if window.end.is_finite() && window.end > timeline.end {
                        for job in capture.lock().unwrap().window(&window.turns) {
                            let _ = jobs.try_send(job);
                        }
                    }
                    timeline.apply(window);
                }
            }
            Some(turn) = turns.recv() => {
                if pending.len() >= 128 {
                    pending.remove(0);
                }
                pending.push(turn);
            }
        }
        timeline.covered(&mut pending, |sequence_id, speaker| {
            let _ = app.emit(
                "live-speaker-label",
                serde_json::json!({
                    "recording_id": recording_id,
                    "sequence_id": sequence_id,
                    "speaker_label": format!("Speaker {}", speaker + 1),
                }),
            );
        });
    }
    recognition.abort();
    if !writer_finished {
        writer.abort();
    }
    Ok(())
}

#[derive(Default)]
struct SpeakerTimeline {
    end: f64,
    turns: Vec<Turn>,
}

impl SpeakerTimeline {
    fn apply(&mut self, window: SpeakerWindow) {
        if !window.end.is_finite() || window.end <= self.end {
            return;
        }
        self.end = window.end;
        self.turns.extend(window.turns);
        self.turns
            .retain(|turn| turn.end > self.end - MAX_TRACK_AGE);
    }

    fn covered(&self, pending: &mut Vec<TimedTranscript>, mut publish: impl FnMut(u64, usize)) {
        if !pending
            .iter()
            .any(|turn| turn.audio_end_time <= self.end + 0.01)
        {
            return;
        }
        let timeline = Timeline::new(&self.turns);
        pending.retain(|turn| {
            if turn.audio_end_time > self.end + 0.01 {
                return true;
            }
            if turn.audio_start_time >= self.end - MAX_TRACK_AGE {
                if let Some(speaker) = timeline.speaker(turn.audio_start_time, turn.audio_end_time)
                {
                    publish(turn.sequence_id, speaker);
                }
            }
            false
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_for_coverage_and_joins_speaker_activity_across_windows() {
        let mut timeline = SpeakerTimeline::default();
        let mut pending = vec![TimedTranscript {
            recording_id: uuid::Uuid::nil(),
            sequence_id: 3,
            is_partial: false,
            audio_start_time: 0.5,
            audio_end_time: 1.5,
        }];
        let mut labels = Vec::new();
        for window in [
            r#"{"end":1,"turns":[{"speaker":1,"start":0.5,"end":1}]}"#,
            r#"{"end":2,"turns":[{"speaker":1,"start":1,"end":1.7}]}"#,
        ] {
            timeline.apply(serde_json::from_str(window).unwrap());
            timeline.covered(&mut pending, |id, speaker| labels.push((id, speaker)));
            if timeline.end == 1.0 {
                assert!(labels.is_empty());
                assert_eq!(pending.len(), 1);
            }
        }
        assert_eq!(labels, [(3, 1)]);
        assert!(pending.is_empty());
    }
}
