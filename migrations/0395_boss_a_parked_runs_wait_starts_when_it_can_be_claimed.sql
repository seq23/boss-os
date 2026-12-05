-- 4 December 2026 — A PARKED RUN'S WAIT STARTS WHEN IT CAN BE CLAIMED (Kendra's alarm task:tsk_m8y1jj4kpg6265y7).
--
-- "Backlink prospecting" (duty_link_prospects) parked on bk_codex at its Thursday 07:30 Central slot,
-- 2026-12-03T13:29Z, while her Codex plan was out of usage until 2026-12-04T12:59Z; her rule of 3 Nov 2026
-- keeps Codex-limited work on Codex's seat, so nothing was allowed to claim it. 1 min 59 s after the reset
-- Kendra said "has been waiting 23 h 31 min ... no machine ever claimed it", and the reaper would fail it
-- half an hour later: three readers counted the wait from the parking, so the whole hold became "unclaimed"
-- the moment it ended. The run now carries the fact: `claimable_from`, the moment it first became claimable,
-- written once by whoever makes it wait (dispatch onto a spent seat, `markSeatSpent`), and judged in one
-- place (src/shared/boss/backends/parkedWait.mjs). NULL means claimable since it was parked.
--
-- Additive only: one nullable column, and a backfill of runs still parked, unclaimed and unfinished on a seat
-- that carries a reset, so a run already waiting when this deploys is judged by the new clock. No live
-- business record changes; no row is deleted.

ALTER TABLE backend_runs ADD COLUMN claimable_from INTEGER;

UPDATE backend_runs
   SET claimable_from = (SELECT b.exhausted_until FROM execution_backends b WHERE b.id = backend_runs.backend_id)
 WHERE status = 'running' AND finished_at IS NULL AND claimed_at IS NULL AND claimable_from IS NULL
   AND (SELECT b.exhausted_until FROM execution_backends b WHERE b.id = backend_runs.backend_id) > started_at;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0395_boss_a_parked_runs_wait_starts_when_it_can_be_claimed');
