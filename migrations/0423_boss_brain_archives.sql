-- DATED ARCHIVE BRAINS (hostile review 18 Dec 2026: spry, wkys and personal past what an agent reads first). Additive:
-- three plain-document rows, each the bare seed (validate:brains checks seedFor(slug, title)). Sections move in through
-- Boss OS after deploy, never here (the repo is public).
INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('spry-archive', 'Spry Labs — dated archive', '# Spry Labs — dated archive

Sections moved here word for word from the brain named in the title, each under a heading that says the date it moved. Nothing here binds: a ruling stays in its brain.
', CAST(unixepoch() AS INTEGER) * 1000, 'seed');

INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('wkys-archive', 'We Keep You Spry (WKYS) — dated archive', '# We Keep You Spry (WKYS) — dated archive

Sections moved here word for word from the brain named in the title, each under a heading that says the date it moved. Nothing here binds: a ruling stays in its brain.
', CAST(unixepoch() AS INTEGER) * 1000, 'seed');

INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('personal-archive', 'Personal — dated archive', '# Personal — dated archive

Sections moved here word for word from the brain named in the title, each under a heading that says the date it moved. Nothing here binds: a ruling stays in its brain.
', CAST(unixepoch() AS INTEGER) * 1000, 'seed');

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0423_boss_brain_archives');
