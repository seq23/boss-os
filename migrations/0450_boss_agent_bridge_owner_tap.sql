-- 0450: the owner's tap on the Agent Bridge (a passkey on her own device). Additive only.
-- With no passkey row, every write that approves, mints or turns something on is refused.

-- A passkey is never deleted: a replaced one keeps its row with retired_at set.
CREATE TABLE IF NOT EXISTS agent_bridge_passkeys (
  id              TEXT PRIMARY KEY,
  public_key      TEXT NOT NULL,
  counter         INTEGER NOT NULL DEFAULT 0,
  transports      TEXT,
  synced          INTEGER NOT NULL DEFAULT 0,
  -- The SHA-256 of the setup code that registered it; a code works once. NULL when an older passkey's tap added it.
  setup_code_hash TEXT UNIQUE,
  created_at      INTEGER NOT NULL,
  last_used_at    INTEGER,
  retired_at      INTEGER,
  -- When the email about this passkey went. Empty: the hourly pass tries again.
  notified_at     INTEGER
);

-- One row per challenge: single use, short life, tied to one action.
CREATE TABLE IF NOT EXISTS agent_bridge_taps (
  challenge  TEXT PRIMARY KEY,
  purpose    TEXT NOT NULL CHECK (purpose IN ('tap','register')),
  binding    TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

-- Set when words she wrote have since moved (another assignee, a restored database): no rule may then count
-- them as her yes, and the next approval of anything above green is a tap.
ALTER TABLE agent_bridge_tasks ADD COLUMN her_tap_needed INTEGER NOT NULL DEFAULT 0;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0450_boss_agent_bridge_owner_tap');
