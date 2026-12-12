-- WHICH ACCOUNT BOSS OS'S UNATTENDED SEAT RUNS BILL, CHECKED DAILY (12 Dec 2026, the live repair of seq23/boss-os#798).
-- Since 9 Dec 2026 every Boss OS seat run is on her own plan token, never the Mac's sign-in; nothing recorded it
-- unless a mail-tail agent happened to run. credential-check.mjs probeSeat() now uses the token daily (one tool-less
-- Haiku turn) and posts the answer here. ADDITIVE ONLY. Seeded 'unknown' with no checked_at: nothing has checked it
-- until the prober runs.
INSERT OR IGNORE INTO credential_probes
  (id, label, what_depends, state, fix_steps, max_age_hours, created_at, updated_at) VALUES
  ('cred_claude_seat', 'Your own Claude plan, which Boss OS''s unattended jobs run on',
   'Every Boss OS job that runs Claude by itself (the mail tail, repo changes, the model reads). With this dead they either stop or run on whatever account the Mac''s Claude Code is signed into, which on 9 Dec 2026 was West Peek''s plan.',
   'unknown',
   'In Terminal: claude setup-token, and sign in with your own Claude account (not West Peek). Copy the token it prints. Then: cd ~/GitHub/boss-os && npm run vault:set ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN and paste it. Then run: npm run credentials:check',
   36, unixepoch() * 1000, unixepoch() * 1000);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0409_boss_the_seat_login_is_checked_daily');
