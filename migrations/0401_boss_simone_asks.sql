-- 8 December 2026 — Simone Phase 5 follow-through ledger: unified open asks + dated one-off reminders.
-- Additive only: one new table and two indexes; no existing table is changed.
CREATE TABLE IF NOT EXISTS simone_asks (
  id             TEXT PRIMARY KEY,
  subject        TEXT NOT NULL,
  summary        TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  proof          TEXT,
  next_chase_at  INTEGER,
  remind_at      INTEGER,
  kind           TEXT NOT NULL DEFAULT 'ask' CHECK (kind IN ('ask', 'reminder')),
  last_chased_at INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_simone_asks_open_chase ON simone_asks (status, kind, next_chase_at);
CREATE INDEX IF NOT EXISTS idx_simone_asks_open_remind ON simone_asks (status, kind, remind_at);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('simone_asks', 'duties', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Simone follow-through ledger of open asks and dated one-off reminders for the owner. Read by Simone tools and the daily chaser; stays in Boss OS D1 and never goes to third-party training routes.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0401_boss_simone_asks');
