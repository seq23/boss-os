-- Porch & Party office outreach moves to spring 2027 (her words 30 Dec 2026: "no - for pnp we need
-- to get started on outreach asap"). Words only: the duty's name and what it says it does. Its pause,
-- its history and every prospect row stay as they are.
UPDATE standing_duties SET
  name = 'Office spring outreach',
  task_title = 'Find local offices and send the approved spring note on weekdays',
  success_criteria = 'Published contact addresses only, checked valid by NeverBounce; the sender ramps 5, then 10, then 12 first emails a weekday, one follow-up three days later, and pauses itself on bounces or a complaint. Nothing sends before the words carry an approval. Stop for every reply or opt-out, at four paid business bookings, or after May 15, 2027. Count progress in the morning email.'
WHERE id = 'duty_pnp_corporate_outreach';
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0447_boss_pnp_spring_outreach');
