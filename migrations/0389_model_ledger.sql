-- 4 December 2026 — the model ledger (model plan draft 3, her yes "ok yes go with draft 3"; "claude api fallback is
-- last resort but cap it"). Additive only: three new tables, nothing existing is changed.
--
-- claude_api_ledger  every Claude API use, from any path (the Worker's Anthropic adapter, any-model.mjs, ai-run and
--                    talk through the vault's credit gate), in cents, per calendar month in Central. `id` is the
--                    caller's own id for the use, so a spend posted twice (an offline queue replayed) counts once.
-- model_calls        one row per answered call, by lane and kind: the Monday usage line counts these.
-- cloudflare_ai_usage  Workers AI neurons per account per UTC day, read from Cloudflare's own analytics by Toni's
--                    risk watch: the main account's metered overage against her $10 a month (ruling 30 Nov 2026).
CREATE TABLE IF NOT EXISTS claude_api_ledger (
  id          TEXT PRIMARY KEY,
  month       TEXT NOT NULL,
  at          INTEGER NOT NULL,
  source      TEXT NOT NULL,
  caller      TEXT,
  kind        TEXT,
  model       TEXT,
  in_tokens   INTEGER NOT NULL DEFAULT 0,
  out_tokens  INTEGER NOT NULL DEFAULT 0,
  cents       REAL NOT NULL CHECK (cents >= 0),
  cost_known  INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_claude_api_ledger_month ON claude_api_ledger (month);

CREATE TABLE IF NOT EXISTS model_calls (
  id      TEXT PRIMARY KEY,
  day     TEXT NOT NULL,
  lane    TEXT NOT NULL,
  kind    TEXT NOT NULL,
  source  TEXT NOT NULL,
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_model_calls_day ON model_calls (day);

CREATE TABLE IF NOT EXISTS cloudflare_ai_usage (
  account  TEXT NOT NULL,
  day      TEXT NOT NULL,
  neurons  INTEGER NOT NULL CHECK (neurons >= 0),
  read_at  INTEGER NOT NULL,
  PRIMARY KEY (account, day)
);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0389_model_ledger');
