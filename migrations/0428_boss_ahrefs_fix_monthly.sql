-- The Ahrefs audit fix runs once a month, the night of the 1st at 22:15 Central (owner ask 21 Dec 2026:
-- "the automated job should start agin and maybe at a reduced cadence so it doesnt take up so much ai usage").
-- It was paused on 4 Dec for running out of AI room. Each Ahrefs weekly report is a full snapshot of the site,
-- so a monthly pass reading the latest report still sees every open issue; it simply spends a quarter of the AI.
-- mac_tick = 'daily': the launchd entry really fires every night (duty-due asks this row whether there is work),
-- and 0295 had copied 'weekly', which made the owner's own schedule picker refuse "monthly".
-- Wall-clock columns only; clockRepair places next_due_at (validate:duty-clock).
UPDATE standing_duties
   SET cadence = 'monthly',
       weekday = NULL,
       weekdays = NULL,
       local_hour = 22,
       local_minute = 15,
       mac_tick = 'daily'
 WHERE id = 'duty_site_audit_repair';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0428_boss_ahrefs_fix_monthly');
