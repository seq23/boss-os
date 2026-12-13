-- Background maintenance cadence locked (owner ruling, 13 Dec 2026):
-- Consolidate Search Readiness (duty_search_readiness_repair) and Ahrefs site-audit (duty_site_audit_repair)
-- onto Wednesday night (22:15 Central = 04:15 UTC Thursday) so SEO/site-audit auto-fixing never drains
-- Codex/Antigravity quota across multiple nights of the week.
UPDATE standing_duties
   SET cadence = 'weekly',
       weekday = 3,
       local_hour = 22,
       local_minute = 15,
       next_due_at = (unixepoch(date('now', '-6 hours', '+1 day', 'weekday 3')) + 28 * 3600 + 15 * 60) * 1000
 WHERE id IN ('duty_search_readiness_repair', 'duty_site_audit_repair');

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0414_boss_maintenance_cadence_dec13');
