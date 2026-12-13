-- AGENTS MEASURED (her words 11 Dec 2026: "Agents measured: each agent gets a job description, a scored test set and a
-- trace of every run; a green OK with no output shows amber."). ADDITIVE ONLY.
--
-- 1. employees.owes: the outputs each live seat owes per day, week or month, each tied to the standing duty whose runs
--    deliver it (src/shared/boss/agents/measured.mjs `parseOwes`). With the charter it is the seat's job description on
--    the Agents page. Measured against the duties on the schedule, never wishes. Noelle is OFF and owes nothing here.
-- 2. Simone's charter becomes a paragraph naming her real duties (it was one line).
-- 3. duty_runs.steps / duty_runs.outputs: a Mac run's trace from its own log (`STEP` and `MADE` lines), JSON or NULL.
-- 4. agent_test_scores: each scored test set (scripts/ops/agent-tests/<agent>.json, scored by the shared gate on the
--    Mac and posted by scripts/ops/agent-tests/score.mjs). A seat with no row is "not read", never 0.
ALTER TABLE employees ADD COLUMN owes TEXT;
ALTER TABLE duty_runs ADD COLUMN steps TEXT;
ALTER TABLE duty_runs ADD COLUMN outputs TEXT;
CREATE TABLE IF NOT EXISTS agent_test_scores (
  id          TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  agent       TEXT NOT NULL,
  ok          INTEGER NOT NULL,
  total       INTEGER NOT NULL CHECK (total >= 1 AND ok >= 0 AND ok <= total),
  rows        TEXT NOT NULL DEFAULT '[]',
  gate        TEXT,
  scored_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_test_scores_seat ON agent_test_scores (employee_id, scored_at);
INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('agent_test_scores', 'ops', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Each seat''s scored test set: case names and whether the shared gate passed them. Read only by the Agents page behind the sign-in; never sent to any model.')
ON CONFLICT(entity) DO NOTHING;
UPDATE employees SET owes = '[{"duty": "duty_your_day", "what": "the morning email", "per": "day", "count": 1}, {"duty": "duty_inbox_tidy", "what": "the inbox cleaned out", "per": "day", "count": 1}, {"duty": "duty_hours_measure", "what": "the Monday hours re-measure", "per": "week", "count": 1}]' WHERE id = 'emp_chief';
UPDATE employees SET owes = '[{"duty": "duty_exec_intel", "what": "the Executive Intelligence Report", "per": "day", "count": 1}, {"duty": "duty_pnp_marketplace", "what": "Porch & Party Marketplace listings checked", "per": "day", "count": 1}, {"duty": "duty_property_gsc", "what": "Search Console readings per property", "per": "week", "count": 1}]' WHERE id = 'emp_research';
UPDATE employees SET owes = '[{"duty": "duty_grid_watch", "what": "grid health readings filed", "per": "day", "count": 1}, {"duty": "duty_site_audit_repair", "what": "Ahrefs audit flags fixed at source", "per": "week", "count": 1}, {"duty": "duty_search_readiness_repair", "what": "Search Readiness gaps fixed", "per": "week", "count": 1}, {"duty": "duty_link_prospects", "what": "the backlink prospects report", "per": "week", "count": 1}]' WHERE id = 'emp_repo';
UPDATE employees SET owes = '[{"duty": "duty_lp_daily", "what": "a held reply for every warm LP", "per": "day", "count": 1}, {"duty": "duty_prospects", "what": "prospect notes and their follow-up", "per": "day", "count": 1}, {"duty": "duty_prospect_discovery", "what": "new prospect names from free sources", "per": "week", "count": 1}]' WHERE id = 'emp_relationship';
UPDATE employees SET owes = '[{"duty": "duty_practice_week", "what": "the week ahead", "per": "week", "count": 1}, {"duty": "duty_life_review", "what": "the Sunday life review", "per": "week", "count": 1}]' WHERE id = 'emp_practice';
UPDATE employees SET owes = '[{"duty": "duty_property_uptime", "what": "every property checked up", "per": "day", "count": 1}, {"duty": "duty_mac_cleanup", "what": "the Mac''s disk kept clear", "per": "day", "count": 1}, {"duty": "duty_owner_mail_watch", "what": "failed emails to her, read in every app", "per": "day", "count": 1}, {"duty": "duty_red_jobs", "what": "every stopped Mac job, with its reason", "per": "day", "count": 1}, {"duty": "duty_tool_scout", "what": "the tools report", "per": "week", "count": 1}, {"duty": "duty_quality_read", "what": "the monthly quality read", "per": "month", "count": 1}]' WHERE id = 'emp_continuity';
UPDATE employees SET owes = '[{"duty": "duty_credentials", "what": "the logins checked", "per": "day", "count": 1}, {"duty": "duty_risk_watch", "what": "money and mail watched", "per": "day", "count": 1}, {"duty": "duty_outside_locks", "what": "outside locks on her accounts checked", "per": "week", "count": 1}]' WHERE id = 'emp_risk';
UPDATE employees SET owes = '[{"duty": "duty_legal_watch", "what": "the monthly legal watch", "per": "month", "count": 1}]' WHERE id = 'emp_legal';
UPDATE employees SET owes = '[{"duty": "duty_waiting_on", "what": "every waiting item owned", "per": "day", "count": 1}, {"duty": "duty_archive_audit", "what": "the Friday archive audit", "per": "week", "count": 1}, {"duty": "duty_scooter_sheet", "what": "Scooter''s LP tracker current", "per": "week", "count": 1}]' WHERE id = 'emp_knowledge';
UPDATE employees SET charter = 'Chief of Staff: runs your day and is in charge of everything Boss OS runs. Every morning you send her one email: Decide first, then what was done for her, her open loops and what was decided for her, each item told once. You clean her inbox out each morning, prepare her the evening before each call, ask 28 hours before an errand whether she still wants to go, and put a Go? card in front of her for each invitation; an invitation is answered only on her tap. Every Monday you re-measure her hours against the baseline. You sort what reaches boss@ to the seat that owns it and see it through; anything an employee can fix is a done line, never a decision for her. You never spend money.' WHERE id = 'emp_chief';
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0408_boss_agents_measured');
