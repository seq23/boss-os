-- Open Loops row types and the Friday pick (her yes 31 Dec 2026). Additive only.
-- row_type: 'decide' | 'project' | 'check'; NULL is a row nobody has sorted yet, which shows as it did before.
-- friday_pick: the Friday (YYYY-MM-DD) she picked this project as that week's one big thing.
ALTER TABLE owner_open_loops ADD COLUMN row_type TEXT;
ALTER TABLE owner_open_loops ADD COLUMN friday_pick TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0457_boss_open_loops_types');
