-- CNFANS V4.2.2: Media asset client_sha256 index to eliminate full-table scans
-- during media upload deduplication checks (AUD-020 / AUD-040).
-- Purely additive; verified zero shadowing impact on existing media queries.

CREATE INDEX IF NOT EXISTS idx_media_assets_client_sha256
  ON media_assets(client_sha256)
  WHERE client_sha256 IS NOT NULL;
