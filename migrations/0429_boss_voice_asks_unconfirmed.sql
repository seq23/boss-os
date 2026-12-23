-- An ask or reminder noted from something said by voice (Siri or the page's microphone) is not proven to be hers.
-- 1 = said by voice and not confirmed: it is kept, shown to her and emailed, and no run that can act on her Mac or
-- land changes is handed it. 0 = typed, mailed or (later) confirmed. There is no confirm action yet.
ALTER TABLE simone_asks ADD COLUMN unconfirmed_voice INTEGER NOT NULL DEFAULT 0;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0429_boss_voice_asks_unconfirmed');
