-- Which AI sign-ins are dead and which plans are at their limit (plan step p0-deadskip), and the redacted status
-- line each agent turn leaves (r3-d1). Codes, names of sign-in families and times only: no message text, no account.
CREATE TABLE IF NOT EXISTS agent_lane_state (
  place TEXT NOT NULL CHECK (place IN ('mac', 'cloud', 'plan')),
  family TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ok', 'limit', 'dead')),
  until INTEGER,
  reason TEXT NOT NULL,
  used_pct INTEGER,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (place, family)
);

CREATE TABLE IF NOT EXISTS agent_turn_status (
  at INTEGER NOT NULL,
  place TEXT NOT NULL CHECK (place IN ('mac', 'cloud')),
  agent TEXT NOT NULL,
  line TEXT NOT NULL,
  skipped TEXT NOT NULL DEFAULT '',
  run_id TEXT
);

CREATE INDEX IF NOT EXISTS agent_turn_status_at ON agent_turn_status (at);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0454_boss_agent_lane_state');
