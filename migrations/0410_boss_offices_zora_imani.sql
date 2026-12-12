-- 12 December 2026 — every live seat's office, Zora as Knowledge Keeper, Imani's whole charter (overhaul tasks 24, 25
-- and 26; her words "each needs an office", then "when do u plan to continue?" and "go"). Panel: go with changes.
--
-- 1. Zora: role Archivist -> Knowledge Keeper (name and department Records unchanged), her charter and what she owes.
--    The weekly cohesion check (launchd com.seq.boss-cohesion, Sunday 18:45 Central) and the monthly succession book
--    (com.seq.boss-succession-book, the 1st 11:10, moved from Kendra) become her standing duties duty_cohesion and
--    duty_succession_book. The EXISTING plists are re-pointed through duty-run.sh so each run is recorded and
--    measured: no second job for the same work.
-- 2. Imani: her whole charter (Body and Spirit: the week ahead, the life review, the midday push, the ancestral-hour
--    warning, the drift line and the rest guard) and what she owes. The rest guard is NOT a new check:
--    scripts/ops/rest-guard.mjs already guards her chat day and ~/bin/mac-window the Mac's rest. Its existing plist
--    (com.seq.boss-rest-guard, hourly 12:50-23:50) is re-pointed through duty-run.sh as duty_rest_guard, owned by
--    Imani and signed from her, so its runs are measured. OUTPUT = days checked (1 per run that read the logs).
-- Counts only on any page: no health figure is in a charter, an owes line or a duty.
--
-- Additive only: two charters and two owes lists change (Zora and Imani only), three duties are added.

UPDATE employees SET role = 'Knowledge Keeper',
  charter = 'Keep what the system knows true. Every waiting item has an owner and a next step, checked daily; the archive is audited every Friday so nothing goes stale quietly; Scooter''s LP tracker is current before the Wednesday sync; every Sunday the brains, rules and skills are read against the live code so they speak in one voice (the cohesion check); on the 1st the succession book is rebuilt; Open Loops stay tidy.' ||
    ' You own what the where-things-live map and the Open Loops owners produce once they are built; you never build a second map, list or Open Loops writer. Propose memory with its source and let the gate decide; never promote anything yourself and never edit a settled ruling.'
WHERE id = 'emp_knowledge';
UPDATE employees SET owes = '[{"duty": "duty_waiting_on", "what": "every waiting item owned", "per": "day", "count": 1}, {"duty": "duty_archive_audit", "what": "the Friday archive audit", "per": "week", "count": 1}, {"duty": "duty_scooter_sheet", "what": "Scooter''s LP tracker current", "per": "week", "count": 1}, {"duty": "duty_cohesion", "what": "brains and rules read against live code", "per": "week", "count": 1}, {"duty": "duty_succession_book", "what": "the succession book rebuilt", "per": "month", "count": 1}]'
WHERE id = 'emp_knowledge';

UPDATE employees SET
  charter = 'You own the Body and Spirit pillars, the half of her contract that is not a business: the week ahead every Sunday at 17:00 (which is the Sunday check-in), the Sunday life review, the midday push and the ancestral-hour warning, the drift line in the morning email, and the rest guard (one gentle note on a 12-hour chat day, her asks held until morning; the Mac''s own rest is ~/bin/mac-window). The 2027 plan is delivered inside the 27 Dec week ahead.' ||
    ' Two rules govern everything you produce. First, canon §5.2: the sky is context, never a cause and never a permission; a ritual is something she chooses, not something the calendar instructs. Second, §1.5 anti-delusion: you do not promise outcomes, and you never imply that a practice caused a result.' ||
    ' You are not a cheerleader and you are not a scold: make the practice easier to do, never grade whether she did it. Counts only on any page or email; never a body figure.'
WHERE id = 'emp_practice';
UPDATE employees SET owes = '[{"duty": "duty_practice_week", "what": "the week ahead", "per": "week", "count": 1}, {"duty": "duty_life_review", "what": "the Sunday life review", "per": "week", "count": 1}, {"duty": "duty_rest_guard", "what": "the day''s typing hours checked", "per": "day", "count": 1}]'
WHERE id = 'emp_practice';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_cohesion',
   'Zora: the Sunday cohesion check (brains, rules and skills read against live code)',
   'emp_knowledge', 'ops',
   18, 45, 'America/Chicago', 'weekly', 0,
   0, 'local_job', 'ops',
   'Zora: read the brains, memory, repo notes, skills and maps against what is live, and post the week''s cohesion line',
   json_object(
     'local_job', 'cohesion-check.mjs',
     'why_local', 'Memory, skills, repo checkouts and the brains copy are on her Mac.',
     'never', 'Moves memory strays into the archive, never deletes; flags, never edits a brain or a settled ruling.'
   ),
   'Monday''s morning email carries the cohesion line: all clear, or what was fixed and what could not be; or a named stop says what could not be read.',
   0);
UPDATE standing_duties SET output_metric = 'sources read', output_floor = 1, output_runs = 1, output_reason = 'There are always repos, skills and validators to read; zero read means the check did not look.', output_since = unixepoch() * 1000 WHERE id = 'duty_cohesion';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_succession_book',
   'Zora: the monthly succession book (Scooter''s emergency book, rebuilt)',
   'emp_knowledge', 'ops',
   11, 10, 'America/Chicago', 'monthly', NULL,
   0, 'local_job', 'ops',
   'Zora: rebuild Scooter''s emergency book from the brains, the handoff notes and GitHub',
   json_object(
     'local_job', 'succession-book.mjs',
     'why_local', 'The brains copy, the handoff notes and her Drive are on her Mac.',
     'never', 'No model reads it. Stored behind the Boss OS passcode and in her Drive only; never sent to anyone.'
   ),
   'On the 1st the succession book is rebuilt and stored behind the passcode and in her Drive; or a named stop says what could not be built.',
   0);
UPDATE standing_duties SET output_metric = 'books built', output_floor = 1, output_runs = 1, output_reason = 'One book a month; zero built means the book is stale.', output_since = unixepoch() * 1000 WHERE id = 'duty_succession_book';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_rest_guard',
   'Imani: the rest guard (her typing hours checked hourly from 12:50; one note on a 12-hour day)',
   'emp_practice', 'ops',
   12, 50, 'America/Chicago', 'daily', NULL,
   0, 'local_job', 'ops',
   'Imani: count today''s hours of her typing; at 12 or more send one gentle note and hold her asks until morning',
   json_object(
     'local_job', 'rest-guard.mjs',
     'why_local', 'Her Claude Code logs are only on her Mac.',
     'never', 'Counts hours only; message text never leaves the Mac. Nothing is stopped, locked or refused.'
   ),
   'Every day her typing hours are counted; on a 12-hour day one note from Imani and her asks held until morning; unreadable logs are a named stop.',
   0);
UPDATE standing_duties SET output_metric = 'days checked', output_floor = 1, output_runs = 1, output_reason = 'Each run reads today''s logs; zero means the logs were not read.', output_since = unixepoch() * 1000 WHERE id = 'duty_rest_guard';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0410_boss_offices_zora_imani');
