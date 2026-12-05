-- 4 December 2026 — Noelle's bet log (Noelle plan phase 3, "Memory of results"; her yes "i want it all done").
-- One row per bet: business, channel, the number it moves, its floor, start, judge date (start + 28 days),
-- verdict, the number read at judging and a one-line lesson. Written only through her tool (noelle-tool bet),
-- which carries the playbook version she acted on; read by the Growth page's Bets tab (GET /growth/playbooks).
-- Rules: src/shared/boss/growth/bets.mjs. Additive only: a new table and one new nullable column.

CREATE TABLE IF NOT EXISTS growth_bets (
  id               TEXT PRIMARY KEY,
  business         TEXT NOT NULL,                -- a business-map key Noelle leads
  channel          TEXT NOT NULL,
  number           TEXT NOT NULL,                -- what it moves, in words ("new app users a week")
  floor            TEXT NOT NULL,
  start_day        TEXT NOT NULL,                -- YYYY-MM-DD, Central
  judge_day        TEXT NOT NULL,                -- start_day + 28 days
  verdict          TEXT CHECK (verdict IS NULL OR verdict IN ('keep','double','changed','stop','held')),
  reading          TEXT,                         -- the number read at judging, or "not read: <why>"
  lesson           TEXT,
  changed_of       TEXT,                         -- the bet this one is the one changed version of
  playbook_version TEXT NOT NULL,                -- pb:<business>:<12 hex>, the receipt of the playbook she acted on
  run_id           TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  judged_at        INTEGER
);
CREATE INDEX IF NOT EXISTS idx_growth_bets_business ON growth_bets(business, start_day DESC);
-- One open bet per business, held by the database too (verdict NULL or 'held' is open).
CREATE UNIQUE INDEX IF NOT EXISTS idx_growth_bets_one_open ON growth_bets(business) WHERE verdict IS NULL OR verdict = 'held';

-- Her ledger rows carry the playbook version they acted on (a posting job's rows have none).
ALTER TABLE noelle_actions ADD COLUMN playbook_version TEXT;

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('growth_bets', 'growth', 'CLOUD_SYNC', 'EXTERNAL_OK',
   'Noelle''s bet log: business, channel, the number and floor in words, dates, verdict and a one-line lesson. No customer, client, LP or owner names.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0395_boss_noelle_bet_log');
