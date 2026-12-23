-- The counts behind the sign-in lock: one row for each network that has tried the passcode, one for each marked
-- device that has, and one row ('all') for every network together. A network is kept as a keyed one-way hash, never
-- as an address; a device as the random id in its own cookie. No passcode is stored.
-- attempts = tries used in the window that ends at reset_at. known_until = a network that signed in is not held back
-- by other networks' wrong guesses until then. Rows whose two times have both passed are deleted at the next sign-in.
-- It replaces the per-network count that was kept in KV, which cannot count two tries sent at the same moment.
CREATE TABLE IF NOT EXISTS boss_signin_guard (
  bucket      TEXT PRIMARY KEY,
  attempts    INTEGER NOT NULL DEFAULT 0,
  reset_at    INTEGER NOT NULL DEFAULT 0,
  known_until INTEGER NOT NULL DEFAULT 0
);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('boss_signin_guard', 'auth', 'LOCAL_ONLY', 'LOCAL_ONLY',
   'Sign-in counts: a one-way hash of a network, or a random device id, and how many times it tried. Left out of cloud snapshots and never sent to a model.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0430_boss_signin_guard');
