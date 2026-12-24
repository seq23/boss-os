-- THE THIRD BRIEFING WRITER (her ruling 24 December 2026: the briefing's writers are Claude, Codex
-- and Antigravity only). `bk_antigravity` is the Antigravity CLI (`agy`) on her Google plan, on her
-- Mac, the same shape as bk_claude_code and bk_codex: `agent_executed`, claimed by the sync agent,
-- no credential in the Worker. It is billed to the plan, never to credits: every call runs with
-- useG1Credits false (scripts/sync-agent/backends/agy.mjs).
--
-- NARROW ON PURPOSE. `research` is the kind the daily briefing is filed as; the seat writes the
-- briefing only (a launch by hand is refused, backends/registry.ts byHand). It cannot commit, merge,
-- push, deploy or read a secret, and it never receives firm context or the reader file
-- (backends/dispatch.ts, routes/backends.ts).
--
-- Additive only.

INSERT OR IGNORE INTO execution_backends
  (id, display_name, class, capabilities, allowed_kinds, forbidden_actions,
   credential_ref, security_notes, monthly_ceiling_micros, status, status_reason) VALUES
  ('bk_antigravity', 'Antigravity CLI', 'agent_executed',
   '["completion","reasoning","review"]',
   '["research"]',
   '["commit","merge","push","deploy","secret_read"]',
   'local:antigravity-google-session',
   'Runs on the owner''s Mac via the Batch 5 agent. No key exists in the Worker: it signs in with her Google account on the Mac. Each call runs print mode with its own settings file: AI credits off, file reads only inside the empty work folder, no commands, no file writes. It is never given firm context or the reader file.',
   0, 'enabled',
   'Enabled 24 December 2026 as the third writer of the daily briefing.');

UPDATE execution_backends
   SET spend_kind = 'free', cost_basis = 'plan_equivalent', ceiling_source = 'stored'
 WHERE id = 'bk_antigravity';

INSERT OR IGNORE INTO credential_probes
  (id, label, what_depends, state, fix_steps, max_age_hours, backend_id, created_at, updated_at) VALUES
  ('cred_seat_antigravity', 'Antigravity seat on your Mac',
   'The third writer of the daily briefing, used when the Claude and Codex seats cannot write it.',
   'unknown',
   'On your Mac, open Antigravity and sign in with your Google account (and confirm no GEMINI_API_KEY or GOOGLE_API_KEY reaches the runner environment). Then run: npm run vault:run -- node scripts/sync-agent/agent.mjs work-once',
   36, 'bk_antigravity', unixepoch() * 1000, unixepoch() * 1000);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0438_antigravity_seat');
