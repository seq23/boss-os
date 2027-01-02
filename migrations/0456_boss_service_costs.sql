-- WHAT EACH SERVICE COSTS (her yes, 1 Jan 2027: one list of every service and its owner). ADDITIVE ONLY.
-- One row per service on the Accounts map (src/shared/boss/maps/accounts.json). Amounts live here, never in the public repo.
-- No row means "not tracked yet".
CREATE TABLE IF NOT EXISTS service_costs (
  service_id TEXT PRIMARY KEY,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  every TEXT NOT NULL CHECK (every IN ('month','year','usage','once','free')),
  proof TEXT NOT NULL CHECK (proof IN ('receipt','stated')),
  charged_on TEXT,
  renews_on TEXT,
  source TEXT,
  checked_on TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0456_boss_service_costs');
