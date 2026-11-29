-- DECIDED FOR YOU (owner, 28 Nov 2026: "I have an central place to look for all decisions you made for
-- me (that are consequential in any way)"; her yes "yes and yes"). ADDITIVE ONLY: one new table.
-- (Table `decision`: `decisions` is the older investor-wealth table, 0158.) Read by ☰ More → Decided for
-- you (src/client/boss/pages/DecidedForYou.tsx), written through src/worker/boss/routes/decisions.ts
-- (the `npm run decided` command, Simone's tools, Noelle's published notices), counted in Simone's
-- morning email (section "decided"). Rules: src/shared/boss/decisions/decisions.mjs.
-- A row is never deleted: her answer only sets status, her_answer and answered_at.
CREATE TABLE IF NOT EXISTS decision (
  id            TEXT PRIMARY KEY,                  -- dcn_…
  at            INTEGER NOT NULL,                  -- when it was decided (ms)
  by            TEXT NOT NULL,                     -- who decided: coordinator, builder, Simone, Noelle, …
  business      TEXT NOT NULL,                     -- a brain slug, or "all"
  what          TEXT NOT NULL,                     -- what was decided, one plain sentence
  why           TEXT NOT NULL,
  alternatives  TEXT,                              -- what else was possible
  undo          TEXT NOT NULL,                     -- how to undo it
  kind          TEXT NOT NULL CHECK (kind IN ('money','public','data','account','business-rule','hard-to-undo','her-taste')),
  link          TEXT,                              -- https:// to the PR, page or post
  source        TEXT NOT NULL CHECK (source IN ('pr','cli','agent')),
  source_ref    TEXT NOT NULL,                     -- pr url+sha or the caller's id: a retry never doubles a row
  status        TEXT NOT NULL DEFAULT 'standing' CHECK (status IN ('standing','changed','undone')),
  her_answer    TEXT,                              -- "keep", "change: <her words>" or "undo"
  answered_at   INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_decision_source_ref ON decision (source_ref);
CREATE INDEX IF NOT EXISTS idx_decision_at ON decision (at DESC);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('decision', 'duties', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Consequential decisions the team made for the owner: what, why, how to undo, and her answer. Read by her Decided for you screen and the morning email count; never sent to a model. West Peek fund decisions are refused here (they stay in West Peek OS).')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0386_boss_decided_for_you');
