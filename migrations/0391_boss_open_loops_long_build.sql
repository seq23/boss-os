-- OPEN LOOPS: HER VIEW (owner, 4 Dec 2026, the 30-day plan: "i like all of this"; her rule "onluy incl me when
-- i absolutey have to click a button"). ADDITIVE ONLY: one column with a default, no row changed.
-- `long_build` = 1 marks a row that takes long whoever owns it (a store build, a release, a device check): her
-- default Open Loops view shows her own rows (owner sequoia) plus these, and the rest sits behind "Agent work".
-- Set on the row through POST/PUT /api/boss/open-loops, never guessed from its words (openLoops.mjs herView).
ALTER TABLE owner_open_loops ADD COLUMN long_build INTEGER NOT NULL DEFAULT 0;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0391_boss_open_loops_long_build');
