-- 12 December 2026 — Zora's two new duties (overhaul tasks 10 and 14; her words 11 Dec 2026 "we are doing this all
-- today", and 12 Dec "ok keep going do whatever else that can be done in parallell"). Additive only.
--
-- 1. duty_where_map (task 10): the where-things-live map (src/shared/boss/maps/where.json) checked against the Mac
--    every Sunday at 18:30 Central (scripts/ops/where-map.mjs, launchd com.seq.boss-where-map through duty-run.sh):
--    every path, runbook file, command and npm script it names must exist, and ~/README.md is rewritten as the
--    pointer to the map with the Mac's own counts. A place on the map that the Mac lacks is a named stop.
-- 2. duty_open_loops_owners (task 14): every open Open Loops row owned by a tool ("claude", "codex") or by a seat that
--    no longer works is given the seat whose job it is, read by a model against the seats' jobs, daily at 19:47
--    Central (scripts/ops/open-loops-owners.mjs, launchd com.seq.boss-open-loops-owners through duty-run.sh), through
--    the one Open Loops writer (PUT /api/boss/open-loops/:id). Never her rows.
-- 3. Zora owes both (her charter in 0410 already names the where-things-live map and the Open Loops owners as hers
--    once built). The other five owes items are unchanged, copied word for word from 0410.

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_where_map',
   'Where things live, checked against the Mac every Sunday (the where-things-live map and runbook)',
   'emp_knowledge', 'ops',
   18, 30, 'America/Chicago', 'weekly', 0,
   0, 'local_job', 'ops',
   'Zora: check every place and command on the where-things-live map against the Mac, and rewrite the README pointer',
   json_object(
     'local_job', 'where-map.mjs',
     'why_local', 'The paths, commands and README it checks are on her Mac.',
     'never', 'Changes nothing but ~/README.md; a place the Mac lacks is a named stop, never quietly dropped from the map.'
   ),
   'Every Sunday every path, runbook and command on the map is found on the Mac and the README points at the map; or a named stop lists each place that is missing.',
   0);
UPDATE standing_duties SET output_metric = 'places checked', output_floor = 1, output_runs = 1, output_reason = 'The map always names places to look for; zero checked means the check did not look.', output_since = unixepoch() * 1000 WHERE id = 'duty_where_map';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_open_loops_owners',
   'Every open loop given a named owner, daily (Open Loops owners)',
   'emp_knowledge', 'ops',
   19, 47, 'America/Chicago', 'daily', NULL,
   0, 'local_job', 'ops',
   'Zora: give every open loop still owned by a tool, or by a seat that no longer works, the seat whose job it is',
   json_object(
     'local_job', 'open-loops-owners.mjs',
     'why_local', 'The plan seats that may read private rows are on her Mac.',
     'never', 'Never changes her rows, never closes or edits anything but the owner, never guesses: a row no reader placed keeps its owner.'
   ),
   'Every day each open row names a working seat or her; or a named stop says what could not be read.',
   0);
UPDATE standing_duties SET output_metric = 'rows checked', output_floor = 1, output_runs = 1, output_reason = 'Open Loops always holds open rows; zero checked means the list was not read.', output_since = unixepoch() * 1000 WHERE id = 'duty_open_loops_owners';

UPDATE employees SET owes = '[{"duty": "duty_waiting_on", "what": "every waiting item owned", "per": "day", "count": 1}, {"duty": "duty_archive_audit", "what": "the Friday archive audit", "per": "week", "count": 1}, {"duty": "duty_scooter_sheet", "what": "Scooter''s LP tracker current", "per": "week", "count": 1}, {"duty": "duty_cohesion", "what": "brains and rules read against live code", "per": "week", "count": 1}, {"duty": "duty_succession_book", "what": "the succession book rebuilt", "per": "month", "count": 1}, {"duty": "duty_where_map", "what": "where things live checked against the Mac", "per": "week", "count": 1}, {"duty": "duty_open_loops_owners", "what": "every open loop has a named owner", "per": "day", "count": 1}]'
WHERE id = 'emp_knowledge';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0411_boss_zora_where_map_and_owners');
