-- RECONSTRUCTED COMPATIBILITY BASELINE — NOT THE HISTORICAL ORIGINAL.
--
-- The original 0015 SQL file could not be recovered from trusted Git history.
-- This reconstruction is limited to the two classification triggers, using
-- the live Production sqlite_master definitions read-only on 2026-11-28.
-- It performs no product/data rewrite. The untracked file found in another
-- dirty worktree was not treated as source-of-truth.
--
-- Production records this exact migration filename as applied. Wrangler's D1
-- migration ledger matches the filename, so this file is intended to replay
-- on fresh isolated databases and be skipped on databases that already record
-- 0015_sweatshirts_subcategory.sql. Never apply this file manually to Production.

DROP TRIGGER IF EXISTS products_classification_insert;
DROP TRIGGER IF EXISTS products_classification_update;

CREATE TRIGGER products_classification_insert
BEFORE INSERT ON products
WHEN NOT (
  NEW.category IN ('outerwear', 'tops', 'bottoms', 'co-ords-sets')
  AND (
    NEW.subcategory IS NULL
    OR (NEW.category = 'outerwear' AND NEW.subcategory IN ('jackets', 'puffers', 'coats', 'gilets'))
    OR (NEW.category = 'tops' AND NEW.subcategory IN ('t-shirts', 'hoodies', 'sweatshirts', 'shirts', 'sweaters'))
    OR (NEW.category = 'bottoms' AND NEW.subcategory IN ('jeans', 'trousers', 'shorts'))
    OR (NEW.category = 'co-ords-sets' AND NEW.subcategory IN ('shorts-sets', 'trouser-sets'))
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
    OR (NEW.category = 'outerwear' AND NEW.subcategory IN ('jackets', 'puffers', 'coats', 'gilets'))
    OR (NEW.category = 'tops' AND NEW.subcategory IN ('t-shirts', 'hoodies', 'sweatshirts', 'shirts', 'sweaters'))
    OR (NEW.category = 'bottoms' AND NEW.subcategory IN ('jeans', 'trousers', 'shorts'))
    OR (NEW.category = 'co-ords-sets' AND NEW.subcategory IN ('shorts-sets', 'trouser-sets'))
  )
)
BEGIN
  SELECT RAISE(ABORT, 'Invalid category/subcategory pair');
END;
