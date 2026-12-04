-- 4 December 2026 — the business kit's daily loop (her yes "i like all of this"; overhaul plan gap 2).
--
-- One local_job duty for every business on the kit roster (src/shared/boss/businesses/roster.mjs), run by
-- launchd com.seq.boss-business-loops at 05:20 Central (05:45 a due-gated retry) through duty-run.sh.
-- scripts/ops/business-loops.mjs reads each business's own signals (grid sites up, leads counts, scorecard
-- numbers), read-only, and writes the morning sections `businesses` (what moved) and `business_status`.
-- Owned by Simone until each business's owner is seated. OUTPUT = readings taken.
INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_business_loops',
   'Every business on the kit roster read each morning: sites up, leads, scorecard numbers',
   'emp_chief', 'ops',
   5, 20, 'America/Chicago', 'daily', NULL,
   unixepoch() * 1000 + 86400000, 'local_job', 'ops',
   'Business loops: read each business''s own signals and report what moved',
   json_object(
     'local_job', 'business-loops.mjs',
     'why_local', 'The Scorecard readers (gh, Cloudflare, Search Console keys) run from the vault on her Mac.',
     'never', 'Reads only: never sends, posts, buys or writes to a business system; WKYS client data is never read.'
   ),
   'Each morning every business on the roster has one status line (every source read, or "not read" with why) and anything that moved since yesterday is one line in the morning email.',
   0);

UPDATE standing_duties SET output_metric = 'readings', output_floor = 1, output_runs = 1, output_reason = 'Every business has at least one grid site or scorecard row to read; zero readings means nothing was read.', output_since = unixepoch() * 1000 WHERE id = 'duty_business_loops';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0389_boss_business_loops');
