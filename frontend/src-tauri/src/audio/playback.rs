//! A bounded copy of the existing 16 kHz mix. No device, file or VAD changes.
use super::recording_commands::live_session;
use std::{collections::VecDeque, sync::Mutex};
use tauri::{Manager, Runtime};

const HZ: usize = 16_000;
const CAPACITY: usize = HZ * 120;

#[derive(Default)]
pub(super) struct RecentAudio {
    samples: VecDeque<i16>,
    total: u64,
}

impl RecentAudio {
    pub(super) fn push(&mut self, data: &[f32]) {
        if self.samples.capacity() == 0 {
            self.samples.reserve_exact(CAPACITY);
        }
        self.total += data.len() as u64;
        let keep = &data[data.len().saturating_sub(CAPACITY)..];
        self.samples
            .drain(..(self.samples.len() + keep.len()).saturating_sub(CAPACITY));
        self.samples
            .extend(keep.iter().map(|s| (s * 32767.0) as i16));
    }

    fn clip(&self, at: Option<f64>) -> Result<(f64, Vec<i16>), String> {
        if self.samples.is_empty() {
            return Err("No audio received yet.".into());
        }
        let first = self.total - self.samples.len() as u64;
        let start = match at {
            Some(t) if t.is_finite() && t >= 0.0 => (t * HZ as f64).round() as u64,
            Some(_) => return Err("Invalid replay position.".into()),
            None => self.total.saturating_sub(15 * HZ as u64),
        };
        if start < first {
            return Err("Live replay covers the last two minutes. Open the saved recording for earlier audio.".into());
        }
        if start >= self.total {
            return Err("Audio is still arriving.".into());
        }
        Ok((
            start as f64 / HZ as f64,
            self.samples
                .range((start - first) as usize..)
                .copied()
                .collect(),
        ))
    }
}

fn wav(samples: &[i16]) -> Vec<u8> {
    let len = samples.len() as u32 * 2;
    let mut out = Vec::with_capacity(44 + len as usize);
    out.extend(b"RIFF");
    out.extend((len + 36).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes()); // PCM
    out.extend(1u16.to_le_bytes()); // mono
    out.extend((HZ as u32).to_le_bytes());
    out.extend((2 * HZ as u32).to_le_bytes());
    out.extend(2u16.to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend(len.to_le_bytes());
    for sample in samples {
        out.extend(sample.to_le_bytes());
    }
    out
}

#[derive(Clone, Copy, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioTrack {
    Mixed,
    Microphone,
    System,
}

fn resolve_track(
    folder: &std::path::Path,
    track: AudioTrack,
) -> Result<std::path::PathBuf, String> {
    let tracks = folder.join("tracks");
    let file = match track {
        AudioTrack::Mixed => {
            super::retranscription::find_audio_file(folder).map_err(|_| "No saved audio.")?
        }
        AudioTrack::Microphone => tracks.join("microphone.m4a"),
        AudioTrack::System => tracks.join("system.m4a"),
    };
    let canonical = file.canonicalize().map_err(|_| "No saved audio.")?;
    if !canonical.is_file() || canonical != file {
        return Err("Recording unavailable.".into());
    }
    Ok(canonical)
}

#[tauri::command]
pub async fn meeting_audio_tracks<R: Runtime>(
    app: tauri::AppHandle<R>,
    meeting_id: String,
) -> Result<Vec<AudioTrack>, String> {
    let folder = meeting_folder(&app, meeting_id).await?;
    tokio::task::spawn_blocking(move || {
        [
            AudioTrack::Mixed,
            AudioTrack::Microphone,
            AudioTrack::System,
        ]
        .into_iter()
        .filter(|track| resolve_track(&folder, *track).is_ok())
        .collect()
    })
    .await
    .map_err(|_| "Cannot read tracks.".into())
}

async fn meeting_folder<R: Runtime>(
    app: &tauri::AppHandle<R>,
    meeting_id: String,
) -> Result<std::path::PathBuf, String> {
    let state = app.state::<crate::state::AppState>();
    let folder =
        sqlx::query_scalar::<_, Option<String>>("SELECT folder_path FROM meetings WHERE id = ?")
            .bind(meeting_id)
            .fetch_optional(state.db_manager.pool())
            .await
            .map_err(|_| "Could not read the session.")?
            .flatten()
            .ok_or("No saved audio.")?;
    tokio::task::spawn_blocking(move || {
        std::fs::canonicalize(folder).map_err(|_| "Recording folder unavailable.".to_owned())
    })
    .await
    .map_err(|_| "Cannot open recording.")?
}

async fn recording_path<R: Runtime>(
    app: &tauri::AppHandle<R>,
    meeting_id: String,
    track: Option<AudioTrack>,
) -> Result<std::path::PathBuf, String> {
    let folder = meeting_folder(app, meeting_id).await?;
    tokio::task::spawn_blocking(move || resolve_track(&folder, track.unwrap_or(AudioTrack::Mixed)))
        .await
        .map_err(|_| "Cannot open recording.")?
}

// Grant only one file resolved from the saved meeting, never a caller-supplied path.
#[tauri::command]
pub async fn meeting_audio_path<R: Runtime>(
    app: tauri::AppHandle<R>,
    meeting_id: String,
    track: Option<AudioTrack>,
) -> Result<String, String> {
    let file = recording_path(&app, meeting_id, track).await?;
    app.asset_protocol_scope()
        .allow_file(&file)
        .map_err(|_| "Cannot open recording.")?;
    Ok(file.to_string_lossy().into_owned())
}

fn normalized_levels(db: &[f32]) -> Vec<u8> {
    let max = db
        .iter()
        .copied()
        .filter(|v| v.is_finite())
        .fold(-100.0, f32::max);
    db.iter()
        .map(|value| ((value - max + 32.) * (100. / 32.)).clamp(0., 100.) as u8)
        .collect()
}

// Read a fixed number of RMS measurements, never the whole decoded recording.
#[tauri::command]
pub async fn meeting_waveform<R: Runtime>(
    app: tauri::AppHandle<R>,
    meeting_id: String,
    duration: f64,
    track: Option<AudioTrack>,
) -> Result<Vec<u8>, String> {
    if !duration.is_finite() || duration <= 0.0 || duration > 86400.0 {
        return Ok(vec![]);
    }
    let file = recording_path(&app, meeting_id, track).await?;
    tokio::task::spawn_blocking(move || {
        let ffmpeg = super::ffmpeg::find_ffmpeg_path().ok_or("No waveform decoder.")?;
        let size = (duration * 8000. / 128.).ceil() as usize;
        let filter = format!("aresample=8000,asetnsamples=n={size}:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-");
        let mut command = std::process::Command::new(ffmpeg);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command.args(["-nostdin","-v","quiet","-threads","1","-protocol_whitelist","file","-i"])
            .arg(file).args(["-vn","-af",&filter,"-frames:a","128","-f","null","-"])
            .output().map_err(|_|"Waveform unavailable.")?;
        let levels:Vec<_> = String::from_utf8_lossy(&output.stdout).lines()
            .filter_map(|line| line.strip_prefix("lavfi.astats.Overall.RMS_level=")?.parse::<f32>().ok()).collect();
        Ok(normalized_levels(&levels))
    }).await.map_err(|_|"Waveform unavailable.")?
}

fn live_levels(samples: &[i16]) -> Vec<u8> {
    let db: Vec<_> = samples
        .chunks(samples.len().div_ceil(128).max(1))
        .map(|chunk| {
            let power = chunk
                .iter()
                .map(|v| (*v as f32 / 32768.).powi(2))
                .sum::<f32>()
                / chunk.len() as f32;
            10. * power.log10()
        })
        .collect();
    normalized_levels(&db)
}

fn replay_range(
    audio: &RecentAudio,
    at: Option<f64>,
    bounds: Option<(f64, f64)>,
) -> Result<(f64, Vec<i16>), String> {
    if let (Some(position), Some((start, end))) = (at, bounds) {
        if start <= position && position < end && end <= audio.total as f64 / HZ as f64 {
            if let Ok((offset, mut samples)) = audio.clip(Some(start)) {
                let count = ((end - offset) * HZ as f64).round() as usize;
                if count > 0 {
                    samples.truncate(count);
                    return Ok((offset, samples));
                }
            }
        }
    }
    audio.clip(at)
}

#[derive(Default)]
pub(super) struct Replay {
    pub(super) audio: Mutex<RecentAudio>,
    pub(super) owner: Mutex<Option<String>>,
}

#[tauri::command]
pub async fn stop_live_replay(recording_id: uuid::Uuid, owner: String) -> Result<(), String> {
    let session = live_session(recording_id)?;
    let mut playing = session.replay.owner.lock().unwrap();
    if playing.as_ref() == Some(&owner) {
        *playing = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn live_replay<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    recording_id: uuid::Uuid,
    owner: String,
    at: Option<f64>,
    speed: f32,
    bounds: Option<(f64, f64)>,
) -> Result<tauri::ipc::Response, String> {
    let session = live_session(recording_id)?;
    if !(0.5..=2.0).contains(&speed) {
        return Err("Invalid replay speed.".into());
    }
    // Keep the scrubber stable on seek, pause and rate changes. If the beginning
    // has rolled out of the buffer, try the requested position on its own.
    let (offset, samples) = {
        let audio = session.replay.audio.lock().unwrap();
        replay_range(&audio, at, bounds)?
    };
    *session.replay.owner.lock().unwrap() = Some(owner.clone());
    // Native playback stays in the process excluded from the macOS system tap.
    #[cfg(target_os = "macos")]
    {
        use cidre::{av, ns};
        use tauri::Emitter;
        let (tx, rx) = tokio::sync::oneshot::channel();
        tokio::task::spawn_blocking(move || {
            let levels = live_levels(&samples);
            let data = ns::Data::with_bytes(&wav(&samples));
            let Ok(mut player) = av::audio::Player::with_data(&data) else {
                return;
            };
            player.set_enable_rate(true);
            player.set_rate(speed);
            player.set_current_time((at.unwrap_or(offset) - offset).max(0.0));
            let current = || {
                session.is_recording()
                    && session.replay.owner.lock().unwrap().as_ref() == Some(&owner)
            };
            if !current() || !player.play() {
                return;
            }
            let end = offset + player.duration();
            if tx.send((offset, end, levels)).is_err() {
                player.stop();
                return;
            }
            while current() && player.is_playing() {
                let position = offset + player.current_time();
                if window
                    .emit("live-replay-position", (&owner, position, false))
                    .is_err()
                {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(125));
            }
            player.stop();
            let _ = window.emit("live-replay-position", (&owner, end, true));
        });
        let (start, end, levels) = rx
            .await
            .map_err(|_| "Could not start replay. Check your audio output.")?;
        let mut header = [start.to_le_bytes(), end.to_le_bytes()].concat();
        header.extend(levels);
        Ok(tauri::ipc::Response::new(header))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        let mut data = [offset.to_le_bytes(), 0f64.to_le_bytes()].concat();
        let mut levels = live_levels(&samples);
        levels.resize(128, 0);
        data.extend(levels);
        data.extend(wav(&samples));
        Ok(tauri::ipc::Response::new(data))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_tracks_are_explicit_and_confined_to_the_session() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().canonicalize().unwrap();
        let tracks = dir.join("tracks");
        std::fs::create_dir(&tracks).unwrap();
        let mic = tracks.join("microphone.m4a");
        std::fs::write(&mic, b"mock").unwrap();
        assert!(resolve_track(&dir, AudioTrack::Mixed).is_err());
        assert_eq!(resolve_track(&dir, AudioTrack::Microphone).unwrap(), mic);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&mic, tracks.join("system.m4a")).unwrap();
            assert!(resolve_track(&dir, AudioTrack::System).is_err());
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires a macOS audio output"]
    fn native_replay_plays_silent_pcm() {
        use cidre::{av, ns};
        let data = ns::Data::with_bytes(&wav(&vec![0; HZ * 2]));
        let mut player = av::audio::Player::with_data(&data).unwrap();
        player.set_enable_rate(true);
        player.set_rate(1.25);
        player.set_current_time(0.5);
        assert!(player.play());
        std::thread::sleep(std::time::Duration::from_millis(400));
        assert!(player.current_time() > 0.5);
        assert!((player.duration() - 2.).abs() < 0.01);
        player.stop();
    }

    #[test]
    fn replay_is_bounded_and_preserves_recording_time() {
        let mut audio = RecentAudio::default();
        assert!(audio.clip(None).is_err());
        audio.push(&vec![0.5; CAPACITY]);
        audio.push(&vec![-0.5; HZ]);
        assert_eq!(audio.samples.len(), CAPACITY);
        assert!(audio.clip(Some(0.)).is_err());
        let (start, samples) = audio.clip(None).unwrap();
        assert_eq!(start, 106.);
        let (offset, fixed) = replay_range(&audio, Some(115.), Some((106., 120.))).unwrap();
        assert_eq!(offset, 106.);
        assert_eq!(fixed.len(), HZ * 14);
        assert_eq!(samples.len(), 15 * HZ);
        assert_eq!(live_levels(&samples).len(), 128);
        assert_eq!(live_levels(&[0; 128]), vec![0; 128]);
        assert_eq!(samples[0], 16383);
        assert_eq!(samples.last(), Some(&-16383));
        let (_, tail) = audio.clip(Some(120.)).unwrap();
        assert_eq!(wav(&tail).len(), 44 + 2 * HZ);
        assert!(audio.clip(Some(121.)).is_err());
    }
}
