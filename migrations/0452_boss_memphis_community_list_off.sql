-- The Memphis community list lands OFF (1 Jan 2027). Its approved words and 57-address list wait for
-- the owner's word: nothing goes until this pause is lifted, and never before 5 Jan 2027 9:00 Central
-- (catalog.ts `notBefore`). Touches this one new key only; every other business keeps its own switch.
INSERT INTO outreach_domain_state (business_key, paused_at, pause_reason, updated_at)
VALUES ('memphiscommunitylist', CAST(strftime('%s','now') AS INTEGER) * 1000,
        'Off until your word: the Memphis community list waits for your test email and your go.',
        CAST(strftime('%s','now') AS INTEGER) * 1000)
ON CONFLICT(business_key) DO UPDATE SET
  paused_at = COALESCE(outreach_domain_state.paused_at, excluded.paused_at),
  pause_reason = COALESCE(outreach_domain_state.pause_reason, excluded.pause_reason);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0452_boss_memphis_community_list_off');
