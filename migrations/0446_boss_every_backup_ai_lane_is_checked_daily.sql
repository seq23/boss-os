-- EVERY BACKUP AI LANE IS CHECKED DAILY (30 Dec 2026). When the Claude seat key was revoked on 29 Dec the lanes meant to
-- take over mostly could not, and nothing had said so. scripts/ops/lib/lane-probes.mjs asks each one a tiny made-up
-- question in the daily credential check and posts the answer here. ADDITIVE ONLY. Seeded 'unknown', never checked.
-- 0445 is taken by the alert-cards branch.
INSERT OR IGNORE INTO credential_probes
  (id, label, what_depends, state, fix_steps, max_age_hours, created_at, updated_at) VALUES
  ('cred_lane_codex', 'Codex, the backup when Claude is out',
   'Unattended jobs move to Codex when the Claude plan is out or refused.',
   'unknown', 'Open Terminal, run: codex login, and choose Sign in with ChatGPT.',
   36, unixepoch() * 1000, unixepoch() * 1000),
  ('cred_lane_agy', 'Antigravity on the Mac, a backup for Claude',
   'Unattended jobs use its Claude and Gemini models when the Claude plan is out.',
   'unknown', 'Open the Antigravity app on the Mac and sign in with Google.',
   36, unixepoch() * 1000, unixepoch() * 1000),
  ('cred_lane_agy_simone', 'Simone''s own Antigravity sign-in',
   'Simone moves to it first when the Claude plan is out. Without it she drops straight to Codex.',
   'unknown', 'In ~/GitHub/boss-os run: npm run simone:agy-signin, and pick the Google account on the link it shows.',
   36, unixepoch() * 1000, unixepoch() * 1000),
  ('cred_lane_gemini_free', 'The free Gemini lane',
   'Free reading and sorting jobs start here.',
   'unknown', 'Make a new key at aistudio.google.com, save it with: npm run vault:set GEMINI_API_KEY',
   36, unixepoch() * 1000, unixepoch() * 1000),
  ('cred_lane_workers_ai_cf2', 'The free Cloudflare AI lane (second account)',
   'Free reading jobs move here when Gemini is out.',
   'unknown', 'Make a new Workers AI token on the second Cloudflare account and save it in the vault.',
   36, unixepoch() * 1000, unixepoch() * 1000),
  ('cred_lane_openrouter_free', 'The free OpenRouter lane',
   'The last free lane before the capped Claude API.',
   'unknown', 'Make a new key at openrouter.ai/keys and save it with: npm run vault:set OPENROUTER_API_KEY',
   36, unixepoch() * 1000, unixepoch() * 1000);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0446_boss_every_backup_ai_lane_is_checked_daily');
