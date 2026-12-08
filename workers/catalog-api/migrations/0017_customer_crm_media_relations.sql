-- CRM profiles and Media Library business relations.
-- Existing orders, products, and media records remain owned by their original modules.
PRAGMA foreign_keys = ON;

CREATE TABLE crm_customers (
  id TEXT PRIMARY KEY,
  customer_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  nickname TEXT NOT NULL DEFAULT '',
  whatsapp_raw TEXT NOT NULL DEFAULT '',
  whatsapp_normalized TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  telegram TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  country_name TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  customer_type TEXT NOT NULL DEFAULT '潜在客户' CHECK (customer_type IN ('潜在客户','新客户','老客户','批发客户','其他')),
  note TEXT NOT NULL DEFAULT '',
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at TEXT
);
CREATE INDEX idx_crm_customers_name ON crm_customers(name COLLATE NOCASE);
CREATE INDEX idx_crm_customers_whatsapp ON crm_customers(whatsapp_normalized);
CREATE INDEX idx_crm_customers_email ON crm_customers(email COLLATE NOCASE);
CREATE INDEX idx_crm_customers_country_type ON crm_customers(country_code, customer_type, is_archived);
CREATE INDEX idx_crm_customers_updated ON crm_customers(updated_at DESC, id DESC);

CREATE TABLE crm_customer_tags (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(customer_id, tag)
);
CREATE INDEX idx_crm_customer_tags_tag ON crm_customer_tags(tag COLLATE NOCASE, customer_id);

CREATE TABLE crm_customer_addresses (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  recipient_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address_line1 TEXT NOT NULL DEFAULT '',
  address_line2 TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  postcode TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  country_name TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_crm_addresses_customer ON crm_customer_addresses(customer_id, is_default DESC, updated_at DESC);
CREATE UNIQUE INDEX idx_crm_addresses_one_default ON crm_customer_addresses(customer_id) WHERE is_default = 1;

CREATE TABLE crm_wearers (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(customer_id, label)
);
CREATE INDEX idx_crm_wearers_customer ON crm_wearers(customer_id, is_default DESC, created_at);
CREATE UNIQUE INDEX idx_crm_wearers_one_default ON crm_wearers(customer_id) WHERE is_default = 1;

CREATE TABLE crm_wearer_size_profiles (
  id TEXT PRIMARY KEY,
  wearer_id TEXT NOT NULL REFERENCES crm_wearers(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0,1)),
  height_cm REAL,
  weight_kg REAL,
  body_chest_cm REAL,
  body_waist_cm REAL,
  body_hip_cm REAL,
  usual_size TEXT NOT NULL DEFAULT '',
  fit_preference TEXT NOT NULL DEFAULT '未确认',
  upper_pit_to_pit_cm REAL,
  upper_length_cm REAL,
  upper_shoulder_cm REAL,
  upper_sleeve_cm REAL,
  upper_hem_cm REAL,
  upper_type TEXT NOT NULL DEFAULT '',
  upper_reference_size TEXT NOT NULL DEFAULT '',
  trouser_waist_flat_cm REAL,
  trouser_hip_flat_cm REAL,
  trouser_outseam_cm REAL,
  trouser_inseam_cm REAL,
  trouser_thigh_cm REAL,
  trouser_rise_cm REAL,
  trouser_hem_cm REAL,
  trouser_fit_preference TEXT NOT NULL DEFAULT '',
  trouser_reference_size TEXT NOT NULL DEFAULT '',
  input_notes TEXT NOT NULL DEFAULT '',
  source_values_json TEXT NOT NULL DEFAULT '{}',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(wearer_id, version_number)
);
CREATE INDEX idx_crm_size_profiles_current ON crm_wearer_size_profiles(wearer_id, is_current, version_number DESC);
CREATE UNIQUE INDEX idx_crm_size_profiles_one_current ON crm_wearer_size_profiles(wearer_id) WHERE is_current = 1;

CREATE TABLE crm_order_links (
  order_number TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  order_snapshot_json TEXT NOT NULL DEFAULT '{}',
  relationship_status TEXT NOT NULL DEFAULT 'active' CHECK (relationship_status IN ('active','unavailable')),
  linked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_crm_order_links_customer ON crm_order_links(customer_id, linked_at DESC);

CREATE TABLE crm_product_size_records (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  wearer_id TEXT REFERENCES crm_wearers(id) ON DELETE SET NULL,
  product_code TEXT NOT NULL DEFAULT '',
  product_title_snapshot TEXT NOT NULL DEFAULT '',
  product_type TEXT NOT NULL DEFAULT '其他',
  order_number TEXT NOT NULL DEFAULT '',
  order_item_id INTEGER,
  ordered_size TEXT NOT NULL DEFAULT '',
  actual_made_size TEXT NOT NULL DEFAULT '',
  actual_shipped_size TEXT NOT NULL DEFAULT '',
  fit_status TEXT NOT NULL DEFAULT '未确认' CHECK (fit_status IN ('未确认','尚未收到','合适','偏小','偏大','袖长偏短','袖长偏长','裤长偏短','裤长偏长','其他')),
  feedback TEXT NOT NULL DEFAULT '',
  received_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (received_confirmed IN (0,1)),
  fit_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (fit_confirmed IN (0,1)),
  confirmed_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_crm_size_records_customer ON crm_product_size_records(customer_id, created_at DESC);
CREATE INDEX idx_crm_size_records_wearer ON crm_product_size_records(wearer_id, created_at DESC);
CREATE INDEX idx_crm_size_records_product ON crm_product_size_records(product_code, product_type, created_at DESC);

CREATE TABLE crm_communications (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT '普通沟通',
  body TEXT NOT NULL,
  order_number TEXT NOT NULL DEFAULT '',
  product_code TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_crm_communications_customer ON crm_communications(customer_id, occurred_at DESC, id);

CREATE TABLE media_asset_products (
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  product_code TEXT NOT NULL,
  product_title_snapshot TEXT NOT NULL DEFAULT '',
  product_slug_snapshot TEXT NOT NULL DEFAULT '',
  product_url_snapshot TEXT NOT NULL DEFAULT '',
  relationship_status TEXT NOT NULL DEFAULT 'active' CHECK (relationship_status IN ('active','unavailable')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(asset_id, product_code)
);
CREATE INDEX idx_media_asset_products_product ON media_asset_products(product_code, asset_id);

CREATE TABLE media_asset_orders (
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  order_number TEXT NOT NULL,
  order_item_id INTEGER NOT NULL DEFAULT 0,
  product_code TEXT NOT NULL DEFAULT '',
  order_size_snapshot TEXT NOT NULL DEFAULT '',
  actual_made_size TEXT NOT NULL DEFAULT '',
  actual_shipped_size TEXT NOT NULL DEFAULT '',
  order_item_snapshot_json TEXT NOT NULL DEFAULT '{}',
  relationship_status TEXT NOT NULL DEFAULT 'active' CHECK (relationship_status IN ('active','unavailable')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(asset_id, order_number, order_item_id)
);
CREATE INDEX idx_media_asset_orders_order ON media_asset_orders(order_number, order_item_id);

CREATE TABLE media_asset_customers (
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  wearer_id TEXT REFERENCES crm_wearers(id) ON DELETE SET NULL,
  customer_code_snapshot TEXT NOT NULL DEFAULT '',
  wearer_label_snapshot TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(asset_id, customer_id, wearer_id)
);
CREATE INDEX idx_media_asset_customers_customer ON media_asset_customers(customer_id, asset_id);
CREATE UNIQUE INDEX idx_media_asset_customers_unique_wearer ON media_asset_customers(asset_id, customer_id, IFNULL(wearer_id, ''));

CREATE TABLE media_fit_cases (
  id TEXT PRIMARY KEY,
  product_code TEXT NOT NULL,
  product_title_snapshot TEXT NOT NULL DEFAULT '',
  order_number TEXT NOT NULL DEFAULT '',
  order_item_id INTEGER,
  customer_id TEXT REFERENCES crm_customers(id) ON DELETE SET NULL,
  wearer_id TEXT REFERENCES crm_wearers(id) ON DELETE SET NULL,
  customer_label_snapshot TEXT NOT NULL DEFAULT '',
  wearer_label_snapshot TEXT NOT NULL DEFAULT '',
  wearer_height_cm REAL,
  wearer_weight_kg REAL,
  reference_size_snapshot_json TEXT NOT NULL DEFAULT '{}',
  actual_made_size TEXT NOT NULL DEFAULT '',
  actual_shipped_size TEXT NOT NULL DEFAULT '',
  actual_color TEXT NOT NULL DEFAULT '',
  measured_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  is_public_authorized INTEGER NOT NULL DEFAULT 0 CHECK (is_public_authorized IN (0,1)),
  is_anonymized INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymized IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_media_fit_cases_product ON media_fit_cases(product_code, actual_made_size, measured_at DESC);
CREATE INDEX idx_media_fit_cases_order ON media_fit_cases(order_number, order_item_id);
CREATE INDEX idx_media_fit_cases_customer ON media_fit_cases(customer_id, created_at DESC);

CREATE TABLE media_fit_case_assets (
  case_id TEXT NOT NULL REFERENCES media_fit_cases(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  PRIMARY KEY(case_id, asset_id)
);
CREATE INDEX idx_media_fit_case_assets_asset ON media_fit_case_assets(asset_id, case_id);

CREATE TABLE media_fit_measurements (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES media_fit_cases(id) ON DELETE CASCADE,
  measurement_key TEXT NOT NULL,
  measurement_label TEXT NOT NULL DEFAULT '',
  value_cm REAL,
  source_value REAL,
  source_unit TEXT NOT NULL DEFAULT 'cm' CHECK (source_unit IN ('cm','inch')),
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(case_id, measurement_key)
);

CREATE TABLE media_feedback_cases (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES crm_customers(id) ON DELETE SET NULL,
  order_number TEXT NOT NULL DEFAULT '',
  feedback_type TEXT NOT NULL DEFAULT '其他',
  feedback_date TEXT,
  original_text TEXT NOT NULL DEFAULT '',
  note_zh TEXT NOT NULL DEFAULT '',
  worn_size TEXT NOT NULL DEFAULT '',
  received_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (received_confirmed IN (0,1)),
  fit_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (fit_confirmed IN (0,1)),
  public_permission INTEGER NOT NULL DEFAULT 0 CHECK (public_permission IN (0,1)),
  anonymized INTEGER NOT NULL DEFAULT 0 CHECK (anonymized IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_media_feedback_customer ON media_feedback_cases(customer_id, feedback_date DESC);
CREATE INDEX idx_media_feedback_order ON media_feedback_cases(order_number);

CREATE TABLE media_feedback_case_assets (
  case_id TEXT NOT NULL REFERENCES media_feedback_cases(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  PRIMARY KEY(case_id, asset_id)
);
CREATE INDEX idx_media_feedback_assets_asset ON media_feedback_case_assets(asset_id, case_id);

CREATE TABLE media_feedback_case_products (
  case_id TEXT NOT NULL REFERENCES media_feedback_cases(id) ON DELETE CASCADE,
  product_code TEXT NOT NULL,
  product_title_snapshot TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(case_id, product_code)
);
CREATE INDEX idx_media_feedback_products_product ON media_feedback_case_products(product_code, case_id);
