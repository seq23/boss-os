-- 29 November 2026 — Simone's daily inbox clean-out (owner: "she should also clean out my inbox daily and divide
-- things into labels and keep the things she thinks i will read"; her yes to the label permission the same day).
--
-- One local_job duty, run by launchd com.seq.boss-inbox-tidy at 05:30 Central (05:55 a due-gated retry) through
-- duty-run.sh, so every run reaches this row. scripts/ops/inbox-tidy.mjs --auto archives only when
-- ~/.boss-os/inbox-tidy/LIVE exists; until then each run is a dry run that changes nothing. OUTPUT = threads archived.
INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_inbox_tidy',
   'Your inbox cleaned out every morning, the rest filed under Tidy labels',
   'emp_chief', 'ops',
   5, 30, 'America/Chicago', 'daily', NULL,
   unixepoch() * 1000 + 86400000, 'local_job', 'ops',
   'Inbox clean-out: keep what she reads, file the rest under Tidy/ labels',
   json_object(
     'local_job', 'inbox-tidy.mjs',
     'why_local', 'Her personal Gmail permissions live in the vault on her Mac.',
     'never', 'Never deletes, trashes, marks spam, marks read or sends: it removes INBOX and adds one Tidy/ label, and every day can be undone (npm run inbox-tidy -- --undo <date>).'
   ),
   'Each morning her inbox holds only threads she wrote in, starred, from the last 24 hours, or from senders she reads, writes to or has little history with; the rest is archived under one of seven Tidy/ labels (at most 300 a run, none when it would be over 60% of the inbox), with a ledger for undo.',
   0);

UPDATE standing_duties SET output_metric = NULL, output_floor = 0, output_runs = 2, output_reason = 'Archives nothing until the LIVE file exists, and nothing on a morning the inbox is already clean.', output_since = unixepoch() * 1000 WHERE id = 'duty_inbox_tidy';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0388_boss_simone_inbox_tidy');
