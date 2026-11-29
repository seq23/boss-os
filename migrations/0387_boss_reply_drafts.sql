-- 0387 · NOELLE'S REPLY DRAFTS (29 Nov 2026; the owner's approved plan, step 9; spry brain Settled decisions 29 Nov).
--
-- One row per public thread Noelle drafts a reply for (Reddit, Quora, Threads): the thread, why it is seen (its Google
-- rank or the AI answer citing it), the reply text she drafted, the model check's verdict, and what happened: booked into
-- the Sunday 10:00 Central sitting, posted by the owner (with its permalink), carried once, or dropped with a reason.
-- One draft per thread, ever (the unique index). Public text only: no customer, LP or client name; the draft is what
-- would be posted publicly under a disclosed account. Additive only.

CREATE TABLE IF NOT EXISTS reply_drafts (
  id              TEXT PRIMARY KEY,
  run_id          TEXT,
  platform        TEXT NOT NULL CHECK (platform IN ('reddit','quora','threads')),
  account         TEXT NOT NULL,
  business        TEXT NOT NULL,
  place           TEXT NOT NULL,                 -- the subreddit, Quora topic or Threads topic
  thread_url      TEXT NOT NULL,
  thread_title    TEXT,
  thread_age_days INTEGER,
  why_seen        TEXT NOT NULL,
  google_rank     INTEGER,
  ai_cited        INTEGER NOT NULL DEFAULT 0,
  rules_note      TEXT,                          -- the community's posted rules she read
  reply_to_id     TEXT,                          -- Threads only: the post's id, for the API
  draft_text      TEXT NOT NULL,
  check_verdict   TEXT CHECK (check_verdict IN ('pass','fail')),
  check_reasons   TEXT,
  status          TEXT NOT NULL DEFAULT 'drafted' CHECK (status IN ('drafted','checked','refused','booked','posted','skipped','dropped')),
  sitting_day     TEXT,
  carried_count   INTEGER NOT NULL DEFAULT 0,
  permalink       TEXT,
  reason          TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reply_drafts_thread ON reply_drafts(thread_url);
CREATE INDEX IF NOT EXISTS idx_reply_drafts_status ON reply_drafts(status, sitting_day);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('reply_drafts', 'growth', 'CLOUD_SYNC', 'EXTERNAL_OK',
   'Noelle''s reply drafts for public threads: the thread link, why it matters, the reply she would post under a disclosed account, its check and its outcome. Public text only; no customer, LP or client names.');

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0387_boss_reply_drafts');
