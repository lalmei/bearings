use anyhow::{anyhow, bail, Context, Result};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    process::Stdio,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
    time::timeout,
};

pub(super) const PROVIDER: &str = "Cohere";
const LANGUAGES: &[&str] = &[
    "auto", "ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh",
];
static INSTALL: Mutex<()> = Mutex::const_new(());
static MODELS: Lazy<Vec<Model>> = Lazy::new(|| {
    serde_json::from_str(include_str!("cohere_models.json"))
        .expect("embedded Cohere model manifest")
});

#[derive(Deserialize)]
struct Model {
    name: String,
    version: String,
    label: String,
    repo: String,
    revision: String,
    subdirectory: String,
    files: Vec<ModelFile>,
}

#[derive(Deserialize)]
struct ModelFile {
    path: String,
    size: u64,
    sha256: String,
}

#[derive(Serialize)]
pub struct AvailableModel {
    name: String,
    display_name: String,
    size_mb: u64,
    installed: bool,
}

fn model(name: &str) -> Result<&'static Model> {
    MODELS
        .iter()
        .find(|model| model.name == name)
        .context("Unknown Cohere model")
}

impl Model {
    fn directory(&self, base: &std::path::Path) -> PathBuf {
        base.join(&self.name).join(&self.revision)
    }

    fn installed(&self, base: &std::path::Path) -> bool {
        let directory = self.directory(base);
        self.files.iter().all(|file| {
            directory
                .join(&file.path)
                .metadata()
                .is_ok_and(|metadata| metadata.is_file() && metadata.len() == file.size)
        })
    }

    fn size(&self) -> u64 {
        self.files.iter().map(|file| file.size).sum()
    }
}

fn sidecar() -> Result<PathBuf> {
    if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        bail!("Local Cohere transcription requires an Apple silicon Mac.");
    }

    let mut executable = std::env::current_exe()?.with_file_name("bearings-diarizer");
    if cfg!(debug_assertions) && !executable.is_file() {
        executable = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries/bearings-diarizer-aarch64-apple-darwin");
    }
    if !executable.is_file() {
        bail!("The Bearings audio helper is unavailable.");
    }
    Ok(executable)
}

fn model_root<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf> {
    Ok(app.path().app_data_dir()?.join("models").join("cohere"))
}

#[tauri::command]
pub async fn cohere_get_models<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<AvailableModel>, String> {
    if sidecar().is_err() {
        return Ok(Vec::new());
    }
    let base = model_root(&app).map_err(|_| "Could not locate the model directory.")?;
    Ok(MODELS
        .iter()
        .map(|model| AvailableModel {
            name: model.name.clone(),
            display_name: model.label.clone(),
            size_mb: model.size().div_ceil(1_000_000),
            installed: model.installed(&base),
        })
        .collect())
}

#[tauri::command]
pub async fn cohere_install_model<R: Runtime>(
    app: AppHandle<R>,
    name: String,
) -> Result<(), String> {
    sidecar().map_err(|error| error.to_string())?;
    let model = model(&name).map_err(|error| error.to_string())?;
    let _install = INSTALL
        .try_lock()
        .map_err(|_| "A Cohere download is already running.")?;
    let base = model_root(&app).map_err(|_| "Could not locate the model directory.")?;

    if !model.installed(&base) {
        if let Err(error) = download(&app, model, &base).await {
            log::warn!(
                "Cohere model installation failed for {}: {error:#}",
                model.name
            );
            return Err("Could not install the Cohere model. Check your connection and available disk space, then try again.".into());
        }
    }
    Ok(())
}

async fn download<R: Runtime>(
    app: &AppHandle<R>,
    model: &Model,
    base: &std::path::Path,
) -> Result<()> {
    let destination = model.directory(base);
    let parent = destination.parent().context("Invalid model directory")?;
    tokio::fs::create_dir_all(parent).await?;
    let stage = tempfile::tempdir_in(parent)?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .user_agent("Bearings")
        .build()?;
    let total = model.size();
    let mut downloaded = 0;
    let mut previous_progress = 0;

    for file in &model.files {
        let path = stage.path().join(&file.path);
        tokio::fs::create_dir_all(path.parent().context("Invalid model file")?).await?;
        let url = format!(
            "https://huggingface.co/{}/resolve/{}/{}/{}",
            model.repo, model.revision, model.subdirectory, file.path
        );
        let mut response = timeout(Duration::from_secs(60), client.get(url).send())
            .await??
            .error_for_status()?;
        let mut output = tokio::fs::File::create(path).await?;
        let mut digest = Sha256::new();
        let mut size = 0;

        while let Some(chunk) = timeout(Duration::from_secs(60), response.chunk()).await?? {
            size += chunk.len() as u64;
            if size > file.size {
                bail!("Model file exceeds its expected size");
            }
            output.write_all(&chunk).await?;
            digest.update(&chunk);
            downloaded += chunk.len() as u64;
            let progress = (100 * downloaded / total).min(99);
            if progress > previous_progress {
                previous_progress = progress;
                let _ = app.emit(
                    "cohere-download-progress",
                    serde_json::json!({
                        "name": model.name,
                        "progress": progress,
                    }),
                );
            }
        }
        output.flush().await?;
        if size != file.size || format!("{:x}", digest.finalize()) != file.sha256 {
            bail!("Model file checksum does not match: {}", file.path);
        }
    }

    if destination.exists() {
        tokio::fs::remove_dir_all(&destination).await?;
    }
    tokio::fs::rename(stage.path(), destination).await?;
    Ok(())
}

pub(super) struct CohereBatch {
    _child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    cancelled: &'static AtomicBool,
}

impl CohereBatch {
    pub(super) async fn start<R: Runtime>(
        app: &AppHandle<R>,
        name: &str,
        language: Option<&str>,
        cancelled: &'static AtomicBool,
    ) -> Result<Self> {
        let model = model(name)?;
        let base = model_root(app)?;
        if !model.installed(&base) {
            bail!("Install {} in transcription settings first.", model.label);
        }
        let language = language.filter(|value| !value.is_empty()).unwrap_or("auto");
        if !LANGUAGES.contains(&language) {
            bail!("This language is unavailable for Cohere. Select Auto or a supported language.");
        }

        let mut child = Command::new(sidecar()?)
            .arg("--cohere")
            .arg(&model.version)
            .arg(model.directory(&base))
            .arg(language)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .context("Could not start local Cohere transcription")?;
        let input = child
            .stdin
            .take()
            .context("Cohere audio input is unavailable")?;
        let output = BufReader::new(
            child
                .stdout
                .take()
                .context("Cohere transcript output is unavailable")?,
        );
        let mut session = Self {
            _child: child,
            input,
            output,
            cancelled,
        };
        let ready = tokio::select! {
            result = timeout(Duration::from_secs(300), session.read_reply::<bool>()) => {
                result.context("Cohere took too long to load its model")??
            }
            _ = wait_for_cancellation(cancelled) => bail!("Transcription cancelled"),
        };
        if !ready {
            bail!("Cohere did not load its model.");
        }
        Ok(session)
    }

    pub(super) async fn transcribe(&mut self, samples: &[f32]) -> Result<String> {
        let cancelled = self.cancelled;
        let request = async {
            self.input.write_u32_le(samples.len() as u32).await?;
            self.input.write_all(bytemuck::cast_slice(samples)).await?;
            self.input.flush().await?;
            self.read_reply().await
        };
        tokio::select! {
            result = timeout(Duration::from_secs(120), request) => {
                result.context("Cohere timed out while transcribing")?
            }
            _ = wait_for_cancellation(cancelled) => bail!("Transcription cancelled"),
        }
    }

    async fn read_reply<T: serde::de::DeserializeOwned>(&mut self) -> Result<T> {
        let mut line = String::new();
        if self.output.read_line(&mut line).await? == 0 {
            return Err(anyhow!(
                "The local Cohere helper exited before returning a result."
            ));
        }
        serde_json::from_str(&line).context("Could not read the Cohere helper response")
    }
}

async fn wait_for_cancellation(cancelled: &AtomicBool) {
    while !cancelled.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}
