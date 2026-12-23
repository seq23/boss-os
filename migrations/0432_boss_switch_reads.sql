-- On and off (her words, 23 Dec 2026: "shouldnt there be all jobs in one place?"). What was last READ from the
-- places the jobs run (GitHub, Buffer, the pin feeds, her Mac, Cloudflare): one row per thing read, overwritten
-- by the next read. A cache of what is true somewhere else, never a setting: nothing here turns a job on or off,
-- and a row older than two hours is shown as "Not checked".
CREATE TABLE IF NOT EXISTS switch_reads (
  key     TEXT PRIMARY KEY,
  value   TEXT NOT NULL,
  read_at INTEGER NOT NULL
);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('switch_reads', 'operations', 'LOCAL_ONLY', 'LOCAL_ONLY',
   'The last read of which jobs, queues and feeds are on. A cache that the next hourly read rebuilds; never sent to a model.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0432_boss_switch_reads');
