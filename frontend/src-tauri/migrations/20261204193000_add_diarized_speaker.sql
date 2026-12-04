-- Keep the inferred speaker separate from the existing mic/system source.
ALTER TABLE transcripts ADD COLUMN speaker_label TEXT;
