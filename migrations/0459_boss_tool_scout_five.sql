-- The tool scout asked for "three or fewer" tools while its floor is three NEW ones (floors.ts), so one repeat failed the
-- run (31 Dec 2026: 2 new, 1 repeat). It now looks for five. Words only; each line changes nothing if it was edited since.
UPDATE standing_duties
   SET task_input = json_set(task_input, '$.prompt', replace(json_extract(task_input, '$.prompt'),
         'Three tools you actually investigated beat fifteen', 'Aim for five new tools, and never fewer than three. Five tools you actually investigated beat fifteen'))
 WHERE id = 'duty_tool_scout' AND json_valid(task_input);
UPDATE standing_duties
   SET success_criteria = replace(success_criteria, 'Three or fewer tools, each aimed', 'Three to five new tools, each aimed')
 WHERE id = 'duty_tool_scout';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0459_boss_tool_scout_five');
