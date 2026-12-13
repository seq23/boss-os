-- 12 December 2026 — her rewrite reasons, saved and read by the next round (overhaul task 23, 11 Dec 2026: "save her
-- rewrite reasons"; her go 12 Dec: "keep going and finish this"). Additive only.
--
-- One store for every reason she gives when she corrects an agent's work: a change note on a draft, a note when she
-- holds, sends back or skips something, and her change or undo of a decision made for her (the pull-back). Written by
-- src/worker/boss/rewriteReasons/store.ts at each place her words arrive; read by buildPromptParts (every employee's
-- prompt) and Simone's claim, for that agent and business (src/shared/boss/rewriteReasons/reasons.mjs).
-- private = 1 when the reason came from a private surface or a private business (LP, deal, children's, WKYS client) or
-- the business is unknown: those lines reach a prompt only inside a confidential span, which every non-Claude exit cuts.

CREATE TABLE IF NOT EXISTS owner_rewrite_reasons (
  id          TEXT PRIMARY KEY,
  agent       TEXT NOT NULL,
  business    TEXT,
  surface     TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('change', 'hold', 'skip', 'undo', 'note')),
  note        TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 2000),
  private     INTEGER NOT NULL CHECK (private IN (0, 1)),
  created_at  INTEGER NOT NULL,
  UNIQUE (surface, item_id, note)
);
CREATE INDEX IF NOT EXISTS owner_rewrite_reasons_by_agent ON owner_rewrite_reasons (agent, business, created_at);
INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('owner_rewrite_reasons', 'agents', 'CLOUD_SYNC', 'EXTERNAL_WITH_APPROVAL',
   'Her own words when she corrects an agent''s work, read back into that agent''s next prompt. Private lines (LP, deal, children''s, WKYS client, or an unknown business) reach a prompt only inside a confidential span, cut before any non-Claude route.')
ON CONFLICT(entity) DO NOTHING;
INSERT OR IGNORE INTO schema_version (migration) VALUES ('0412_boss_owner_rewrite_reasons');
