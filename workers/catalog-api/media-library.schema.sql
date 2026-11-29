-- Media Library V1 local schema mirror.
-- The numbered migration for new databases is 0016_media_library.sql.
-- This file is kept for isolated local test fixtures only.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS media_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
  original_mime_type TEXT NOT NULL,
  original_extension TEXT NOT NULL,
  category_id TEXT REFERENCES media_categories(id),
  original_key TEXT NOT NULL UNIQUE,
  public_key TEXT UNIQUE,
  thumbnail_key TEXT UNIQUE,
  original_bytes INTEGER NOT NULL CHECK (original_bytes > 0),
  public_bytes INTEGER NOT NULL DEFAULT 0 CHECK (public_bytes >= 0),
  thumbnail_bytes INTEGER NOT NULL DEFAULT 0 CHECK (thumbnail_bytes >= 0),
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  client_sha256 TEXT NOT NULL CHECK (length(client_sha256) = 64),
  sha256 TEXT,
  note_zh TEXT NOT NULL DEFAULT '',
  alt_text_en TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
  upload_status TEXT NOT NULL DEFAULT 'uploading' CHECK (upload_status IN ('uploading', 'processing', 'ready', 'failed')),
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  failed_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS media_tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS media_asset_tags (
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES media_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (asset_id, tag_id)
);

CREATE TABLE IF NOT EXISTS media_asset_references (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  page_name TEXT NOT NULL,
  page_url TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (asset_id, page_name, page_url)
);

CREATE TABLE IF NOT EXISTS media_upload_sessions (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  target TEXT NOT NULL CHECK (target IN ('original', 'public', 'thumbnail')),
  expected_bytes INTEGER NOT NULL CHECK (expected_bytes > 0),
  expected_chunks INTEGER NOT NULL CHECK (expected_chunks > 0),
  mime_type TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'complete', 'failed')),
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_media_assets_sha256_ready
  ON media_assets(sha256)
  WHERE sha256 IS NOT NULL AND upload_status IN ('processing', 'ready');
CREATE INDEX IF NOT EXISTS idx_media_assets_created ON media_assets(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_category ON media_assets(category_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_visibility ON media_assets(visibility, is_archived, upload_status);
CREATE INDEX IF NOT EXISTS idx_media_assets_type ON media_assets(media_type, is_archived, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_name ON media_assets(display_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_media_assets_original_filename ON media_assets(original_filename COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_media_tags_name ON media_tags(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_media_asset_tags_tag ON media_asset_tags(tag_id, asset_id);
CREATE INDEX IF NOT EXISTS idx_media_references_asset ON media_asset_references(asset_id);
CREATE INDEX IF NOT EXISTS idx_media_upload_sessions_asset ON media_upload_sessions(asset_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_upload_sessions_batch ON media_upload_sessions(batch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_media_upload_sessions_status_created ON media_upload_sessions(status, created_at ASC);

INSERT OR IGNORE INTO media_categories (id, name, sort_order, is_system) VALUES
  ('cat-factory', '工厂照片', 10, 1),
  ('cat-production', '生产过程', 20, 1),
  ('cat-product', '商品实拍', 30, 1),
  ('cat-sizing', '尺码测量', 40, 1),
  ('cat-packing', '包装发货', 50, 1),
  ('cat-delivery', '物流签收', 60, 1),
  ('cat-review', '客户评价', 70, 1),
  ('cat-custom', '定制案例', 80, 1),
  ('cat-campaign', '首页及活动', 90, 1),
  ('cat-other', '其他素材', 100, 1);
