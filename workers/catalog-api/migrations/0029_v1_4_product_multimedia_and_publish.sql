-- CNFANS V1.4 / V1.5 additive schema migration:
-- 1. Backwards-compatible columns on `products` for structured specifications,
--    SEO meta description, Collector UID mapping, and idempotent publishing.
-- 2. Dedicated `product_media_assets` table for PDP-only grouped multimedia
--    (detail, model, size_chart, product_video, manufacturing) so `/catalog`
--    and homepage queries incur ZERO extra D1 reads.

ALTER TABLE products ADD COLUMN specs_json TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN seo_description TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN collector_uid TEXT;
ALTER TABLE products ADD COLUMN publish_idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_collector_uid
  ON products(collector_uid);

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_publish_idempotency_key
  ON products(publish_idempotency_key);

CREATE TABLE IF NOT EXISTS product_media_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_code TEXT NOT NULL,
  media_group TEXT NOT NULL CHECK (media_group IN ('detail', 'model', 'size_chart', 'product_video', 'manufacturing')),
  media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
  position INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT NOT NULL,
  url TEXT NOT NULL,
  thumb_r2_key TEXT NOT NULL DEFAULT '',
  thumb_url TEXT NOT NULL DEFAULT '',
  poster_r2_key TEXT NOT NULL DEFAULT '',
  poster_url TEXT NOT NULL DEFAULT '',
  sha256 TEXT NOT NULL DEFAULT '',
  width INTEGER,
  height INTEGER,
  duration_sec REAL,
  bytes INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (product_code) REFERENCES products(product_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_product_media_assets_code_group_pos
  ON product_media_assets(product_code, media_group, position, id);

CREATE INDEX IF NOT EXISTS idx_product_media_assets_sha256
  ON product_media_assets(sha256)
  WHERE sha256 <> '';
