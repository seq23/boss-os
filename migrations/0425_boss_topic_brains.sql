-- TOPIC BRAINS (18 Dec 2026: spry, wkys and personal were past the 10,000-word cap). Additive: four rows, each the bare seed
-- (validate:brains checks seedFor(slug, title): the skeleton). They are REAL brains with all eight sections, the children
-- of spry, wkys and personal (TOPIC_BRAINS in brain.mjs). Sections move in through Boss OS after deploy, never here (the
-- repo is public).
INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('spry-growth', 'Spry Labs — growth', '# Spry Labs — growth

## Company
[MISSING]

## Numbers
| Metric | Definition | Source | Value | Last updated |
|---|---|---|---|---|
| [MISSING] | | | [MISSING] | |

## Priorities
[MISSING]

## People
[MISSING]

## Voice
[MISSING]

## Settled decisions
[MISSING]

## Open questions
[MISSING]

## Who does what
[MISSING]
', CAST(unixepoch() AS INTEGER) * 1000, 'seed');

INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('spry-products', 'Spry Labs — product lines without their own brain', '# Spry Labs — product lines without their own brain

## Company
[MISSING]

## Numbers
| Metric | Definition | Source | Value | Last updated |
|---|---|---|---|---|
| [MISSING] | | | [MISSING] | |

## Priorities
[MISSING]

## People
[MISSING]

## Voice
[MISSING]

## Settled decisions
[MISSING]

## Open questions
[MISSING]

## Who does what
[MISSING]
', CAST(unixepoch() AS INTEGER) * 1000, 'seed');

INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('wkys-growth', 'WKYS — growth', '# WKYS — growth

## Company
[MISSING]

## Numbers
| Metric | Definition | Source | Value | Last updated |
|---|---|---|---|---|
| [MISSING] | | | [MISSING] | |

## Priorities
[MISSING]

## People
[MISSING]

## Voice
[MISSING]

## Settled decisions
[MISSING]

## Open questions
[MISSING]

## Who does what
[MISSING]
', CAST(unixepoch() AS INTEGER) * 1000, 'seed');

INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('boss-system', 'Boss OS — the system''s own rulings', '# Boss OS — the system''s own rulings

## Company
[MISSING]

## Numbers
| Metric | Definition | Source | Value | Last updated |
|---|---|---|---|---|
| [MISSING] | | | [MISSING] | |

## Priorities
[MISSING]

## People
[MISSING]

## Voice
[MISSING]

## Settled decisions
[MISSING]

## Open questions
[MISSING]

## Who does what
[MISSING]
', CAST(unixepoch() AS INTEGER) * 1000, 'seed');

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0425_boss_topic_brains');
