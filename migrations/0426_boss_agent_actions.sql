-- 0426: the action log (goal 1.5, 18 Dec 2026). Every tool call Simone and Noelle make is checked before it runs and
-- written down after, with what it cost. One call is TWO rows that share a call_id: a 'decision' row (allowed or
-- refused, with a reason CODE) and, if it ran, a 'result' row (outcome and cost). Nothing is ever updated, so a trigger
-- refuses UPDATE and DELETE: the log can only grow.
--
-- NO TEXT: ids, a tool name, a kind, a reason code, an outcome and a cost, each held by a CHECK. The longest value is 80
-- characters of letters, digits and . _ : - (no space), so a message body, a name or a sentence cannot be stored here.
-- Why not noelle_actions (0379): that is Noelle's growth-measurement ledger (a business, a channel, a floor); this one is
-- the same shape for both agents and for every tool, and the two answer different questions.
-- Retention: kept (retire-never-kill); a tool name and a cost are not private data. Additive only.
CREATE TABLE IF NOT EXISTS agent_actions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  agent       TEXT NOT NULL CHECK (agent IN ('simone', 'noelle')),
  run_id      TEXT NOT NULL CHECK (length(run_id) BETWEEN 1 AND 80 AND run_id NOT GLOB '*[^A-Za-z0-9._:-]*'),
  call_id     TEXT NOT NULL CHECK (length(call_id) BETWEEN 1 AND 80 AND call_id NOT GLOB '*[^A-Za-z0-9._:-]*'),
  phase       TEXT NOT NULL CHECK (phase IN ('decision', 'result')),
  tool        TEXT NOT NULL CHECK (length(tool) BETWEEN 1 AND 60 AND tool NOT GLOB '*[^A-Za-z0-9._:-]*'),
  kind        TEXT NOT NULL CHECK (kind IN ('read', 'local', 'write', 'send', 'exec', 'agent', 'control', 'unknown')),
  target      TEXT CHECK (target IS NULL OR (length(target) BETWEEN 1 AND 80 AND target NOT GLOB '*[^A-Za-z0-9._:-]*')),
  decision    TEXT NOT NULL CHECK (decision IN ('allowed', 'refused')),
  reason      TEXT CHECK (reason IS NULL OR (length(reason) BETWEEN 2 AND 40 AND reason NOT GLOB '*[^A-Z0-9_]*')),
  outcome     TEXT NOT NULL CHECK (outcome IN ('ok', 'failed', 'refused', 'not_run', 'unknown')),
  cost_micros INTEGER CHECK (cost_micros IS NULL OR cost_micros >= 0),
  cost_source TEXT NOT NULL CHECK (cost_source IN ('usage_ledger', 'none', 'unread')),
  day         TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  at          INTEGER NOT NULL,
  -- A refusal always names why; a call is one decision and at most one result, so a replayed post counts once.
  CHECK (decision <> 'refused' OR reason IS NOT NULL),
  UNIQUE (call_id, phase)
);
CREATE INDEX IF NOT EXISTS idx_agent_actions_day ON agent_actions (day, agent);
CREATE INDEX IF NOT EXISTS idx_agent_actions_run ON agent_actions (run_id);

CREATE TRIGGER IF NOT EXISTS agent_actions_no_update BEFORE UPDATE ON agent_actions
BEGIN SELECT RAISE(ABORT, 'agent_actions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS agent_actions_no_delete BEFORE DELETE ON agent_actions
BEGIN SELECT RAISE(ABORT, 'agent_actions is append-only'); END;

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason)
VALUES ('agent_actions', 'agents', 'CLOUD_SYNC', 'EXTERNAL_OK',
  'Tool names, kinds, reason codes, outcomes and costs of Simone and Noelle calls: ids only, no message text (CHECK-bound).')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0426_boss_agent_actions');
