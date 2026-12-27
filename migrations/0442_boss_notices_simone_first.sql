-- SIMONE FIRST (owner, 27 Dec 2026: "it should only reach me if simone cant fixi t"). A stopped or failed
-- job's notice is held until Simone records that she cannot clear it; `tried` is that record.
ALTER TABLE boss_task_notices ADD COLUMN tried TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0442_boss_notices_simone_first');
