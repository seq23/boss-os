-- 5 December 2026 — the AI answers loop reads four more things (her Saved Links box, "New · Sat 5 Dec"):
--   gem 2  recommended: an answer that NAMED us and picks us, counted apart from mentioned and cited;
--   gem 3  wrong facts: what an answer that named us gets wrong against the site's checked facts, each one a fix;
--   gem 4  per capability: each tracked question tagged with what the site does, counted per capability;
--   gem 1  buyer words: rewrites of tracked questions in the site's own Search Console queries (proposals only).
-- Additive only: nullable columns and one new table; no business record changes. A week stored before this has
-- NULL here and the page says "not read" for it, never 0.
ALTER TABLE ai_answer_obs ADD COLUMN recommended INTEGER;   -- 1 / 0; NULL = named but its answer was not read
ALTER TABLE ai_answer_obs ADD COLUMN wrong_facts TEXT;      -- JSON [{claim, fact}], [] checked and clean; NULL not checked
ALTER TABLE ai_answer_obs ADD COLUMN capability TEXT;       -- AI_CAPABILITIES id, NULL untagged
ALTER TABLE ai_answer_reads ADD COLUMN recommended INTEGER; -- prompts where an answer recommended us
ALTER TABLE ai_answer_reads ADD COLUMN extras TEXT;         -- JSON { rec_unread, facts_checked, wrong, capabilities, untagged, rewrites }

-- One row per site × prompt × engine whose answer said something wrong about us: the fix (contest a cited page,
-- or put the right fact on our own page) and when an answer read clean again.
CREATE TABLE IF NOT EXISTS ai_wrong_facts (
  id            TEXT PRIMARY KEY,     -- sha1(host + prompt text + engine)
  site          TEXT NOT NULL,
  prompt_id     TEXT NOT NULL,
  prompt        TEXT NOT NULL,
  engine        TEXT NOT NULL,
  claims        TEXT NOT NULL DEFAULT '[]', -- JSON [{claim, fact}]: the claim in the reader's own words, the fact it breaks
  lane          TEXT NOT NULL,        -- contest | own
  source_domain TEXT,
  page_url      TEXT,
  why           TEXT,
  first_week    TEXT NOT NULL,
  last_week     TEXT NOT NULL,
  fixed_week    TEXT,                 -- the week that answer was read again with no wrong fact (or no longer named us)
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_wrong_facts_site ON ai_wrong_facts(site, fixed_week);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('ai_wrong_facts', 'growth', 'CLOUD_SYNC', 'EXTERNAL_OK',
   'Claims public AI answers make about her own sites that contradict the site''s published facts, in the reader''s own words, with the fix lane and a domain or our page. No answer text, no names.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0398_boss_ai_answers_gems');
