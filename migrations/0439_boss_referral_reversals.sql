-- PARTNER REFERRALS: REFUNDS (25 Dec 2026). Additive only.
-- `refunded_cents` is the TOTAL taken off a sale so far; `lines` says which orders a payout is made of
-- ([{"order_ref":"...","cents":n}], a minus line being a refund netted against a later payout).

ALTER TABLE referral_conversions ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE referral_payouts ADD COLUMN lines TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0439_boss_referral_reversals');
