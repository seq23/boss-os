# Open Loops: how a repo's named stops report in

Open Loops is the one list of everything approved but not finished (owner ruling, 1 Nov 2026). It
lives in Boss OS: ☰ More → Open Loops (`/?tab=loops`), the API under `/api/boss/open-loops`, and a
section in Simone's morning email. Code: `src/worker/boss/routes/openLoops.ts`,
`src/shared/boss/openLoops/openLoops.mjs`, page `src/client/boss/pages/OpenLoops.tsx`.

## The safety net (31 Dec 2026)

The daily run (`netDue`) leaves no team row silent. A day past its day and untouched: one message a day puts up to ten
rows on Simone's work list. Three days past: FAILED. A `parked` team row with a `next_date` is a wait: nudged, nudged
again three days later, then (three days more, no answer) moved to `decide` and made hers. An answer is a new due day on
the row (`loop move <id> --due <day>`: a wait keeps only its due day), or closing it. Late work with a hard day moves both
(`--on <day> --due <day>`). `repair_for` keeps the last hand-off (`net:<day>`) or nudge (`nudge:<day>#<n>`).

## Row types and groups (31 Dec 2026)

`row_type` is what a row is to her: `decide`, `project` (both hers, owner `sequoia`, never a check) or `check` (a dated
check the team runs, never hers). It is optional: a row added without one saves as before and shows under **Not sorted
yet** (or under Decide when it is hers). Send `row_type` on `POST` or `PUT /api/boss/open-loops`; `""` clears it. The
same title posted again fills a missing type and never takes a row off her list.

**Friday's big thing.** `POST /api/boss/open-loops/:id/friday` with `{"pick": true}` picks an open project for the
coming Friday (the server's Central day; today when it is Friday), replacing that Friday's open pick;
`{"pick": false}` takes it back. A project picked for an earlier Friday is offered again only once every open project
has had its turn.

Each row is in exactly one group, decided by `groupOf` in `openLoops.mjs`, in this order:

| Group | What is in it |
|---|---|
| Closed | not open (the page shows the last 30 days) |
| Parked ideas | `parked`, and `growth` |
| Failed (shown with Checks) | a team row (not `decide`) three or more days past its day: `next_date` for a check, `due_date` for work |
| Decide (or waiting on one) | section `decide`, or type `decide`; waiting when an open `blocked_by` step holds her row |
| Projects (or waiting) | type `project` |
| Checks, or Failed | `proving`, or type `check`: Failed when its live check failed |
| Decide | any other row owned by `sequoia` |
| Failed | the last live check failed (`check_result: "failed"`) |
| Checks | has a `proof_pr`, or `is_check: true` |
| Not sorted yet | every other row with a `next_date`; more than 14 days out folds under "Later, with a date" |
| Decide | a row with no day: nobody could place it |

The page reads Decide, This Friday, Projects, then "Checks: N, M failed" (the failed ones shown, the rest folded and
sub-headed Late, Today, Tomorrow, This week, Later by the Central day of `next_date`), then Not sorted yet, To repair,
Parked ideas and Closed. `GET /api/boss/open-loops` sends `group` and `bucket` on each row, so nothing else
re-derives them. A list that cannot be read says "Could not check".

A writer says a row only waits to be checked with `row_type: "check"` or `is_check: true`, or gives it a `proof_pr`. A
writer that ran the check sends `check_result: "failed"` or `"unknown"` (could not check: the row stays under Checks).
Rows stored before that field are read from the dated stamp at the start of `next_step` (`NOT WORKING (2026-12-20)`,
`COULDN'T CHECK (2026-12-20)`); the same words mid-sentence are not a result. A stored result is cleared when the row
moves into `proving`, or when a writer sends `check_result` itself (`null` clears it); an edit to a row already in
`proving` keeps it, and a passing live verdict closes the row. Writers that send neither field keep working.

## What earns a row (her ask 11 Dec 2026)

A row is ONLY: her decision; money; her own accounts or sign-ins; a wait on someone else with the trigger named
(who or what, and what ends the wait); a long fix or multi-file build. NOT a row: a ruling (it goes in
`src/shared/boss/rules.json`), work that can be done the same day (just do it), a duplicate, anything already done.
The definition is `LOOP_SCOPE` in `src/shared/boss/openLoops/scope.mjs`. A new row saves at once as open
(`POST /api/boss/open-loops`, or `loop add` from ~/bin): no model read at the door and no waiting queue (her words
18 Dec 2026: "make it less involved. and less complicated"). The one live view is the Open Loops tab in Boss OS
(https://boss.sequoiataylor.com/?tab=loops); the claude.ai page is a snapshot taken only when she asks (`loop snapshot`, then the session puts the file on the Open Loops artifact). Every open row has an owner that exists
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
