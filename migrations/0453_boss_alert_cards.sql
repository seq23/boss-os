-- ALERT CARDS (30 Dec 2026). Every Boss OS alert becomes a card for its owner first, then Simone (the boss)
-- is rung when it is past its deadline. Before this an alert was only an email to the owner and never became
-- Simone's work. Routing: src/shared/boss/alertRing.mjs. Store and ring: src/worker/boss/alarms/alertCards.ts.
-- A card holds the subject (cut to 160 characters) and never the body of the mail. `lines` lists, one per line with its
-- time and key, each further alert folded into the card once its sender was over the cap; an alert raised with no
-- key is listed by its subject in quotes. `test` marks a TEST alert: the caller's flag, never read from its words.
CREATE TABLE IF NOT EXISTS alert_cards (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  dedupe      TEXT NOT NULL,
  owner       TEXT NOT NULL,
  boss        TEXT NOT NULL,
  sender      TEXT,
  test        INTEGER NOT NULL DEFAULT 0,
  subject     TEXT NOT NULL,
  opened_at   INTEGER NOT NULL,
  last_at     INTEGER NOT NULL,
  seen        INTEGER NOT NULL DEFAULT 1,
  lines       TEXT NOT NULL DEFAULT '',
  deadline_at INTEGER,
  rung_at     INTEGER,
  closed_at   INTEGER,
  closed_by   TEXT,
  reason      TEXT
);
-- The same alert raised again while its card is open is one card seen twice, never two.
CREATE UNIQUE INDEX IF NOT EXISTS alert_cards_open_key ON alert_cards (kind, test, dedupe) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_alert_cards_due ON alert_cards (closed_at, deadline_at);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('alert_cards', 'queue', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'One card per Boss OS alert: kind, owner, boss, deadline and the alert subject. A model is given only the card id, its kind and the fixed description of that kind, never the subject.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0453_boss_alert_cards');
