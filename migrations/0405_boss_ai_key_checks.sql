-- 11 December 2026 — the AI keys map's private half (her ask: "it need to be a page nearby where our
-- login accounts for all things sits and u can check 1 per qtr not weekly").
--
-- The public map (src/shared/boss/maps/ai-keys.json) names each AI provider key, its vendor project,
-- tier, users and whether it may carry private text. What only a live read can know lives here, behind
-- the Boss OS sign-in: each key's last 4 characters and what the quarterly probe saw
-- (npm run ai-keys:check, launchd com.seq.boss-ai-keys, POST /api/ai-keys/check).
-- One row per key per check; the page reads the newest check. Never a key value.
--
-- Additive only: one new table, its index and its data_policy row.
CREATE TABLE IF NOT EXISTS ai_key_checks (
  check_id      TEXT NOT NULL,
  name          TEXT NOT NULL,
  checked_at    INTEGER NOT NULL,
  probe         TEXT NOT NULL CHECK (probe IN ('live', 'dead', 'missing', 'skipped', 'unknown', 'unmapped')),
  last4         TEXT CHECK (last4 IS NULL OR length(last4) = 4),
  observed_tier TEXT CHECK (observed_tier IS NULL OR observed_tier IN ('paid', 'free')),
  detail        TEXT,
  PRIMARY KEY (check_id, name)
);
CREATE INDEX IF NOT EXISTS ai_key_checks_by_time ON ai_key_checks (checked_at);
INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('ai_key_checks', 'maps', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Each AI key''s last 4 characters and what the quarterly probe saw. Stored in Boss OS D1 behind the sign-in, read only by the AI keys map; never a key value, and never sent to any model.')
ON CONFLICT(entity) DO NOTHING;
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0405_boss_ai_key_checks');
