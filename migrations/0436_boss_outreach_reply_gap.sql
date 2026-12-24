-- The outreach engine could read no reply from 8 Dec 2026 (its mailbox was removed on purpose), so an
-- opt-out sent by reply may not have been read. While this row is here the engine sends to nobody but the
-- test recipient; it is removed only by POST /api/boss/outreach/replies-read-back, which reads the
-- connected mailbox first. Additive: one settings row.
INSERT OR IGNORE INTO outreach_settings (key, value, updated_at, updated_by) VALUES ('replies_unread_since', '2026-12-08T00:00:00Z', 1796688000000, 'migration 0436');

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0436_boss_outreach_reply_gap');
