-- Brokerage paused until further notice (her ruling 4 Dec 2026: "brokerage ... we can pause all of that until
-- further notice"). The brokerage duties are switched off through their own on/off flag (suspended = 1), never
-- deleted: un-suspending a row brings it back as it was. Only rows still on are touched, so a duty someone
-- already suspended keeps its own reason.
--
-- Paused (12): Monique's deal grid, inbound supply, ledger hunt, buyer hunt (Tuesday buyers email), seller hunt
-- (Thursday sellers email), pre-seed watch, the Sunday mailbox sweep, 8Raise credits (8Raise retired), interest
-- nudges and people worth a call (both reason over the brokerage sourcing contacts and interest ledger);
-- Camille's brokerage sourcing sweep; Danielle's filing research (the Tuesday funds half of the buyers email).
--
-- Left ON on purpose (fund work, not brokerage; it moves into West Peek OS): LP replies (duty_lp_daily), the LP
-- email drip (duty_lp8_drip), the LP prospect note and discovery (duty_prospects, duty_prospect_discovery: the
-- West Peek mailbox's LP prospects) and LP catch-ups (duty_catchups, lp-catchups.mjs).
UPDATE standing_duties
   SET suspended = 1,
       suspended_reason = 'Brokerage paused until further notice (her ruling 4 Dec 2026). Un-suspend to resume.'
 WHERE suspended = 0
   AND id IN ('duty_deal_grid', 'duty_inbound_supply', 'duty_ledger_hunt', 'duty_buyer_hunt', 'duty_seller_hunt',
              'duty_preseed_watch', 'duty_mailbox_sweep', 'duty_eightraise_budget', 'duty_interest_nudge',
              'duty_people_worth_a_call', 'duty_brokerage_sourcing', 'duty_filing_research');

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0394_boss_brokerage_paused');
