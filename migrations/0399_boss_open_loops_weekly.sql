-- OPEN LOOPS, WEEKLY (owner, 5 Dec 2026: "start over from ground up ----weekly rows … suggest date of doing it
-- during the week not a hard deadline unless needed by nature; across the top open / parked / not yet proven /
-- needs decision"). ADDITIVE ONLY: two nullable columns, no row changed.
--   due_date  a hard deadline (YYYY-MM-DD, Central), set only when the item truly has one; next_date stays the
--             soft suggested day inside its week.
--   link      one optional http(s) link for the item.
-- The fourth state, "needs decision", is the new section value `decide`: owner_open_loops.section has no CHECK
-- constraint (0331), so it needs no schema change. Every row's state is derived, never stored twice
-- (src/shared/boss/openLoops/openLoops.mjs stateOf): an open row with no suggested day reads "needs decision".
ALTER TABLE owner_open_loops ADD COLUMN due_date TEXT;
ALTER TABLE owner_open_loops ADD COLUMN link TEXT;
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0399_boss_open_loops_weekly');
