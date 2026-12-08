-- Recycle, restore and permanent deletion update both D1 and R2.
ALTER TABLE media_assets ADD COLUMN recycle_lease_id TEXT;
ALTER TABLE media_assets ADD COLUMN recycle_lease_until INTEGER NOT NULL DEFAULT 0;
