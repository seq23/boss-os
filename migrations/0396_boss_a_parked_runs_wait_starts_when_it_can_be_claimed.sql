-- 4 December 2026 — A PARKED RUN'S WAIT STARTS WHEN IT CAN BE CLAIMED (Kendra's alarm task:tsk_m8y1jj4kpg6265y7).
--
-- "Backlink prospecting" (duty_link_prospects) parked on bk_codex at its Thursday 07:30 Central slot,
-- 2026-12-03T13:29Z, while her Codex plan was out of usage until 2026-12-04T12:59Z; her rule of 3 Nov 2026
-- keeps Codex-limited work on Codex's seat, so nothing was allowed to claim it. 1 min 59 s after the reset
-- Kendra said "has been waiting 23 h 31 min ... no machine ever claimed it", and the reaper would fail it
-- half an hour later: three readers counted the wait from the parking, so the whole hold became "unclaimed"
-- the moment it ended. The run now carries the fact: `claimable_from`, the moment it first became claimable,
-- judged in one place (src/shared/boss/backends/parkedWait.mjs). NULL means claimable since it was parked.
--
-- ONE WRITER: THE DATABASE ITSELF. The fact is written by the two triggers below, never by hand in a route:
--   * a seat going out of usage (any write of a later `execution_backends.exhausted_until`, from whichever
--     route reports it, today's five or a future one) stamps every run still parked, unclaimed and unfinished
--     on that seat with max(claimable_from, the reset) — a seat that goes spent AFTER a run was parked is the
--     live case (spent 29 Nov, parked 3 Dec);
--   * a run parked on a seat that is ALREADY out of usage is born carrying the reset.
-- Clearing `exhausted_until` (a run that succeeds) never clears `claimable_from`: the record of a wait that
-- already happened outlives the wait, so a plan that gets its usage back early starts the clock up to the old
-- reset — late rather than loud, on purpose. A wait is never moved earlier.
--
-- Additive only: one nullable column, two triggers, and a backfill of runs still parked, unclaimed and
-- unfinished on a seat that carries a reset, so a run already waiting when this deploys is judged by the new
-- clock. No live business record changes; no row is deleted.

ALTER TABLE backend_runs ADD COLUMN claimable_from INTEGER;

UPDATE backend_runs
   SET claimable_from = (SELECT b.exhausted_until FROM execution_backends b WHERE b.id = backend_runs.backend_id)
 WHERE status = 'running' AND finished_at IS NULL AND claimed_at IS NULL AND claimable_from IS NULL
   AND (SELECT b.exhausted_until FROM execution_backends b WHERE b.id = backend_runs.backend_id) > started_at;

CREATE TRIGGER IF NOT EXISTS backend_runs_wait_starts_at_seat_reset
AFTER UPDATE OF exhausted_until ON execution_backends
WHEN NEW.exhausted_until IS NOT NULL
BEGIN
  UPDATE backend_runs
     SET claimable_from = MAX(COALESCE(claimable_from, 0), NEW.exhausted_until)
   WHERE backend_id = NEW.id AND claimed_at IS NULL AND finished_at IS NULL AND status = 'running'
     AND COALESCE(claimable_from, 0) < NEW.exhausted_until;
END;

CREATE TRIGGER IF NOT EXISTS backend_runs_parked_on_spent_seat
AFTER INSERT ON backend_runs
WHEN NEW.claimed_at IS NULL AND NEW.finished_at IS NULL
BEGIN
  UPDATE backend_runs
     SET claimable_from = (SELECT b.exhausted_until FROM execution_backends b WHERE b.id = NEW.backend_id)
   WHERE id = NEW.id
     AND (SELECT b.exhausted_until FROM execution_backends b WHERE b.id = NEW.backend_id) > COALESCE(NEW.claimable_from, NEW.started_at);
END;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0396_boss_a_parked_runs_wait_starts_when_it_can_be_claimed');
