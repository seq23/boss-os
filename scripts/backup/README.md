# scripts/backup

Local D1 backup/restore (P1). Mechanism: shells out to `wrangler d1 execute WP_OS_DB --local`
— the same miniflare store `wrangler dev` uses. Fully offline; `--remote` is never used.

- `npm run backup:local` — export all D1 user tables to `backups/wpos-backup-<utc>.json` (gitignored).
- `npm run restore:local` — restore latest backup into an EMPTY local D1 (`--force` to wipe first).
- `node scripts/backup/prove-restore.mjs` — scripted seed → backup → wipe → restore → read-back proof.

See `docs/RECOVERY.md`.

## The Boss OS nightly copy (production, R2)

The Worker's nightly bundle writes one JSON copy of every cloud table to R2 (`snapshots/<iso>-<id>.json`,
row in `vault_snapshots`; `takeSnapshot` in `src/worker/boss/routes/vault.ts`). It is read in pages and
written in 8 MiB parts, so no single D1 read or Worker holds the whole file (4 Dec 2026: one `SELECT *`
over a 70 MB table failed it every night from 6 Nov). A failed, stuck, missing or near-empty copy is a
Notices line the same day (`vaultBackupCheck`, `src/worker/boss/alarms/kendra.ts`, hourly).

- `npm run -s vault:run -- node scripts/backup/vault-drill.mjs` — restore the newest copy into a scratch
  SQLite and count every table back (read-only against production). seq-bin's monthly
  `restore-drill.sh` runs it as its `vault` drill.
