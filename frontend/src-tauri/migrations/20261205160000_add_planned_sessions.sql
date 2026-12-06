CREATE TABLE planned_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    scheduled_date TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    recording_key TEXT UNIQUE,
    completed_meeting_id TEXT REFERENCES meetings(id) ON DELETE CASCADE
);
