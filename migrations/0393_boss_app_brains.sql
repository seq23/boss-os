-- THE FIVE APP BRAINS (her ask 4 Dec 2026: "do the brains cleanup now dont wait"). Additive: one bare
-- eight-section seed per Spry Labs app. Each app's voice, rulings and defense record move word for word out of
-- `spry` after deploy, in Boss OS; the repo is public, so each seed is the skeleton only (validate:brains).
INSERT OR IGNORE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES
  ('a-player-mode', 'A Player Mode — a Spry Labs app', '# A Player Mode — a Spry Labs app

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
', CAST(unixepoch() AS INTEGER) * 1000, 'seed'),
  ('dream-wedding', 'Dream Wedding — a Spry Labs app', '# Dream Wedding — a Spry Labs app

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
', CAST(unixepoch() AS INTEGER) * 1000, 'seed'),
  ('keepmyproof', 'KeepMyProof — a Spry Labs app', '# KeepMyProof — a Spry Labs app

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
', CAST(unixepoch() AS INTEGER) * 1000, 'seed'),
  ('approvalprep', 'ApprovalPrep — a Spry Labs app', '# ApprovalPrep — a Spry Labs app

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
', CAST(unixepoch() AS INTEGER) * 1000, 'seed'),
  ('peace-be-still', 'Peace Be Still — a Spry Labs app', '# Peace Be Still — a Spry Labs app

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

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0393_boss_app_brains');
