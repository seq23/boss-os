-- 5 December 2026 — A SEAT HER MAC CANNOT WORK IS A HOLD (repair of Brokerage Sourcing Sweep, tsk_m8vsfe5t4gcqxb54).
--
-- A run parked for her Mac was judged dead after 24 hours without any record of whether a seat on her Mac
-- could take it. The claimer skipped signed-out or locally-exhausted seats — and returned without calling
-- the cloud at all when no seat was usable — so `execution_backends.exhausted_until` stayed NULL, migration
-- 0396's triggers never moved `claimable_from`, `heldForReset` saw no hold, and the reaper threw the run away.
--
-- NO NEW TABLE: the hold keeps its one home (`execution_backends.exhausted_until`), so 0396's two triggers,
-- the dispatch guard, the printed ladder, `parkedWait`, Kendra and Today honour it automatically. This one
-- nullable column records WHO set the hold:
--   * 'report' — a run that actually ran reported its plan out of usage (`POST /backends/report`).
--                The device door can never shorten, lift or re-label a 'report' hold.
--   * 'device' — her Mac's claimer reported the seat unusable on this cycle (`POST /backends/claim`).
--                Short-lived (derived from clock.mjs MAC_POLL_EVERY_MS) and lifted as soon as her Mac
--                reports the seat usable again.
--
-- Signed-out seats also report into the credential liveness register that already exists (`credential_probes`),
-- with `backend_id` pointing at each seat's row, so a dead seat login appears where dead logins already appear
-- instead of only in a launchd stderr log.
--
-- Additive only: one nullable column, backfill of active holds to 'report', and two probe rows.

ALTER TABLE execution_backends
  ADD COLUMN exhausted_by TEXT CHECK (exhausted_by IS NULL OR exhausted_by IN ('report', 'device'));

UPDATE execution_backends
   SET exhausted_by = 'report'
 WHERE exhausted_until IS NOT NULL AND exhausted_by IS NULL;

INSERT OR IGNORE INTO credential_probes
  (id, label, what_depends, state, fix_steps, max_age_hours, backend_id, created_at, updated_at) VALUES
  ('cred_seat_claude_code', 'Claude Code seat on your Mac',
   'Claude-seat duties and research runs on your Mac (the Executive Intelligence Report fallback, sourcing, and code/browser jobs).',
   'unknown',
   'On your Mac, open Terminal and run: claude login (and confirm no ANTHROPIC_API_KEY reaches the runner child environment). Then run: npm run vault:run -- node scripts/sync-agent/agent.mjs work-once',
   36, 'bk_claude_code', unixepoch() * 1000, unixepoch() * 1000),

  ('cred_seat_codex', 'Codex seat on your Mac',
   'Codex-seat duties on your Mac (Brokerage Sourcing Sweep, Backlink prospecting, Tool scouting, Practice week, and the Executive Intelligence Report primary seat).',
   'unknown',
   'On your Mac, open Terminal and run: codex login (and confirm no OPENAI_API_KEY reaches the runner child environment). Then run: npm run vault:run -- node scripts/sync-agent/agent.mjs work-once',
   36, 'bk_codex', unixepoch() * 1000, unixepoch() * 1000);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0400_boss_a_seat_her_mac_cannot_work_is_a_hold');
