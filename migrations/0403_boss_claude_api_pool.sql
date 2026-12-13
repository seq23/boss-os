-- 9 December 2026 — THE TWO-KEY CLAUDE API POOL (her ask 9 Dec 2026: the direct Claude API lane is one pool of her
-- own $200 monthly API credit and West Peek's $100 monthly credit). ADDITIVE ONLY: two columns, no row changed.
--   key_id  which pool key (chains.json claudeApiPool.keys) a row was spent on. Every row before today was spent on
--           her own key, so the default 'seq' keeps the month's total exactly what it was.
--   stop    NULL for spend; a named stop written as a 0-cent row: CLAUDE_API_CREDIT_OUT (Anthropic said the key
--           has no credit left this month), CLAUDE_API_CAP (the key reached its cap), CLAUDE_API_KEY_FAILOVER (a scope
--           moved to its next key). Ids are per key, scope and month, so each is written once a month.
-- `month` stays the row's credit month, now per key (each key renews on its own cycleStartDay).
ALTER TABLE claude_api_ledger ADD COLUMN key_id TEXT NOT NULL DEFAULT 'seq';
ALTER TABLE claude_api_ledger ADD COLUMN stop TEXT;
CREATE INDEX IF NOT EXISTS idx_claude_api_ledger_key_month ON claude_api_ledger (key_id, month);
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0403_boss_claude_api_pool');
