-- The risk watch runs before the morning email (2 Jan 2027): it ran 10:35, after the 06:40 email, so a
-- lapsed domain or a failed payment reached her a day late. Daily 05:12 Central (11:12 UTC in CST).
-- duty_risk_watch: daily 05:12
UPDATE standing_duties SET local_hour = 5, local_minute = 12, next_due_at = (unixepoch(date('now', '-6 hours', '+1 day')) + 11 * 3600 + 12 * 60) * 1000 WHERE id = 'duty_risk_watch';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0461_boss_risk_watch_before_the_email');
