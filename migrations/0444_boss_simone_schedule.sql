-- Simone's own follow-ups (schedule_work): a later turn she books for herself, bounded on the server
-- (src/worker/boss/agents/simoneSchedule.ts). Rows are retired or paused, never deleted.
CREATE TABLE IF NOT EXISTS simone_schedule (
  job_key TEXT PRIMARY KEY,
  words TEXT NOT NULL,
  reason TEXT NOT NULL,
  every TEXT NOT NULL CHECK (every IN ('once', 'day', 'week', 'month')),
  at TEXT NOT NULL,
  weekday INTEGER,
  day INTEGER,
  next_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'RETIRED')),
  status_why TEXT NOT NULL DEFAULT '',
  paused_by TEXT CHECK (paused_by IN ('owner', 'simone')),
  booked_by TEXT NOT NULL,
  booked_at INTEGER NOT NULL,
  last_filed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_simone_schedule_due ON simone_schedule (status, next_at);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('simone_schedule', 'queue', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Follow-ups Simone booked for herself: a short note of what to look at again and when. Read by her own runs, like a message on her work list; never sent to third-party training routes.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0444_boss_simone_schedule');
