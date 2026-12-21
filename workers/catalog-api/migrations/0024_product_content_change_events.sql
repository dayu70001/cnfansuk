-- Additive audit log, idempotency key, and conditional rollback state for
-- admin product title & Product Details (description) updates.
-- Does not alter or modify any existing product records.
CREATE TABLE IF NOT EXISTS product_content_change_events (
  event_id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE,
  product_id INTEGER NOT NULL,
  product_code TEXT NOT NULL,
  slug TEXT NOT NULL,
  old_title TEXT NOT NULL,
  old_description TEXT,
  new_title TEXT NOT NULL,
  new_description TEXT,
  old_updated_at TEXT NOT NULL,
  applied_updated_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','applied','conflict','rolled_back')),
  created_at TEXT NOT NULL,
  rolled_back_at TEXT
);

CREATE INDEX IF NOT EXISTS product_content_change_events_product
  ON product_content_change_events(product_id, created_at DESC);
