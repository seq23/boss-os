-- Name the count interest-extract records without changing the floor, streak, or observation window.
UPDATE standing_duties SET output_metric = 'candidate deal emails read' WHERE id = 'duty_inbound_supply';
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0413_boss_inbound_supply_metric');
