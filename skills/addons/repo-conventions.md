## Boss OS add-on: repo-conventions

These are the Boss OS specifics for this method: the Boss OS paths, routes and commands the method's placeholders stand for, and the lines that named Boss OS or her other businesses.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- Use when touching a brain, adding a migration, writing anything that waits on a GitHub run, or adding a scheduled job, in boss-os, west-peek-os or any repo.
- **`~/Brains/<slug>.md`** header says `Source: Boss OS · pulled <ts> · edit in Boss OS, not here`.
- **A header older than a few hours means the hourly pull is stale** (launchd `com.seq.boss-brains-pull`, :23 each hour) — repair it, then read.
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
- **Note**: no validator yet rejects `DROP` in a new migration in west-peek-os or boss-os; "additive only" is convention there.

### Scheduled jobs (Boss OS)
- **Before `launchctl bootstrap`, run `node scripts/ops/plist-central.mjs <file.plist>`** (boss-os). `centralToLocalOffset()` compares the Mac's zone with `America/Chicago` in both DST states; `shiftPlist()` moves each Hour and carries Weekday/Day across midnight; a `<!-- central-shifted -->` marker makes it idempotent.
- **The installer lints first**: `scripts/ops/install-agent-launchd.sh` `lint_plist` shifts the plist or stops with `NAMED STOP [PLIST_TZ] … not loaded`. Tests: `tests/launchdCentral.test.ts`; `validate:plists-well-formed`.
- **Workers: one hourly UTC cron** (`crons = ["0 * * * *"]`, boss-os `wrangler.toml`) **and decide "is it her 06:00 / her Monday" in code** with `America/Chicago` (`cron/cadence.ts`, `weekOf(now)`). Never encode a Central hour as a fixed UTC cron — it drifts an hour twice a year.

### Repo working rules and model routing (Boss OS)
- Copy the `## Docs first` paragraph from any repo's AGENTS.md (e.g. seq23/keepmyproof).
- Every validator is listed in its repo's registry AND in the central validator matrix (Boss OS living map: validator × repo, what behaviour it protects, why, kind, when it runs) — an unlisted validator fails CI.
- Site-wide SEO/AEO/GEO standards are checked centrally — the Monday search-readiness audit (boss-os) over the live site and the shared `search-loop` engine's gate — never re-implemented as per-repo validators.
- **The order is ONE file: `seq23/boss-os` `src/shared/models/chains.json`** (model plan draft 3, her yes 4 Dec 2026: "ok yes go with draft 3"; shape in `src/shared/models/README.md`).
- Privacy: **only real LP data in the fund's OS is limited** (the file's `wpos_lp` row: Claude → Codex → Gemini 4 Neon → free models on masked text only → capped API; `private-data-routing`); everywhere else, Boss OS deal and LP mail included, any route reads unmasked.
- **The cap ledger is built** (seq23/boss-os #670, merged 4 Dec 2026: D1 `claude_api_ledger`, every claude_api path writes it and asks it first); **the cap switch stays OFF until the coordinator turns it on** (setting `claude_api_cap_enforced` = "true", after reading her real Console balance): until then the ledger records and warns but does not stop at the cap (a ledger that cannot be read still refuses).
- **One round per change** (her call 15 Nov 2026, after one community change took 7 PRs and 4 hours: "these changes should not have taken over 3 hours")
- (5) Boss OS merges are batched, never back to back.
