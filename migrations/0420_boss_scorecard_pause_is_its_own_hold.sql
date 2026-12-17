-- 0420 — A SCORECARD PAUSE IS ITS OWN HOLD, AND NEVER LIFTS ANOTHER (16 Dec 2026).
--
-- The owner asked (16 Dec 2026) for expert judgment behind anything that could turn a job off, and
-- an independent review found that the Scorecard paused a business's outreach in the same slot the
-- complaint and bounce brakes and Toni use (paused_at / pause_reason). Its restart tap then cleared
-- that slot, which could lift a complaint pause the brakes never lift on their own. The Scorecard
-- now writes its own two columns: sending is held while EITHER is set, and its restart clears only
-- its own. Additive only.
ALTER TABLE outreach_domain_state ADD COLUMN scorecard_paused_at INTEGER;
ALTER TABLE outreach_domain_state ADD COLUMN scorecard_pause_reason TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0420_boss_scorecard_pause_is_its_own_hold');
