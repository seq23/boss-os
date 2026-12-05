-- 5 December 2026 — Noelle runs Sundays only (her ruling 5 Dec 2026: no daily run; one weekly expert run per business).
-- duty_growth_director (the 22:05 watch) no longer expects a Noelle run row every day: six nights in seven record none
-- by design, so its output floor is 0, matching the Schedule row growth-director-watch. A Sunday with no run is still
-- NAMED STOP [NOELLE_DID_NOT_RUN] from the watch itself (src/shared/boss/growth/noelle.mjs, while the map has her live). Noelle stays OFF: this
-- changes only what the output-floor check expects of the duty. No business record changes.

UPDATE standing_duties SET output_metric = NULL, output_floor = 0, output_runs = 0, output_reason = 'Her run is Sundays only, so six nights in seven record no run by design; a Sunday with no run is NAMED STOP [NOELLE_DID_NOT_RUN], never a quiet green.', output_since = unixepoch() * 1000 - 60000 WHERE id = 'duty_growth_director';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0396_boss_noelle_sunday_floor');
