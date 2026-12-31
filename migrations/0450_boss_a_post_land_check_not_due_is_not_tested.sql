-- A POST-LAND CHECK THAT COULD NOT LOOK IS NOT TESTED, NOT FAILED (rule nothing-silent).
--
-- The repo-change lane read every non-zero exit of a post-land step as a failure and spent a rework
-- on it, including a proof that was simply not due yet. Exit 75 is now recorded on the change and the
-- step is run again later.
--
--   proof_check_at          — when the step may run again; the row is not claimable before it.
--   proof_not_tested_count  — how many times it could not look (slows the re-check to daily; at MAX_NOT_TESTED it stops).
--   proof_note              — the step's command, exit code and output from the last such run.

ALTER TABLE repo_changes ADD COLUMN proof_check_at INTEGER;
ALTER TABLE repo_changes ADD COLUMN proof_not_tested_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE repo_changes ADD COLUMN proof_note TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0450_boss_a_post_land_check_not_due_is_not_tested');
