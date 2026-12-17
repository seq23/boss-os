-- TWO OPEN LOOPS ROWS FOR FRIDAY 18 DEC 2026 (owner, 16 Dec 2026, 8:15 PM Central: "u need to add these to fri dec
-- 18 open loops then : Not built yet: the asks-to-remember list on Open Loops ... Wren taking over the West Peek
-- Ventures inbox ..."). Additive: two new rows, nothing changed. Fixed ids, so a re-run is a no-op.
-- Signed LPs moving to West Peek gets no row: she enters signed LPs into West Peek OS by hand (her words, 8:16 PM:
-- "i will manually enter LPs into west peek that is not code needed").
INSERT OR IGNORE INTO owner_open_loops
  (id, title, finish_line, next_step, owner, next_date, due_date, business, section, status, source, created_at, updated_at)
VALUES
  ('olp_asks2remember1218', 'Asks-to-remember list on Open Loops',
   'A list on Open Loops of the things she asked us to remember, so nothing she said drops',
   'Build the list (table, endpoints, a section on the Open Loops page) and show her the first rows',
   'claude', '2026-12-18', '2026-12-18', 'operating-map', 'not_finished', 'open', 'manual',
   CAST(unixepoch() AS INTEGER) * 1000, CAST(unixepoch() AS INTEGER) * 1000),
  ('olp_wreninbox00001218', 'Wren takes over the West Peek Ventures inbox',
   'Wren reads and handles the West Peek Ventures inbox; Simone stays out of it',
   'Connect that inbox to Wren and write what she does with it; anything going out still needs her or Scooter''s yes',
   'claude', '2026-12-18', '2026-12-18', 'west-peek-ventures', 'not_finished', 'open', 'manual',
   CAST(unixepoch() AS INTEGER) * 1000, CAST(unixepoch() AS INTEGER) * 1000);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0421_boss_open_loops_fri_dec_18');
