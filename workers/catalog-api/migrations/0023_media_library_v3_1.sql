-- Additive Media Library V3.1 schema:
-- 1. Persists explicit template choice and separate top/bottom actual sizes for sets.
-- 2. Marks terminal upload sessions whose temporary chunks have been cleaned so cleanup
--    never re-scans and issues serial R2 deletes for historical sessions on every upload.
ALTER TABLE media_fit_cases ADD COLUMN media_template TEXT NOT NULL DEFAULT '';
ALTER TABLE media_fit_cases ADD COLUMN top_actual_size TEXT NOT NULL DEFAULT '';
ALTER TABLE media_fit_cases ADD COLUMN bottom_actual_size TEXT NOT NULL DEFAULT '';
ALTER TABLE media_upload_sessions ADD COLUMN chunks_cleaned_at TEXT;

CREATE INDEX IF NOT EXISTS idx_media_upload_sessions_cleanup
  ON media_upload_sessions (status, chunks_cleaned_at, created_at);
