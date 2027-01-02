-- Migration 0463: the silent-post alarm and the warning pause (combined plan A10, A11; 2 Jan 2027). Additive only.

-- One row per thing the watch has judged, keyed by its alarm key: a post that went or did not, or a business that
-- could not be read. told_at keeps one miss to one morning line however often it is read.
CREATE TABLE IF NOT EXISTS tiktok_watch (
  key TEXT PRIMARY KEY,
  outcome TEXT,
  first_unread_at INTEGER,
  told_at INTEGER,
  checked_at INTEGER NOT NULL
);

-- Platform warnings. ended_at: the signal stopped (a channel reads connected again), so a new one counts again.
-- restarted_at: the owner turned posting back on after it. verdict 'pending' pauses but is not counted.
CREATE TABLE IF NOT EXISTS tiktok_warnings (
  id TEXT PRIMARY KEY,
  business TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('disconnected', 'refused_post', 'seen')),
  ref TEXT NOT NULL,
  note TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('pending', 'warning', 'not')),
  all_pause INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  paused_at INTEGER,
  ended_at INTEGER,
  restarted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS tiktok_warnings_open ON tiktok_warnings (business, source, ref) WHERE ended_at IS NULL;

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('tiktok_watch', 'growth', 'CLOUD_SYNC', 'LOCAL_ONLY', 'which of our own TikTok posts went out; no model reads it')
ON CONFLICT(entity) DO NOTHING;
INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('tiktok_warnings', 'growth', 'CLOUD_SYNC', 'EXTERNAL_OK', 'platform warnings about our own accounts; only the platform error line of a refused post is read by a model')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0463_boss_tiktok_watch');
