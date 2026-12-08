-- 8 December 2026 — Noelle's weekly plan items: visible on Boss OS Growth -> "This week's plan",
-- with owner stop/resume and inline comment/redirect controls, and 8-week (56-day) auto-prune.
-- Additive only: one new table and one index; no existing table is changed.
CREATE TABLE IF NOT EXISTS noelle_plan_items (
  id           TEXT PRIMARY KEY,
  week         TEXT NOT NULL,
  business     TEXT NOT NULL,
  label        TEXT NOT NULL,
  is_focus     INTEGER NOT NULL DEFAULT 0,
  kind         TEXT NOT NULL CHECK (kind IN ('order','test','strategy')),
  channel      TEXT,
  engine       TEXT,
  what         TEXT NOT NULL,
  count        INTEGER NOT NULL DEFAULT 1,
  scheduled_day TEXT,
  meta         TEXT NOT NULL DEFAULT '{}',
  status       TEXT NOT NULL CHECK (status IN ('planned','running','done','stopped','refused')) DEFAULT 'planned',
  status_why   TEXT,
  owner_note   TEXT,
  owner_at     INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_noelle_plan_week ON noelle_plan_items(week DESC, business);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('noelle_plan_items', 'growth', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Noelle weekly growth plan items, owner stop/resume controls, and redirect notes. Stored in Boss OS D1, auto-pruned after 8 weeks, and never sent to third-party training routes.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0402_boss_noelle_plan_items');
