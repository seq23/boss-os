-- A provider can exhaust its own allowance before the local daily slot cap is reached.
ALTER TABLE free_search_quota_days ADD COLUMN refused_at INTEGER;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0412_boss_a_refused_free_search_is_recorded');
