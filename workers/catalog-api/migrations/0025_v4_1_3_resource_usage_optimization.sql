-- CNFANS V4.1.3: Additive D1 performance & Sitemap refresh coordination migration.
-- Zero destructive changes; preserves all existing tables, rows, triggers, and indexes.

-- 1. Durable Sitemap dirty-flag & cross-instance rebuild lease state.
-- Eliminates full-catalog D1 scans on every product write and prevents concurrent
-- Worker instances from rebuilding the same Sitemap version simultaneously.
CREATE TABLE IF NOT EXISTS sitemap_refresh_state (
  state_key TEXT PRIMARY KEY,
  catalog_dirty_version INTEGER NOT NULL DEFAULT 0,
  last_built_version INTEGER NOT NULL DEFAULT 0,
  dirty_since TEXT,
  last_mutated_at TEXT,
  rebuild_lease_token TEXT,
  rebuild_lease_until TEXT,
  last_built_at TEXT,
  last_catalog_data_version TEXT,
  last_static_manifest_hash TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO sitemap_refresh_state (
  state_key,
  catalog_dirty_version,
  last_built_version,
  updated_at
) VALUES ('default', 0, 0, CURRENT_TIMESTAMP);

-- 2. Eliminates full-table scan + TEMP B-TREE on admin product list when status='all'
-- (ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?): 10,216 rows_read -> ~24 rows_read.
CREATE INDEX IF NOT EXISTS idx_products_updated_id
  ON products(updated_at DESC, id DESC);

-- 3. Covering index for getCatalogStats() (SELECT category, subcategory, brand, COUNT(*)
-- FROM products WHERE status = 'active' GROUP BY category, subcategory, brand):
-- eliminates table heap lookups and TEMP B-TREE for GROUP BY (9,733 rows_read -> ~4,866).
CREATE INDEX IF NOT EXISTS idx_products_status_cat_sub_brand
  ON products(status, category, subcategory, brand);
