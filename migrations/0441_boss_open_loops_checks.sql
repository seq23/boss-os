-- OPEN LOOPS: CHECKS HAVE THEIR OWN GROUP (her ask 25 Dec 2026: "i think u should overhaul the open loops
-- groups --b/c checks for next day prob need their own section"). ADDITIVE ONLY: two columns, no row changed.
-- is_check: the row only waits to be proven and names no PR (`loop add --check`, `loop move <id> --check`).
-- check_result: what the last live check said about a row it sent back ('failed' or 'unknown'), written by
-- ~/bin/open-loops-proof.mjs. NULL on every existing row: src/shared/boss/openLoops/openLoops.mjs `checkResult`
-- still reads the dated stamp at the start of an older row's next step.
ALTER TABLE owner_open_loops ADD COLUMN is_check INTEGER NOT NULL DEFAULT 0;
ALTER TABLE owner_open_loops ADD COLUMN check_result TEXT;
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0441_boss_open_loops_checks');
