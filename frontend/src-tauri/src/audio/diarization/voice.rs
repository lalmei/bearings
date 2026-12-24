// Raw voice samples and vectors stay in the native process and its local helper.
use super::alignment::Turn;
use std::{
    collections::HashMap,
    path::Path,
    process::Stdio,
    sync::{LazyLock, Mutex},
};
use tokio::io::AsyncWriteExt;

const RATE: usize = 16_000;
pub(super) const MIN: usize = 4 * RATE;
const MAX: usize = 8 * RATE;
pub(super) type Vector = Vec<f32>;

#[derive(Default)]
struct Live {
    scope: String,
    turns: Vec<Turn>,
    vectors: HashMap<usize, Vector>,
}
static LIVE: LazyLock<Mutex<Live>> = LazyLock::new(Default::default);

pub(super) fn track(i: usize) -> String {
    format!("Speaker {}", i + 1)
}
pub(super) fn index(track: &str) -> Option<usize> {
    (0..8).find(|&i| self::track(i) == track)
}
pub(super) fn turns(scope: &str) -> Vec<Turn> {
    let live = LIVE.lock().unwrap();
    if live.scope == scope {
        live.turns.clone()
    } else {
        vec![]
    }
}
pub(super) fn vectors(scope: &str) -> HashMap<usize, Vector> {
    let live = LIVE.lock().unwrap();
    if live.scope == scope {
        live.vectors.clone()
    } else {
        HashMap::new()
    }
}
pub(super) fn clear(scope: &str) {
    let mut live = LIVE.lock().unwrap();
    if live.scope == scope {
        *live = Live::default();
    }
}

// Only use isolated speech. A short margin avoids including the previous speaker.
fn collect(dest: &mut Vec<f32>, audio: &[f32], offset: usize, start: f64, end: f64) {
    if !start.is_finite() || !end.is_finite() || end - start < 0.55 || dest.len() >= MAX {
        return;
    }
    let a = (((start + 0.10) * RATE as f64) as usize).saturating_sub(offset);
    let b = (((end - 0.10) * RATE as f64) as usize)
        .saturating_sub(offset)
        .min(audio.len());
    if a < b {
        dest.extend_from_slice(&audio[a..b.min(a + MAX - dest.len())]);
    }
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub(super) struct Capture {
    scope: String,
    audio: std::collections::VecDeque<f32>,
    samples: [Vec<f32>; 8],
    offset: usize,
}
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
impl Capture {
    pub fn new(scope: String) -> Self {
        *LIVE.lock().unwrap() = Live {
            scope: scope.clone(),
            ..Default::default()
        };
        Self {
            scope,
            audio: Default::default(),
            samples: Default::default(),
            offset: 0,
        }
    }
    pub fn append(&mut self, samples: &[f32]) {
        self.audio.extend(samples);
        let remove = self.audio.len().saturating_sub(30 * RATE);
        self.audio.drain(..remove);
        self.offset += remove;
    }
    pub fn window(&mut self, turns: &[Turn]) -> Vec<(usize, Vec<f32>)> {
        let mut live = LIVE.lock().unwrap();
        if live.scope != self.scope {
            return vec![];
        }
        live.turns.extend_from_slice(turns);
        drop(live);
        let mut jobs = Vec::new();
        let audio = self.audio.make_contiguous();
        for t in turns {
            if t.speaker >= 8
                || turns
                    .iter()
                    .any(|o| o.speaker != t.speaker && t.start < o.end && o.start < t.end)
            {
                continue;
            }
            let dest = &mut self.samples[t.speaker];
            let old = dest.len();
            collect(dest, audio, self.offset, t.start, t.end);
            if (old < MIN && dest.len() >= MIN) || (old < MAX && dest.len() == MAX) {
                jobs.push((t.speaker, dest.clone()));
            }
        }
        jobs
    }
}

pub(super) async fn extract(executable: &Path, models: &Path, samples: Vec<f32>) -> Option<Vector> {
    if !(MIN..=MAX).contains(&samples.len()) {
        return None;
    }
    let task = async {
        let mut child = tokio::process::Command::new(executable)
            .arg("--embed")
            .arg(models)
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let bytes: Vec<u8> = samples.into_iter().flat_map(f32::to_le_bytes).collect();
        child.stdin.take()?.write_all(&bytes).await.ok()?;
        let output = child.wait_with_output().await.ok()?;
        if !output.status.success() {
            return None;
        }
        let v: Vector = serde_json::from_slice(&output.stdout).ok()?;
        valid(&v).then_some(v)
    };
    tokio::time::timeout(std::time::Duration::from_secs(20), task)
        .await
        .ok()?
}

pub(super) fn remember_result(scope: &str, i: usize, v: Vector) -> bool {
    let mut live = LIVE.lock().unwrap();
    if live.scope != scope {
        return false;
    }
    live.vectors.insert(i, v);
    true
}

pub(super) fn saved_sample(path: &Path, turns: &[Turn]) -> Option<Vec<f32>> {
    // Seek only to eligible spans. Each extraction is limited to the remaining
    // enrollment budget, even for a speaker first heard hours into a recording.
    let ffmpeg = crate::audio::ffmpeg::find_ffmpeg_path()?;
    let mut samples = Vec::with_capacity(MAX);
    for t in turns {
        if samples.len() == MAX {
            break;
        }
        if !t.start.is_finite() || !t.end.is_finite() || t.start < 0. || t.end - t.start < 0.55 {
            continue;
        }
        let start = t.start + 0.10;
        let seconds = (t.end - 0.10 - start).min((MAX - samples.len()) as f64 / RATE as f64);
        let output = std::process::Command::new(&ffmpeg)
            .args(["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-ss"])
            .arg(format!("{start:.6}"))
            .arg("-i").arg(path)
            .args(["-map", "0:a:0", "-t"]).arg(format!("{seconds:.6}"))
            .args(["-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output().ok()?;
        if !output.status.success() || output.stdout.len() % 4 != 0 {
            return None;
        }
        samples.extend(output.stdout.chunks_exact(4).take(MAX - samples.len())
            .map(|b| f32::from_le_bytes(b.try_into().unwrap()).clamp(-1., 1.)));
    }
    Some(samples)
}

fn valid(v: &[f32]) -> bool {
    v.len() == 192 && (v.iter().map(|x| x * x).sum::<f32>() - 1.).abs() < 0.01
}

// Match distinct people, not samples. Thresholds are intentionally conservative;
// even a strong result is a suggestion until the listener confirms it.
pub(super) fn suggest(query: &[f32], profiles: &[(String, Vec<u8>)]) -> Option<String> {
    if !valid(query) {
        return None;
    }
    let mut scores = HashMap::<&str, f32>::new();
    for (person, bytes) in profiles {
        if bytes.len() != 192 * 4 {
            continue;
        }
        let vector: Vec<_> = bytes
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes(c.try_into().unwrap()))
            .collect();
        if !valid(&vector) {
            continue;
        }
        let score = query.iter().zip(vector).map(|(a, b)| a * b).sum::<f32>();
        let best = scores.entry(person).or_default();
        *best = best.max(score);
    }
    let mut ranked: Vec<_> = scores.into_iter().collect();
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
    let &(id, score) = ranked.first()?;
    (score >= 0.65 && score - ranked.get(1).map_or(0., |p| p.1) >= 0.10).then(|| id.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    #[ignore = "requires bundled FFmpeg and a speech fixture at least 12 seconds long"]
    fn saved_voice_seeks_only_requested_ranges() {
        let audio = std::path::PathBuf::from(std::env::var_os("BEARINGS_SPEECH_FIXTURE").unwrap());
        let spans = [
            Turn { speaker: 0, start: 0., end: 0.5 },
            Turn { speaker: 0, start: 1., end: 3. },
            Turn { speaker: 0, start: 5., end: 14. },
        ];
        let short = saved_sample(&audio, &spans[..2]).unwrap();
        assert_eq!(short.len(), 28800);
        let full = saved_sample(&audio, &spans).unwrap();
        assert_eq!(full.len(), MAX);
        assert_eq!(&full[..short.len()], short.as_slice());
        assert!(full.iter().any(|x| x.abs() > 0.01));
    }

    #[tokio::test]
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    #[ignore = "requires the CAM++ sidecar, models and three synthetic 16 kHz float32 clips"]
    async fn local_voice_smoke() {
        let dir = std::path::PathBuf::from(std::env::var_os("BEARINGS_VOICE_FIXTURES").unwrap());
        let models = std::path::PathBuf::from(std::env::var_os("BEARINGS_VOICE_MODELS").unwrap());
        let exe = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries/bearings-diarizer-aarch64-apple-darwin");
        let mut profiles = vec![];
        for name in ["first", "second", "returning"] {
            let bytes = std::fs::read(dir.join(format!("{name}.f32"))).unwrap();
            let audio = bytes
                .chunks_exact(4)
                .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
                .collect();
            let v = extract(&exe, &models, audio).await.unwrap();
            if name == "returning" {
                assert_eq!(suggest(&v, &profiles).as_deref(), Some("first"));
            } else {
                profiles.push((
                    name.into(),
                    v.into_iter().flat_map(f32::to_le_bytes).collect(),
                ));
            }
        }
    }

    #[test]
    fn matching_rejects_bad_unknown_and_ambiguous_profiles() {
        let mut query = vec![0_f32; 192];
        query[0] = 1.;
        let bytes: Vec<u8> = query.iter().flat_map(|x| x.to_le_bytes()).collect();
        let mut profiles = vec![
            ("p".to_string(), bytes.clone()),
            ("p".to_string(), bytes.clone()),
            ("broken".to_string(), vec![0; 3]),
        ];
        assert_eq!(suggest(&query, &profiles).as_deref(), Some("p"));
        profiles.push(("other".into(), bytes));
        assert!(suggest(&query, &profiles).is_none());
        query.swap(0, 1);
        assert!(suggest(&query, &profiles).is_none());
        query[1] = f32::NAN;
        assert!(suggest(&query, &profiles).is_none());
    }

    #[test]
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    fn collects_only_isolated_audio_and_partitions_recordings() {
        let mut capture = Capture::new("synthetic".into());
        capture.append(&vec![0.2; RATE * 12]);
        let a = Turn {
            speaker: 0,
            start: 0.,
            end: 5.,
        };
        let b = Turn {
            speaker: 1,
            start: 2.,
            end: 4.,
        };
        assert!(capture.window(&[a, b]).is_empty());
        let jobs = capture.window(&[Turn {
            speaker: 0,
            start: 5.,
            end: 11.,
        }]);
        assert_eq!(jobs.len(), 1);
        assert!((MIN..=MAX).contains(&jobs[0].1.len()));
        assert!(remember_result("synthetic", 0, vec![0.; 192]));
        assert!(vectors("unrelated").is_empty());
        clear("synthetic");
        assert!(!remember_result("synthetic", 0, vec![0.; 192]));
    }
}
