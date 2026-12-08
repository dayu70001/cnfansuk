-- Media Library / Customer Records V2.0 additive data model.
-- Existing assets, customer records, orders and R2 keys are retained.
PRAGMA foreign_keys = ON;

CREATE TABLE media_folders (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES media_folders(id) ON DELETE RESTRICT,
  category_key TEXT NOT NULL CHECK (category_key IN (
    'product-photos','size-measurements','customer-feedback','factory-production',
    'packaging-shipping','brand-website','other'
  )),
  business_key TEXT UNIQUE,
  folder_type TEXT NOT NULL CHECK (folder_type IN ('root','product','case','scene','manual','unfiled')),
  name TEXT NOT NULL,
  product_code TEXT NOT NULL DEFAULT '',
  product_title_snapshot TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_media_folders_parent ON media_folders(parent_id, category_key, name COLLATE NOCASE);
CREATE INDEX idx_media_folders_product ON media_folders(product_code, category_key);

INSERT INTO media_folders (id, parent_id, category_key, business_key, folder_type, name) VALUES
  ('folder-product-photos', NULL, 'product-photos', 'root:product-photos', 'root', '商品实拍'),
  ('folder-size-measurements', NULL, 'size-measurements', 'root:size-measurements', 'root', '尺码实测'),
  ('folder-customer-feedback', NULL, 'customer-feedback', 'root:customer-feedback', 'root', '客户反馈'),
  ('folder-factory-production', NULL, 'factory-production', 'root:factory-production', 'root', '工厂与生产'),
  ('folder-packaging-shipping', NULL, 'packaging-shipping', 'root:packaging-shipping', 'root', '包装与物流'),
  ('folder-brand-website', NULL, 'brand-website', 'root:brand-website', 'root', '品牌与网站素材'),
  ('folder-other', NULL, 'other', 'root:other', 'root', '其他素材');

INSERT INTO media_folders (id, parent_id, category_key, business_key, folder_type, name) VALUES
  ('folder-product-photos-unfiled', 'folder-product-photos', 'product-photos', 'unfiled:product-photos', 'unfiled', '待整理'),
  ('folder-size-measurements-unfiled', 'folder-size-measurements', 'size-measurements', 'unfiled:size-measurements', 'unfiled', '待整理'),
  ('folder-customer-feedback-unfiled', 'folder-customer-feedback', 'customer-feedback', 'unfiled:customer-feedback', 'unfiled', '待整理'),
  ('folder-factory-production-unfiled', 'folder-factory-production', 'factory-production', 'unfiled:factory-production', 'unfiled', '待整理'),
  ('folder-packaging-shipping-unfiled', 'folder-packaging-shipping', 'packaging-shipping', 'unfiled:packaging-shipping', 'unfiled', '待整理'),
  ('folder-brand-website-unfiled', 'folder-brand-website', 'brand-website', 'unfiled:brand-website', 'unfiled', '待整理'),
  ('folder-other-unfiled', 'folder-other', 'other', 'unfiled:other', 'unfiled', '待整理');

CREATE TABLE media_folder_sequence_allocations (
  idempotency_key TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES media_folders(id) ON DELETE RESTRICT,
  scope_folder_id TEXT NOT NULL REFERENCES media_folders(id) ON DELETE RESTRICT,
  sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
  asset_id TEXT NOT NULL UNIQUE,
  allocated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(scope_folder_id, sequence_number)
);
CREATE INDEX idx_media_folder_sequence_asset ON media_folder_sequence_allocations(asset_id);
CREATE INDEX idx_media_folder_sequence_folder ON media_folder_sequence_allocations(folder_id, scope_folder_id);

CREATE TABLE media_folder_sequence_counters (
  scope_folder_id TEXT PRIMARY KEY REFERENCES media_folders(id) ON DELETE RESTRICT,
  next_number INTEGER NOT NULL CHECK (next_number > 0)
);

CREATE TABLE media_folder_case_counters (
  parent_id TEXT PRIMARY KEY REFERENCES media_folders(id) ON DELETE RESTRICT,
  next_number INTEGER NOT NULL CHECK (next_number > 0)
);

CREATE TABLE media_content_hash_claims (
  sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64),
  asset_id TEXT NOT NULL UNIQUE REFERENCES media_assets(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE media_assets ADD COLUMN folder_id TEXT REFERENCES media_folders(id) ON DELETE RESTRICT;
ALTER TABLE media_assets ADD COLUMN sequence_scope_id TEXT REFERENCES media_folders(id) ON DELETE RESTRICT;
ALTER TABLE media_assets ADD COLUMN display_name_base TEXT NOT NULL DEFAULT '';
ALTER TABLE media_assets ADD COLUMN sequence_number INTEGER;
ALTER TABLE media_assets ADD COLUMN upload_request_id TEXT;
ALTER TABLE media_assets ADD COLUMN deleted_at TEXT;
CREATE UNIQUE INDEX idx_media_assets_upload_request ON media_assets(upload_request_id) WHERE upload_request_id IS NOT NULL;
CREATE INDEX idx_media_assets_folder ON media_assets(folder_id, deleted_at, created_at DESC);
CREATE INDEX idx_media_assets_deleted ON media_assets(deleted_at, updated_at DESC) WHERE deleted_at IS NOT NULL;
ALTER TABLE media_upload_sessions ADD COLUMN duplicate_policy TEXT NOT NULL DEFAULT 'reuse'
  CHECK (duplicate_policy IN ('reuse','independent','skip'));
DROP INDEX IF EXISTS idx_media_assets_sha256_ready;
CREATE INDEX idx_media_assets_sha256_ready ON media_assets(sha256, upload_status)
  WHERE sha256 IS NOT NULL AND upload_status IN ('processing','ready');

-- Product folders are keyed by stable product code and category, never by title.
INSERT OR IGNORE INTO media_folders
  (id, parent_id, category_key, business_key, folder_type, name, product_code, product_title_snapshot)
SELECT 'folder-' || lower(hex(randomblob(16))),
  CASE category_key
    WHEN 'product-photos' THEN 'folder-product-photos'
    WHEN 'size-measurements' THEN 'folder-size-measurements'
    WHEN 'customer-feedback' THEN 'folder-customer-feedback'
    WHEN 'factory-production' THEN 'folder-factory-production'
    WHEN 'packaging-shipping' THEN 'folder-packaging-shipping'
    WHEN 'brand-website' THEN 'folder-brand-website'
    ELSE 'folder-other'
  END,
  category_key,
  'product:' || category_key || ':' || product_code,
  'product',
  COALESCE(NULLIF(product_title, ''), NULLIF(product_title_snapshot, ''), '商品') || ' · ' || product_code,
  product_code,
  COALESCE(NULLIF(product_title, ''), product_title_snapshot, '')
FROM (
  SELECT DISTINCT ap.product_code,
    COALESCE(NULLIF(p.title, ''), ap.product_title_snapshot, '') AS product_title,
    ap.product_title_snapshot,
    CASE a.category_id
      WHEN 'cat-product' THEN 'product-photos'
      WHEN 'cat-sizing' THEN 'size-measurements'
      WHEN 'cat-review' THEN 'customer-feedback'
      WHEN 'cat-factory' THEN 'factory-production'
      WHEN 'cat-production' THEN 'factory-production'
      WHEN 'cat-packing' THEN 'packaging-shipping'
      WHEN 'cat-delivery' THEN 'packaging-shipping'
      WHEN 'cat-campaign' THEN 'brand-website'
      ELSE 'other'
    END AS category_key
  FROM media_asset_products ap
  JOIN media_assets a ON a.id = ap.asset_id
  LEFT JOIN products p ON p.product_code = ap.product_code
  WHERE ap.product_code <> ''
);

INSERT OR IGNORE INTO media_folders (id,parent_id,category_key,business_key,folder_type,name) VALUES
  ('folder-customer-feedback-wear', 'folder-customer-feedback', 'customer-feedback', 'scene:customer-feedback:wear', 'scene', '商品穿着反馈'),
  ('folder-customer-feedback-delivery', 'folder-customer-feedback', 'customer-feedback', 'scene:customer-feedback:delivery', 'scene', '商品收货反馈'),
  ('folder-customer-feedback-shopping', 'folder-customer-feedback', 'customer-feedback', 'scene:customer-feedback:shopping', 'scene', '整体购物体验'),
  ('folder-factory-environment', 'folder-factory-production', 'factory-production', 'scene:factory-production:environment', 'scene', '工厂环境'),
  ('folder-factory-materials', 'folder-factory-production', 'factory-production', 'scene:factory-production:materials', 'scene', '面料与原材料'),
  ('folder-factory-cutting', 'folder-factory-production', 'factory-production', 'scene:factory-production:cutting', 'scene', '裁剪与缝制'),
  ('folder-factory-process', 'folder-factory-production', 'factory-production', 'scene:factory-production:process', 'scene', '制作过程'),
  ('folder-factory-quality', 'folder-factory-production', 'factory-production', 'scene:factory-production:quality', 'scene', '成品检查'),
  ('folder-shipping-packaging', 'folder-packaging-shipping', 'packaging-shipping', 'scene:packaging-shipping:packaging', 'scene', '商品包装'),
  ('folder-shipping-dispatch', 'folder-packaging-shipping', 'packaging-shipping', 'scene:packaging-shipping:dispatch', 'scene', '发货实拍'),
  ('folder-shipping-delivery', 'folder-packaging-shipping', 'packaging-shipping', 'scene:packaging-shipping:delivery', 'scene', '物流交付'),
  ('folder-brand-logo', 'folder-brand-website', 'brand-website', 'scene:brand-website:logo', 'scene', '品牌标识'),
  ('folder-brand-banner', 'folder-brand-website', 'brand-website', 'scene:brand-website:banner', 'scene', '首页 Banner'),
  ('folder-brand-about', 'folder-brand-website', 'brand-website', 'scene:brand-website:about', 'scene', 'About Us'),
  ('folder-brand-how-it-works', 'folder-brand-website', 'brand-website', 'scene:brand-website:how-it-works', 'scene', 'How It Works'),
  ('folder-brand-campaigns', 'folder-brand-website', 'brand-website', 'scene:brand-website:campaigns', 'scene', '活动素材');

-- Existing category assignment is reliable for the business category. Product
-- assignment is migrated only when all product links resolve to one product.
UPDATE media_assets AS a SET folder_id = COALESCE(
  (SELECT f.id
   FROM media_asset_products ap
   JOIN media_folders f ON f.business_key = 'product:' || f.category_key || ':' || ap.product_code
   WHERE ap.asset_id = a.id
     AND (SELECT COUNT(DISTINCT linked.product_code) FROM media_asset_products linked WHERE linked.asset_id = a.id) = 1
   LIMIT 1),
  CASE a.category_id
    WHEN 'cat-product' THEN 'folder-product-photos-unfiled'
    WHEN 'cat-sizing' THEN 'folder-size-measurements-unfiled'
    WHEN 'cat-review' THEN 'folder-customer-feedback-unfiled'
    WHEN 'cat-factory' THEN 'folder-factory-production-unfiled'
    WHEN 'cat-production' THEN 'folder-factory-production-unfiled'
    WHEN 'cat-packing' THEN 'folder-packaging-shipping-unfiled'
    WHEN 'cat-delivery' THEN 'folder-packaging-shipping-unfiled'
    WHEN 'cat-campaign' THEN 'folder-brand-website-unfiled'
    ELSE 'folder-other-unfiled'
  END
);
UPDATE media_assets SET display_name_base = display_name WHERE display_name_base = '';
UPDATE media_assets AS a SET sequence_number = (
  SELECT COUNT(*) FROM media_assets AS prior
  WHERE prior.folder_id = a.folder_id
    AND (prior.created_at < a.created_at OR (prior.created_at = a.created_at AND prior.id <= a.id))
) WHERE a.folder_id IS NOT NULL;
UPDATE media_assets SET sequence_scope_id=folder_id WHERE sequence_scope_id IS NULL;
INSERT INTO media_folder_sequence_allocations (idempotency_key, folder_id, scope_folder_id, sequence_number, asset_id)
SELECT 'legacy:' || id, folder_id, folder_id, sequence_number, id
FROM media_assets WHERE folder_id IS NOT NULL AND sequence_number IS NOT NULL;
INSERT INTO media_folder_sequence_counters (scope_folder_id, next_number)
SELECT folder_id, MAX(sequence_number) + 1 FROM media_assets
WHERE folder_id IS NOT NULL AND sequence_number IS NOT NULL GROUP BY folder_id;
INSERT INTO media_content_hash_claims (sha256, asset_id)
SELECT sha256, id FROM media_assets WHERE sha256 IS NOT NULL AND upload_status IN ('processing','ready');

ALTER TABLE crm_wearer_size_profiles ADD COLUMN measurement_method TEXT NOT NULL DEFAULT '';
ALTER TABLE crm_wearer_size_profiles ADD COLUMN custom_measurements_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE crm_wearers ADD COLUMN relationship TEXT NOT NULL DEFAULT '';
ALTER TABLE crm_product_size_records ADD COLUMN wearer_label_snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE crm_product_size_records ADD COLUMN wearer_size_snapshot_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE crm_product_size_records ADD COLUMN actual_measurements_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE crm_product_size_records ADD COLUMN order_item_snapshot_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE crm_manual_transactions (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'whatsapp' CHECK (source IN ('whatsapp','other')),
  external_reference TEXT,
  description TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  confirmed_actual_trade INTEGER NOT NULL DEFAULT 0 CHECK (confirmed_actual_trade IN (0,1)),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_crm_manual_transactions_customer ON crm_manual_transactions(customer_id, occurred_at DESC);
CREATE UNIQUE INDEX idx_crm_manual_transactions_reference ON crm_manual_transactions(customer_id, external_reference)
  WHERE external_reference IS NOT NULL AND external_reference <> '';
