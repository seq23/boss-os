-- 5 December 2026 — a Threads draft is claimed before it is published (engineering check on #631: two ticks could post
-- the same reply twice). Additive: one nullable column; no business record changes.
ALTER TABLE reply_drafts ADD COLUMN posting_at INTEGER;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0397_boss_reply_drafts_posting_claim');
