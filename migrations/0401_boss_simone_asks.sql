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

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0401_boss_simone_asks');
