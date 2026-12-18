-- 0424 · A REPLY THE MODEL CALLS "UNCERTAIN" IS RECORDED AND TOLD ONCE, NEVER RE-READ EVERY HOUR (18 Dec 2026).
--
-- Hostile review of 18 Dec 2026: when the capped Claude API answers "uncertain" for an outreach reply, the engine
-- treated it as "unavailable", left the reply unrecorded and read it again every hourly tick, one capped API call a
-- tick for ever. outreach_replies cannot hold it (its classification CHECK has no such word and a CHECK cannot be
-- altered in place), so the unclear reply is its own small table: the Gmail message id (the key the engine already
-- skips on), the prospect, and when she was told. Additive only: one new table and its data_policy row.
CREATE TABLE IF NOT EXISTS outreach_unclear_replies (
  gmail_message_id TEXT PRIMARY KEY,
  prospect_id      TEXT,
  business_key     TEXT,
  noted_at         INTEGER NOT NULL
);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('outreach_unclear_replies', 'relationships', 'CLOUD_SYNC', 'EXTERNAL_OK',
   'Which outreach reply the model could not classify, so it is read once and told to her once. A message id, a prospect id and a time; no mail text.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0424_boss_unclear_outreach_replies');
