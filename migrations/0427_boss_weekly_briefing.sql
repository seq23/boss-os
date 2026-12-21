-- 21 Dec 2026 — THE WEEKLY BRIEFING (her ask: "finish the Boss OS daily and the West Peek briefings, then the Boss OS weekly").
-- Additive only: one table, one policy row, one duty. Nothing existing is changed, and nothing is written for any issue here:
-- the first issue is written by the duty itself, Monday 28 Dec 2026 02:30 Central (08:30 UTC), numbered 004 (issues 001 to 003 were
-- the ones she was sent from another product). The daily's table (executive_reports) is never reused: its day_id is unique per day
-- and every reader of it takes the newest row, so a weekly in it would become "today's briefing".
CREATE TABLE IF NOT EXISTS weekly_briefings (
  id             TEXT PRIMARY KEY,
  -- The Monday it is FOR (YYYY-MM-DD, her Central date). One issue per Monday: a retry rewrites the same row and keeps its number.
  for_day        TEXT NOT NULL,
  issue_no       INTEGER NOT NULL,
  -- The week it covers, both ends inclusive (Monday to Sunday), as the dates the issue reports.
  window_start   TEXT NOT NULL,
  window_end     TEXT NOT NULL,
  generated_at   INTEGER NOT NULL,
  task_id        TEXT,
  backend_run_id TEXT,
  status         TEXT NOT NULL CHECK (status IN ('complete','partial','failed')),
  headline       TEXT,
  summary        TEXT,
  -- The Monday email block: under 120 words, no table, no link (the email's own button is its only link). NULL when it could not be written; the email then says so.
  email_block    TEXT,
  sections       TEXT NOT NULL DEFAULT '[]',
  gaps           TEXT NOT NULL DEFAULT '[]',
  sources        TEXT NOT NULL DEFAULT '[]',
  -- The second reader's grade and what the repairs left wrong; written_by names the seat. Both shown on the page.
  grade          TEXT,
  shortfalls     TEXT NOT NULL DEFAULT '[]',
  written_by     TEXT,
  prompt_version TEXT,
  floor          TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_weekly_for_day ON weekly_briefings(for_day);

-- The issue carries her private file's reading (what the news means for her), so it never leaves the cloud store for a model route.
INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('weekly_briefings', 'duties', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'The weekly briefing: public market research joined to what it means for her own positions and businesses. Private: never sent to a model route that is not her own seat.')
ON CONFLICT(entity) DO NOTHING;

-- Monday 02:30 Central, so a run of up to an hour is on her screen long before the 06:40 email. The prompt is composed from
-- weeklyBriefing.ts on every firing (spec_module), never stored here, the same as the daily.
INSERT OR IGNORE INTO standing_duties
  (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, weekday,
   next_due_at, task_kind, task_title, task_input, success_criteria) VALUES
  ('duty_exec_weekly', 'Weekly Secondaries Briefing', 'emp_research', 'ops',
   2, 30, 'America/Chicago', 'weekly', 1,
   1798446600000, 'research', 'Weekly Secondaries Briefing',
   json_object(
     'spec', 'docs/boss/EXECUTIVE_INTELLIGENCE.md',
     'delivers', 'weekly_briefings',
     'spec_module', 'executive_briefing_weekly',
     'backend_ladder', json_array('bk_claude_code', 'bk_codex'),
     'cloud_fallback', json('true'),
     'requested', json_object(
       -- Same shape as the daily's row (0257): validate:duty-delivery refuses a duty that names no model. It is only the row's
       -- floor; the model each seat runs is stamped per firing by model_by_backend (materialise.ts), which overrides this.
       'model', 'claude-sonnet-4-5-20250929',
       'repo_path', '/Users/sequoiataylor/.boss-os/reports',
       'allowed_paths', json_array('/Users/sequoiataylor/.boss-os/reports'),
       'web_tools', json_array('WebSearch', 'WebFetch'),
       'max_seconds', 3000
     )
   ),
   'An issue for the Monday is on her screen by 06:40 Central, every figure carries a source and a date, what could not be verified is named, and a second reader has graded it.');

-- The output floor every duty names (validate:output-floors): an issue is delivered each week, or the run ends with a named stop.
UPDATE standing_duties
   SET output_metric = 'issues delivered', output_floor = 1, output_runs = 1,
       output_reason = 'A Monday with no issue stored ends with the named stop FLOOR_MISSED and the run moves up the ladder; it is never a quiet green.',
       output_since = unixepoch() * 1000 - 60000
 WHERE id = 'duty_exec_weekly';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0427_boss_weekly_briefing');
