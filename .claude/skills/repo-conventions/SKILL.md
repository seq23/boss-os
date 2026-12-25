---
name: repo-conventions
description: Recipes shared across her repos — reading or updating a company brain (any "update the <business> brain" ask, such as a number, a ruling or a fact), a scheduled metric writer, writing a D1/SQL migration (schema_version row, pin test, additive only), scripts that wait on CI with land's bounded wait, and scheduling launchd jobs or Worker crons in Central time. Use when touching a brain, adding a migration, writing anything that waits on a GitHub run, or adding a scheduled job, in any repo.
---
<!-- methods-sync: copied from the shared methods library (seq23/seq-bin methods/repo-conventions at fae1cc018564). Do not edit here: change the method in seq-bin, or this repo's add-on in skills/addons/. -->
# Repo conventions

Rules: follow the repo's `AGENTS.md` and the OS's own rules file (brains; merging and deploying: `land`, live records, additive migrations; waiting is a script's job); this skill is only the how-to.

## Company brains
- **`~/Brains/<slug>.md`** header says `Source: <OS> · pulled <ts> · edit in <OS>, not here`, naming the OS that holds the brain (see its add-on).
- **A header older than a few hours means the hourly pull is stale** (its launchd job is named in the OS's add-on) — repair it, then read.
- **Retired slugs still resolve** (the OS keeps a retired-to-live map); use the live slug.
- **Eight sections, in order**: Company · Numbers · Priorities · People · Voice · Settled decisions · Open questions · Who does what.
- **Gaps are `[MISSING]`, one per line. Numbers is a table** `| Metric | Definition | Source | Value | Last updated |`. **Settled decisions are** `- YYYY-MM-DD — decision — why`.
- **Private parts go inside `<!-- confidential -->…<!-- /confidential -->`** (see `private-data-routing`).

### Edit recipe (never the local file)
1. GET the brain from the OS's brains API (route named in its add-on).
2. Change one section with the OS's pure brain helpers: `replaceSection`, `appendToSection`, `setNumber(md, metric, value, day)`.
3. PUT it back to the same route with `{ section, text }`.
4. Run it through the OS's vault runner so the passcode is injected, never printed.
- Docs, routes and store: named in the OS's add-on.

### Scheduled metric writer (template: named in the OS's add-on)
- **`--dry-run` prints the cells and writes nothing.**
- **Only aggregates leave the Mac**; names or emails are read locally to exclude test accounts, from a list kept on the Mac outside every repo. No exclusion list = no numbers.
- **An unreadable source writes `not read: <reason>` into its cell**, never 0.
- **Each run ends with a census line** (`rule-zero-shapes`).

## Migrations
- **Additive and idempotent shapes**: `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE … ADD COLUMN`, `INSERT OR IGNORE`. Never `DROP TABLE` or `DROP COLUMN`; a retirement keeps the old rows as history.
- **Every file ends by recording itself**:
```sql
INSERT OR IGNORE INTO schema_version (migration) VALUES ('<file stem>');
```
- **The pin test**: the newest `schema_version` row equals the newest migration file name, so a forgotten row fails CI. Example: the OS's own pin test, named in its add-on. WHY: migration 0285 (#307) and 0167 (d9c0542) each needed a follow-up "Record schema version" fix.
- **And re-applying every migration is a tracked no-op** (the OS's own migrations test, named in its add-on).
- **Copy both tests into any repo with a `migrations/` folder that lacks them.**
- **Pages projects do not apply migrations on deploy**: run the repo's migrate script after the merge.
- **Note**: where no validator yet rejects `DROP` in a new migration, "additive only" is convention (the OS's add-on says where).

## Waiting on CI in a script
- **Copy `wait_run_bounded <run> <ceiling>` from `~/bin/land`**: poll to a conclusion; past the ceiling cancel only a run seen to hang (no step moving for a whole ceiling), never one waiting for a machine or still working; return `cancelled-at-ceiling`, which the caller turns into `NAMED STOP [<STEP>_PAST_CEILING]`.
- **Ceiling = 1.5 × `last_duration`, read from the newest SUCCESSFUL run, floor 10 minutes**:
```sh
last=$(gh run list -R "$repo" -w "$wf" -b main --status success --limit 1 --json startedAt,updatedAt \
  -q '.[0] | ((.updatedAt|fromdate) - (.startedAt|fromdate))')
ceiling=$(( last * 3 / 2 )); [ "$ceiling" -ge 600 ] || ceiling=600
```
  WHY: a 2-minute failed run once set the ceiling and cut off a healthy 12-minute run (1 Nov 2026).
- **A GitHub 5xx is exit 75, "could not verify"** — never read as green.
- **A repo with its own deploy workflow is declared in land's route table** (`SELF=`, `PROMOTE_VIA`, `PROMOTE_WF`, `STAGING`, `SMOKE`); `tests/test-land-routes.sh` fails if a Cloudflare deploy workflow has no route waiting for it.

## Scheduled jobs in Central time
- **Write every plist's `StartCalendarInterval` Hour in Central**, the clock the comments, duty rows and screens use.
- **Before `launchctl bootstrap`, run the OS's plist shifter on `<file.plist>`** (named in its add-on). `centralToLocalOffset()` compares the Mac's zone with `America/Chicago` in both DST states; `shiftPlist()` moves each Hour and carries Weekday/Day across midnight; a `<!-- central-shifted -->` marker makes it idempotent.
- **The installer lints first**: its `lint_plist` shifts the plist or stops with `NAMED STOP [PLIST_TZ] … not loaded`. Tests and validator: named in the OS's add-on.
- **Jobs are defined in Central; the tz watcher keeps launchd in step when her Mac changes zone**: `~/bin/tz-watch.sh` (launchd `com.seq.tz-watch`: `/etc/localtime` changes, login, hourly) re-runs only the installers whose recorded offset (kept in the Mac's app-support folder) differs. A new installer that writes hours goes into its `installers()` list.
- **Workers: one hourly UTC cron** (`crons = ["0 * * * *"]` in `wrangler.toml`) **and decide "is it her 06:00 / her Monday" in code** with `America/Chicago` (`weekOf(now)`). Never encode a Central hour as a fixed UTC cron — it drifts an hour twice a year.
- **Once-a-day jobs on an hourly cron claim the local day before acting** and release it on failure.
- **Every installed label and cron is cited in the Schedule / Email Map manifest** (`living-map`).

## Repo working rules (detail)
- **Browser work:** CLI/API over Chrome; in Chrome, `get_page_text`/`find` over screenshots, at
   0.5 scale.
- **A new repo for a business starts from its brand** (7 Nov 2026): `DESIGN.md` at the root points to the approved Brand note in the brain, the Claude Design system and `~/.claude/skills/design-<slug>`; CSS tokens come from that one block. No brand yet → the repo carries no UI until the `brand` skill is done.
- **A new repo starts with an `AGENTS.md` holding the Docs first line** (15 Dec 2026): before using a library, framework, API or cloud service, read its current official docs for the version in the repo's lockfile or pins (the vendor's docs site, `llms.txt` or `--help`; Anthropic and Claude docs through the Claude Docs MCP when connected); never write against memory of an API; cite the doc URL in the PR body. Copy the `## Docs first` paragraph from any repo's AGENTS.md. A repo that has only a `CLAUDE.md` puts it there; if one file points to the other, edit only the one it points to.
- **New repos start lean** (1 Nov 2026). Merge gate = typecheck + behaviour unit tests + ONE validators runner holding only safety checks (secrets/owner emails/names never in a public repo, rule-0 named stops, deploy safety, money/data paths if any). Every validator is listed in its repo's registry AND in the central validator matrix (the OS's living map: validator × repo, what behaviour it protects, why, kind, when it runs) — an unlisted validator fails CI. Never copy another repo's validator kit wholesale. Site-wide SEO/AEO/GEO standards are checked centrally — the Monday search-readiness audit over the live site and the shared `search-loop` engine's gate — never re-implemented as per-repo validators. A new validator must name the behaviour it protects and the incident or risk behind it; no validator checks another validator.
- **Server code or paid endpoints → run the `ship-ready` (security.md) skill before launch.**
- **What's broken** is `~/bin/whats-broken`: launchd `com.seq.whats-broken-night` (every night 22:00 CT) and `com.seq.whats-broken-list` (06:25 CT); they replaced the retired `com.seq.ci-sweep` on 4 Dec 2026 (`~/bin/launchd/retired.txt`). Count red from the newest run per workflow on `main`, not run history.
- **Never run a bare `wrangler deploy`** — stale client, local dev bindings. If the production
  script fails, read its error; it explains itself.
- **`git rm --cached` + gitignore deletes the file on every other checkout that pulls** — move it
  out first. Repos live in `~/GitHub`.

- **Never wait with `until ! pgrep -f "land 60"`**: the waiting shell's own command line contains "land 60", so pgrep finds itself and the loop never ends (1 Nov 2026: 19 such shells sat for up to 13 hours). Wait on the PID (`wait $pid`, or `while kill -0 $pid`), or bracket the pattern (`pgrep -f "[l]and 60"`), or just run the command in the same background call and let it end.

## Model routing, change rounds and validators (detail)
- **No standing rule ties a job to a model** (her words 13 Nov 2026: "there needs to be no standing rule about any … model"). [[route-by-ability]] Every job goes to the cheapest route that can really do it, judged by measured results; the order below is today's evidence, re-ranked from the run logs monthly, never a fixed assignment, and no rule, test or validator names a model (one exception, her words 13 Nov 2026: "the daily brief can name a model thats different"). The choice is mine: never ask her, never report the model unless asked. `/model` is hers; never suggest a switch. Waiting is a script, never a model.
- **The order is ONE file: the OS's model order file, named in its add-on** (model plan draft 3, her yes 4 Dec 2026: "ok yes go with draft 3"). A job names its KIND, never a model: 1 high stakes, 2 hard internal (builds), 3 reading and sorting (the default), 4 public writing in bulk, 5 her sessions. Read each kind's order in that file; never retype it here or anywhere else. Re-ranking = editing that file, never a model id written anywhere else. Antigravity (`agy`) and Codex lanes are Mac only; off the Mac Claude runs on her plan token (vault `ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN`). Every lane that fails logs lane, reason, next lane; a failed lane cools 10 minutes, never for the whole run.
- **Two limits that are not about ability.** Privacy: LP search and brokerage mail stay on paid models only (her words 17 Dec 2026: "for LP search and brokerage i do care and want private"); her other private mail, calendar and chat follow the model order file; the data the OS's add-on names as limited also gets masking and the rest of `private-data-routing`. Money: the Claude API is the capped last resort (warning → a Notices line, cap → named stop `CLAUDE_API_CAP` until the credit renews on the 27th; cap in the same file, her yes 4 Dec 2026). **The cap ledger**: every claude_api path writes it and asks it first, and a ledger that cannot be read refuses; whether it is built and whether its cap switch is on is in the OS's add-on. Cloudflare overage kept to a small monthly ceiling; never another paid API.
- **Every agent brief says**: own worktree; tests and validators in ONE batched call; output filtered at source; no agents of its own; any wait is one blocking call; locally run ONLY the typecheck and the tests for the files it changed (one call), then push and let the PR's CI run the full suite and e2e: never a local full suite or local e2e, and wait on CI with one bounded call (exception: a check CI cannot run, e.g. a Mac-only job or a repo with no CI; her call 10 Nov 2026 after two agents spent 30+ min on local suites); report ≤10 lines.
- **One round per change** (her call 15 Nov 2026, after one change took 7 PRs and 4 hours: "these changes should not have taken over 3 hours"): (1) practice run on the BRANCH before the PR (`npm run practice` where the repo has it), output read line by line; (2) every finding, and anything she adds mid-round, goes on one list and lands as ONE PR; a new PR only after the round closes; (3) the pre-push hook runs the typecheck ONLY; CI runs every test and validator once and re-runs last time's failures first (her yes 22 Nov 2026: no duplicated checks); `npm run check:changed` stays as an optional manual command; (4) one owner per job: the full brief is settled before an agent starts, later asks are the next round unless they are a stop, and a job of a handful of calls is done inline, not delegated; (5) the OS's merges are batched, never back to back. [[one-round-per-change]]
- **Only important checks stay** (her call 10 Nov 2026): a validator is kept only for safety (legal, compliance, claims, disclosure and risk checks count as safety and are never cut), a break a real person would hit (build, a page/app/form/email/payment path, the live site, a job that silently does nothing), or data integrity, AND only where nothing else catches it; everything else is cut, unsure defaults to cut unless it is plausibly safety.
- **Guard a behaviour fix with ONE test or validator where the behaviour lives**; hard-fail on zero items; prove it negatively. Never a validator for wording or of other validators. Every validator is listed in its repo's registry and the central validator matrix; new repos start lean.
- **CI shape**: ≤5-minute merge gate (typecheck, unit, validators); e2e post-merge or nightly with a job timeout ~4× normal; production only on an e2e-green commit (`land --promote`). A step past 1.5× its last duration is cancelled and investigated, never watched. [[build-first-test-in-batches]]

## Working rules
The working rules (her rulings) live in ONE place: the OS's own rules file, named in its add-on below. This skill holds only its own craft. The text that used to be copied here is archived in `~/.claude/skills-archive/2026-12-06/`.

<!-- methods-sync: this repo's add-on starts here (skills/addons/). Everything above is the shared method. -->

## Boss OS add-on

- This is Boss OS: her personal system. Work here serves her own life and her side businesses. West Peek's own
  business runs in West Peek OS, and nothing from here is copied into it. The Fund I LP jobs (the LP drip and
  the LP follow-ups) stay in Boss OS by her ruling (15 Dec 2026); they are not moved to West Peek OS.
- Facts come from `~/Brains/personal.md` and `~/Brains/team.md`, plus the brain of whichever business the work
  serves. `~/Brains` is on her Mac only, and no copy is in this repo (it is public): a cloud session says which
  brain it could not read and works from this repo's docs, never from memory. A new fact or ruling is saved in Boss OS's Brains screen, never in this repo and never in a shared method.
- Keys live only in the vault. Never write one into a file, a skill or a log.
- This repo is public. What goes into a commit is visible to anyone.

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
