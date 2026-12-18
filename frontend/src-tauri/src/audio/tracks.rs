//! Optional synchronized source tracks. Each message owns the windows already
//! consumed by the mixer. No source encoder work runs in a capture callback.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_store::StoreExt;
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct TrackSettings {
    pub separate: bool,
    pub echo: bool,
}

const KEY: &str = "source_tracks";

#[tauri::command]
pub fn audio_track_settings<R: Runtime>(app: AppHandle<R>) -> Result<TrackSettings, String> {
    let store = app
        .store("recording_preferences.json")
        .map_err(|_| "Cannot open audio preferences.")?;
    Ok(store
        .get(KEY)
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

#[tauri::command]
pub fn set_audio_track_settings<R: Runtime>(
    app: AppHandle<R>,
    settings: TrackSettings,
) -> Result<(), String> {
    let store = app
        .store("recording_preferences.json")
        .map_err(|_| "Cannot open audio preferences.")?;
    let previous = store.get(KEY);
    store.set(KEY, serde_json::json!(settings));
    if store.save().is_err() {
        if let Some(v) = previous {
            store.set(KEY, v);
        } else {
            store.delete(KEY);
        }
        return Err("Cannot save audio preferences.".into());
    }
    Ok(())
}

pub(super) fn notice<R: Runtime>(app: &AppHandle<R>, message: &str) {
    let _ = app.emit("recording-notice", serde_json::json!({"message": message}));
}

type Window = (Vec<f32>, Vec<f32>);

struct Sink {
    tx: mpsc::Sender<Window>,
    failed: Arc<AtomicBool>,
    writer: tokio::task::JoinHandle<()>,
}

#[derive(Default)]
pub(super) struct Tracks {
    sink: Mutex<Option<Sink>>,
    enabled: AtomicBool,
    #[cfg(target_os = "macos")]
    pub echo: AtomicBool,
    #[cfg(target_os = "macos")]
    pub processing: AtomicBool,
}

impl Tracks {
    pub fn begin<R: Runtime>(&self, app: AppHandle<R>, folder: PathBuf) {
        let (tx, rx) = mpsc::channel(8);
        let failed = Arc::new(AtomicBool::new(false));
        let stop = failed.clone();
        let writer = tokio::spawn(async move {
            if encode(&folder, rx, &stop).await.is_err() {
                notice(&app, "Separate tracks could not be saved. Check free disk space. Mixed recording is handled separately.");
            }
        });
        *self.sink.lock().unwrap() = Some(Sink { tx, failed, writer });
        self.enabled.store(true, Ordering::Release);
    }

    pub fn push(&self, mic: Vec<f32>, system: Vec<f32>) {
        if !self.enabled.load(Ordering::Acquire) {
            return;
        }
        if let Some(sink) = self.sink.lock().unwrap().as_ref() {
            // A single missed window would shift every later timestamp. Discard
            // the optional files rather than publish an incomplete timeline.
            if sink.tx.try_send((mic, system)).is_err() {
                sink.failed.store(true, Ordering::Release);
                self.enabled.store(false, Ordering::Release);
            }
        }
    }

    pub async fn finish(&self) {
        self.enabled.store(false, Ordering::Release);
        let sink = self.sink.lock().unwrap().take();
        if let Some(Sink { tx, writer, .. }) = sink {
            drop(tx);
            let _ = writer.await;
        }
    }
}

fn interleave(mic: &[f32], system: &[f32], out: &mut Vec<u8>) -> anyhow::Result<()> {
    anyhow::ensure!(mic.len() == system.len());
    out.clear();
    for (left, right) in mic.iter().zip(system) {
        out.extend_from_slice(&left.to_le_bytes());
        out.extend_from_slice(&right.to_le_bytes());
    }
    Ok(())
}

async fn check_space(folder: &Path) -> anyhow::Result<()> {
    let path = folder.to_owned();
    let available = tokio::task::spawn_blocking(move || {
        let disks = sysinfo::Disks::new_with_refreshed_list();
        disks
            .list()
            .iter()
            .filter(|d| path.starts_with(d.mount_point()))
            .max_by_key(|d| d.mount_point().components().count())
            .map(|d| d.available_space())
    })
    .await?;
    // Leave disk headroom for checkpoints and the mixed recording.
    anyhow::ensure!(!available.is_some_and(|bytes| bytes < 256 * 1024 * 1024));
    Ok(())
}

async fn encode(
    folder: &Path,
    mut rx: mpsc::Receiver<Window>,
    failed: &AtomicBool,
) -> anyhow::Result<()> {
    let Some(mut pair) = rx.recv().await else {
        return Ok(());
    };
    check_space(folder).await?;
    let ffmpeg =
        super::ffmpeg::find_ffmpeg_path().ok_or_else(|| anyhow::anyhow!("FFmpeg unavailable"))?;
    let staging = tempfile::Builder::new()
        .prefix(".sources-")
        .tempdir_in(folder)?;
    let mut command = tokio::process::Command::new(ffmpeg);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    command
        .current_dir(staging.path())
        .args([
            "-v",
            "error",
            "-nostdin",
            "-n",
            "-f",
            "f32le",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-i",
            "pipe:0",
            "-filter_complex",
            "[0:a]channelsplit=channel_layout=stereo[mic][sys]",
            "-map",
            "[mic]",
            "-ac",
            "1",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            "microphone.m4a",
            "-map",
            "[sys]",
            "-ac",
            "1",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            "system.m4a",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let mut child = command.spawn()?;
    let mut input = child
        .stdin
        .take()
        .ok_or_else(|| anyhow::anyhow!("Encoder input unavailable"))?;
    let mut pcm = Vec::new();
    let mut samples = 0;
    loop {
        anyhow::ensure!(!failed.load(Ordering::Acquire));
        interleave(&pair.0, &pair.1, &mut pcm)?;
        tokio::time::timeout(Duration::from_secs(3), input.write_all(&pcm)).await??;
        samples += pair.0.len();
        if samples >= 48_000 * 30 {
            check_space(folder).await?;
            samples = 0;
        }
        match rx.recv().await {
            Some(next) => pair = next,
            None => break,
        }
    }
    drop(input);
    anyhow::ensure!(tokio::time::timeout(Duration::from_secs(5), child.wait())
        .await??
        .success());
    anyhow::ensure!(!failed.load(Ordering::Acquire));
    let destination = folder.join("tracks");
    anyhow::ensure!(!destination.exists());
    tokio::fs::rename(staging.path(), destination).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opt_in_defaults_and_shared_timeline() {
        let settings = TrackSettings::default();
        assert!(!settings.separate && !settings.echo);
        let mut bytes = Vec::new();
        interleave(&[0.5, 0., -0.5], &[0., 1., 0.], &mut bytes).unwrap();
        let result: Vec<_> = bytes
            .chunks_exact(4)
            .map(|v| f32::from_le_bytes(v.try_into().unwrap()))
            .collect();
        assert_eq!(result, vec![0.5, 0., 0., 1., -0.5, 0.]);
        assert!(interleave(&[1.], &[], &mut bytes).is_err());
    }

    #[tokio::test]
    async fn lost_window_stops_the_optional_sink() {
        let tracks = Tracks::default();
        let failed = Arc::new(AtomicBool::new(false));
        let (tx, mut rx) = mpsc::channel(1);
        *tracks.sink.lock().unwrap() = Some(Sink {
            tx,
            failed: failed.clone(),
            writer: tokio::spawn(async {}),
        });
        tracks.enabled.store(true, Ordering::Release);
        tracks.push(vec![0.1], vec![0.]);
        tracks.push(vec![0.2], vec![0.3]);
        assert!(failed.load(Ordering::Acquire));
        assert_eq!(rx.recv().await.unwrap().0, vec![0.1]);
        tracks.finish().await;
        assert!(rx.recv().await.is_none());
    }

    #[tokio::test]
    #[ignore = "requires ffmpeg on PATH"]
    async fn source_track_encoder_preserves_tones_and_duration() {
        let temp = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel(3);
        let tone = |hz: f32, start, count| {
            (start..start + count)
                .map(|i| 0.4 * (std::f32::consts::TAU * hz * i as f32 / 48_000.).sin())
                .collect()
        };
        // 600 ms, a silent system window, and an exact partial tail.
        tx.send((tone(440., 0, 28800), tone(880., 0, 28800)))
            .await
            .unwrap();
        tx.send((tone(440., 28800, 28800), vec![0.; 28800]))
            .await
            .unwrap();
        tx.send((tone(440., 57600, 14400), tone(880., 57600, 14400)))
            .await
            .unwrap();
        drop(tx);
        encode(temp.path(), rx, &AtomicBool::new(false))
            .await
            .unwrap();
        for (name, hz, other) in [("microphone", 440., 880.), ("system", 880., 440.)] {
            let out = std::process::Command::new(crate::audio::ffmpeg::find_ffmpeg_path().unwrap())
                .args(["-v", "error", "-i"])
                .arg(temp.path().join(format!("tracks/{name}.m4a")))
                .args(["-f", "f32le", "-ac", "1", "-ar", "48000", "-"])
                .output()
                .unwrap();
            assert!(out.status.success());
            let samples: Vec<f32> = out
                .stdout
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
                .collect();
            assert!(samples.len().abs_diff(72_000) <= 1024);
            let magnitude = |start: usize, freq: f32| {
                let (x, y) = samples[start..start + 9600].iter().enumerate().fold(
                    (0., 0.),
                    |(x, y), (i, s)| {
                        let (sin, cos) =
                            (std::f32::consts::TAU * freq * i as f32 / 48_000.).sin_cos();
                        (x + s * sin, y + s * cos)
                    },
                );
                x.hypot(y) / 9600.
            };
            for start in [4800, 60000] {
                assert!(magnitude(start, hz) > 0.1);
                assert!(magnitude(start, other) < 0.01);
            }
            assert_eq!(magnitude(36000, hz) < 0.01, name == "system");
        }
    }
}
