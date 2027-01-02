-- WHAT EACH SERVICE COSTS (her yes, 1 Jan 2027: one list of every service and its owner). ADDITIVE ONLY.
-- For services on the Accounts map (src/shared/boss/maps/accounts.json). Amounts live here, never in the public repo.
-- One row per service per way it bills: GitHub is a yearly plan and a use-based bill. No row means "not tracked yet".
CREATE TABLE IF NOT EXISTS service_costs (
  service_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  every TEXT NOT NULL CHECK (every IN ('month','year','usage','once','free')),
  proof TEXT NOT NULL CHECK (proof IN ('receipt','stated')),
  charged_on TEXT,
  renews_on TEXT,
  note TEXT,
  source TEXT,
  checked_on TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (service_id, every)
);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('service_costs', 'metering', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'What she pays for each service, with receipt dates. Shown behind her sign-in only; never sent to a model.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0456_boss_service_costs');
