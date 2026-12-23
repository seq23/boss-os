-- 0433 (23 Dec 2026): every run says what it owed, not only that it ran. Additive; NULL = not read, never 0.
-- Read by Simone's daily check (agents/supervision.ts, rule in shared/boss/supervision/owed.mjs).
ALTER TABLE duty_runs ADD COLUMN owed_count INTEGER;
ALTER TABLE duty_runs ADD COLUMN wait_until INTEGER;
ALTER TABLE duty_runs ADD COLUMN wait_for TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0433_boss_work_owed');
