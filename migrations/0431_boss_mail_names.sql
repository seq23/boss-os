-- 0431 (23 Dec 2026): the sender and subject behind a placeholder the daily run writes. Read only by the code that
-- fills a message on its way to her (agents/mailNames.ts); no run tool reads this table.
CREATE TABLE IF NOT EXISTS boss_mail_names (
  id TEXT PRIMARY KEY,
  sender TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Outside senders' own words: never sent to a model route.
INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('boss_mail_names', 'agents', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Sender and subject of mail the daily run read, kept so code can name them to her at delivery. Outside words: never sent to a model route.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0431_boss_mail_names');
