-- The TikTok loader's ledger (combined plan A1, 1 Jan 2027). One row per video, ever: the unique indexes are what
-- make a second post of the same video, on the same account or another, impossible.
CREATE TABLE IF NOT EXISTS tiktok_loads (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  business TEXT NOT NULL,
  script TEXT NOT NULL,
  video_sha TEXT NOT NULL,
  format TEXT NOT NULL,
  caption TEXT NOT NULL,
  made_with_ai INTEGER NOT NULL,
  due_at INTEGER,
  state TEXT NOT NULL CHECK (state IN ('reserved', 'unknown', 'scheduled', 'failed', 'deleted', 'manual')),
  buffer_id TEXT,
  note TEXT,
  alerted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS tiktok_loads_video ON tiktok_loads (video_sha);
CREATE UNIQUE INDEX IF NOT EXISTS tiktok_loads_script ON tiktok_loads (business, script);

-- The one first-video yes already recorded: Dream Wedding's hand-and-chat style ("so anything in that style can
-- proceed already approved. any new format needs my approval after the first one", 1 Jan 2027).
INSERT OR IGNORE INTO settings (key, value, updated_at)
VALUES ('tiktok_yes:dream-wedding:hand-and-chat', '{"by":"Sequoia, 1 Jan 2027"}', 1798822800000);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('tiktok_loads', 'growth', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'Which video went to which of her TikTok accounts, with its caption and post time, so none is ever posted twice. Read by the loader and the off switch; never sent to a model.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0462_boss_tiktok_loads');
