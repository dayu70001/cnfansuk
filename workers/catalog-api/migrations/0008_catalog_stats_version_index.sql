-- RECONSTRUCTED COMPATIBILITY BASELINE — NOT THE HISTORICAL ORIGINAL.
--
-- Production D1 records this filename as applied. The historical SQL could
-- not be recovered from trusted Git history. This index definition is
-- reconstructed only from the live Production sqlite_master read-only on
-- 2026-11-28. No data rewrite is included.
-- Wrangler's D1 ledger matches the filename and must skip this file on an
-- already-migrated database. Do not apply manually to Production.

CREATE INDEX IF NOT EXISTS idx_products_status_updated_id
  ON products(status, updated_at DESC, id DESC);
