-- OPEN LOOPS: A ROW THAT KEEPS SLIPPING IS A REPAIR (her ask 11 Dec 2026, the Open Loops overhaul: "figuring out
-- wtf goes in as a row"). ADDITIVE ONLY: one counter, no row changed. PUT /api/boss/open-loops/:id adds 1 each time
-- an edit moves next_date or due_date later (src/shared/boss/openLoops/openLoops.mjs `pushedLater`); at 2 the row is
-- shown as a repair item (`repairReasons`). Existing rows start at 0: their past moves were never recorded.
ALTER TABLE owner_open_loops ADD COLUMN date_pushes INTEGER NOT NULL DEFAULT 0;
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0407_boss_open_loops_date_pushes');
