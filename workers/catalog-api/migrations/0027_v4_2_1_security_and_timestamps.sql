-- CNFANS V4.2.1: Security tables (revocable admin sessions + distributed rate limiting)
-- and deterministic normalization of historical ISO-T product timestamps.
--
-- Pre-migration audit (2026-12-22):
--   - Exactly 1,056 rows in products match '????-??-??T??:??:??.???Z'
--     (range 2026-12-02T16:27:03.747Z .. 2026-12-04T13:28:23.339Z).
--   - REPLACE(SUBSTR(updated_at, 1, 23), 'T', ' ') preserves exact original UTC
--     millisecond timestamps while aligning lexicographical ORDER BY with
--     'YYYY-MM-DD HH:MM:SS.SSS' format used by all other product writes.
--   - Zero rows have non-matching '%T%' patterns.
--   - Forward-only additive tables are 100% compatible with prior Worker versions.

UPDATE products
SET updated_at = REPLACE(SUBSTR(updated_at, 1, 23), 'T', ' ')
WHERE updated_at GLOB '????-??-??T??:??:??.???Z';

CREATE TABLE IF NOT EXISTS admin_revoked_sessions (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  revoked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_admin_revoked_sessions_expires_at
  ON admin_revoked_sessions(expires_at);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_reset_at
  ON rate_limit_buckets(reset_at);
