-- The diarizer's track is distinct from a name and from the mic/system source.
ALTER TABLE transcripts ADD COLUMN speaker_key TEXT;
UPDATE transcripts SET speaker_key = speaker_label WHERE speaker_label IS NOT NULL;
CREATE INDEX transcript_speaker ON transcripts(meeting_id, speaker_key, audio_start_time);

CREATE TABLE speaker_people (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

-- scope starts as the recovery recording key and moves to the saved meeting
-- in the same transaction as its transcripts. Only explicit enrollment writes a vector.
CREATE TABLE speaker_links (
    scope TEXT NOT NULL,
    track TEXT NOT NULL,
    person_id TEXT REFERENCES speaker_people(id),
    anchors TEXT NOT NULL,
    campplus_v2 BLOB,
    PRIMARY KEY(scope, track)
);
CREATE INDEX speaker_history ON speaker_links(person_id, scope);
CREATE TRIGGER remove_meeting_speakers AFTER DELETE ON meetings BEGIN
    DELETE FROM speaker_links WHERE scope = OLD.id;
    DELETE FROM speaker_people WHERE NOT EXISTS
        (SELECT 1 FROM speaker_links WHERE person_id = speaker_people.id);
END;
