-- THE OPERATING MAP BRAIN (owner, 16 Dec 2026: one operating map for Boss OS and West Peek OS). Additive:
-- one new plain-document row. She pastes the map on the Brains page; Simone reads it with her summaries.
-- The repo is public: the row is the bare seed (validate:brains checks it is exactly seedFor(slug, title));
-- the map itself is written in Boss OS after deploy, never here.
INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('operating-map', 'Operating map — how your whole system runs', '# Operating map — how your whole system runs

Paste the operating map here in Boss OS: every agent, job, business and growth lane, where each lives, and the links to her important pages. Private details stay here, never in the repo.
', CAST(unixepoch() AS INTEGER) * 1000, 'seed');

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0419_boss_operating_map_brain');
