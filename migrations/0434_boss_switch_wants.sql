-- On and off, step 2 (her words, 23 Dec 2026: "i feel like the other session wp xmas blitz 1 can just do 1-4 and u do the rest").
-- Who has asked for a job to be held off, and what it was before: one row per thing switched (key = `duty:<id>`
-- or `launchd:<label>`) per asker (holder = `owner`, `stop:noelle` or `stop:everything`). Several askers can hold
-- one job off; it comes back only when the last one lets go, and only if it was on when the first one asked
-- (was_on 1). was_on NULL means that was not seen, so nothing is ever switched back on for it. Rows are removed
-- once the read-back shows the job back where it was. Additive: nothing here is read by the old pages.
CREATE TABLE IF NOT EXISTS switch_wants (
  key       TEXT NOT NULL,
  holder    TEXT NOT NULL,
  at        INTEGER NOT NULL,
  was_on    INTEGER,
  lifted_at INTEGER,
  PRIMARY KEY (key, holder)
);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('switch_wants', 'operations', 'LOCAL_ONLY', 'LOCAL_ONLY',
   'Who asked for a job to be held off and whether it was on before. Job names and times only; never sent to a model.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0434_boss_switch_wants');
