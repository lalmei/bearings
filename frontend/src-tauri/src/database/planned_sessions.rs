use crate::state::AppState;
use chrono::NaiveDate;
use serde::Serialize;
use sqlx::SqlitePool;
use tauri::State;
use uuid::Uuid;

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PlannedSession {
    id: String,
    title: String,
    scheduled_date: Option<String>,
}

#[tauri::command]
pub async fn list_planned_sessions(
    state: State<'_, AppState>,
) -> Result<Vec<PlannedSession>, String> {
    sqlx::query_as(
        "SELECT id, title, scheduled_date FROM planned_sessions
         WHERE completed_meeting_id IS NULL
         ORDER BY scheduled_date IS NULL, scheduled_date, created_at DESC, id",
    )
    .fetch_all(state.db_manager.pool())
    .await
    .map_err(|error| {
        log::error!("Could not load planned sessions: {error}");
        "Bearings couldn’t load your planned sessions.".into()
    })
}

#[tauri::command]
pub async fn create_planned_session(
    state: State<'_, AppState>,
    title: String,
    scheduled_date: Option<String>,
) -> Result<(), String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 80 {
        return Err("Enter a session name with 1 to 80 characters.".into());
    }
    let scheduled_date = scheduled_date
        .map(|date| NaiveDate::parse_from_str(&date, "%Y-%m-%d"))
        .transpose()
        .map_err(|_| "Enter a valid session date.")?
        .map(|date| date.format("%Y-%m-%d").to_string());

    sqlx::query("INSERT INTO planned_sessions (id, title, scheduled_date) VALUES (?, ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(title)
        .bind(scheduled_date)
        .execute(state.db_manager.pool())
        .await
        .map_err(|error| {
            log::error!("Could not save planned session: {error}");
            "Bearings couldn’t save the plan. Try again.".to_string()
        })?;
    Ok(())
}

/// Link the capture to the plan before audio starts, using the same key as transcript recovery.
pub async fn link_recording(
    pool: &SqlitePool,
    plan_id: &str,
    recording_id: Uuid,
) -> Result<String, String> {
    sqlx::query_scalar(
        "UPDATE planned_sessions SET recording_key = ?
         WHERE id = ? AND completed_meeting_id IS NULL RETURNING title",
    )
    .bind(format!("meeting-{recording_id}"))
    .bind(plan_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        log::error!("Could not link planned session to recording: {error}");
        "Bearings couldn’t open the planned session.".to_string()
    })?
    .ok_or_else(|| "This session is no longer planned.".into())
}
