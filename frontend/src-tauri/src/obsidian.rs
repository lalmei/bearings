//! Deliberate local Markdown exports. The webview cannot supply a destination path.
use std::{fs::OpenOptions, io::Write, path::Path, sync::Mutex};
use tauri_plugin_dialog::DialogExt;

fn save_note(directory: &Path, filename: &str, markdown: &str) -> Result<(), String> {
    if !filename.ends_with(".md")
        || filename.len() > 240
        || filename.starts_with('.')
        || filename.contains(['/', '\\', ':'])
        || filename.chars().any(char::is_control)
    {
        return Err("Choose a valid Markdown filename.".into());
    }
    let path = directory.join(filename);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&path).map_err(|err| {
        if err.kind() == std::io::ErrorKind::AlreadyExists {
            "A note with this name already exists. Change the filename or choose another folder."
        } else {
            "Cannot create the note. Check the filename and folder permissions."
        }
    })?;
    if file
        .write_all(markdown.as_bytes())
        .and_then(|_| file.sync_all())
        .is_err()
    {
        drop(file);
        let _ = std::fs::remove_file(path);
        return Err("Writing the note failed. Check available storage.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn export_obsidian_note<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    filename: String,
    markdown: String,
) -> Result<bool, String> {
    if window.label() != "main" || markdown.trim().is_empty() {
        return Err("Open a saved meeting to export its note.".into());
    }
    tokio::task::spawn_blocking(move || {
        let selection = window
            .dialog()
            .file()
            .set_title("Choose your Obsidian vault or a folder inside it")
            .blocking_pick_folder();
        let Some(folder) = selection else {
            return Ok(false);
        };
        let directory = folder
            .into_path()
            .map_err(|_| "Choose a local vault folder.")?;
        save_note(&directory, &filename, &markdown)?;
        Ok(true)
    })
    .await
    .map_err(|_| "Could not open the folder picker.")?
}

// A cold launch can deliver the URL before the webview has installed its listener.
static PENDING: Mutex<Option<(String, u64)>> = Mutex::new(None);

#[cfg(any(target_os = "macos", test))]
fn parse_link(url: &tauri::Url) -> Option<(String, u64)> {
    if url.scheme() != "bearings"
        || url.host_str() != Some("session")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let id = url.path().strip_prefix('/')?;
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    let millis: u64 = url.query()?.strip_prefix("ms=")?.parse().ok()?;
    (millis <= 86_400_000).then(|| (id.to_owned(), millis))
}

#[cfg(target_os = "macos")]
pub fn open_links<R: tauri::Runtime>(app: &tauri::AppHandle<R>, urls: Vec<tauri::Url>) {
    use tauri::Emitter;
    if let Some(link) = urls.iter().find_map(parse_link) {
        if let Ok(mut pending) = PENDING.lock() {
            *pending = Some(link);
        }
        crate::tray::focus_main_window(app);
        let _ = app.emit_to("main", "obsidian-session-link", ());
    }
}

#[tauri::command]
pub fn take_obsidian_link<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
) -> Option<(String, u64)> {
    if window.label() != "main" {
        return None;
    }
    PENDING.lock().ok()?.take()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_only_new_markdown_files() {
        let folder = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&folder).unwrap();
        save_note(&folder, "Review.md", "Maya").unwrap();
        assert!(save_note(&folder, "Review.md", "Other").is_err());
        for filename in [
            "../Review.md",
            "sub/note.md",
            ".hidden.md",
            "Review.md.txt",
            "a\\b.md",
        ] {
            assert!(save_note(&folder, filename, "Other").is_err());
        }
        assert_eq!(
            std::fs::read_to_string(folder.join("Review.md")).unwrap(),
            "Maya"
        );
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_accepts_bounded_session_links() {
        let parse = |url: &str| parse_link(&tauri::Url::parse(url).unwrap());
        assert_eq!(
            parse("bearings://session/meeting-abc?ms=42000"),
            Some(("meeting-abc".into(), 42000))
        );
        for url in [
            "file://session/id?ms=0",
            "bearings://session/x/y?ms=1",
            "bearings://session/id?ms=0&source=recording",
            "bearings://session/id?ms=999999999",
            "bearings://start/id?ms=0",
            "bearings://session/%2e%2e%2f?ms=1",
        ] {
            assert_eq!(parse(url), None);
        }
    }
}
