-- Local-only fixture. Do not apply as a numbered production migration until
-- the outstanding 0017/0018 work on the other machine is coordinated.
CREATE TABLE IF NOT EXISTS product_category_change_events (
  event_id TEXT PRIMARY KEY,
  product_id INTEGER NOT NULL,
  product_code TEXT NOT NULL,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  old_category TEXT NOT NULL,
  old_subcategory TEXT,
  new_category TEXT NOT NULL,
  new_subcategory TEXT,
  taxonomy_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','applied','conflict','rolled_back')),
  created_at TEXT NOT NULL,
  applied_updated_at TEXT,
  rolled_back_at TEXT
);
CREATE INDEX IF NOT EXISTS product_category_change_events_product
  ON product_category_change_events(product_id, created_at DESC);
