-- One row for each stopped job Simone is working. It stays open until it ends, so nothing leaves her list because it
-- grew old, and each end is named: cleared, told_owner or cannot_clear.
CREATE TABLE IF NOT EXISTS simone_matters (
  matter_id TEXT PRIMARY KEY,
  opened_at INTEGER NOT NULL,
  ended_at INTEGER,
  ended TEXT CHECK (ended IS NULL OR ended IN ('cleared', 'told_owner', 'cannot_clear')),
  why TEXT
);
CREATE INDEX IF NOT EXISTS idx_simone_matters_open ON simone_matters (ended_at, opened_at);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('simone_matters', 'queue', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Which stopped jobs Simone is working and how each ended. Ids, times and codes only; never sent to a model.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0443_boss_simone_matters');
