-- Audit log and conditional rollback state for admin category changes.
-- This migration is additive and does not update existing product records.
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

-- Keep the historical category pairs readable and writable while allowing
-- every canonical V2.0 subcategory. No product rows are rewritten here.
DROP TRIGGER IF EXISTS products_classification_insert;
DROP TRIGGER IF EXISTS products_classification_update;

CREATE TRIGGER products_classification_insert
BEFORE INSERT ON products
WHEN NOT (
  NEW.category IN ('outerwear', 'tops', 'bottoms', 'co-ords-sets')
  AND (
    NEW.subcategory IS NULL
    OR (NEW.category = 'outerwear' AND NEW.subcategory IN (
      'jackets', 'puffers', 'coats', 'gilets', 'bomber-jackets', 'windbreakers', 'overshirts'
    ))
    OR (NEW.category = 'tops' AND NEW.subcategory IN (
      't-shirts', 'polo-shirts', 'shirts', 'hoodies', 'sweatshirts', 'jumpers', 'cardigans', 'sweaters', 'knitwear'
    ))
    OR (NEW.category = 'bottoms' AND NEW.subcategory IN (
      'jeans', 'trousers', 'cargo-trousers', 'joggers', 'shorts'
    ))
    OR (NEW.category = 'co-ords-sets' AND NEW.subcategory IN (
      'tracksuits', 'casual-co-ords', 'tailored-sets', 'knitwear-sets', 'denim-sets', 'matching-sets',
      'shorts-sets', 'trouser-sets'
    ))
  )
)
BEGIN
  SELECT RAISE(ABORT, 'Invalid category/subcategory pair');
END;

CREATE TRIGGER products_classification_update
BEFORE UPDATE OF category, subcategory ON products
WHEN (NEW.category IS NOT OLD.category OR NEW.subcategory IS NOT OLD.subcategory)
AND NOT (
  NEW.category IN ('outerwear', 'tops', 'bottoms', 'co-ords-sets')
  AND (
    NEW.subcategory IS NULL
    OR (NEW.category = 'outerwear' AND NEW.subcategory IN (
      'jackets', 'puffers', 'coats', 'gilets', 'bomber-jackets', 'windbreakers', 'overshirts'
    ))
    OR (NEW.category = 'tops' AND NEW.subcategory IN (
      't-shirts', 'polo-shirts', 'shirts', 'hoodies', 'sweatshirts', 'jumpers', 'cardigans', 'sweaters', 'knitwear'
    ))
    OR (NEW.category = 'bottoms' AND NEW.subcategory IN (
      'jeans', 'trousers', 'cargo-trousers', 'joggers', 'shorts'
    ))
    OR (NEW.category = 'co-ords-sets' AND NEW.subcategory IN (
      'tracksuits', 'casual-co-ords', 'tailored-sets', 'knitwear-sets', 'denim-sets', 'matching-sets',
      'shorts-sets', 'trouser-sets'
    ))
  )
)
BEGIN
  SELECT RAISE(ABORT, 'Invalid category/subcategory pair');
END;
