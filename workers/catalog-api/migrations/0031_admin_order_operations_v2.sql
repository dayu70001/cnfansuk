-- CNFANS Admin V2.0: Additive order operations columns & audit log table.
-- Strictly forward-only and additive: never rebuilds, truncates, or drops any
-- existing business table. All historical orders and payment timestamps remain
-- untouched.

ALTER TABLE orders ADD COLUMN discount REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN quoted_shipping_fee REAL;
ALTER TABLE orders ADD COLUMN manual_shipping_fee REAL;
ALTER TABLE orders ADD COLUMN shipping_fee_is_manual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN paid_amount REAL;
ALTER TABLE orders ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN tracking_carrier TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN tracking_number TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN shipped_at TEXT;
ALTER TABLE orders ADD COLUMN completed_at TEXT;
ALTER TABLE orders ADD COLUMN cancelled_at TEXT;
ALTER TABLE orders ADD COLUMN edit_version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS order_change_events (
  event_id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE,
  order_id TEXT NOT NULL,
  order_number TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'admin',
  changed_fields_json TEXT NOT NULL DEFAULT '[]',
  before_json TEXT NOT NULL DEFAULT '{}',
  after_json TEXT NOT NULL DEFAULT '{}',
  before_total REAL,
  after_total REAL,
  currency TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_order_change_events_order
  ON order_change_events(order_number, created_at DESC);
