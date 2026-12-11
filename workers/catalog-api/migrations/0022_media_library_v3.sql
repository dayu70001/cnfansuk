-- Additive: legacy case IDs, folders, original objects and relationship rows stay valid.
ALTER TABLE media_fit_cases ADD COLUMN media_edit_token TEXT NOT NULL DEFAULT '';
ALTER TABLE media_fit_cases ADD COLUMN media_archived_at TEXT;
ALTER TABLE media_fit_case_assets ADD COLUMN media_slot TEXT NOT NULL DEFAULT '';
