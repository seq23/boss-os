-- 0413 — Camille's Monday contracts and grants digest, step 2 (owner, 12 Dec 2026: "camille do all",
-- "make sure no paid models are used for it"). Code in src/worker/boss/gov/ and src/shared/boss/gov/.
--
-- Additive only. No address, EIN, bank number or owner email is stored in this file: each lane's
-- recipient is runtime config (setting `gov_lanes`), because the repo is public.
--
-- gov_entities:   one bidder record per business (panel Decision 6). facts_json is the Entity shape in
--                 src/shared/boss/gov/core.ts; unknown means not held. Private: no model route reads it.
-- gov_items:      every public notice a feed returned (SAM.gov, NYC City Record), keyed source:id.
-- gov_cards:      one row per lane, week and item judged a card or watch item (kind bid), or one
--                 Amber kit per entity and month (kind amber, item_id amber:<entity>:<YYYY-MM>); tap_token 'gv' + 28 is the
--                 Yes / No / Ask link (routes/lpTap.ts). kit_json is the copy-paste kit built on Yes.
-- gov_outbox:     what the errand-reminders tick sends from Camille: the digests, the T-3 / T-1 reminders
--                 after a Yes, and the monthly Amber kit notice. UNIQUE key = sent once.
-- gov_runs:       one claim per kind and day (scan, digest, amber), so a tick never runs a step twice.
-- gov_feed_calls: SAM.gov calls per day (at most 10, Decision 7).

CREATE TABLE IF NOT EXISTS gov_entities (
  id          TEXT PRIMARY KEY,
  lane        TEXT NOT NULL CHECK (lane IN ('sequoia', 'valerie', 'scooter')),
  name        TEXT NOT NULL,
  facts_json  TEXT NOT NULL DEFAULT '{}',
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gov_items (
  id             TEXT PRIMARY KEY,
  source         TEXT NOT NULL,
  data_json      TEXT NOT NULL,
  due_at         INTEGER,
  first_seen_at  INTEGER NOT NULL,
  last_seen_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gov_items_seen ON gov_items (last_seen_at);

CREATE TABLE IF NOT EXISTS gov_cards (
  id          TEXT PRIMARY KEY,
  week        TEXT NOT NULL,
  lane        TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'bid' CHECK (kind IN ('bid', 'amber')),
  entity_id   TEXT,
  band        TEXT NOT NULL CHECK (band IN ('card', 'watch')),
  score       INTEGER,
  view_json   TEXT NOT NULL,
  tap_token   TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'yes', 'no', 'ask')),
  reason      TEXT,
  kit_json    TEXT,
  decided_at  INTEGER,
  created_at  INTEGER NOT NULL,
  UNIQUE (week, lane, item_id)
);
CREATE INDEX IF NOT EXISTS idx_gov_cards_token ON gov_cards (tap_token);

CREATE TABLE IF NOT EXISTS gov_outbox (
  id           TEXT PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('digest', 'reminder', 'amber')),
  lane         TEXT NOT NULL,
  subject      TEXT NOT NULL,
  body         TEXT NOT NULL,
  stop_token   TEXT,
  send_after   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  emailed_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_gov_outbox_due ON gov_outbox (emailed_at, send_after);

CREATE TABLE IF NOT EXISTS gov_runs (
  kind         TEXT NOT NULL,
  day          TEXT NOT NULL,
  status       TEXT NOT NULL,
  detail_json  TEXT,
  claimed_at   INTEGER NOT NULL,
  finished_at  INTEGER,
  PRIMARY KEY (kind, day)
);

CREATE TABLE IF NOT EXISTS gov_feed_calls (
  day     TEXT NOT NULL,
  source  TEXT NOT NULL,
  calls   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
);

-- Classified: bidder records, cards, kits and outgoing emails name the owners' businesses and their
-- registrations, so no model route reads them (the panel's privacy route: only public notice text and
-- public About text reach free Gemini, through govWrite's publicOnly scrub). Notices are public.
INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('gov_entities', 'gov', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Bidder records: registrations, certifications, owner-confirmed dates. Never sent to a model.'),
  ('gov_cards', 'gov', 'CLOUD_SYNC', 'LOCAL_ONLY', 'Digest cards and copy-paste kits tied to a bidder record. Only the public notice text inside reaches free Gemini, scrubbed by govWrite.'),
  ('gov_outbox', 'gov', 'CLOUD_SYNC', 'LOCAL_ONLY', 'The digest, reminder and Amber emails Camille sends to each lane owner.'),
  ('gov_items', 'gov', 'CLOUD_SYNC', 'EXTERNAL_OK', 'Public government notices (SAM.gov, NYC City Record).'),
  ('gov_runs', 'gov', 'CLOUD_SYNC', 'EXTERNAL_OK', 'Run claims and counts, no personal text.'),
  ('gov_feed_calls', 'gov', 'CLOUD_SYNC', 'EXTERNAL_OK', 'Daily call counts per feed.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0413_boss_gov_digest');
