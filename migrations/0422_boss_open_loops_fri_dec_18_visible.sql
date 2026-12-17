-- THE TWO FRIDAY 18 DEC ROWS SHOW IN HER DEFAULT VIEW (follow-up to 0421). Open Loops' default view shows only her
-- own rows and long builds (openLoops.mjs inHerView, owner 4 Dec 2026); 0421 left long_build at 0, so both rows sat
-- behind "Agent work". Marks just those two rows as long builds; owner stays claude. Changes no other row.
UPDATE owner_open_loops SET long_build = 1, updated_at = CAST(unixepoch() AS INTEGER) * 1000
 WHERE id IN ('olp_asks2remember1218', 'olp_wreninbox00001218') AND long_build = 0;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0422_boss_open_loops_fri_dec_18_visible');
