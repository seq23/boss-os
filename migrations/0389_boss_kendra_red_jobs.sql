-- 4 December 2026 — Kendra's red Mac jobs (the 30-day plan, gap 4; her words: "Kendra gets a daily red-jobs list
-- she fixes"; her yes "i like all of this").
--
-- One local_job duty, run by launchd com.seq.boss-red-jobs at 06:25 Central through duty-run.sh, so every run
-- reaches this row. scripts/ops/red-jobs.mjs reads `launchctl list` and writes the morning email's red_jobs
-- section: every com.seq job whose last run exited nonzero, with the named stop its log ended on. It changes no
-- job. OUTPUT = red jobs listed (broken + stopped by name); zero is the good result.
INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_red_jobs',
   'Every Mac job that stopped, with its reason, in the morning email',
   'emp_continuity', 'ops',
   6, 25, 'America/Chicago', 'daily', NULL,
   unixepoch() * 1000 + 86400000, 'local_job', 'ops',
   'Red Mac jobs: list every com.seq job whose last run exited nonzero',
   json_object(
     'local_job', 'red-jobs.mjs',
     'why_local', 'launchctl and the job logs exist only on her Mac.',
     'never', 'Reads only: never restarts, unloads or edits a job, and never prints a secret or an address from a log.'
   ),
   'Each morning the email lists every Mac job whose last run exited nonzero, broken ones first, each with the named stop or last line its log ended on; idle pollers are counted in one line.',
   0);

UPDATE standing_duties SET output_metric = NULL, output_floor = 0, output_runs = 2, output_reason = 'A check: a morning with no stopped job lists none, and that is the good result.', output_since = unixepoch() * 1000 WHERE id = 'duty_red_jobs';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0389_boss_kendra_red_jobs');
