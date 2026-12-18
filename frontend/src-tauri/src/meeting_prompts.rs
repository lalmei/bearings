//! Read-only opt-in meeting signals. No app inventory, event notes or attendee names cross IPC.
#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::{c_char, CStr};

    extern "C" {
        fn bearings_events(request: bool, titles: bool) -> *mut c_char;
        fn bearings_active_inputs() -> *mut c_char;
        fn free(ptr: *mut c_char);
    }

    pub(super) async fn snapshot(calendar_request: Option<(bool, bool)>) -> Result<serde_json::Value, String> {
        tokio::task::spawn_blocking(move || {
            // Both bridge functions return strdup-owned JSON or null. Copy
            // before releasing it, and keep EventKit waits off the UI thread.
            let raw = unsafe {
                match calendar_request {
                    Some((request, titles)) => bearings_events(request, titles),
                    None => bearings_active_inputs(),
                }
            };
            if raw.is_null() {
                return Err(if calendar_request.is_some() {
                    "Allow full calendar access for Bearings in System Settings → Privacy & Security → Calendars."
                } else {
                    "Meeting detection needs macOS 14.2 or later and access to audio activity."
                }.to_owned());
            }
            let data = unsafe { CStr::from_ptr(raw).to_bytes().to_owned() };
            unsafe { free(raw) };
            serde_json::from_slice(&data).map_err(|_| "Could not read meeting information.".to_owned())
        })
        .await
        .map_err(|_| "Meeting information unavailable.".to_owned())?
    }
}

async fn read<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    calendar_request: Option<(bool, bool)>,
) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("Only available in the main window.".into());
    }
    #[cfg(target_os = "macos")]
    return mac::snapshot(calendar_request).await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = calendar_request;
        Err("Meeting prompts are available on macOS.".into())
    }
}

#[tauri::command]
pub async fn upcoming_calendar_events<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: bool,
    titles: bool,
) -> Result<serde_json::Value, String> {
    read(window, Some((request, titles))).await
}

#[tauri::command]
pub async fn detected_meeting_apps<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
) -> Result<serde_json::Value, String> {
    read(window, None).await
}
