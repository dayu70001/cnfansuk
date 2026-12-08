-- Existing cases remain private measurement drafts until a reviewer confirms them.
ALTER TABLE media_fit_cases ADD COLUMN order_size_snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE media_fit_cases ADD COLUMN measurements_confirmed INTEGER NOT NULL DEFAULT 0
  CHECK (measurements_confirmed IN (0, 1));
ALTER TABLE media_fit_measurements ADD COLUMN measurement_kind TEXT NOT NULL DEFAULT 'other'
  CHECK (measurement_kind IN ('flat-width', 'circumference', 'length', 'other'));
