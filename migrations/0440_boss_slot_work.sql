-- WHAT A CLOCK SLOT'S RUN OWED AND DID (25 Dec 2026). Additive only.
-- A clock job with no duty row had no place to say what it did: the slot only said it ended well.
-- NULL means the run printed no such line (unknown, never 0). owed_count -1 means it could not read what it owed.

ALTER TABLE cloud_job_dispatches ADD COLUMN owed_count INTEGER;
ALTER TABLE cloud_job_dispatches ADD COLUMN output_count INTEGER;
ALTER TABLE cloud_job_dispatches ADD COLUMN owed_why TEXT;
ALTER TABLE cloud_job_dispatches ADD COLUMN wait_until INTEGER;
ALTER TABLE cloud_job_dispatches ADD COLUMN wait_for TEXT;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0440_boss_slot_work');
