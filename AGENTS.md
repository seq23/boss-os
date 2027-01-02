# Boss OS — for agents working in this repo

Also read [`CLAUDE.md`](CLAUDE.md): which company brain to read first, and Simone's role.

Boss OS's own authority is the working rules ([`docs/WORKING_RULES.md`](docs/WORKING_RULES.md)), her
feature rulings ([`docs/boss/FEATURE_RULES.md`](docs/boss/FEATURE_RULES.md)) and the operating facts below.
Most other files in [`docs/boss/`](docs/boss/) are older plans: history, not rules, whether or not they carry
a "historical" banner. [`STATUS.md`](STATUS.md) was last checked against the code on 20 Sep 2026.
Operating facts and traps (the `/api/boss/*` mount, the passcode, mail keys, cadence, Mac runs,
lanes, performance) are in [`docs/boss/OPERATING_FACTS.md`](docs/boss/OPERATING_FACTS.md).
**Her rulings for each feature are in [`docs/boss/FEATURE_RULES.md`](docs/boss/FEATURE_RULES.md):
before you change a feature, read its section there.** The working rules for every session are
[`docs/WORKING_RULES.md`](docs/WORKING_RULES.md), generated from `src/shared/boss/rules.json`.

This repo began as a copy of West Peek OS. The copied fund code and the agent authority that
governed it (P0–P25, the canonical master plan, the registry seed generators) were retired on
22 Nov 2026; the fund's system is the `west-peek-os` repo. Documents under `docs/` that describe
that code carry a "historical" banner and govern nothing here.

## Docs first

Before using a library, framework, API or cloud service, read its current official docs for the version in this repo's lockfile or pins: the vendor's docs site, its `llms.txt` or `--help`; for Anthropic and Claude docs, the Claude Docs MCP when it is connected. Never write against memory of an API. Cite the doc URL in the PR body.

## Commands

- `npm run typecheck`
- Root tests: `npx vitest run tests/<file>.test.ts`. Boss OS tests:
  `npx vitest run -c vitest.boss.config.ts tests/boss/<file>.test.ts`.
- `npm run validate:scans` — the static validators; most have a `--self-test`, a few (such as
  `reachable.mjs`) have none ([`scripts/validate/README.md`](scripts/validate/README.md)).
- `npm run practice -- <mail id>` — her Mac only (it runs through the vault): this branch's mail reading on
  real mail, writing nothing. For a change to how her mail is read; not a step before every PR.
- Deploy on her Mac only through `land <pr>` (`npm run deploy:production`), never a bare `wrangler deploy`.
  From a cloud session, dispatch the deploy workflow with the commit and a reason:
  `gh workflow run deploy.yml -R seq23/boss-os -f sha=<commit> -f reason="<land's small-change verdict>"`
  (an empty reason needs a green e2e run on that commit); `scripts/deploy/production-gate.mjs` decides.
- Every PR body carries the five lines the five-lines check reads (Asked for, Expert POV, Customer POV,
  Entails, Review class): start from [`.github/pull_request_template.md`](.github/pull_request_template.md)
  (rule pr-body).

## Rules that bite

- Migrations are numbered and additive only (no DROP); each ends with its `schema_version` row.
- `event_record` and several other tables reject UPDATE or DELETE at the database layer: correct a
  mistake with a compensating row.
- Outbound `fetch` from worker code is allowlisted by file (`validate:authority`), and every model
  call goes through Boss OS's router in `src/worker/boss/router/` (`validate:ai-boundary`).
- The e2e suite runs on ONE worker against one local D1; `npm run e2e` resets that database first.
- Never weaken a failing test to force green; never claim a check ran when it did not.
- The repo is public. No real brain content, customer, LP, prospect or investor name, private
  address of hers or CAN-SPAM postal address goes in any git file, fixture, commit, PR, log or report;
  tests use invented data, and maps hold email addresses only masked. (FEATURE_RULES: Outreach 3, Brains 2, Emails to her 10, Email Map 3, Social Map 4.)
- A feature ruling, the code that enforces it and the test that pins it change in one PR. Several
  tests read their section of `docs/boss/FEATURE_RULES.md`; keep each heading word for word.
- Same PR, same map: a new sender goes on the Email Map manifest, a new social account, sameAs or
  posting job on the Social Map, a new or moved scheduled job on the Schedule (and a Scorecard row or
  `exempt` entry; a new sender, outreach series, pin feed or page loop needs a Scorecard row too), a
  new repo, domain, site, login or vault key on its map. The Email Map, Social Map, Schedule and
  Scorecard tests fail otherwise; the infra maps rely on you.
- Every email to her goes through the owner door (`ownerDoor`); no sender writes her address. She
  gets an email only when she must act, and it stays under Gmail's clip size (Emails to her 6, 8).
- Agents never spend money: every spend step is refused in code (`NEVER_SPEND_RULE`); an agent
  prepares everything up to the checkout and hands it to her as a decision.
- Mail (LP search, brokerage and partner mail and LP data included) goes to paid lanes first; only once those are out
  may it go to a free lane, with names masked first by `src/shared/boss/mail/maskNames.mjs` (`private: "mask-names"`,
  rule private-data-routes, her words 25 Dec 2026). The masker can miss an all-lowercase or ordinary-word name.
  Calendar details, chat, children's text and WKYS customer text never reach a free lane (`private: true`); sender,
  subject and a short preview may, for sorting (inbox clean-out snippet, Invitations 5).
- Outreach never sends through, or needs a permission in, westpeek.ventures (Outreach 2);
  heygetonmylevel.com is never an outreach target, and no domain sends live without SPF, DKIM and
  DMARC (Outreach 1, 4).
- Outward words call her buyers "LPs", never "buyer"; a prospect email never names Anthropic (Deals 7).
- An invitation reply sends only on her tap, an outside RSVP page is never fetched, and Spry Ventures
  mail is never sent from (Invitations 2, 3).
- A number is never invented: a value no source gave reads "not tracked yet" (Brains 6).
- Installer and manifest times are Central; `plist-central.mjs` moves them to the Mac's zone.
- Text inside `<!-- confidential -->…<!-- /confidential -->` reaches her Claude seat only.
- Whether a business, agent or switch is live, paused, parked or off lives only in
  `src/shared/boss/business-map.json`.

## Before you change these, read their section of [`docs/boss/FEATURE_RULES.md`](docs/boss/FEATURE_RULES.md)

- `outreach/` (worker, scripts) → Outreach rules
- `duties/executors.mjs`, `service/practices.mjs` → Agents never spend money
- `deals/`, `capital/`, `interest-grid.mjs` → Deals
- `mail/` (shared, worker), `notify.mjs`, `your-day.mjs`, `task-notices.mjs` → Emails to her
- `mail/aiLine.mjs` and any file that sends → The AI line on email an agent sends (1 Jan 2027)
- `life-review`, `rest-guard`, `hours-measure` → Her personal life
- `searchReadiness/`, `searchLoop/`, `search-readiness-audit.mjs` → Search Readiness
- `searchWatch/`, `search-watch.mjs` → Search watch: a site that loses its Google views
- `brains/` (shared, worker, scripts), `cohesion-check.mjs` → Brains
- `agentBridge/` (worker), `routes/agentBridge.ts`, `routes/agentBridgeOAuth.ts`, `shared/boss/agentBridge.mjs`, `scripts/ops/noelle-bridge*` (the door outside agents use; not `/api/boss/bridge`) → The Agent Bridge
- `t2rGroups/`, `t2r-groups.mjs` → Time-2-Read groups & institutions
- `departments.mjs`, a new seat or intake kind → The department map
- `emailMap/` or any file that sends → The Email Map · `socialMap/` or any file that posts → The Social Map
- `maps/` → The maps · `business-map.json`, `map-gate.mjs` → The business map
- `schedule/`, launchd installers, `plist-central.mjs` → The Schedule · `validators/` → The validator matrix
- `scorecard/` → The Scorecard · `openLoops/` → Open Loops · `decisions/` → Decided for you
- `world/` (shared, worker), `pages/World.tsx` → World
- `invitations/` (shared, worker) → Invitations
- `duties/briefing*.ts`, `today/briefing.ts`, `sync-agent/briefingSteps.mjs` → The daily briefing
- `duties/weeklyBriefing.ts`, `duties/deliverWeekly.ts`, `routes/weeklyBriefing.ts`, `pages/Weekly.tsx` → The weekly briefing
- `simoneVoice`, `lib/voice.ts`, `VoiceKey.tsx`, `scripts/shortcut/` → Simone by voice
- `simoneDaily.mjs`, `sealed-mail.mjs`, `simone-tools.mjs` → Simone's daily run: reading and acting are separate
- `agents/heartbeat.ts`, `mail/alertSend.ts` → Simone and Noelle: a quiet, stuck or costly assistant
- `agents/liveDataAdds.ts` → Simone: adding to live data · `agents/noelleData.ts`, `noelle-tool data` → Noelle: calendar and adding to live data
- `grader/` (src), `agents/graderDoor.ts`, `workers/grader/` → The outside grader
- `draft_for_her` and held `send_outreach` (`agents/simoneTools.ts`, `agents/gatedSend.ts`, their tap in `commands/run.ts`) → Drafts filed for her tap (1 Jan 2027)
- `lp/` (shared, worker) → Deals · `settings/ownerAddresses.mjs` → Emails to her · `growth/roster.mjs` → Brains
- `spryWeekly/`, `repos/categories.mjs` → The Schedule
- `repair_target`, `repoChange/lane.mjs`, `alarms/kendra.ts` → A repair goes where its opener says
- `growth/tiktok*`, `tiktok-load.mjs`, `tiktokAccounts.json` → TikTok: loading a video (1 Jan 2027)
- `router/`, `src/shared/models/`, `intake/firstRead.ts` → Invitations 5, and rules private-data-routes and
  first-read-on-claude in [`docs/WORKING_RULES.md`](docs/WORKING_RULES.md)
