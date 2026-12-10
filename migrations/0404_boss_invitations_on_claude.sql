-- 10 December 2026 — THE INVITATIONS SORTER READS ON CLAUDE (#806, her words: "the email's first read was done
-- extensively by me a while ago"). invitations/run.ts now walks the first_read chain (Claude on her API key, through
-- the cap's ledger), never a free model, so the roster's label for the duty says so. Label only: a worker_job duty's
-- requested.model picks nothing; the chain does. ADDITIVE ONLY: one row's label changed.
UPDATE standing_duties
   SET task_input = json_set(COALESCE(task_input, '{}'), '$.requested.model', 'claude-sonnet-5-5')
 WHERE id = 'duty_invitations';
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0404_boss_invitations_on_claude');
