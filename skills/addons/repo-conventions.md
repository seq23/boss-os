## Boss OS add-on: repo-conventions

These are the Boss OS specifics for this method: the Boss OS paths, routes and commands the method's placeholders stand for, and the lines that named Boss OS or her other businesses.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- Use when touching a brain, adding a migration, writing anything that waits on a GitHub run, or adding a scheduled job, in boss-os, west-peek-os or any repo.
- **`~/Brains/<slug>.md`** header says `Source: Boss OS · pulled <ts> · edit in Boss OS, not here`.
- **A header older than a few hours means the hourly pull is stale** (launchd `com.seq.boss-brains-pull`, at :23 past each hour it runs, the Mac's off hours aside) — repair it, then read. `~/Brains` is on the Mac only; a cloud session has no copy.
- **Retired slugs still resolve** (`RETIRED_BRAINS` in boss-os, e.g. `industry-guides → spry`); use the live slug.

### Edit recipe (Boss OS)
1. GET `/api/boss/brains/<slug>`.
2. Change one section with the pure helpers in `src/shared/boss/brains/brain.mjs`: `replaceSection`, `appendToSection`, `setNumber(md, metric, value, day)`.
3. PUT `/api/boss/brains/<slug>` with `{ section, text }`.
4. Run it from boss-os as `npm run -s vault:run -- node <script>` so the passcode is injected, never printed.
- Docs: boss-os `docs/boss/BRAINS.md`; routes `src/worker/boss/routes/brains.ts`; store `src/worker/boss/brains/store.ts`.

### Scheduled metric writer and migrations (Boss OS)
- Scheduled metric writer (template: `scripts/brains/t2r-numbers.mjs`)
- **Additive and idempotent shapes**: `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE … ADD COLUMN`, `INSERT OR IGNORE`. Never `DROP TABLE` or `DROP COLUMN`; a retirement keeps the old rows as history (boss-os `0326_…restructure.sql` keeps `RETIRED_BRAINS`).
- **Pages projects do not apply migrations on deploy**: run the repo's migrate script after the merge (p-n-p `npm run admin:migrate`).
- **Boss OS refuses a `DROP` in a new or changed migration**: `npm run validate:migrations-keep-data` (`scripts/validate/migrations-keep-their-data.mjs`). In west-peek-os, "additive only" is still convention.

### Scheduled jobs (Boss OS)
- **Before `launchctl bootstrap`, run `node scripts/ops/plist-central.mjs <file.plist>`** (boss-os). `centralToLocalOffset()` compares the Mac's zone with `America/Chicago` in both DST states; `shiftPlist()` moves each Hour and carries Weekday/Day across midnight; a `<!-- central-shifted -->` marker makes it idempotent.
- **The installer lints first**: `scripts/ops/install-agent-launchd.sh` `lint_plist` shifts the plist or stops with `NAMED STOP [PLIST_TZ] … not loaded`. Tests: `tests/launchdCentral.test.ts`; `validate:plists-well-formed`.
- **Workers: fixed UTC crons** (`crons = ["0 * * * *", "*/5 * * * *"]`, boss-os `wrangler.toml`: the hourly tick and the five-minute duty clock) **and decide "is it her 06:00 / her Monday" in code** with `America/Chicago` (`src/worker/boss/cron/cadence.ts`; `weekOf` in `src/shared/boss/schedule/clock.mjs`). Never encode a Central hour as a fixed UTC cron — it drifts an hour twice a year.

### Repo working rules and model routing (Boss OS)
- Copy the `## Docs first` paragraph from any repo's AGENTS.md (e.g. seq23/keepmyproof).
- Every validator is listed in its repo's registry AND in the central validator matrix (Boss OS living map: validator × repo, what behaviour it protects, why, kind, when it runs) — an unlisted validator fails CI.
- Site-wide SEO/AEO/GEO standards are checked centrally — the Monday search-readiness audit (boss-os) over the live site and the shared `search-loop` engine's gate — never re-implemented as per-repo validators.
- **The order is ONE file: `seq23/boss-os` `src/shared/models/chains.json`** (model plan draft 3, her yes 4 Dec 2026: "ok yes go with draft 3"; shape in `src/shared/models/README.md`).
- Privacy: **LP search and brokerage mail stay on paid models only** (her words 17 Dec 2026: "i go back and forth on this i really dont care but for LP search and brokerage i do care and want private"); other mail follows the live routing, rule `private-data-routes` in `src/shared/boss/rules.json` and the order file (`private-data-routing`). The file's `wpos_lp` row (West Peek OS's real LP data) is the one masked row: plan seats first, free models on masked text only, the capped API last.
- **The cap ledger is built** (seq23/boss-os #670, merged 4 Dec 2026: D1 `claude_api_ledger`, every claude_api path writes it and asks it first); **the cap switch stays OFF until the coordinator turns it on** (setting `claude_api_cap_enforced` = "true", after reading her real Console balance): until then the ledger records and warns but does not stop at the cap (a ledger that cannot be read still refuses).
- **One round per change** (her call 15 Nov 2026, after one community change took 7 PRs and 4 hours: "these changes should not have taken over 3 hours")
- (5) Boss OS merges are batched, never back to back.
