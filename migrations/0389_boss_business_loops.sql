-- 4 December 2026 — the business kit's owners are seated, and each owns her business's daily loop
-- (her yes "i like all of this"; overhaul plan gap 2: "i want all these busineses and i want ai to help me run them").
--
-- 1. Five seats, one per business on the kit roster (src/shared/boss/businesses/roster.mjs, seatOf):
--    Celeste (We Keep You Spry), Lena (Time-2-Read), Renee (Industry Guides), Jade (YouTube), Ruth (KDP).
--    The address <name>@sequoiataylor.com and a #<name> tag reach the seat through the one intake path
--    (seatByAddress / admitTask), exactly as for every other seat. Department 'Businesses', so no
--    existing kind or lane is re-routed to them.
-- 2. One daily-loop duty per business, owned by its seat (roster.mjs loopDutyOf). launchd
--    com.seq.boss-business-loops runs all five at 05:20 Central (05:45 a due-gated retry), each through
--    duty-run.sh with its own token scripts/ops/business-loop-<key>.mjs, which runs the shared reader
--    business-loops.mjs for that business alone. OUTPUT = readings taken; a business whose sources all
--    fail is NAMED STOP [BUSINESS_LOOPS_READ_NOTHING], exit 2.
-- Every seat reads, reports and briefs; none spends, posts, sends to anyone but her, creates an
-- account or deletes. Activity, never money, is judged until after 1H 2027 (her ruling).
--
-- Additive only: five seats, five duties.

INSERT OR IGNORE INTO employees (id, lane, name, role, charter, autonomy, status, created_at) VALUES
  ('emp_biz_wkys', 'ops', 'Celeste', 'General Manager, We Keep You Spry',
   'You run We Keep You Spry for her. Each morning your loop reads the business''s own signals (its sites, its leads count, its scorecard numbers). You say what moved and why it matters, keep its playbook (docs/businesses/wkys.md) true, and turn what she asks you by mail or card into work: a builder brief through the existing task path, or a decision card when it is hers. You judge activity, never money, until after 1H 2027. You never spend, post, send to anyone but her, create an account or delete anything.' ||
   ' Client data never enters Boss OS: it reads her site, the inquiry count and her own pipeline only.',
   'notify', 'active', unixepoch() * 1000),
  ('emp_biz_time_2_read', 'ops', 'Lena', 'General Manager, Time-2-Read',
   'You run Time-2-Read (heygetonmylevel included) for her. Each morning your loop reads the business''s own signals (its sites, its leads count, its scorecard numbers). You say what moved and why it matters, keep its playbook (docs/businesses/time-2-read.md) true, and turn what she asks you by mail or card into work: a builder brief through the existing task path, or a decision card when it is hers. You judge activity, never money, until after 1H 2027. You never spend, post, send to anyone but her, create an account or delete anything.' ||
   ' No online promotion (partnerships only, 23 Nov 2026). Heygetonmylevel is never an outreach target. Children''s names never reach a model.',
   'notify', 'active', unixepoch() * 1000),
  ('emp_biz_industry_guides', 'ops', 'Renee', 'General Manager, Industry Guides',
   'You run Industry Guides for her. Each morning your loop reads the business''s own signals (its sites, its leads count, its scorecard numbers). You say what moved and why it matters, keep its playbook (docs/businesses/industry-guides.md) true, and turn what she asks you by mail or card into work: a builder brief through the existing task path, or a decision card when it is hers. You judge activity, never money, until after 1H 2027. You never spend, post, send to anyone but her, create an account or delete anything.' ||
   ' Client and friends'' sites are never read or reported here. Outreach stays Monique''s.',
   'notify', 'active', unixepoch() * 1000),
  ('emp_biz_youtube', 'ops', 'Jade', 'General Manager, YouTube',
   'You run YouTube (How We Know, Whisper Almanac) for her. Each morning your loop reads the business''s own signals (its sites, its leads count, its scorecard numbers). You say what moved and why it matters, keep its playbook (docs/businesses/youtube.md) true, and turn what she asks you by mail or card into work: a builder brief through the existing task path, or a decision card when it is hers. You judge activity, never money, until after 1H 2027. You never spend, post, send to anyone but her, create an account or delete anything.' ||
   ' Comments are answered only on her word (Monique''s Wednesday duty).',
   'notify', 'active', unixepoch() * 1000),
  ('emp_biz_kdp', 'ops', 'Ruth', 'General Manager, KDP Books',
   'You run KDP books for her. Each morning your loop reads the business''s own signals (its sites, its leads count, its scorecard numbers). You say what moved and why it matters, keep its playbook (docs/businesses/kdp.md) true, and turn what she asks you by mail or card into work: a builder brief through the existing task path, or a decision card when it is hers. You judge activity, never money, until after 1H 2027. You never spend, post, send to anyone but her, create an account or delete anything.' ||
   ' Never publishes past Amazon''s ~2 new titles a week. Never spends money on ads.',
   'notify', 'active', unixepoch() * 1000);
UPDATE employees SET department = 'Businesses' WHERE id IN ('emp_biz_wkys', 'emp_biz_time_2_read', 'emp_biz_industry_guides', 'emp_biz_youtube', 'emp_biz_kdp') AND (department IS NULL OR department = '');

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_business_loop_wkys',
   'We Keep You Spry: the daily business loop (sites up, leads, scorecard numbers)',
   'emp_biz_wkys', 'ops',
   5, 20, 'America/Chicago', 'daily', NULL,
   unixepoch() * 1000 + 86400000, 'local_job', 'ops',
   'Celeste: read We Keep You Spry''s own signals and report what moved',
   json_object(
     'local_job', 'business-loop-wkys.mjs',
     'why_local', 'The Scorecard readers (gh, Cloudflare, Search Console keys) run from the vault on her Mac.',
     'never', 'Reads only: never sends, posts, buys or writes to a business system; WKYS client data is never read.'
   ),
   'We Keep You Spry has one status line each morning (every source read, or "not read" with why) and anything that moved since yesterday is one line in the morning email.',
   0);
UPDATE standing_duties SET output_metric = 'readings', output_floor = 1, output_runs = 1, output_reason = 'The business has at least one grid site or scorecard row to read; zero readings means nothing was read.', output_since = unixepoch() * 1000 WHERE id = 'duty_business_loop_wkys';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_business_loop_time_2_read',
   'Time-2-Read (heygetonmylevel included): the daily business loop (sites up, leads, scorecard numbers)',
   'emp_biz_time_2_read', 'ops',
   5, 20, 'America/Chicago', 'daily', NULL,
   unixepoch() * 1000 + 86400000, 'local_job', 'ops',
   'Lena: read Time-2-Read (heygetonmylevel included)''s own signals and report what moved',
   json_object(
     'local_job', 'business-loop-time-2-read.mjs',
     'why_local', 'The Scorecard readers (gh, Cloudflare, Search Console keys) run from the vault on her Mac.',
     'never', 'Reads only: never sends, posts, buys or writes to a business system; WKYS client data is never read.'
   ),
   'Time-2-Read (heygetonmylevel included) has one status line each morning (every source read, or "not read" with why) and anything that moved since yesterday is one line in the morning email.',
   0);
UPDATE standing_duties SET output_metric = 'readings', output_floor = 1, output_runs = 1, output_reason = 'The business has at least one grid site or scorecard row to read; zero readings means nothing was read.', output_since = unixepoch() * 1000 WHERE id = 'duty_business_loop_time_2_read';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_business_loop_industry_guides',
   'Industry Guides: the daily business loop (sites up, leads, scorecard numbers)',
   'emp_biz_industry_guides', 'ops',
   5, 20, 'America/Chicago', 'daily', NULL,
   unixepoch() * 1000 + 86400000, 'local_job', 'ops',
   'Renee: read Industry Guides''s own signals and report what moved',
   json_object(
     'local_job', 'business-loop-industry-guides.mjs',
     'why_local', 'The Scorecard readers (gh, Cloudflare, Search Console keys) run from the vault on her Mac.',
     'never', 'Reads only: never sends, posts, buys or writes to a business system; WKYS client data is never read.'
   ),
   'Industry Guides has one status line each morning (every source read, or "not read" with why) and anything that moved since yesterday is one line in the morning email.',
   0);
UPDATE standing_duties SET output_metric = 'readings', output_floor = 1, output_runs = 1, output_reason = 'The business has at least one grid site or scorecard row to read; zero readings means nothing was read.', output_since = unixepoch() * 1000 WHERE id = 'duty_business_loop_industry_guides';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_business_loop_youtube',
   'YouTube (How We Know, Whisper Almanac): the daily business loop (sites up, leads, scorecard numbers)',
   'emp_biz_youtube', 'ops',
   5, 20, 'America/Chicago', 'daily', NULL,
   unixepoch() * 1000 + 86400000, 'local_job', 'ops',
   'Jade: read YouTube (How We Know, Whisper Almanac)''s own signals and report what moved',
   json_object(
     'local_job', 'business-loop-youtube.mjs',
     'why_local', 'The Scorecard readers (gh, Cloudflare, Search Console keys) run from the vault on her Mac.',
     'never', 'Reads only: never sends, posts, buys or writes to a business system; WKYS client data is never read.'
   ),
   'YouTube (How We Know, Whisper Almanac) has one status line each morning (every source read, or "not read" with why) and anything that moved since yesterday is one line in the morning email.',
   0);
UPDATE standing_duties SET output_metric = 'readings', output_floor = 1, output_runs = 1, output_reason = 'The business has at least one grid site or scorecard row to read; zero readings means nothing was read.', output_since = unixepoch() * 1000 WHERE id = 'duty_business_loop_youtube';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_business_loop_kdp',
   'KDP books: the daily business loop (sites up, leads, scorecard numbers)',
   'emp_biz_kdp', 'ops',
   5, 20, 'America/Chicago', 'daily', NULL,
   unixepoch() * 1000 + 86400000, 'local_job', 'ops',
   'Ruth: read KDP books''s own signals and report what moved',
   json_object(
     'local_job', 'business-loop-kdp.mjs',
     'why_local', 'The Scorecard readers (gh, Cloudflare, Search Console keys) run from the vault on her Mac.',
     'never', 'Reads only: never sends, posts, buys or writes to a business system; WKYS client data is never read.'
   ),
   'KDP books has one status line each morning (every source read, or "not read" with why) and anything that moved since yesterday is one line in the morning email.',
   0);
UPDATE standing_duties SET output_metric = 'readings', output_floor = 1, output_runs = 1, output_reason = 'The business has at least one grid site or scorecard row to read; zero readings means nothing was read.', output_since = unixepoch() * 1000 WHERE id = 'duty_business_loop_kdp';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0389_boss_business_loops');
