-- NO DUTY NAMES A RETIRED CLAUDE MODEL (13 Dec 2026). Claude Code refuses claude-sonnet-4-5-20250929 at the start ("There's
-- an issue with the selected model"), so every Claude run of the Executive Intelligence Report since 5 Dec died in seconds.
-- "sonnet" is the plan's own name for its current Sonnet and does not expire. Only the model text changes; paused stays
-- paused and every other field of task_input is untouched.
UPDATE standing_duties
   SET task_input = json_set(task_input, '$.requested.model', 'sonnet')
 WHERE json_extract(task_input, '$.requested.model') = 'claude-sonnet-4-5-20250929';

UPDATE standing_duties
   SET task_input = json_set(task_input, '$.model', 'sonnet')
 WHERE json_extract(task_input, '$.model') = 'claude-sonnet-4-5-20250929';

UPDATE standing_duties
   SET task_input = json_set(task_input, '$.requested.model_by_backend.bk_claude_code', 'sonnet')
 WHERE json_extract(task_input, '$.requested.model_by_backend.bk_claude_code') = 'claude-sonnet-4-5-20250929';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0415_boss_no_duty_names_a_retired_model');
