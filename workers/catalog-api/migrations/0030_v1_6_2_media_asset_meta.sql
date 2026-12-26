-- CNFANS V1.6.2 minimal additive migration:
-- Persists optional per-asset JSON metadata on product_media_assets (size-chart CN->EN header glossary
-- & explicit manual-measurement tolerance note, plus video display rotation/audio facts).
-- 100% backwards-compatible: zero impact on historical products, /catalog, or PDP queries.

ALTER TABLE product_media_assets ADD COLUMN meta_json TEXT NOT NULL DEFAULT '';
