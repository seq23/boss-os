-- THE TRAINING SETTING ON THE CLAUDE ACCOUNTS THAT READ PRIVATE TEXT (agents plan step p0-sec, 22.6).
-- scripts/ops/lib/training-setting.mjs reads it with the daily credential check and posts the answer here.
-- 'dead' on these rows means training is ON; 'unknown' means it could not be read, never that it is off.
-- ChatGPT and Google have no row: nothing can read their setting, so a card for them could never clear.
-- ADDITIVE ONLY. Seeded 'unknown' with no checked_at. max_age_hours 168: the plan asks for weekly.
INSERT OR IGNORE INTO credential_probes
  (id, label, what_depends, state, fix_steps, max_age_hours, created_at, updated_at) VALUES
  ('cred_training_claude', 'The training-off setting on your Claude account',
   'Your mail and brains are read on this account.',
   'unknown', 'Open claude.ai, Settings, Privacy, and turn off the model improvement setting. Then run: npm run credentials:check',
   168, unixepoch() * 1000, unixepoch() * 1000),
  ('cred_training_claude_wp', 'The training-off setting on West Peek''s Claude account',
   'West Peek''s partner mail and LP data are read on this account.',
   'unknown', 'Open claude.ai signed in as West Peek, Settings, Privacy, and turn off the model improvement setting. Then run: npm run credentials:check',
   168, unixepoch() * 1000, unixepoch() * 1000);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0452_boss_the_training_setting_is_checked');
