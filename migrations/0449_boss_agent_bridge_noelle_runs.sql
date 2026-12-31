-- Agent Bridge phase 2 (design 10): Noelle's bridge runs. Ids, a state and a stop code from a fixed list, never a
-- title, a message or a line a model wrote: her daily prompt and Simone's control read noelle_runs, not this table.
CREATE TABLE IF NOT EXISTS agent_bridge_runs (
  id         TEXT PRIMARY KEY,
  day        TEXT NOT NULL,
  state      TEXT NOT NULL CHECK (state IN ('running','done','stopped')),
  stop_code  TEXT,
  item_keys  TEXT NOT NULL,
  task_ids   TEXT NOT NULL,
  acted      TEXT NOT NULL DEFAULT '[]',
  claimed_at INTEGER NOT NULL,
  ended_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agent_bridge_runs_day ON agent_bridge_runs (day, state);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('agent_bridge_runs', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Noelle''s bridge runs: day, state, a fixed stop code and our own ids. No personal text.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0449_boss_agent_bridge_noelle_runs');
