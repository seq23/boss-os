# Brains

One markdown document per business — the single source of truth every Boss OS employee reads first.
Owner, 31 Oct 2026. The rules are in code (`src/shared/boss/brains/brain.mjs`) and pinned by the tests
named in CLAUDE.md "Brains"; this page says how to use and operate it.

## The brains (twenty-four)

| Slug | Title | Shape |
|---|---|---|
| `brokerage` | Spry Ventures (spry.vc) — the brokerage | eight sections |
| `west-peek-ventures` | West Peek Ventures — the fund | eight sections |
| `west-peek` | West Peek — the community | eight sections |
| `porch-and-party` | Porch & Party 901 | eight sections |
| `time-2-read` | Time-2-Read — a Spry Labs company | eight sections |
| `spry` | Spry Labs — the umbrella for every side business | eight sections |
| `a-player-mode` | A Player Mode — a Spry Labs app | eight sections; reads `spry` too for what every app shares |
| `dream-wedding` | Dream Wedding — a Spry Labs app | eight sections; reads `spry` too for what every app shares |
| `keepmyproof` | KeepMyProof — a Spry Labs app | eight sections; reads `spry` too for what every app shares |
| `approvalprep` | ApprovalPrep — a Spry Labs app | eight sections; reads `spry` too for what every app shares |
| `peace-be-still` | Peace Be Still — a Spry Labs app | eight sections; reads `spry` too for what every app shares |
| `wkys` | We Keep You Spry (WKYS): her private AI enablement business; its commercial plan, backlog and security notes, kept out of the public seq23/WKYS repo (migration 0382) | eight sections, plus the moved WKYS docs after them |
| `friends` | Friends' businesses | eight sections |
| `personal` | Personal (Boss OS itself, Spirit, gates, coaching, her schedule) | eight sections, not on the scoreboard |
| `risk` | Risk — don't get sued (rules R-AREA-NN, each enforced or judgment; no confidential data; Toni keeps it; migration 0329) | one plain document, not on the scoreboard |
| `team` | Who's who — your AI teams | one plain document, not on the scoreboard |
| `operating-map` | Operating map — how your whole system runs (16 Dec 2026, migration 0419): she pastes the map on the Brains page; Simone reads its opening with her summaries; the repo holds only the placeholder | one plain document, not on the scoreboard |
| `spry-growth` | Spry Labs — growth (topic brain of `spry`, 18 Dec 2026, migration 0425) | eight sections; binds as if still inside `spry` |
| `spry-products` | Spry Labs — product lines without their own brain (topic brain of `spry`) | eight sections; binds as if still inside `spry` |
| `wkys-growth` | WKYS — growth (topic brain of `wkys`) | eight sections; private-data class of `wkys` |
| `boss-system` | Boss OS — the system's own rulings (topic brain of `personal`) | eight sections; never written by Noelle |


**Topic brains (18 Dec 2026).** `TOPIC_BRAINS` in `src/shared/boss/brains/brain.mjs` names, for each oversized parent, the brains its text moves into. A reader that loads the parent loads its topic brains (`withTopicBrains`; section-reading code uses `mergeTopicMd`/`readWithTopics`); if one cannot be read the whole read fails, never a half-read. A topic brain is not a business (no scoreboard row) but counts for size and age on its own. `npm run brains:pull` writes it as its own file and names the parent (and the parent its children) in the first lines. `npm run validate:brains` checks every reader hands the children along.

The scoreboard lists the brokerage first, then the fund, then the community, then the rest.

**Restructure (owner, 1 Nov 2026; migration 0326).** The fund (`west-peek-ventures`) and the community
(`west-peek`) are separate: each links to the other and neither repeats the other's facts. Spry Labs
(`spry`) took in everything from the Industry Guides brain. **Retired slugs** (`RETIRED_BRAINS` in
brain.mjs): `industry-guides` → `spry`. The old row and its revisions stay in D1 as history (spry's
history shows them); `GET`/`PUT /api/boss/brains/industry-guides` answer as `spry`; the screen, the
scoreboard, the employees and the local copy never see it. `npm run brains:pull` moves the old local file
into `~/Brains/_retired/` (never deletes it).

**The five app brains (owner, 4 Dec 2026; migration 0393).** Each Spry Labs app's own voice, rulings
and defense record moved word for word out of `spry` into its own brain (`SPRY_APP_BRAINS` in brain.mjs).
`spry` keeps what every app shares (Spry Labs-wide rulings, the grid, KDP, the channels). Work on one app
reads its app brain and `spry`. Aliases: `apm`, `dw`, `kmp`, `ap`, `pbs`/`every tongue` and each domain.

**Size and shape (owner, 4 Dec 2026).** A brain aims at 8,000 words (`BRAIN_WORDS_TARGET`); past 10,000
(`BRAIN_WORDS_MAX`) the Monday line names it until it is split. Exactly one `## Settled decisions` heading
per brain: every save (`saveBrain`: the screen, email, her morning reply, the Time-2-Read groups duty, Decided for you) refuses one that adds a second one, even glued mid-line (a script's `replace()` with
`"$1…"` in its replacement once turned a price into a heading). A save that keeps or repairs an
already-broken brain still goes through. Scripts that insert ruling text use a function replacer.
With no brain read, the Monday line says the check is unchecked, never "all fresh".

Sections, in order: Company, Numbers, Priorities, People, Voice, Settled decisions, Open questions,
Who does what. Gaps are `[MISSING]` (one line = one gap). Numbers is a table
`| Metric | Definition | Source | Value | Last updated |`. Settled decisions read
`- YYYY-MM-DD — decision — why`. Private spans: `<!-- confidential -->…<!-- /confidential -->`.

## Who reads what

`EMPLOYEE_BRAINS` in brain.mjs. Camille → Porch & Party. Monique → the brokerage, the fund, the community, time-2-read, Spry Labs and the five app brains. Simone → every business and Personal, summarised. Danielle and Zora →
every business, summarised. Kendra, Toni, Imani → none. Everyone → the who's-who excerpt from `team`.
(Wynn and Parker are West Peek OS employees, not on the Boss OS roster; TLC & Rooms work lives in the community brain, `west-peek`, read by Monique and Simone.)

Private spans reach `bk_claude_code` only. They are cut, fail closed, in `routeCompletion` (every cloud
route), `dispatchRunForTask` (any other seat's run row) and `/backends/claim` (a run handed down).

## Editing

- **Screen:** ☰ More → Brains → a card → "Edit this section" or "Fill this in". Each save is a revision.
- **Email to Simone**, from her own addresses: `P&P brain: add settled decision X because Y`,
  `time-2-read priorities: 1 … 2 …`, `spry brain: set Sales to 3`, `spry voice: …` (replaces the section).
  The reply confirms; the revision is noted "by email". The team doc is edited on its screen only.

## Scoreboard and the weekly check

- `GET /api/boss/brains/scoreboard`: one row per metric; "not tracked yet" when the Value is `[MISSING]`.
  On the 1st, Simone's morning email carries one grid (business × first three metrics) linking to
  `/?tab=brains&view=scoreboard`.
- Mondays, on the hourly tick (`runDuties` → `runBrainsCohesion`), the brains check is kept in `settings`
  (`brains_cohesion`, `brains_line`: "Brains: all fresh" or what is stale and how many gaps).
- The Mac's weekly cohesion check (`npm run brains:cohesion`, launchd `com.seq.boss-cohesion`, Sunday
  18:45 Central, counted for the week that starts next morning) checks memory strays (moved to `~/.claude/memory-archive/<date>/`), the memory index,
  repo brain pointers, and the local copy's age. Zora's free reader compares each full skill with
  `~/.claude/CLAUDE.md` and reports unread skills as unchecked. It excludes explicitly confidential
  files from inference. The age check restarts
  `com.seq.boss-brains-pull` when stale. The job posts to `POST /api/boss/brains/cohesion/mac` (`brains_cohesion_mac`,
  week stamped on arrival). `GET /cohesion` returns ONE `line` for the Monday email ("Cohesion: all
  clear", or what was fixed and what was not); with no Mac record this week it says the check did not
  run, never "all clear". Never red.
- Time-2-Read's money rows (`npm run brains:t2r-numbers`, GitHub Actions `job-t2r-numbers.yml`, Wednesday
  07:30 Central): GET the brain, `setNumber` the five rows (Value and Last updated only), PUT
  `{ section: "Numbers", text }`. Sources and exclusions are in `scripts/brains/t2r-numbers.mjs`'s header.
  By hand: `npm run -s vault:run -- node scripts/brains/t2r-numbers.mjs --dry-run` prints without writing.

## Local copy

`BOSS_PASSCODE=… npm run brains:pull` writes `~/Brains/<slug>.md`, each headed
`Source: Boss OS · pulled <timestamp> · edit in Boss OS, not here`, private spans kept. `--out <dir>` and
`BOSS_ORIGIN` override. Exits non-zero with a named stop when nothing was written. The launchd job
(`com.seq.boss-brains-pull`, hourly at :23) is written by `scripts/ops/install-agent-launchd.sh`; the
passcode is injected by the caller. A file whose brain Boss OS no longer lists (and that the pull wrote:
headed `Source: Boss OS`) is moved into `<out>/_retired/`, timestamped if a copy is already there;
nothing is deleted, other files are left alone.

## In code: adding lines to a section

`appendToSection(md, section, lines)` takes ONE string or an array of strings; anything else throws a
TypeError (4 Nov 2026: a single string was spread into one character per line, twice, in production).

```js
appendToSection(md, "Settled decisions", "- 2026-11-04 — one price for every guide — simpler to sell");
appendToSection(md, "Open questions", ["- Which town next?", "- Who reviews the medical pages?"]);
```

`PUT /api/boss/brains/:slug` refuses any save where a section gains a run of 20+ consecutive lines of
1–2 characters against the stored brain (`charSplitSections`): 400 "This save would write text one
character per line; nothing was saved."
