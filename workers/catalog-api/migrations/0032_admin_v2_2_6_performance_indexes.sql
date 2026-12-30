-- Admin V2.2.6 performance indexes (purely additive, non-destructive).
-- Verified via EXPLAIN QUERY PLAN against 0031 production schema:
--   1. idx_orders_created_at_id: removes USE TEMP B-TREE on orders page ORDER BY created_at DESC, id DESC.
--   2. idx_orders_status_created_at_id: removes USE TEMP B-TREE on status-filtered orders pagination.
--   3. idx_media_assets_active_created_id: turns media library list into covering index lookup (no full table scan / temp B-tree).
-- Safe rollback:
--   DROP INDEX IF EXISTS idx_orders_created_at_id;
--   DROP INDEX IF EXISTS idx_orders_status_created_at_id;
--   DROP INDEX IF EXISTS idx_media_assets_active_created_id;

CREATE INDEX IF NOT EXISTS idx_orders_created_at_id
  ON orders(created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_orders_status_created_at_id
  ON orders(status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_media_assets_active_created_id
  ON media_assets(deleted_at, is_archived, upload_status, created_at DESC, id ASC);
