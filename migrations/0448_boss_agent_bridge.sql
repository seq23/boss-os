-- 0448: the Agent Bridge (phase 1a). Additive only. Everything ships OFF: no 'bridge' setting row, every agent
-- disabled, no token. Bodies (title, brief, messages, output, evidence) are removed 180 days after a task closes.

CREATE TABLE IF NOT EXISTS agent_bridge_agents (
  id              TEXT PRIMARY KEY CHECK (id IN ('sequoia','simone','noelle','muse','duet','dot')),
  enabled         INTEGER NOT NULL DEFAULT 0,
  poll_hours      INTEGER NOT NULL DEFAULT 6,
  -- When its company's training setting was recorded as off. Until then it is given public material only.
  training_off_at INTEGER,
  last_read_at    INTEGER,
  updated_at      INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO agent_bridge_agents (id) VALUES ('sequoia'), ('simone'), ('noelle'), ('muse'), ('duet'), ('dot');

CREATE TABLE IF NOT EXISTS agent_bridge_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_bridge_tokens (
  id         TEXT PRIMARY KEY,
  agent_id   TEXT NOT NULL REFERENCES agent_bridge_agents(id),
  hash       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS agent_bridge_tasks (
  id                TEXT PRIMARY KEY,
  sender            TEXT NOT NULL,
  assignee          TEXT NOT NULL,
  delegator         TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('request','assignment')),
  thread_id         TEXT NOT NULL,
  parent_id         TEXT,
  depth             INTEGER NOT NULL DEFAULT 0,
  business          TEXT NOT NULL,
  title             TEXT NOT NULL,
  brief             TEXT NOT NULL,
  due_at            INTEGER NOT NULL,
  criteria          TEXT NOT NULL,
  authority         TEXT NOT NULL,
  sensitivity       TEXT NOT NULL CHECK (sensitivity IN ('public','internal')),
  evidence_required TEXT NOT NULL CHECK (evidence_required IN ('link','text','number_with_source')),
  status            TEXT NOT NULL CHECK (status IN ('triage','held','held_check','open','claimed','checking','submitted','returned','blocked','accepted','refused','withdrawn')),
  prior_status      TEXT,
  approval          TEXT NOT NULL DEFAULT 'unread' CHECK (approval IN ('unread','needs_simone','needs_sequoia','approved','refused')),
  approval_by       TEXT,
  approval_at       INTEGER,
  approval_hash     TEXT,
  -- The outbound crossing check passed for the text as it is now. 0 = no outside assignee sees it.
  crossed           INTEGER NOT NULL DEFAULT 0,
  stop_code         TEXT,
  hold_reason       TEXT,
  hold_answer       TEXT,
  hold_decided      TEXT,
  held_at           INTEGER,
  lease_holder      TEXT,
  lease_expires_at  INTEGER,
  paused_lease_ms   INTEGER,
  attempts          INTEGER NOT NULL DEFAULT 0,
  lapses            INTEGER NOT NULL DEFAULT 0,
  returns           INTEGER NOT NULL DEFAULT 0,
  rank              INTEGER NOT NULL DEFAULT 0,
  output            TEXT,
  evidence          TEXT,
  evidence_page     TEXT,
  return_reason     TEXT,
  blocked_reason    TEXT,
  created_at        INTEGER NOT NULL,
  state_at          INTEGER NOT NULL,
  closed_at         INTEGER,
  purged_at         INTEGER,
  -- Who wrote the current title, brief and criteria: only that author can be their own approval.
  words_by          TEXT NOT NULL DEFAULT '',
  -- JSON, field name to the exact text the crossing check passed. An outside reader gets only that text.
  cleared           TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_agent_bridge_tasks_assignee ON agent_bridge_tasks (assignee, status);
CREATE INDEX IF NOT EXISTS idx_agent_bridge_tasks_status ON agent_bridge_tasks (status, state_at);

CREATE TABLE IF NOT EXISTS agent_bridge_messages (
  id         TEXT PRIMARY KEY,
  task_id    TEXT,
  thread_id  TEXT NOT NULL,
  sender     TEXT NOT NULL,
  recipient  TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('message','progress','question','named_stop','receipt','reason','alert')),
  body       TEXT NOT NULL,
  -- 'ok' is readable by its recipient; 'checking' waits on a model and is shown to nobody.
  verdict    TEXT NOT NULL DEFAULT 'checking' CHECK (verdict IN ('ok','checking','refused')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_bridge_messages_thread ON agent_bridge_messages (thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_bridge_messages_recipient ON agent_bridge_messages (recipient, created_at);

CREATE TABLE IF NOT EXISTS agent_bridge_idempotency (
  agent      TEXT NOT NULL,
  tool       TEXT NOT NULL,
  key        TEXT NOT NULL,
  body_hash  TEXT NOT NULL,
  response   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (agent, tool, key)
);

CREATE TABLE IF NOT EXISTS agent_bridge_audit (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         INTEGER NOT NULL,
  actor      TEXT NOT NULL,
  tool       TEXT NOT NULL,
  task_id    TEXT,
  message_id TEXT,
  outcome    TEXT NOT NULL,
  hash       TEXT
);
CREATE TRIGGER IF NOT EXISTS agent_bridge_audit_no_update BEFORE UPDATE ON agent_bridge_audit
BEGIN SELECT RAISE(ABORT, 'agent_bridge_audit is append only'); END;
CREATE TRIGGER IF NOT EXISTS agent_bridge_audit_no_delete BEFORE DELETE ON agent_bridge_audit
BEGIN SELECT RAISE(ABORT, 'agent_bridge_audit is append only'); END;

-- Counters per agent: calls a minute and a day, writes, the reserve for finishing work, reads.
CREATE TABLE IF NOT EXISTS agent_bridge_usage (
  agent  TEXT NOT NULL,
  kind   TEXT NOT NULL,
  window TEXT NOT NULL,
  count  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (agent, kind, window)
);

CREATE TABLE IF NOT EXISTS agent_bridge_alerts (
  id             TEXT PRIMARY KEY,
  key            TEXT NOT NULL,
  flag           TEXT NOT NULL,
  task_id        TEXT,
  subject        TEXT,
  line           TEXT,
  sent_to        TEXT NOT NULL,
  answers        TEXT NOT NULL DEFAULT '{}',
  state          TEXT NOT NULL CHECK (state IN ('open','closed')),
  raised_at      INTEGER NOT NULL,
  closed_at      INTEGER,
  closed_why     TEXT,
  fingerprint    TEXT,
  went_false_at  INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_bridge_alerts_open ON agent_bridge_alerts (key) WHERE state = 'open';

-- One record per task (or alert) and kind: phase 1b turns these into the approval card and the Decide block.
-- What an earlier assignee wrote, kept for Sequoia when a task is reassigned. No agent reads it.
CREATE TABLE IF NOT EXISTS agent_bridge_history (
  id       TEXT PRIMARY KEY,
  task_id  TEXT NOT NULL,
  at       INTEGER NOT NULL,
  by_agent TEXT NOT NULL,
  assignee TEXT NOT NULL,
  words    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_bridge_cards (
  subject_id TEXT NOT NULL,
  kind       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decision   TEXT,
  PRIMARY KEY (subject_id, kind)
);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('agent_bridge_agents', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'The bridge agents and their switches. No personal text.'),
  ('agent_bridge_settings', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'The whole bridge switch. No personal text.'),
  ('agent_bridge_tokens', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Hashes of bridge tokens and their dates. Never a token.'),
  ('agent_bridge_tasks', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Work handed between agents: public or internal plans only, read by a private-safe model for triage and the crossing check. Bodies removed 180 days after close; backups keep them 90 days longer.'),
  ('agent_bridge_messages', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Messages between agents, read by a private-safe model before anyone sees them. Removed 180 days after the task closes; backups keep them 90 days longer.'),
  ('agent_bridge_idempotency', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Request hashes and first responses, so a repeat does nothing twice. Deleted at 180 days.'),
  ('agent_bridge_audit', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Who did what and when, ids, codes and hashes. Never message text. Append only.'),
  ('agent_bridge_usage', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Call counts per agent for the limits.'),
  ('agent_bridge_alerts', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Muse overseer alerts: a fixed flag, ids and the answers of Simone and Noelle.'),
  ('agent_bridge_history', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Words of an earlier assignee, for Sequoia only; blanked 180 days after the task closes.'),
  ('agent_bridge_cards', 'agent_bridge', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Which task or alert waits for Sequoia. Ids and fixed words only.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0448_boss_agent_bridge');
