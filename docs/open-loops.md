# Open Loops: how a repo's named stops report in

Open Loops is the one list of everything approved but not finished (owner ruling, 1 Nov 2026). It
lives in Boss OS: ☰ More → Open Loops (`/?tab=loops`), the API under `/api/boss/open-loops`, and a
section in Simone's morning email. Code: `src/worker/boss/routes/openLoops.ts`,
`src/shared/boss/openLoops/openLoops.mjs`, page `src/client/boss/pages/OpenLoops.tsx`.

Sections: **Not finished** (the main list, counted and chased), **Landed, waiting on proof**
(`section: "proving"` with `proof_pr: "owner/repo#123"`, 27 Nov 2026: a fix that landed and waits only on
that PR's next-day live check; folded, never counted as open or late; `~/bin/post-land-check` closes it on
PASS and returns it to Not finished marked NOT WORKING on FAIL) and **Parked ideas** (no dates, no chasing).

## What earns a row (her ask 11 Dec 2026)

A row is ONLY: her decision; money; her own accounts or sign-ins; a wait on someone else with the trigger named
(who or what, and what ends the wait); a long fix or multi-file build. NOT a row: a ruling (it goes in
`src/shared/boss/rules.json`), work that can be done the same day (just do it), a duplicate, anything already done.
The definition is `LOOP_SCOPE` in `src/shared/boss/openLoops/scope.mjs`. `POST /api/boss/open-loops` has a model
read each new row's meaning against it (`src/worker/boss/openLoops/scopeRead.ts`) and refuses a ruling or a
same-day task (422, the hint names where it goes). The Worker reads on the free lanes only and never calls the
Claude API (her ruling 11 Dec 2026: the API is the last resort). No free answer, or a brokerage, west-peek-ventures
or wkys row (never sent to a free lane): the row is saved as `pending_read` (202), counted nowhere, and the Mac's
five-minute poll reads it (`scripts/ops/open-loops-pending.mjs`: private rows on the Claude seat, Antigravity Claude
and Codex, plain rows on kind 3, the API last in both) and posts the verdict to `POST /:id/scope`: a loop opens, a
ruling or same-day task is closed with the refusal's words. `GET /pending-reads` lists what waits. Every open row has an owner that exists
(sequoia, claude, codex or an employee seat); a row whose date or deadline was moved later twice
(`date_pushes`, migration 0407), or whose owner is no seat, is listed under **To repair** on the page.
`scripts/ops/open-loops-audit.mjs` labels every open row KEEP / DONE / RULING / DO-NOW / DUPLICATE-OF and writes a
report to `~/Work/tasks/`; it closes nothing.

A repo whose gate stops by name (`NAMED STOP [CODE] …`) can make each stop a row there, so a stop
nobody is looking at still gets chased, and the row closes itself the day the stop clears.

## Adopt it in one call

1. Copy `scripts/lib/open-loops.mjs` from `seq23/keepmyproof` (plain Node, no dependencies).
2. Where your gate has its list of stops, call it once:

```js
import { reportToOpenLoops } from './lib/open-loops.mjs';

await reportToOpenLoops({
  repo: 'seq23/<repo>',
  business: 'spry',                        // a brain slug
  finish: '<the real outcome, plain words>', // e.g. "Live in both stores, selling"
  known: ['CODE_A', 'CODE_B'],             // every stop this gate can raise
  stops: found,                            // [{ code, why, title? }] still in force now
});
```

   Each stop in `stops` is upserted (one row per `repo#CODE`); each code in `known` that is not in
   `stops` is posted as cleared, which closes its row with "outcome reached". With no
   `BOSS_OPEN_LOOPS_TOKEN` in the environment it prints one line and does nothing, so local runs and
   forks are unaffected. A failed post prints one line and never fails the gate.
3. Give the workflow the token: `BOSS_OPEN_LOOPS_TOKEN` as a repo secret, from the Boss OS vault,
   never echoed:

```sh
cd ~/GitHub/boss-os && npm run -s vault:run -- sh -c 'printf %s "$BOSS_OPEN_LOOPS_TOKEN" | gh secret set BOSS_OPEN_LOOPS_TOKEN -R seq23/<repo>'
```

## The intake

`POST https://boss.sequoiataylor.com/api/boss/open-loops/intake`, header
`authorization: Bearer <BOSS_OPEN_LOOPS_TOKEN>` (or a Boss OS session for her Mac's jobs).

| Field | Meaning |
|---|---|
| `repo` | `owner/name` |
| `stop` | the stop's code, `UPPER_SNAKE` |
| `finish_line` | the real outcome the stop stands in the way of |
| `title`, `next_step` | plain words for her page and email (no codes, paths or ids) |
| `owner` | `claude` (default), `codex`, `sequoia` or an employee id |
| `business` | a brain slug (default `spry`) |
| `next_date` | `YYYY-MM-DD` (default two days out) |
| `cleared` | `true` closes the row: "outcome reached" |

A second post for the same stop keeps the row (and reopens it if it had closed); her edits to the
owner, date and business stand. The token can only post here. Minting a new one
(`POST /api/boss/open-loops/intake-token`, with a session) retires the old one; store the new one in
the vault as `BOSS_OPEN_LOOPS_TOKEN` and re-set every adopter's secret.

## Adopters

- `seq23/keepmyproof`: `scripts/release-gate.mjs` (the store release gate).

- `seq23/boss-os`: `scripts/ops/sr-run-stopped.mjs` (Search Readiness usage and network waits; owned by Codex, cleared when the queue reaches zero).
