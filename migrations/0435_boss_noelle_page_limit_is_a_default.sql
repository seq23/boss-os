-- 0435 · A SEARCH PAGE LIMIT IS A DEFAULT, NOT A STOP (her words 24 Dec 2026: "yes - u r always allowed to adju the
-- page limits to suit a blitz or special need or whatever"). Noelle's seat charter (0380, 0417) says a "raised cap is
-- her call", which reads as if lifting a site's page limit needs a yes; her 5 Dec ruling already made page limits
-- Noelle's call. Money, products, prices and spend stay hers. One row's words only; no schema change.

UPDATE employees SET charter = replace(charter,
  'a new account of your own is yours to open (her ruling 16 Dec 2026).',
  'a new account of your own is yours to open (her ruling 16 Dec 2026). A search page limit is not one of those caps: it is a default you may lift for a blitz or special need without asking, dated with a reason and said in your report; the quality bar never moves (her words 24 Dec 2026).')
WHERE id = 'emp_growth';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0435_boss_noelle_page_limit_is_a_default');
