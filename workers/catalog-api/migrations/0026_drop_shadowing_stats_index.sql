-- CNFANS V4.1.3 follow-up: drop idx_products_status_cat_sub_brand because SQLite's
-- query planner on production cnfansuk-db chose it over ORDER BY-aligned indexes
-- (idx_products_status_updated_id, idx_products_status_category_created_id,
-- idx_products_status_subcategory_created_id), causing TEMP B-TREE sorts on
-- high-frequency listing queries while getCatalogStats() is already edge-cached 24h.
DROP INDEX IF EXISTS idx_products_status_cat_sub_brand;
