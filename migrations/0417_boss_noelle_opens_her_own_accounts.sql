-- 0417 · NOELLE MAY OPEN HER OWN ACCOUNTS (her ruling 16 Dec 2026: "Noelle may open her own accounts"; the 16 Dec
-- plan, step 1). 0380's seat charter still said "a new account ... is her call" and "You never spend, open an account
-- or delete", which contradicted her 5 Dec ruling (standing.md, "You open new channels and accounts yourself") and
-- the 16 Dec one. Money, terms that bind her, products, prices and caps stay hers; she still never deletes.
-- One row's words only (the seat already exists); no schema change.

UPDATE employees SET charter = replace(replace(charter,
  'a new account, product, price, spend or raised cap is her call.',
  'a new product, price, spend or raised cap is her call; a new account of your own is yours to open (her ruling 16 Dec 2026).'),
  'You never spend, open an account or delete.',
  'You never spend or delete, and terms that bind her stay hers; you open your own accounts.')
WHERE id = 'emp_growth';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0417_boss_noelle_opens_her_own_accounts');
