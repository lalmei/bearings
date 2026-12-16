use super::{
    alignment::{Timeline, Turn},
    voice,
};
use crate::state::AppState;
use serde::Serialize;
use sqlx::{SqliteConnection, SqlitePool};
use std::collections::HashMap;
use tauri::State;

#[derive(Serialize, sqlx::FromRow)]
pub struct Person {
    id: String,
    name: String,
    remembered: bool,
}
#[derive(Serialize)]
pub struct Speakers {
    people: Vec<Person>,
    confirmed: HashMap<String, String>,
    suggested: HashMap<String, String>,
    ready: Vec<String>,
    available: bool,
}
fn error(_: sqlx::Error) -> String {
    "Could not update local speaker information.".into()
}

#[tauri::command]
pub async fn speaker_state<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, AppState>,
    scope: String,
) -> Result<Speakers, String> {
    let pool = state.db_manager.pool();
    let people = sqlx::query_as::<_, Person>(
        "SELECT p.id, p.name, EXISTS(SELECT 1 FROM speaker_links
         WHERE person_id=p.id AND campplus_v2 IS NOT NULL) AS remembered
         FROM speaker_people p ORDER BY name COLLATE NOCASE",
    )
    .fetch_all(pool)
    .await
    .map_err(error)?;
    let links = sqlx::query_as::<_, (String, Option<String>)>(
        "SELECT track,person_id FROM speaker_links WHERE scope=?",
    )
    .bind(&scope)
    .fetch_all(pool)
    .await
    .map_err(error)?;
    let vectors = voice::vectors(&scope);
    let mut suggested = HashMap::new();
    let mut ready = vec![];
    if !vectors.is_empty() {
        let profiles = sqlx::query_as::<_, (String, Vec<u8>)>(
            "SELECT person_id, campplus_v2 FROM speaker_links
             WHERE scope<>? AND person_id IS NOT NULL AND campplus_v2 IS NOT NULL",
        )
        .bind(&scope)
        .fetch_all(pool)
        .await
        .map_err(error)?;
        for (i, v) in vectors {
            let track = voice::track(i);
            ready.push(track.clone());
            if links.iter().any(|(k, _)| k == &track) {
                continue;
            }
            if let Some(id) = voice::suggest(&v, &profiles) {
                suggested.insert(track, id);
            }
        }
    }
    let confirmed = links
        .into_iter()
        .filter_map(|(k, v)| Some((k, v?)))
        .collect();
    Ok(Speakers {
        people,
        confirmed,
        suggested,
        ready,
        available: voice_resources(&app).is_some(),
    })
}

fn voice_resources<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Option<(std::path::PathBuf, std::path::PathBuf)> {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    if app.config().identifier == "com.terreaux.bearings" {
        let (exe, dir) = super::local_resources(app, "Nemotron3Diarizer_fast32.mlmodelc").ok()?;
        let path = dir.with_file_name("campplus-v2");
        if path
            .join("CamPlusPlus_v2.mlmodelc/coremldata.bin")
            .is_file()
        {
            return Some((exe, path));
        }
    }
    let _ = app;
    None
}

async fn spans(pool: &SqlitePool, scope: &str, track: &str) -> Result<Vec<Turn>, String> {
    let i = voice::index(track).ok_or("Invalid speaker.")?;
    let live = voice::turns(scope);
    if !live.is_empty() {
        return Ok(live.into_iter().filter(|t| t.speaker == i).collect());
    }
    let rows = sqlx::query_as::<_, (f64, f64)>(
        "SELECT audio_start_time, audio_end_time FROM transcripts WHERE meeting_id=? AND speaker_key=?
         AND audio_start_time IS NOT NULL AND audio_end_time>audio_start_time ORDER BY audio_start_time")
        .bind(scope).bind(track).fetch_all(pool).await.map_err(error)?;
    Ok(rows
        .into_iter()
        .map(|(start, end)| Turn {
            speaker: i,
            start,
            end,
        })
        .collect())
}

#[tauri::command]
pub async fn identify_speaker<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, AppState>,
    scope: String,
    track: String,
    person_id: Option<String>,
    name: Option<String>,
    remember: bool,
) -> Result<(), String> {
    let pool = state.db_manager.pool();
    let anchors = spans(pool, &scope, &track).await?;
    if anchors.is_empty() {
        return Err("The transcript changed. Reopen the speaker and try again.".into());
    }
    let name = name.as_deref().map(str::trim);
    if name
        .is_some_and(|s| s.is_empty() || s.chars().count() > 64 || s.chars().any(char::is_control))
        || (name.is_some() && person_id.is_some())
    {
        return Err("Choose a person or enter a name with up to 64 characters.".into());
    }
    let vector = if remember && (name.is_some() || person_id.is_some()) {
        let (exe, models) =
            voice_resources(&app).ok_or("Voice recognition is unavailable on this Mac.")?;
        let i = anchors[0].speaker;
        let vector = if let Some(v) = voice::vectors(&scope).remove(&i) {
            v
        } else {
            let folder = sqlx::query_scalar::<_, Option<String>>(
                "SELECT folder_path FROM meetings WHERE id=?",
            )
            .bind(&scope)
            .fetch_optional(pool)
            .await
            .map_err(error)?
            .flatten()
            .ok_or("Wait for more clear speech or save the name without remembering this voice.")?;
            let timed = anchors.clone();
            let samples = tauri::async_runtime::spawn_blocking(move || {
                let audio =
                    crate::audio::retranscription::find_audio_file(std::path::Path::new(&folder))
                        .ok()?;
                voice::saved_sample(&audio, &timed)
            })
            .await
            .ok()
            .flatten()
            .ok_or("Could not read the saved audio.")?;
            voice::extract(&exe,&models,samples).await.ok_or("Need at least four seconds of clear speech and the local voice model. You can still save just the name.")?
        };
        Some(
            vector
                .into_iter()
                .flat_map(f32::to_le_bytes)
                .collect::<Vec<_>>(),
        )
    } else {
        None
    };
    assign(pool, &scope, &track, person_id, name, &anchors, vector).await
}

async fn assign(
    pool: &SqlitePool,
    scope: &str,
    track: &str,
    person_id: Option<String>,
    name: Option<&str>,
    anchors: &[Turn],
    vector: Option<Vec<u8>>,
) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(error)?;
    let id = if let Some(name) = name {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO speaker_people(id,name) VALUES (?,?)")
            .bind(&id)
            .bind(name)
            .execute(&mut *tx)
            .await
            .map_err(error)?;
        Some(id)
    } else {
        person_id
    };
    let data = serde_json::to_string(anchors).map_err(|_| "Invalid speaker timestamps.")?;
    sqlx::query("INSERT INTO speaker_links(scope,track,person_id,anchors,campplus_v2) VALUES (?,?,?,?,?)
        ON CONFLICT(scope,track) DO UPDATE SET person_id=excluded.person_id,anchors=excluded.anchors,
        campplus_v2=CASE WHEN excluded.person_id=speaker_links.person_id THEN coalesce(excluded.campplus_v2,speaker_links.campplus_v2) ELSE excluded.campplus_v2 END")
        .bind(scope).bind(track).bind(&id).bind(data).bind(vector).execute(&mut *tx).await.map_err(error)?;
    sqlx::query("UPDATE transcripts SET speaker_label=coalesce((SELECT name FROM speaker_people WHERE id=?),speaker_key) WHERE meeting_id=? AND speaker_key=?")
        .bind(id).bind(scope).bind(track).execute(&mut *tx).await.map_err(error)?;
    sqlx::query("DELETE FROM speaker_people WHERE NOT EXISTS (SELECT 1 FROM speaker_links WHERE person_id=speaker_people.id)")
        .execute(&mut *tx).await.map_err(error)?;
    tx.commit().await.map_err(error)
}

#[tauri::command]
pub async fn forget_voice(state: State<'_, AppState>, person_id: String) -> Result<(), String> {
    forget(state.db_manager.pool(), &person_id).await
}

async fn forget(pool: &SqlitePool, person_id: &str) -> Result<(), String> {
    sqlx::query("UPDATE speaker_links SET campplus_v2=NULL WHERE person_id=?")
        .bind(person_id)
        .execute(pool)
        .await
        .map_err(error)?;
    Ok(())
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Quote {
    title: String,
    date: String,
    at: Option<f64>,
    text: String,
    commitment: bool,
}
async fn history(
    pool: &SqlitePool,
    scope: &str,
    person_id: &str,
) -> Result<Vec<Quote>, sqlx::Error> {
    // Only explicit assignments can unlock earlier conversations. Never include
    // these snippets in remote model input or compact-window broadcasts.
    sqlx::query_as("WITH quotes AS (
        SELECT m.title,m.created_at AS date,t.audio_start_time AS 'at',substr(t.transcript,1,360) AS text,
        (lower(t.transcript) LIKE '%i will %' OR lower(t.transcript) LIKE '%i''ll %' OR lower(t.transcript) LIKE '%i’ll %'
        OR lower(t.transcript) LIKE '%i can send %' OR lower(t.transcript) LIKE '%i agreed to %') AS commitment
        FROM speaker_links l JOIN meetings m ON m.id=l.scope
        JOIN transcripts t ON t.meeting_id=m.id AND t.speaker_key=l.track
        WHERE l.person_id=? AND l.scope<>? AND trim(t.transcript)<>'' AND EXISTS
        (SELECT 1 FROM speaker_links WHERE scope=? AND person_id=l.person_id)
        ORDER BY m.created_at DESC,t.audio_start_time DESC LIMIT 250)
        SELECT * FROM (SELECT *,row_number() OVER (PARTITION BY commitment ORDER BY date DESC,`at` DESC) AS n FROM quotes)
        WHERE n<=4 ORDER BY date DESC,`at` DESC")
        .bind(person_id).bind(scope).bind(scope).fetch_all(pool).await
}
#[tauri::command]
pub async fn speaker_history(
    state: State<'_, AppState>,
    scope: String,
    person_id: String,
) -> Result<Vec<Quote>, String> {
    history(state.db_manager.pool(), &scope, &person_id)
        .await
        .map_err(error)
}

pub(crate) async fn attach(
    db: &mut SqliteConnection,
    scope: &str,
    meeting: &str,
) -> Result<(), sqlx::Error> {
    let turns = voice::turns(scope);
    sqlx::query("UPDATE speaker_links SET scope=? WHERE scope=?")
        .bind(meeting)
        .bind(scope)
        .execute(&mut *db)
        .await?;
    if !turns.is_empty() {
        // Extend early manual edits with the rest of that speaker's live turns.
        for i in 0..8 {
            let spans: Vec<_> = turns.iter().filter(|t| t.speaker == i).collect();
            if spans.is_empty() {
                continue;
            }
            sqlx::query("UPDATE speaker_links SET anchors=? WHERE scope=? AND track=?")
                .bind(serde_json::to_string(&spans).unwrap())
                .bind(meeting)
                .bind(voice::track(i))
                .execute(&mut *db)
                .await?;
        }
    }
    apply(db, meeting, &turns, false).await?;
    Ok(())
}

// Keep all tracks, including anonymous speakers, across Whisper's delete/insert.
// This snapshot lives only for the duration of the replacement transaction.
pub(crate) struct SavedTracks(Vec<Turn>);

impl SavedTracks {
    pub(crate) async fn read(
        db: &mut SqliteConnection,
        meeting: &str,
    ) -> Result<Self, sqlx::Error> {
        let rows = sqlx::query_as::<_, (String, f64, f64)>(
            "SELECT speaker_key, audio_start_time, audio_end_time FROM transcripts
             WHERE meeting_id=? AND speaker_key IS NOT NULL AND audio_start_time >= 0
             AND audio_end_time > audio_start_time",
        )
        .bind(meeting)
        .fetch_all(&mut *db)
        .await?;
        Ok(Self(
            rows.into_iter()
                .filter_map(|(key, start, end)| {
                    Some(Turn {
                        speaker: voice::index(&key)?,
                        start,
                        end,
                    })
                })
                .collect(),
        ))
    }

    pub(crate) async fn restore(
        self,
        db: &mut SqliteConnection,
        meeting: &str,
    ) -> Result<(), sqlx::Error> {
        apply(db, meeting, &self.0, false).await?;
        Ok(())
    }
}

// Live and offline identifiers are unrelated. Associate a final cluster with a
// named track only when its clear, time-aligned turns agree. Reserve all named
// track numbers so a newly detected voice cannot inherit another person's name.
fn remap(
    turns: &[Turn],
    current: &Timeline,
    prior: &Timeline,
    names: &HashMap<usize, String>,
) -> [Option<usize>; 8] {
    let mut votes = [[0_f64; 8]; 8];
    let mut duration = [0_f64; 8];
    for t in turns.iter().filter(|t| t.speaker < 8) {
        duration[t.speaker] += t.end - t.start;
        if current.speaker(t.start, t.end) != Some(t.speaker) {
            continue;
        }
        if let Some(old) = prior.speaker(t.start, t.end) {
            votes[t.speaker][old] += t.end - t.start;
        }
    }
    let mut mapping = [None; 8];
    let mut used = [false; 8];
    for &i in names.keys() {
        used[i] = true
    }
    for (i, row) in votes.iter().enumerate() {
        let sum = row.iter().sum::<f64>();
        // A single short coincidence cannot name an entire offline cluster.
        if sum >= 2.0 && sum >= duration[i] * 0.5 {
            mapping[i] = row.iter().position(|&v| v >= sum * 0.8);
        }
    }
    // Reserve the original numbers of still-anonymous tracks before allocating
    // replacements for indices that now belong to a named person.
    for t in turns.iter().filter(|t| t.speaker < 8) {
        let i = t.speaker;
        if mapping[i].is_none() && !used[i] {
            mapping[i] = Some(i);
            used[i] = true;
        }
    }
    for t in turns.iter().filter(|t| t.speaker < 8) {
        let i = t.speaker;
        if mapping[i].is_none() {
            mapping[i] = used.iter().position(|u| !*u);
            if let Some(j) = mapping[i] {
                used[j] = true
            }
        }
    }
    mapping
}

pub(super) async fn apply(
    db: &mut SqliteConnection,
    meeting: &str,
    turns: &[Turn],
    offline: bool,
) -> Result<usize, sqlx::Error> {
    let links = sqlx::query_as::<_, (String, String, String)>(
        "SELECT track, name, anchors FROM speaker_links JOIN speaker_people ON person_id=id WHERE scope=?")
        .bind(meeting).fetch_all(&mut *db).await?;
    if links.is_empty() && turns.is_empty() {
        return Ok(0);
    }
    let mut anchors = vec![];
    let mut names = HashMap::new();
    for (track, name, data) in links {
        if let Some(i) = voice::index(&track) {
            names.insert(i, name);
            anchors.extend(
                serde_json::from_str::<Vec<Turn>>(&data)
                    .map_err(|e| sqlx::Error::Decode(Box::new(e)))?,
            );
        }
    }
    let prior = Timeline::new(&anchors);
    let current = Timeline::new(turns);
    let mapping = if offline {
        remap(turns, &current, &prior, &names)
    } else {
        [None; 8]
    };
    let rows = sqlx::query_as::<_, (String, Option<f64>, Option<f64>)>(
        "SELECT id,audio_start_time,audio_end_time FROM transcripts WHERE meeting_id=?",
    )
    .bind(meeting)
    .fetch_all(&mut *db)
    .await?;
    let mut count = 0;
    for (id, start, end) in rows {
        let speaker = start.zip(end).and_then(|(s, e)| {
            let old = prior.speaker(s, e);
            let new = current.speaker(s, e);
            match new {
                // Never use a single named anchor to resolve a mixed or split utterance.
                None if current.has_speech(s, e) => None,
                None => old,
                Some(i) if offline => old.or(mapping[i]),
                Some(i) => Some(i),
            }
        });
        let key = speaker.map(voice::track);
        let label = speaker.and_then(|i| names.get(&i)).or(key.as_ref());
        count += usize::from(label.is_some());
        sqlx::query(
            "UPDATE transcripts SET speaker_key=?,speaker_label=? WHERE id=? AND meeting_id=?",
        )
        .bind(&key)
        .bind(label)
        .bind(id)
        .bind(meeting)
        .execute(&mut *db)
        .await?;
    }
    Ok(count)
}
pub(crate) fn release(scope: &str) {
    voice::clear(scope)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn db() -> SqlitePool {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        sqlx::query("INSERT INTO meetings(id,title,created_at,updated_at) VALUES ('saved','Example','2026-12-10','2026-12-10')").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO transcripts (id,meeting_id,transcript,timestamp,audio_start_time,audio_end_time) VALUES
        ('a','saved','I’ll send it Friday.','today',0,3), ('b','saved','Thank you.','today',3,6)")
            .execute(&pool).await.unwrap();
        pool
    }
    fn turn(speaker: usize, start: f64, end: f64) -> Turn {
        Turn {
            speaker,
            start,
            end,
        }
    }
    async fn labels(db: &SqlitePool) -> Vec<Option<String>> {
        sqlx::query_scalar("SELECT speaker_label FROM transcripts ORDER BY id")
            .fetch_all(db)
            .await
            .unwrap()
    }
    #[test]
    fn tiny_or_conflicting_overlap_cannot_name_an_unseen_turn() {
        let named = HashMap::from([(0, "Alex".into()), (1, "Taylor".into())]);
        let prior = Timeline::new(&[turn(0, 0., 1.), turn(1, 1., 2.)]);
        let turns = [turn(0, 0., 1.), turn(0, 1., 2.)];
        let mixed = remap(&turns, &Timeline::new(&turns), &prior, &named);
        assert_eq!(mixed[0], Some(2));
        let turns = [turn(1, 0., 1.), turn(1, 10., 60.)];
        let short = remap(&turns, &Timeline::new(&turns), &prior, &named);
        assert_eq!(short[1], Some(2));
    }

    #[tokio::test]
    async fn recovery_key_whisper_replacement_and_reordered_clusters_keep_names() {
        let pool = db().await;
        assign(
            &pool,
            "live",
            "Speaker 1",
            None,
            Some("Taylor"),
            &[turn(0, 0., 3.)],
            None,
        )
        .await
        .unwrap();
        let mut conn = pool.acquire().await.unwrap();
        attach(&mut conn, "live", "saved").await.unwrap();
        sqlx::query("UPDATE transcripts SET speaker_key='Speaker 2' WHERE id='b'")
            .execute(&mut *conn)
            .await
            .unwrap();
        let saved = SavedTracks::read(&mut conn, "saved").await.unwrap();
        sqlx::query("DELETE FROM transcripts WHERE meeting_id='saved'")
            .execute(&mut *conn)
            .await
            .unwrap();
        sqlx::query("INSERT INTO transcripts (id,meeting_id,transcript,timestamp,audio_start_time,audio_end_time)
                     VALUES ('c','saved','Revised first turn','now',0.1,3.1), ('d','saved','Revised second turn','now',3.1,6.1)")
            .execute(&mut *conn).await.unwrap();
        saved.restore(&mut conn, "saved").await.unwrap();
        assert_eq!(
            labels(&pool).await,
            vec![Some("Taylor".into()), Some("Speaker 2".into())]
        );
        apply(
            &mut conn,
            "saved",
            &[turn(1, 0., 3.), turn(0, 3., 6.)],
            true,
        )
        .await
        .unwrap();
        assert_eq!(
            labels(&pool).await,
            vec![Some("Taylor".into()), Some("Speaker 2".into())]
        );
        drop(conn);
        assign(
            &pool,
            "saved",
            "Speaker 1",
            None,
            Some("Alex"),
            &[turn(0, 0., 3.)],
            None,
        )
        .await
        .unwrap();
        assert_eq!(labels(&pool).await[0].as_deref(), Some("Alex"));
        assign(
            &pool,
            "saved",
            "Speaker 1",
            None,
            None,
            &[turn(0, 0., 3.)],
            None,
        )
        .await
        .unwrap();
        assert_eq!(labels(&pool).await[0].as_deref(), Some("Speaker 1"));
    }

    #[tokio::test]
    async fn a_named_anchor_does_not_override_cross_talk() {
        let pool = db().await;
        assign(
            &pool,
            "saved",
            "Speaker 1",
            None,
            Some("Taylor"),
            &[turn(0, 0., 3.)],
            None,
        )
        .await
        .unwrap();
        let mut conn = pool.acquire().await.unwrap();
        let overlap = [turn(0, 0., 3.), turn(1, 0., 3.), turn(1, 3., 6.)];
        for offline in [false, true] {
            apply(&mut conn, "saved", &overlap, offline).await.unwrap();
            assert_eq!(labels(&pool).await, vec![None, Some("Speaker 2".into())]);
        }
    }

    #[tokio::test]
    async fn forgetting_removes_all_samples_without_erasing_names() {
        let pool = db().await;
        sqlx::query("UPDATE transcripts SET speaker_key='Speaker 1' WHERE id='a'")
            .execute(&pool)
            .await
            .unwrap();
        assign(
            &pool,
            "saved",
            "Speaker 1",
            None,
            Some("Taylor"),
            &[turn(0, 0., 3.)],
            Some(vec![0; 768]),
        )
        .await
        .unwrap();
        let id: String = sqlx::query_scalar("SELECT id FROM speaker_people")
            .fetch_one(&pool)
            .await
            .unwrap();
        assign(
            &pool,
            "live",
            "Speaker 2",
            Some(id.clone()),
            None,
            &[turn(1, 0., 3.)],
            Some(vec![1; 768]),
        )
        .await
        .unwrap();
        forget(&pool, &id).await.unwrap();
        let count: (i64, i64) =
            sqlx::query_as("SELECT count(*),count(campplus_v2) FROM speaker_links")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(count, (2, 0));
        assert_eq!(labels(&pool).await[0].as_deref(), Some("Taylor"));
        assert_eq!(history(&pool, "live", &id).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn history_requires_confirmation_and_corrections_remove_wrong_voice() {
        let pool = db().await;
        assign(
            &pool,
            "saved",
            "Speaker 1",
            None,
            Some("Taylor"),
            &[turn(0, 0., 3.)],
            Some(vec![0; 768]),
        )
        .await
        .unwrap();
        sqlx::query("UPDATE transcripts SET speaker_key='Speaker 1' WHERE id='a'")
            .execute(&pool)
            .await
            .unwrap();
        let id: String = sqlx::query_scalar("SELECT id FROM speaker_people")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert!(history(&pool, "live", &id).await.unwrap().is_empty());
        assign(
            &pool,
            "live",
            "Speaker 2",
            Some(id.clone()),
            None,
            &[turn(1, 0., 3.)],
            None,
        )
        .await
        .unwrap();
        let context = history(&pool, "live", &id).await.unwrap();
        assert_eq!(context.len(), 1);
        assert!(context[0].commitment);
        assert_eq!(context[0].title, "Example");
        assert_eq!(context[0].text, "I’ll send it Friday.");
        assign(
            &pool,
            "saved",
            "Speaker 1",
            None,
            Some("Taylor"),
            &[turn(0, 0., 3.)],
            None,
        )
        .await
        .unwrap();
        assert!(history(&pool, "live", &id).await.unwrap().is_empty());
        let count: i64 = sqlx::query_scalar("SELECT count(campplus_v2) FROM speaker_links")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 0);
        sqlx::query("DELETE FROM meetings WHERE id='saved'")
            .execute(&pool)
            .await
            .unwrap();
        let left: i64 =
            sqlx::query_scalar("SELECT count(*) FROM speaker_links WHERE scope='saved'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(left, 0);
    }
}
