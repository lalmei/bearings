// On-device speaker labeling. No text or audio leaves the Mac.
#[cfg(any(test, all(target_os = "macos", target_arch = "aarch64")))]
mod alignment;
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod live;

pub(super) fn start_live<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    recording_id: uuid::Uuid,
) -> Option<tokio::sync::mpsc::Sender<Vec<f32>>> {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        if app.config().identifier != "com.terreaux.bearings" {
            return None;
        }
        let (executable, models) = local_resources(app, "Nemotron3Diarizer_fast32.mlmodelc").ok()?;
        Some(live::start(app.clone(), recording_id, executable, models))
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    {
        let _ = (app, recording_id);
        None
    }
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
fn local_resources<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    preset: &str,
) -> Result<(std::path::PathBuf, std::path::PathBuf), String> {
    use tauri::Manager;
    let models = app.path().app_data_dir().map_err(|_| "Could not locate app data.")?.join("nemotron-3");
    let mut executable = std::env::current_exe().map_err(|_| "Could not locate the app.")?.with_file_name("bearings-diarizer");
    if cfg!(debug_assertions) && !executable.is_file() {
        executable = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries/bearings-diarizer-aarch64-apple-darwin");
    }
    if !executable.is_file() || !models.join("monolithic/v2").join(preset).join("coremldata.bin").is_file() {
        return Err("Nemotron isn’t installed for this app. Run the Bearings Nemotron setup script.".into());
    }
    Ok((executable, models))
}


#[tauri::command]
pub fn supports_local_speaker_labels<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> bool {
    cfg!(all(target_os = "macos", target_arch = "aarch64"))
        && app.config().identifier == "com.terreaux.bearings"
}

#[tauri::command]
pub async fn label_meeting_speakers<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, crate::state::AppState>,
    meeting_id: String,
    automatic: Option<bool>,
) -> Result<usize, String> {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        use std::path::PathBuf;
        use tauri::Emitter;
        use tokio::sync::Mutex;
        if app.config().identifier != "com.terreaux.bearings" {
            return Err("Speaker labeling is available in the Bearings build.".into());
        }
        static JOB: Mutex<()> = Mutex::const_new(());
        let automatic = automatic.unwrap_or(false);
        use crate::background_jobs::{Job, Task};
        let job = Job::start(&app, Task::SpeakerLabels(meeting_id.clone()), automatic);
        let _guard = if automatic {
            JOB.lock().await
        } else {
            JOB.try_lock()
                .map_err(|_| "Speaker labeling is already running.")?
        };
        job.set_queued(false);
        let pool = state.db_manager.pool();
        let folder = sqlx::query_scalar::<_, Option<String>>(
            "SELECT folder_path FROM meetings WHERE id = ?",
        )
        .bind(&meeting_id)
        .fetch_optional(pool)
        .await
        .map_err(|_| "Could not load the meeting.")?
        .flatten()
        .ok_or("This meeting has no saved recording.")?;
        let audio = super::retranscription::find_audio_file(&PathBuf::from(folder))
            .map_err(|_| "The original meeting audio was not found.")?;
        let rows = transcript_timing(pool, &meeting_id).await?;
        if !rows.iter().any(|(_, s, e)| matches!((s, e), (Some(s), Some(e)) if s.is_finite() && e.is_finite() && *s >= 0.0 && e > s)) {
            return Err("This transcript has no usable recording timestamps.".into());
        }
        let (executable, models) = local_resources(&app, "Nemotron3Diarizer_fast128.mlmodelc")?;

        let turns =
            tauri::async_runtime::spawn_blocking(move || infer(&audio, &executable, &models))
                .await
                .map_err(|_| "Speaker labeling did not finish.")??;
        let count = persist_labels(pool, &meeting_id, rows, &turns).await?;
        if automatic {
            let _ = app.emit(
                "speaker-labeling-complete",
                serde_json::json!({ "meeting_id": meeting_id }),
            );
        }
        Ok(count)
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    {
        let _ = (app, state, meeting_id, automatic);
        Err("Local Nemotron labeling currently requires an Apple silicon Mac.".into())
    }
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
type Timing = (String, Option<f64>, Option<f64>);
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
const TIMING_SQL: &str =
    "SELECT id, audio_start_time, audio_end_time FROM transcripts WHERE meeting_id = ? ORDER BY id";

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
async fn transcript_timing(pool: &sqlx::SqlitePool, id: &str) -> Result<Vec<Timing>, String> {
    sqlx::query_as::<_, Timing>(TIMING_SQL)
        .bind(id)
        .fetch_all(pool)
        .await
        .map_err(|_| "Could not load transcript timestamps.".into())
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
async fn persist_labels(
    pool: &sqlx::SqlitePool,
    meeting_id: &str,
    rows: Vec<Timing>,
    turns: &[alignment::Turn],
) -> Result<usize, String> {
    let mut tx = pool
        .begin()
        .await
        .map_err(|_| "Could not save speaker labels.")?;
    let current = sqlx::query_as::<_, Timing>(TIMING_SQL)
        .bind(meeting_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|_| "Could not check transcript timestamps.")?;
    if current != rows {
        return Err(
            "The transcript changed while labeling. Try again on the updated transcript.".into(),
        );
    }
    let mut count = 0usize;
    let mut updates = Vec::with_capacity(rows.len());
    let timeline = alignment::Timeline::new(turns);
    for (id, start, end) in rows {
        let label = start
            .zip(end)
            .and_then(|(s, e)| timeline.speaker(s, e))
            .map(|i| format!("Speaker {}", i + 1));
        count += usize::from(label.is_some());
        updates.push((id, label));
    }
    if count == 0 {
        return Err("No speaker turns matched this transcript. Existing labels were kept.".into());
    }
    for (id, label) in updates {
        sqlx::query("UPDATE transcripts SET speaker_label = ? WHERE id = ? AND meeting_id = ?")
            .bind(label)
            .bind(id)
            .bind(meeting_id)
            .execute(&mut *tx)
            .await
            .map_err(|_| "Could not save speaker labels.")?;
    }
    tx.commit()
        .await
        .map_err(|_| "Could not save speaker labels.")?;
    Ok(count)
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
fn infer(
    audio: &std::path::Path,
    executable: &std::path::Path,
    models: &std::path::Path,
) -> Result<Vec<alignment::Turn>, String> {
    use std::{
        fs::File,
        io::{BufWriter, Write},
        process::{Command, Stdio},
    };
    let dir = tempfile::tempdir().map_err(|_| "Could not create private temporary storage.")?;
    let pcm = dir.path().join("audio.f32");
    let output = dir.path().join("turns.json");
    let decoded = super::decoder::decode_audio_file(audio)
        .map_err(|_| "Could not decode the saved recording.")?;
    let samples = decoded.to_whisper_format();
    drop(decoded);
    if samples.is_empty() {
        return Err("There is no audio to label.".into());
    }
    let mut file = BufWriter::new(File::create(&pcm).map_err(|_| "Could not stage audio.")?);
    for sample in samples {
        file.write_all(&sample.to_le_bytes())
            .map_err(|_| "Could not stage audio.")?;
    }
    file.flush().map_err(|_| "Could not stage audio.")?;
    drop(file);
    let result = Command::new(executable)
        .args([pcm.as_path(), models, output.as_path()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|_| "Could not start the local Nemotron helper.")?;
    if !result.success() {
        return Err(
            "Nemotron couldn’t process the recording. Check the local model installation.".into(),
        );
    }
    let file = File::open(output).map_err(|_| "Nemotron did not return speaker turns.")?;
    serde_json::from_reader(file).map_err(|_| "Nemotron returned invalid speaker turns.".into())
}

#[cfg(all(test, target_os = "macos", target_arch = "aarch64"))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn persists_labels_without_changing_words_or_other_meetings() {
        let db = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::migrate!("./migrations").run(&db).await.unwrap();
        sqlx::query("INSERT INTO meetings (id, title, created_at, updated_at) VALUES ('m', 'One', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP), ('other', 'Two', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)").execute(&db).await.unwrap();
        for (id, meeting, start, end) in [
            ("a", "m", 0., 2.),
            ("b", "m", 4., 6.),
            ("mix", "m", 2., 4.),
            ("o", "other", 0., 2.),
        ] {
            sqlx::query("INSERT INTO transcripts (id, meeting_id, transcript, timestamp, speaker, audio_start_time, audio_end_time) VALUES (?, ?, 'keep these words', 'now', 'mic', ?, ?)")
                .bind(id).bind(meeting).bind(start).bind(end).execute(&db).await.unwrap();
        }
        let turns = serde_json::from_str::<Vec<alignment::Turn>>(
            r#"[{"speaker":0,"start":0,"end":3},{"speaker":1,"start":3,"end":6}]"#,
        )
        .unwrap();
        let observed = transcript_timing(&db, "m").await.unwrap();
        assert_eq!(
            persist_labels(&db, "m", observed.clone(), &turns)
                .await
                .unwrap(),
            2
        );
        let rows = sqlx::query_as::<_, (String, Option<String>, String, String)>(
            "SELECT id, speaker_label, transcript, speaker FROM transcripts ORDER BY id",
        )
        .fetch_all(&db)
        .await
        .unwrap();
        assert_eq!(
            rows.iter()
                .map(|r| (r.0.as_str(), r.1.as_deref()))
                .collect::<Vec<_>>(),
            vec![
                ("a", Some("Speaker 1")),
                ("b", Some("Speaker 2")),
                ("mix", None),
                ("o", None)
            ]
        );
        assert!(rows
            .iter()
            .all(|r| r.2 == "keep these words" && r.3 == "mic"));
        sqlx::query("UPDATE transcripts SET audio_start_time = 0.1 WHERE id = 'a'")
            .execute(&db)
            .await
            .unwrap();
        assert!(persist_labels(&db, "m", observed, &turns)
            .await
            .unwrap_err()
            .contains("changed"));
    }
}
