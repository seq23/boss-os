-- ONE CLOUDFLARE TOTAL A BILL MONTH (her ruling 1 Jan 2027: $30 a month for everything on Cloudflare).
--
-- cloudflare_month  every per-use charge the saved keys can read, both accounts together, as the daily risk watch
--                   last priced it (scripts/ops/lib/cloudflare-month.mjs). router/modelLedger.ts reads it to answer
--                   "may optional Cloudflare work run?". One row per bill month, keyed by its first day (UTC).
--                   A partial read under the cap is never stored, so it cannot read as the month's total.
-- cloudflare_ai_usage (0389) is no longer written or read; its rows are kept.

CREATE TABLE IF NOT EXISTS cloudflare_month (
  cycle            TEXT PRIMARY KEY,
  read_at          INTEGER NOT NULL,
  used_cents       REAL NOT NULL CHECK (used_cents >= 0),
  projected_cents  REAL NOT NULL CHECK (projected_cents >= 0),
  unread           TEXT NOT NULL DEFAULT '[]'
);

INSERT INTO data_policy (entity, subsystem, residency, ai_processing, reason) VALUES
  ('cloudflare_month', 'metering', 'CLOUD_SYNC', 'LOCAL_ONLY',
   'One Cloudflare cost total per bill month, with the products that could not be read. No personal data; never sent to a model.')
ON CONFLICT(entity) DO NOTHING;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0454_boss_cloudflare_month');
