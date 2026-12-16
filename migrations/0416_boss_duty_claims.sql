-- 0416 · ONE ERRAND, ONE RUNNER: THE PER-ERRAND CLAIM (16 Dec 2026, her decision on Simone's cloud runner).
--
-- Her decision: legal watch and the life review run in the private cloud runner first, and the Mac job is kept,
-- installed, as the backup. No Mac job is switched off until it has a week of passing cloud runs and she says yes.
-- With two runners on one duty, each errand (the duty and its current due period) is claimed here before it runs,
-- so the Mac and the cloud never both run it (POST /api/boss/duties/claim, src/worker/boss/duties/claim.ts).
--
-- claim_key: "<duty id>@<next_due_at in ms>", the period the duty owed when it was claimed. A run that works moves
-- next_due_at, so the next period is a new key. state: claimed | released | done. A failed run, or one that said
-- NAMED WAIT, is released and the other runner may take it; a claim older than expires_at may be retaken (the
-- claimant died without saying). Additive only: one new table and its data_policy row.
CREATE TABLE IF NOT EXISTS duty_claims (
  claim_key  TEXT PRIMARY KEY,
  duty_id    TEXT NOT NULL,
  local_job  TEXT NOT NULL,
  period     INTEGER NOT NULL,
  runner     TEXT NOT NULL CHECK (runner IN ('mac','cloud')),
  state      TEXT NOT NULL CHECK (state IN ('claimed','released','done')),
  claimed_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  settled_at INTEGER,
  outcome    TEXT CHECK (outcome IS NULL OR outcome IN ('ok','failed','wait')),
  attempts   INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_duty_claims_duty ON duty_claims(duty_id, claimed_at DESC);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('duty_claims', 'duties', 'CLOUD_SYNC', 'EXTERNAL_OK',
   'Which runner (Mac or cloud) took which due period of a duty, and how it ended. A duty id, a time and a state; no text from the work.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0416_boss_duty_claims');
