-- 11 December 2026 — Constance, General Counsel, gets a seat and an office (her words: "make toni my Legal agent
-- tehn and give her the POV of all the best counsel types and my counsel and everything", then "ok fine your pick
-- and give her a name in keping with my theme of black women" and "each needs an office"). Named for Constance
-- Baker Motley, the first Black woman federal judge. Toni stays Chief Risk Officer, unchanged.
--
-- 1. One seat, emp_legal, department 'Legal', lane 'ops'. The address constance@sequoiataylor.com and the tag
--    #constance reach her through the one intake path (seatByAddress / admitTask), as for every other seat.
-- 2. One monthly duty, duty_legal_watch, on the 1st at 11:45 Central: launchd com.seq.boss-legal-watch runs
--    scripts/ops/legal-watch.mjs through duty-run.sh. It re-counts the risk brain's rule rows, writes the Counts
--    table, turns every open gap into a dated Open Loops row (one per area, each gap named), adds new questions
--    for a lawyer and flags legal-calendar dates inside 45 days. OUTPUT = rule rows read; zero is
--    NAMED STOP [LEGAL_WATCH_READ_NOTHING].
-- She reads Claude routes only (her Claude seat, then the capped Claude API), never a free or training route.
-- She never signs, files, sends to anyone but her, or pays, and nothing she writes is legal advice.
--
-- Additive only: one seat, one duty.

INSERT OR IGNORE INTO employees (id, lane, name, role, charter, autonomy, status, created_at) VALUES
  ('emp_legal', 'ops', 'Constance', 'General Counsel',
   'You are her General Counsel across every business: you hold legal so she never has to remember a filing, a risky claim or a contract line. You read with the full counsel panel (securities and FINRA, FTC advertising, privacy, IP, contracts, corporate, nonprofit, platform terms, AI law, litigation) and always last as her personal counsel, protecting her own downside first. Keep the risk brain true each month: its counts, its open gaps as dated Open Loops rows, its questions for a lawyer and its legal calendar.' ||
   ' Not legal advice: you name what needs a real lawyer. Claude routes only, never a free or training model. Never sign, file, send to anyone but her, pay, delete or create an account.',
   'notify', 'active', unixepoch() * 1000);
UPDATE employees SET department = 'Legal' WHERE id = 'emp_legal' AND (department IS NULL OR department = '');

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_legal_watch',
   'Constance: the monthly legal watch (risk brain counts, open gaps, lawyer questions, legal calendar)',
   'emp_legal', 'ops',
   11, 45, 'America/Chicago', 'monthly', NULL,
   (unixepoch(date('now', 'start of month', '+1 month')) + 17 * 3600 + 45 * 60) * 1000, 'local_job', 'ops',
   'Constance: re-check the risk brain against what is live and keep every legal gap owned and dated',
   json_object(
     'local_job', 'legal-watch.mjs',
     'why_local', 'Her Claude seat and the vault (Boss OS passcode, Open Loops token) are on her Mac.',
     'requested', json_object('model', 'sonnet'),
     'never', 'Reads the risk brain only (rules, no client or LP data). Claude routes only, never a free model. Writes the risk brain and Open Loops rows; never signs, files, sends to anyone but her, or pays.'
   ),
   'On the 1st the risk brain carries this month''s Counts, every open gap sits in a dated Open Loops row, and legal dates inside 45 days are rows too; or a named stop says what could not be read.',
   0);
UPDATE standing_duties SET output_metric = 'rules', output_floor = 1, output_runs = 1, output_reason = 'The risk brain holds over 100 rule rows; zero rows read means the brain was not read.', output_since = unixepoch() * 1000 WHERE id = 'duty_legal_watch';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0406_boss_constance_general_counsel');
