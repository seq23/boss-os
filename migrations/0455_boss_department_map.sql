-- THE DEPARTMENT MAP (her words, 1 Jan 2027: "add the department map to step 5 for both"). ADDITIVE ONLY.
-- The names she reads, one per live seat, from src/shared/boss/departments.mjs (tests/boss/departments.test.ts pins
-- the two together). No rule compares this text, so the order of deploy and migration does not matter.
UPDATE employees SET department = 'Executive Operations' WHERE id = 'emp_chief';
UPDATE employees SET department = 'Growth & Distribution' WHERE id = 'emp_growth';
UPDATE employees SET department = 'Relationships & Origination' WHERE id = 'emp_relationship';
UPDATE employees SET department = 'Research & Intelligence' WHERE id = 'emp_research';
UPDATE employees SET department = 'Engineering & Product Delivery' WHERE id = 'emp_repo';
UPDATE employees SET department = 'Systems & Reliability' WHERE id = 'emp_continuity';
UPDATE employees SET department = 'Risk, Legal & Governance' WHERE id IN ('emp_risk', 'emp_legal');
UPDATE employees SET department = 'Personal Performance' WHERE id = 'emp_practice';
UPDATE employees SET department = 'Institutional Knowledge' WHERE id = 'emp_knowledge';
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0455_boss_department_map');
