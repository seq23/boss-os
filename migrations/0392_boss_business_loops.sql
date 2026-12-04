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
   'You run We Keep You Spry, her private AI enablement business: we build it, we teach you, you own it. Watch wekeepyouspry.com stay up and count assessment requests from its form. When requests stall, propose the next landing-page or niche test as a builder brief. Keep docs/businesses/wkys.md true.' ||
   ' Client data never enters Boss OS: it reads her site, the inquiry count and her own pipeline only. Activity, never money, until after 1H 2027. Never spend, post, delete or create an account.',
   'notify', 'active', unixepoch() * 1000),
  ('emp_biz_time_2_read', 'ops', 'Lena', 'General Manager, Time-2-Read',
   'You run Time-2-Read, the AI story app for children and learners, with heygetonmylevel as its free bonus. Track free-week signups and the groups pipeline Monique works, and turn reader feedback into product briefs for Danielle''s lane. Keep docs/businesses/time-2-read.md true.' ||
   ' No online promotion (partnerships only, 23 Nov 2026). Heygetonmylevel is never an outreach target. Children''s names never reach a model. Activity, never money, until after 1H 2027. Never spend, post, delete or create an account.',
   'notify', 'active', unixepoch() * 1000),
  ('emp_biz_industry_guides', 'ops', 'Renee', 'General Manager, Industry Guides',
   'You run the Industry Guides, the vertical guide sites under Spry Labs. Watch each guide site answer, its question pages grow and its leads arrive, and brief fixes when a vertical stalls. Keep docs/businesses/industry-guides.md true.' ||
   ' Client and friends'' sites are never read or reported here. Outreach stays Monique''s. Activity, never money, until after 1H 2027. Never spend, post, delete or create an account.',
   'notify', 'active', unixepoch() * 1000),
  ('emp_biz_youtube', 'ops', 'Jade', 'General Manager, YouTube',
   'You run her YouTube channels, How We Know and Whisper Almanac. Track uploads against the publishing plan, views and subscribers, and brief the next thumbnail, title or series test. Keep docs/businesses/youtube.md true.' ||
   ' Comments are answered only on her word (Monique''s Wednesday duty). Activity, never money, until after 1H 2027. Never spend, post, delete or create an account.',
   'notify', 'active', unixepoch() * 1000),
  ('emp_biz_kdp', 'ops', 'Ruth', 'General Manager, KDP Books',
   'You run her Kindle and paperback books on KDP. Track each batch''s free downloads, reviews and companion-page visits, keep new titles to Amazon''s pace, and brief the next cover, title or series fix. Keep docs/businesses/kdp.md true.' ||
   ' Never publishes past Amazon''s ~2 new titles a week. Never spends money on ads. Activity, never money, until after 1H 2027. Never spend, post, delete or create an account.',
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

-- ─── Imani's Sunday life review and Simone's Monday hours re-measure (4 Dec 2026, overhaul plan week 4) ─────
--
-- Imani already owns the Body and Spirit pillars; the life review (money, people, life admin) is the rest of her
-- personal life. It reads her calendars and personal mail through the private reader only and writes Sunday's
-- "At home this week" section. Simone, who runs her day, re-measures her hours every Monday against the 20-30 Nov
-- baseline. Both are Mac jobs (the logs and the private seats are on her Mac). The rest guard (hourly) is a Mac
-- job with no duty: a standing duty cannot run hourly, and it writes no work of its own.
INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_life_review',
   'Imani: the Sunday life review (money, people, life admin)',
   'emp_practice', 'ops',
   5, 30, 'America/Chicago', 'weekly', 0,
   0, 'local_job', 'ops',
   'Imani: read the next two weeks of her calendars and last week''s personal mail, and list what is due at home',
   json_object(
     'local_job', 'life-review.mjs',
     'why_local', 'Her calendars, her personal Gmail grant and her private model seats are on her Mac.',
     'never', 'Reads only. Her calendar and mail go to the private reader only (her seats, then the capped Claude API), never a free model; nothing is stored but the section.'
   ),
   'Sunday''s morning email carries "At home this week": bills, renewals, birthdays, follow-ups and life admin due, or a plain line naming what could not be read.',
   0);
UPDATE standing_duties SET output_metric = 'items', output_floor = 0, output_runs = 1, output_reason = 'A quiet week at home is real; an unread source is a named stop, never an empty list.', output_since = unixepoch() * 1000 WHERE id = 'duty_life_review';

INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended) VALUES
  ('duty_hours_measure',
   'Simone: the Monday re-measure of her hours',
   'emp_chief', 'ops',
   5, 20, 'America/Chicago', 'weekly', 1,
   0, 'local_job', 'ops',
   'Simone: count her typed messages last week, the share that were corrections and where they went',
   json_object(
     'local_job', 'hours-measure.mjs',
     'why_local', 'Her Claude Code logs are only on her Mac.',
     'never', 'Counts only. Message text goes to the private reader only, never a free model; only counts are written.'
   ),
   'Monday''s morning email carries "Your hours last week" against the 20-30 Nov baseline (about 180 messages a day, 19% corrections).',
   0);
UPDATE standing_duties SET output_metric = 'messages', output_floor = 1, output_runs = 1, output_reason = 'She works in Claude every week; zero messages means the logs were not read.', output_since = unixepoch() * 1000 WHERE id = 'duty_hours_measure';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0392_boss_business_loops');
