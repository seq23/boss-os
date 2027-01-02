-- The risk watch runs before the morning email (2 Jan 2027): it ran 10:35, after the 06:40 email, so a
-- lapsed domain or a failed payment reached her a day late. Daily 05:12 Central. Wall-clock columns only: the Worker places the instant (clockRepair).
-- duty_risk_watch: daily 05:12
UPDATE standing_duties SET local_hour = 5, local_minute = 12 WHERE id = 'duty_risk_watch';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0461_boss_risk_watch_before_the_email');
