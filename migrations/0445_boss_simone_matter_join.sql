-- One failure is one open item (2026-12-28). A repeat of an open stopped-job matter
-- joins it instead of standing beside it: joined_to holds the leader's matter_id,
-- NULL for a matter that stands on its own. Additive only.
ALTER TABLE simone_matters ADD COLUMN joined_to TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0445_boss_simone_matter_join');
