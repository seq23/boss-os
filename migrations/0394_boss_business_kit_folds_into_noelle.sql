-- 4 December 2026 — the five business-kit seats fold into Noelle (her rulings, personal brain, 4 Dec 2026:
-- the business-kit entries fold into Noelle; "BOSS OS IS ALL BLACK FEMALES" and her current team is good enough;
-- "WE CAN TURN ON NOELLE WHEN I DECIDE WE HAVE EVERYTHIGN FUCKING RIGHT"; her yes "yes to all plan changes").
--
-- 1. The five seats 0392 made are RETIRED, never deleted: merged into emp_growth (Noelle), the same shape
--    0175 and the merge endpoint write, so their rows stay as history and activeRoster stops routing to them.
--    Mail to their old addresses still reaches the Worker (the routing rules stay) and goes to Simone with a
--    note (intake/mail.mjs holdForOffDesk) while Noelle is off; to Noelle once she is on.
-- 2. Each daily business loop (duty_business_loop_*) is re-owned by Noelle's seat. Nothing else about a loop
--    changes: same hour, same script, and `suspended` is NOT touched (YouTube stays suspended, the rest run).
-- 3. Work still waiting on a retired seat goes to Simone (Noelle is off), so nothing waits on nobody.
--
-- Additive only: no row is deleted.

UPDATE employees SET lifecycle = 'merged', status = 'retired', merged_into = 'emp_growth' WHERE id = 'emp_biz_wkys';
UPDATE employees SET lifecycle = 'merged', status = 'retired', merged_into = 'emp_growth' WHERE id = 'emp_biz_time_2_read';
UPDATE employees SET lifecycle = 'merged', status = 'retired', merged_into = 'emp_growth' WHERE id = 'emp_biz_industry_guides';
UPDATE employees SET lifecycle = 'merged', status = 'retired', merged_into = 'emp_growth' WHERE id = 'emp_biz_youtube';
UPDATE employees SET lifecycle = 'merged', status = 'retired', merged_into = 'emp_growth' WHERE id = 'emp_biz_kdp';

UPDATE tasks SET employee_id = 'emp_chief'
 WHERE employee_id IN ('emp_biz_wkys', 'emp_biz_time_2_read', 'emp_biz_industry_guides', 'emp_biz_youtube', 'emp_biz_kdp') AND status IN ('queued','awaiting_approval');

UPDATE standing_duties SET employee_id = 'emp_growth',
  task_title = 'Read the signals of We Keep You Spry and report what moved (Noelle''s business; a read-only script)'
 WHERE id = 'duty_business_loop_wkys';

UPDATE standing_duties SET employee_id = 'emp_growth',
  task_title = 'Read the signals of Time-2-Read (heygetonmylevel included) and report what moved (Noelle''s business; a read-only script)'
 WHERE id = 'duty_business_loop_time_2_read';

UPDATE standing_duties SET employee_id = 'emp_growth',
  task_title = 'Read the signals of Industry Guides and report what moved (Noelle''s business; a read-only script)'
 WHERE id = 'duty_business_loop_industry_guides';

UPDATE standing_duties SET employee_id = 'emp_growth',
  task_title = 'Read the signals of YouTube (How We Know, Whisper Almanac) and report what moved (Noelle''s business; a read-only script)'
 WHERE id = 'duty_business_loop_youtube';

UPDATE standing_duties SET employee_id = 'emp_growth',
  task_title = 'Read the signals of KDP books and report what moved (Noelle''s business; a read-only script)'
 WHERE id = 'duty_business_loop_kdp';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0394_boss_business_kit_folds_into_noelle');
