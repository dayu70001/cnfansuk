-- RECONSTRUCTED COMPATIBILITY BASELINE — NOT THE HISTORICAL ORIGINAL.
--
-- Production D1 records this filename as applied. The historical SQL could
-- not be recovered from trusted Git history. These CREATE INDEX statements
-- are reconstructed only from the live Production sqlite_master index
-- definitions read-only on 2026-11-28. No data rewrite is included.
-- Wrangler's D1 ledger matches the filename and must skip this file on an
-- already-migrated database. Do not apply manually to Production.

CREATE INDEX IF NOT EXISTS idx_products_status_created_id
  ON products(status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_status_category_created_id
  ON products(status, category, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_status_subcategory_created_id
  ON products(status, subcategory, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_status_brand_nocase_created_id
  ON products(status, brand COLLATE NOCASE, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_product_images_code_position_id
  ON product_images(product_code, position, id);

CREATE INDEX IF NOT EXISTS idx_product_options_code_position_id
  ON product_options(product_code, position, id);
