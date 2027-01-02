# Boss OS — how it actually runs

_Written 7 September 2026. This is the operating manual: who does what, when it runs, what it costs,
and what is deliberately not built. If something on a screen surprises you, the explanation is here._

---

## The one fact that shapes everything

**Agents research the open web. Local jobs read your accounts.**

The Claude Code runner strips every credential from its environment on purpose — anything matching
`KEY`, `TOKEN`, `SECRET` or `PASSCODE` is removed before the process starts. That is a deliberate
property of the sandbox, not a gap.

So an agent can search the web, open pages and write a file. It **cannot** unlock your vault, read
your mailbox, reach Search Console, or use your `gh` login. Anything that needs one of those runs as
a scheduled job on your Mac instead.

This is why some work has an employee's name on it but executes from `launchd`. The employee owns
the work; the job is the only thing that can do it.

---

## The employees, and what each one owns

| Employee | Role | Pillar | Owns |
|---|---|---|---|
| **Camille** | Director of Research | Wealth | Executive report, buyer sourcing, property performance |
| **Monique** | Director of Relationships | Wealth | The network refresh, backlink prospecting, **the mailbox sweep** |
| **Danielle** | Technical Program Manager | Execution | The shipping heartbeat |
| **Imani** | Director of Practice | Body + Spirit | The week's practice, rituals, technique research |
| **Kendra** | Systems Manager | — | Tool scouting |
| **Simone** | Chief of Staff | Execution | Runs your day and is in charge of everything Boss OS runs |
| **Toni** | Chief Risk Officer | — | The credentials this whole system runs on, and the West Peek reply path |
| **Constance** | General Counsel | Legal | The monthly legal watch (`duty_legal_watch`, the 1st 11:45 Central): the risk brain re-counted, every open gap and legal date inside 45 days a dated Open Loops row, new questions for a lawyer. Claude routes only; never signs, files or pays; not legal advice |
| Zora | Archivist | — | No standing duty |

Before 7 September, **Camille owned every duty in the system** and the other eight employees had a
department, a charter and no work. That is the same defect this codebase produces everywhere else — a
correct thing nothing invokes — at the level of an org chart.

Simone took the publishing block on 7 September and Toni took the credentials on 9 September. Zora
still has none, which is honest rather than finished.

Monique also owns the LP reply digest as of 9 September — **dormant, not broken**. Nothing can read
`sequoia@westpeek.ventures` until Scooter grants domain-wide delegation on that domain, so the duty
is suspended with that reason on the row, and the credential prober wakes it the morning he does it.
Nobody has to remember.

### What the four pillars mean

Written in your language, and carried on every contract the Morning Gate produces, because
"§5.7: at least one concrete asset-advancing action" is a definition only its author could love.

- **Body** — keto, movement, discipline. Imani.
- **Spirit** — the sentence, the sequence, the ancestral hour. Imani.
- **Wealth** — money in: buyers, LPs, and the people who send you both. Camille and Monique.
- **Execution** — did anything you own actually get built or shipped. Danielle.

---

## What runs, and when

All times America/Chicago.

### Every day

| Time | What | Who | Where it runs |
|---|---|---|---|
| 06:00 | Executive Intelligence Report fires (was 06:30 — see below) | Camille | agent |
| 06:05 | The Mac writes SKY.json and MARKETS.json, then claims and executes the run | — | launchd |
| 06:35, 06:50, 07:10 | Three more claim attempts, in case the first missed | — | launchd |
| 12:35, 18:35 | Later claim attempts, for anything dispatched by hand | — | launchd |
| every 5 min, 06:00–22:00 | The poll (`com.seq.boss-agent-poll`): asks whether a run is waiting, takes it if so, writes nothing when idle. This is what makes the Run-now button mean "now" (1 Oct 2026). Install or repair with `bash scripts/ops/install-agent-launchd.sh`. | — | launchd |

**Why 06:00 and not 06:30 (19 September 2026).** The Worker's cron is hourly on the hour. A 06:30
duty is not due at the 06:00 tick and so fired at 07:00; the Mac's next slot was 07:10; the report
landed at 07:18–07:25 every single morning, against a success criterion that says "by 07:00". Central
is a whole-hour offset from UTC, so 06:00 fires AT 06:00 on every day of the year; the Mac claims it
at 06:05; a 20–25 minute Sonnet run is on your screen by ~06:30 with the stamp *"Information checked
through ~6:25 AM CT"*.

### Mondays, Wednesdays, Fridays

| Time | What | Who |
|---|---|---|
| 06:45 | Brokerage sourcing — new buyers, and who has gone quiet | Camille |
| 09:23 | Read the KDP support mail, decide what it means, chase the case | Simone |

### Weekly

| Day | Time | What | Who |
|---|---|---|---|
| Monday | 07:00 | Shipping heartbeat + Search Console read | Danielle, Camille |
| Monday | 07:30 | Backlink prospecting | Monique |
| Wednesday | 07:00 | — (the packet reminder was removed 30 Sep 2026) | — |
| Thursday | 08:00 | Tool scouting | Kendra |
| Sunday | 17:00 | The week's practice | Imani |
| Sunday | 18:00 | Network refresh — re-read the mailbox, update the touch list | Monique |
| Sunday | 18:30 | Mailbox sweep — missed deals, cooling buyers, connectors | Monique |

### The launchd jobs

```
com.seq.boss-agent       claims and runs agent work        5×/day
com.seq.boss-network     mailbox → touch list              Sun 18:00
com.seq.boss-mailbox     mailbox → findings                 Sun 18:30
com.seq.boss-credentials are the logins still working?      daily 06:15
com.seq.boss-lp          LP replies → Inbox digest          daily 07:45 (dormant)
```

Reinstall or repair them all with `npm run app:install` and `bash scripts/ops/install-agent-launchd.sh`.

The one catch-up job (`com.seq.boss-slot-catchup`: every 30 minutes, at 06:05, 06:14 and 10:10, and whenever the Mac comes up; it starts missed Mac jobs and re-runs missing morning email sections) reinstalls alone with `bash scripts/ops/install-morning-catchup.sh`.

---

## What arrives by itself, and what the Inbox is for

_Rewritten 8 September 2026, because you opened it and told us what was wrong._

> "when i click on inbox i have all these executive intelligence reports to 'approve' then they
>  disappear after hitting the button. then in the 'today' screen i dont see any hting WTF? they are
>  to be delivered to the today screen automatically. i shouldnt have to fucking approve it."

Every clause of that was a real defect. The most damning part is that the code agreed with you in
writing: `approvals/execute.ts` carried the comment *"APPROVING APPLIES NOTHING, AND THAT IS THE
DESIGN RATHER THAN AN OMISSION."* It was right that nothing is applied and wrong to conclude that
this should therefore be an approval.

### The rule

> **An approval exists when your answer changes what happens next.**

If approving and rejecting lead to the same world, there was no question — and putting it on a list
teaches you to clear the list without reading it, which is how the one item that *did* need you gets
cleared too. An inbox that cries wolf is worse than no inbox.

**What the Inbox keeps**

| | Because |
|---|---|
| A run that changed files outside its own workspace | That is a change to your machine, and accepting or discarding it is a real fork |
| A run that tripped a forbidden action | A guard fired and you should see it |
| A run that asked for your decision | §79.8's evidence packet has always carried `approval_needed`; nothing read it until now |
| Work you dispatched by hand with no delivery contract | Its output has nowhere else to land, so the docket **is** the result |
| Memory promotions, capability admissions, prompt library, trading, intake, model routing | Every one of these applies something real |

**What it lost:** your own briefing, and the four other delivered outputs like it — the buyer list,
the backlink prospects, the tool scan, the week's practice. All five were written to their tables
and shown on their screens *before* the approval was ever raised.

**Acceptance is still recorded.** `backend_run_auto_accepted` in the audit log, naming the run, the
backend and the reason. What went away is the click, not the trail.

### The run your Mac could never claim — the reason it was not arriving at all

Two things were stacked, and fixing only the first would have left a screen honestly reporting a
permanent absence.

**`queue/consumer.ts` sets a task to `running` and THEN dispatches its run.** The claim endpoint
required the task to still be `queued`, so the join could never match: **every duty routed to
Claude Code produced a run nothing on earth could take.** It reached Today as *"fired, but its last
task is still running — nothing picked it up"*, which reads as a broken launchd agent and is not —
the agent runs five times a day, asks correctly, and is told there is nothing for it.

Every report you have ever seen came in through `POST /backends/dispatch`, the one path that
bypasses the consumer and leaves the task `queued`. That is why this looked like it worked.

Fixed in `0206`. Exclusivity moved onto the run itself (`claimed_at`), which is the object being
claimed; the old lock was a conditional UPDATE on the task's status doing double duty as filter and
lock. **Proven live**: with the fix in, the real Mac agent immediately claimed and completed a
brokerage sourcing run that had been stranded since 7 September.

**Runs stranded by the bug are left where they are.** They are claimable now, oldest first, one per
agent tick — five ticks a day, so a small backlog drains within a day rather than being thrown away.

### What "the report arrives by itself" now means

- **It lands on Today.** No approval, no gate.
- **If today's has not arrived, yesterday's is shown in full**, labelled with the day it is for.
  Before this, a briefing that existed and was readable was replaced by "No report for today yet",
  which is the blank screen you were describing.
- **The reason is named, and the reasons differ.** Not due for another 18 minutes · the task is
  still queued and nothing on your Mac has claimed it · the run failed, here is its error · the duty
  is suspended · it has never fired. Each of those is a different morning with a different next move,
  and the old sentence was identical for all of them.
- **Yesterday's archives itself when today's arrives.** Archived, never deleted — the report format
  chains corrections to the previous day, so deleting the last link would break the one feature that
  depends on it.

### The briefing, on par with the one you pay for (19 September 2026)

> "I keep opening my OpenAI app and the executive briefing there is far superior to anything in Boss
>  OS ... Fix Boss OS's daily executive briefing to be just like the one in my txt file. Delivered
>  automatically daily to me only. ... Leave astrology and travel-map colours out."

The file on your desk is the specification now, ported into `src/worker/boss/duties/briefingSpec.ts`
and read by the materialiser, the delivery and a validator. What arrives each morning:

| | Was (through 19 Sep) | Is |
|---|---|---|
| Edition | A headline | *Saturday, September 19, 2026 • Morning Edition • Central Time* and *Information checked through 6:2x AM CT*, derived from the evidence |
| One-Minute Summary | Up to four one-sentence bullets, no numbers allowed to open one | 3–5 items, each two or three sentences with the figures and an inline `[n]` citation |
| Top 5 Headlines | Headline, summary, why, score | Headline, summary, a **data block** of cited numbers, a why-it-matters of two to four paragraphs, a score on the file's weights |
| Markets dashboard | A table the model typed — three of three index figures wrong on 19 Sep, each cited | **Built by the system** from a live snapshot (Yahoo Finance chart API + the Treasury's par-yield CSV, free, keyless); a row the feed did not answer reads *not available at HH:MM CT* |
| SpaceX Watch | The prompt said "not publicly listed" | The feed answers public/private every morning; SPCX leads the section with close, move, prior close; then the reference map, Starship, Starlink, supply |
| Depth elsewhere | Four bullets a section | Up to six two-sentence bullets, the file's questions asked of each |
| Sources | Behind a toggle | Numbered, open by default, article-level URLs, each `[n]` in the text an anchor to its row |
| Final line | None | None. The report ends with its last section (removed 30 Sep 2026 at her instruction) |
| Model | Haiku 4.5, 900 s | **Sonnet 4.5**, 1500 s, on your Claude Code session — $0.00 in API dollars; the CLI's notional figure accrues to the $50/month Claude Max proxy |
| A stale report | 15 Sep's was 14 Sep's, refiled from a `delivers.json` left in the workspace | The runner removes any `delivers.json` before the run starts and says so |

Astrology and the Money / Career / Travel Map are stripped on delivery if a run files them, and the
section is named on your screen. They live on Spirit.

### The briefing, written for your eyes (13 September 2026)

> "the way it is formmated now is for a machine not for a human eyes. it needs to be synthesized and
>  summarized and formatted properly"

Both halves were true and each needed its own fix.

| | Was | Is |
|---|---|---|
| The one line on Today | The first sentence of a five-sentence summary of stacked figures | **`headline`** — one line, twelve words, no figures |
| A section | A heading and a paragraph | A heading, **what it means for you**, then up to four bullets with the key phrase bolded |
| Sections shown | All of them, in storage order | The **first four**; the rest one click away, with a count |
| Sources | A list of URLs and ISO timestamps at full weight | Behind a toggle |
| Gaps and corrections | Buried under the sources | **On the screen, at full weight** |

**Gaps and corrections were deliberately not compressed.** "I could not verify this" and "yesterday
I told you the opposite" are decision-bearing — the 7 September run used a correction to overturn a
standing assumption that a company was still private. A briefing that reads beautifully because it
dropped its caveats is worse than the one it replaced.

**The four-section cap is applied on the screen, not on the way in.** A real run on 8 September,
with the new prompt, filed fourteen sections — down from twenty, so the instruction moved it and did
not govern it. Truncating on the write side would destroy research you paid for; folding it away
gives you the short read and loses nothing.

**Same duty, same cadence, same model, same cap.** Asking for a synthesis is not more work than
asking for six sections.

### The morning agenda, without doing anything

> "i should get a morning agenda each day without doing anything what the fuck?!"

The four Pillar Contracts were being derived the whole time — from your projects, your arcs, your
practice and your real record — and only **inside** `POST /today/gates/morning`. So opening Today at
7am showed "The Morning Gate has not run. Today has no contract yet." A day plan that exists and is
only computed if you press something is not a day plan; it is a form.

It is **derived on read** now, so a failed cron and an unpressed button cannot produce an empty
screen. Proposed is not agreed: the plan is on the screen, and running the gate is you agreeing to it
or overriding it.

**Today's Contract is the agenda, divided by pillar** — your specification, and all three parts of
it were built and unwired rather than missing:

| Pillar | What is on the screen | Who owns it |
|---|---|---|
| **Body** | §6.9's five stored morning movements, printed exactly and in order, then today's somatic rotation — one movement per lane, chosen as the least recently used, each saying why. Then water, hydration, the food rule and the safety stop. | Imani |
| **Spirit** | **Your gratitude sentence, mirrored here.** Spirit remains its home; you should not have to navigate to read your own sentence. Then the seven-step manifestation sequence with its minutes. | Imani |
| **Wealth** | The first money move, with the named candidates and their sources under it. | Camille and Monique |
| **Execution** | Whether anything you own shipped, and an honest line when nothing is owed. | Danielle |

**Nothing there is invented.** Every movement is one you wrote down; the system only chooses which
somatic one comes up today, deterministically from `movement_log`, and says why.

---

## How to give Boss OS work by email

_22 October 2026, her words: "all the work boss os is doing should be easy for me to command from my
email" and "i should not have to put an employee name, my main assistant should find out who does it
for me."_ The whole page, with examples: [HOW_TO_GIVE_BOSS_OS_WORK_BY_EMAIL.md](../HOW_TO_GIVE_BOSS_OS_WORK_BY_EMAIL.md).

- **Write to `boss@sequoiataylor.com`** from one of your addresses, in your own words. No tag needed.
- **Simone reads the request.** For new mail to a Boss OS address, her Mac claims the stored message
  and runs her Claude Code session. She can reply with a result or hand parts to colleagues from
  the active team. The Tell Simone box and Simone’s page show the reply on the same surface.
  The authenticated intake console queues new requests the same way and exposes the result at
  `GET /api/boss/simone/message/<task ID>`.
- When Claude cannot start, Codex can use Simone’s tools. The Worker checks for the Mac heartbeat
  before trying Workers AI and then Gemini for mail routing. Both receive the Boss OS request text
  as written. When every reader is unavailable, the message stays queued.
- **name@sequoiataylor.com** tells Simone whom you are writing to. Approval and errand replies
  that identify an existing record still go to that record. Direct list edits to Monique keep
  their existing reply handler.
- **Replies are permission:** `approved` / `changes: …` / `stop` on the thread; `your call` in the
  first email pre-approves. A reply goes back to the job it answers (`jobThisAnswers`), never a new pile.
- **Secrets:** `SECRET VENDOR_API_KEY=value` on its own line; stored encrypted, scrubbed from the mail.
- **Every job you email is tailed** by `com.seq.boss-mail-tail` (`scripts/ops/boss-mail-tail.sh`, every
  15 min): one bounded tail agent per email follows it to done, fixes friction at the root, and Simone
  emails you the report. Stop it: `launchctl bootout gui/501/com.seq.boss-mail-tail`.

## How to give an employee a duty

Open **Team → Duties → Add a duty**. Preview shows the owner, schedule, executor, delivery route,
estimated cost and any reason the duty cannot run. Approve the draft on its Inbox card to put it
on the schedule.

You can still act on an existing emailed duty draft. Reply `approved` on its thread to create it,
`changes: make it daily at 3pm` to revise it, or `no` to withdraw it.

Every duty appears on **Team → Duties** with its cadence, executor, last run, next run and last
outcome. The next run is never a past date: a slot owed today reads "due since", an older one "missed
since <date>" (`shownNextRun`, cadence.ts), and a schedule that could not be read shows no times at
all. A duty that is the job of an Email Map path (the owners file's `duty`) is one row, in the Email
Map's words; times are 12-hour Central and costs show cents (`src/shared/boss/words.ts`). Guards: `validate:duty-birth` (one writer, reached only through the approval loop or a
recorded pre-approval, the owner ↔ executor ↔ script check above the write, the mail door below the
sender refusal, the installed-script list pinned to the installer) and `tests/boss/dutiesByEmail.test.ts`.

**Change an existing duty** by telling Simone which duty and what should change. She adds a written
instruction to the duty from its next run. Its employee page shows the change and offers Undo.
When the steps live in code, she hands the change to Danielle and reports the handoff.

## When you hand someone something to own

**Your rule, and it is now a mechanism rather than an instruction:**

> "she owns this deliverable so she needs to make sure its done and if there is any block she needs
> to tell me immediately and keep reminding me until its done. she canot drop it. that goes for all
> employees when i give them something to own."

A **duty** and a **deliverable** are different things, and the difference is the whole point.

| | A duty | An owned deliverable |
|---|---|---|
| Finished when | It fired | The world is actually true |
| Can it report success while achieving nothing? | Yes — and one did, for eleven weeks | No. Nothing it says closes it |
| Who decides it is done | The duty | Records being counted |
| If its executor breaks | It goes quiet | It gets louder |

Imani's practice duty is the reason that table is written the way it is. It fired every Sunday at
17:00 for eleven weeks, cost about $0.15 a time, and delivered into a handler that did not exist.
Nothing failed. The clock advanced, the task closed, an approval was raised, every test passed. A
duty cannot tell you it is achieving nothing, because its success criterion is that it ran.

**How an owned deliverable behaves:**

- **It names a person.** Escalations say "Simone is blocked on getting your books published", never
  "the KDP thing is stuck".
- **It is finished by counting, not by claiming.** "Every authored title is Live" is checked against
  your records. A support agent saying a flag is cleared, a job reporting success, an employee
  saying it is done — none of those closes anything.
- **It escalates on Today, and gets louder.** Raised today is a note. Three days is high. A week is
  critical. At a fortnight it stops describing the block and says the thing that is true: the route
  being used is not working and needs a different one. Nothing is filed on a page you have to
  remember to open.
- **Silence is the alarm, not the calm.** If nothing happens for a week, that is itself surfaced —
  which is why a launchd job that stops firing makes a commitment louder rather than letting it
  quietly die alongside the job.
- **Only you can stop one, and it costs a reason.** There is no code anywhere that lets an employee,
  a run or a job decide your commitment is no longer worth keeping. There is no "mark done" button
  either, for you or anyone: if you want it off the screen without it being finished, that is
  *stopped*, with a reason, and it stays in the register saying so.

**Where to look:** Team → Owns. But you should not have to — anything blocked is on Today.

`npm run validate:owned-work` fails the build if a deliverable is ever created without an owner, a
condition the records can decide, or a live path to your screen. It also fails if there are none at
all, because an empty register renders as "nothing is stuck", which is indistinguishable from
"everything is fine".

---

## Historical seat-cost estimate

The table records the old seat setup. For current worker reading, see [Operating facts](OPERATING_FACTS.md#routing-and-api).

### Seats that stay (27 Nov 2026)

Every worker reads through the shared free client (`readWorkerSource`, [Operating facts](OPERATING_FACTS.md#routing-and-api)).
Two kinds of work keep their current seat, because the free client reads supplied text and returns text:
**public web search** (the free Gemini tier has no Search grounding) and **code edit** (a tool loop that
edits a repository keeps its runtime for the edit). Each boss-os file below carries the same reason in
`scripts/validate/worker-model-exceptions.json`, the model boundary gate's list (`tests/seatsThatStay.test.ts`
fails when the two disagree).

| Job | Carried by | Why it stays |
|---|---|---|
| Camille's corporate prospect discovery | `scripts/ops/pnp-corporate-outreach.mjs` | public web search |
| Danielle's repository changes (the `lane.mjs` repo-change prompt) | `scripts/ops/repo-change.mjs` | code edit |
| Danielle's Ahrefs repair, and the Search Readiness repair `search-readiness-fix.sh` runs scoped | `scripts/ops/ahrefs-audit-fix.sh` | code edit |
| Agent-claim code duties | `scripts/sync-agent/runner.mjs` | code edit |

Outside this repo, where the gate does not scan:

| Job | Where | Why it stays |
|---|---|---|
| Danielle's CI sweep | seq-bin `ci-sweep.sh` | code edit (each round fixes red checks in a worktree; since 17 Dec 2026 each round is handed only the lanes the wrapper's GitHub probe flagged and runs `ai-run --overnight-build`, the Codex-first overnight route, [seq-bin #376](https://github.com/seq23/seq-bin/pull/376)) |
| Danielle's post-land engineering check and form proof | seq-bin `post-land-check` (`run_ai`) | a tool loop: it makes a live TEST submission and posts the PR comment. Since 17 Dec 2026 the script prepares each PR's description and first 60,000 characters of diff once, the reviewer reads that file, and a verdict comment already on the same merge SHA is reused without a model call (seq-bin #376) |
| Night repair of open `engfix-*` / `livefix-*` notes | seq-bin `night-repair` | code edit, on the Codex-first overnight route (`ai-run --overnight-build`; its whole order, West Peek's Claude seat second and hers last, is `overnight` in `src/shared/models/chains.json`, 24 Dec 2026). The worker leaves its edits uncommitted and lists its files; the runner commits only those files, and skips a live failure already handed to Boss OS (seq-bin #376) |
| Camille's Marketplace renewal | seq-bin `pnp-listings.sh` | it drives her Chrome through Claude in Chrome; the free client has no browser |

Moved onto the free client from another repo: the post-land check's outcome verdict (`ask_model`, no tools)
and How We Know's comment classifier, both through `scripts/ops/free-read.mjs` (run through the vault;
exit 3 with a NAMED STOP is "unknown", never a verdict). Danielle's Ahrefs digest reads personal Gmail
through the direct read-only grant (`scripts/ops/ahrefs-digest.mjs`); until that grant is in the vault it
stops with `NAMED STOP [HER_ACCOUNT]` and the connector step in `ahrefs-audit-fix.sh` reads the mail.

**Claude Max is a flat subscription, so these are equivalent-usage figures, not a separate bill.**
That makes the scarcity worse rather than better: the employees and you draw on the same plan.
Running out does not produce an invoice — it produces a week where you cannot use Claude Code for
your own work because your staff spent it.

| Duty | Model | Cap | Cadence | Per run | Per month |
|---|---|---|---|---|---|
| Executive report | Haiku | 5 min | daily | ~$0.15 | ~$4.50 |
| Buyer sourcing | Sonnet | 5 min | Mon/Wed/Fri | ~$0.30 | ~$3.90 |
| Backlinks | Haiku | 10 min | weekly | ~$0.20 | ~$0.90 |
| Tools | Haiku | 10 min | weekly | ~$0.20 | ~$0.90 |
| Practice | Haiku | 10 min | weekly | ~$0.15 | ~$0.65 |
| KDP case watch | Haiku | 10 min | Mon/Wed/Fri | ~$0.05 | ~$0.65 |
| Mailbox sweep | Sonnet | 80 turns | weekly | ~$0.60 | ~$2.60 |
| Credential probe | Haiku | 3 min | daily | ~$0.01 | ~$0.30 |
| LP replies (dormant) | Haiku | 10 min | daily | ~$0.03 | ~$0.90 |
| | | | | | **≈ $15.45** |

**Coaching is the deliberate exception and is not in that table**, because it is not scheduled work.
Everything above was pushed DOWN to the cheapest model that could do the job. Coaching goes the other
way, on your instruction — "it is imperative that i use the best models with the best thinking brains
and the most integrity" — and the budget never touches it, because opening the screen and typing is
you asking directly rather than a duty firing. Today it still runs free on Workers AI; a frontier key
in the vault makes it roughly a cent a morning, about $0.30 a month at five mornings a week.

**Ceiling: $25/month. Warned at 70%.**

**The per-run figures above are estimates and one of them is now measured.** A real brokerage
sourcing run on 8 September — the first one the fixed claim path let through — cost **$1.99**
against an estimate of $0.30. That is one data point on the most expensive duty in the schedule and
it does not change the shape of the plan, but it is worth knowing that the estimates are estimates:
the ledger has arithmetic it can prove and prices it cannot, and it says so.

One briefing once cost **$3.88** because every duty inherited the default model — the most expensive
one available, run agentically for ten minutes over thirty pages to produce twenty sections. The
envelope had supported a `model` flag the whole time and nothing was setting it. Every duty now names
its own model, and sourcing keeps the better one deliberately: the report summarises pages that
already say what they say, while sourcing *judges* whether a firm buys at your size, and a wrong yes
costs you a phone call and some credibility.

**The budget stops scheduled work and never stops you.** A duty over the ceiling is skipped with a
named reason on Today. Anything you dispatch runs whatever the balance — a budget that can refuse the
owner makes the system less useful than no system, and it is your plan.

---

## The three apps

In `~/Applications`. Finder → Go → Home → Applications.

| App | What it is |
|---|---|
| **Boss OS** | The live system. Your real data. Needs the internet. |
| **Boss OS (Local)** | The same code on your Mac, against a local copy. No network. |
| **Boss OS Sync** | Copies cloud → local. Takes ~6 minutes. Never pushes. |

**The local app is not a local model.** That is Batch 2 and remains deferred. The local app runs the
same Worker against a database in `.wrangler/state`; employees still use Claude when they run.

**It is a read-only mirror.** Anything you change there is overwritten by the next sync. There is no
local→cloud path and no flag for one — pushing a laptop copy over live data is the one move that
could destroy the real thing.

---

## Your data, and where it lives

| Thing | Where | Leaves your Mac? |
|---|---|---|
| Code-name → real address mapping | `~/.boss-os/contacts/MAP.json` | **Never** |
| Correspondents and dates | `~/.boss-os/sourcing/CONTACTS.json` | No |
| Computed sky, natal chart | `~/.boss-os/reports/SKY.json` | No |
| Wednesday packets (retired 30 Sep 2026; past files only) | `~/.boss-os/packets/*.md` | No |
| Local database copy | `.wrangler/state` (~92 MB) | No |
| Production snapshots | `backups/*.json` (~2 MB each, gitignored) | No |

**Boss OS stores code names only.** SANDPIPER has gone 94 days; only your laptop can say who that is.
The sync endpoint rejects an entire batch if any code name contains an `@` — it caught a real leak on
the first run, when a collision suffix was built from the first three characters of a real address.

**The mailbox extraction requests From, To, Date and List-Unsubscribe and nothing else.** Gmail never
returns a subject or a body for that request; the privacy claim is what the request asks for, not
something applied to the answer afterwards. `npm run validate:gmail` fails the build if that changes.

**Three things do read the contents of your mail, all on this machine, all named.** That sentence
above used to be the whole story and it was not true of the repository — it was true of one file.
The validator now scans every script that touches Gmail, and names the exceptions with their
reasons rather than leaving them ungoverned:

| What | Why it needs contents | What keeps it narrow |
|---|---|---|
| `npm run holdings` | "Do I have access to <company>?" is answered in prose — someone writing that they have shares available. No arrangement of From/To/Date produces it. | On demand only, never a scheduled job. One company at a time, the one you typed. Prints and exits: no index, no cache, no file. |
| Simone's KDP watch | You cannot tell from a header whether support resolved a case. | It does not call Gmail at all — `claude -p` reads through the connector on this machine. What reaches Boss OS is a determination in the run's own words, and the endpoint **refuses** one containing an `@`. |
| Monique's mailbox sweep | "An old buyer asked about a company; someone else now has access to it" is a fact about what two people *said*. No arrangement of From/To/Date produces it. | Built the same way Simone's is, deliberately: it makes **no Gmail API call from this repository at all**, so `validate:gmail`'s rule for every other caller is unchanged rather than widened. Subjects and bodies stay under `~/.boss-os/`. Every person is named by their code name from `MAP.json`, an unmapped address is skipped rather than named, and both the reporter and the endpoint refuse the **whole batch** if any field carries an `@`. Six assertions in `validate:gmail` fail the build if any of that stops being true. |

Neither sends anything to a model, and neither writes mail contents anywhere.

---

## What changed on 9 September

_Read it in this order; each one is a defect she found by using the system._

**The alert on Today was frozen and had started lying.** A fix in 0203 stopped any run writing the
deliverable's blocker, so the escalation could never change again — it was still describing a
week-old theory about an Amazon account flag after your Gmail connector had been revoked and after
support had named cover image processing instead. There are two facts and there are now two fields:
**the blocker** is the standing reason and no run may write it, **the current status** is what the
last run learned and every run writes it, dated. The escalation clock is untouched by both, so a new
sentence today does not make a nine-day block look fresh.

**"I could not run" no longer looks like a quiet week.** They rendered identically — as silence —
which is how the connector could be dead for days. Every named stop in the watcher now files a
determination and posts it BEFORE exiting.

**The notification shared its failure mode with the work.** The watcher was told to email you when
something needed you, through the same connector it reads your mail with. When you changed your
Google password, Google revoked the grant instantly and the one condition that most needed to reach
you was the exact condition that could not send. **The Boss OS report is the channel of record now**;
email is a nice-to-have that may fail silently, and the prompt says so.

**Nothing watched the credentials.** A daily prober USES each one — the connector, the service
account, the West Peek grant, and whether Amazon mail is reachable without the connector — and dead
or stale both reach Today with the exact steps. It costs about a cent a day.

**Approving something now makes it happen.** Work that needs your judgement lands in the Inbox with
the work IN it — the seven covers render in the card — and **Approve is the trigger, not a filing
action**. Try Again carries your sentence back. An item cannot be created unless it names something
that actually happens when you say yes, and a resume that fails leaves the item on your screen
rather than recording a decision over work that never restarted.

**Every employee reports completion**, detected by counting records rather than claimed, once, into
the same Inbox — and Try Again on a completion reopens it.

**The Wednesday packet reached you never.** It was written correctly to your Mac every week while
Today showed an empty Meetings section. A headless Claude has no Artifact tool — tested, not assumed
— so the Worker serves the agenda page instead: **one link that never changes, every packet newest
first, with downloads**. Today carries a compact pointer and says so plainly when none is filed.

**The packet prepares you as well as him.** "Your week" is yours, labelled as yours, counted from
your own records with the source named on every line, and empty when the week was empty.

**An item stays on the packet until it is TRUE, not until it is mentioned.** The West Peek grant had
appeared there worded identically every week since 19 August. It now says how long he has had it,
and it closes itself the morning the impersonation actually succeeds.

**The anchor streak had a hole in it.** `WHERE morning_completed_at IS NOT NULL` meant a day you
never opened was not counted as unknown — it was dropped out of the window entirely and the query
reached further back to fill the gap. Ten skipped days shrank the window rather than showing up in
it, which flattered. The window is ten CALENDAR days now, and `untouched` separates "opened it and
never closed the night" from "never opened it at all".

**And the screens say what they are.** Today's Contract carries its date, yesterday's verdict and a
line for each gate saying which block it closes; Coaching leads with what it is for rather than a
privacy disclaimer, and its button names the action rather than a Cloudflare product.

---

## Later on 9 September

**The Meetings tab was a packet reader that lied about itself.** It said "Nothing in the diary" and
opened onto a full agenda, because the collapsed line counted one table while the body rendered
another. It is a diary now: what you have coming up, one row each, with a link where a meeting has a
packet. The packet lives at one permanent URL and is not dumped into the section.

**And the Wednesday meeting was in Google the whole time.** Two things were in the way, neither of
them the one first diagnosed: domain-wide delegation was not granted on either domain, and the
Google Calendar API was disabled in the project — which returns 403 and looks exactly like a missing
scope. Both are fixed. "Sequoia // Scooter Sync", weekly, 11:00, is now read directly.

**Two calendar sources, deliberately.** The API is preferred because Google expands recurrence
itself. The secret iCal feeds stay as the resilience layer: a service-account grant is an
OAuth-shaped thing, and this morning showed what a password change does to those. An iCal address
has no token to revoke. A meeting in both is shown once.

**The agenda link 401'd on a cold click** and the shell bounced you to Today. The cookie was fine —
the shape of the refusal was not. Those two pages answer a browser with an unlock form now, and the
download is real markdown with the right filename.

**You can act on an alert.** Refresh re-runs the checks rather than re-reading the answer. Mark
resolved RE-VERIFIES and tells you when the records disagree — nothing here can be closed by anyone
saying it is done, and that includes you, which is what stops an employee or a job closing your work.
Dismiss is a snooze with a reason: it expires, it comes back if the thing gets worse, and next time
it says why you put it aside.

**Every section says what it is.** You should not have been the mechanism that found the ones that
did not — the gates, the coaching screen, and a Spirit Signal card that rendered as "medium / 07 /
Spirit Signal / 08". The block indices are gone, every section has a sentence, and a test fails the
build if one is ever added without one.

**Simone owns Kindle itself**, not one case inside it. Promotional mail is noted and produces
silence — enforced at the endpoint rather than asked for in a prompt. Updates are notated where you
can read them back. A problem with a title gets acted on, and she can hand a piece to a colleague
without handing over accountability: a stalled assignment escalates under her name.

**You can see what every employee owns, and add to it.** Team → the roster shows each seat's duties
with the model, the cost per month and whether it has ever fired — an empty seat is shown as an empty
seat. Describing a duty in your own words drafts the proper version, and it goes to your Inbox with
the cadence, the model and the new monthly total against the ceiling before anything is created.

**The first thing that screen showed was a real defect.** `duty_mailbox_sweep` named no model, so it
inherited the most expensive one available — the $3.88 briefing, coming back through a row written
after that was fixed. Named now, and `validate:duty-delivery` fails the build on the next one.

---

## The interest ledger — the market that was already in your mailbox

**Added 9 September 2026.** Both sides of a market have been sitting in her spry.vc mailbox the whole
time: somebody wanted SpaceX in March, somebody is selling it this week, and 104,241 messages sit
between them. **The monitoring was never the point. The matching is the product** — and you cannot
match on prose, so the work was turning the mailbox into a ledger with a shape:

> **principal** · **side** · **asset** · **size** · **date** · **confidence** · **intermediated_by**
> · **source_message**

That produces no screen and no button, which is exactly why it was ninety per cent of the job.

| Script | Work |
|---|---|
| `interest-ledger.mjs` | Reads complete brokerage threads on the Mac. The worker router tries free Gemini first and Workers AI second. The model decides which messages add interest. |
| `interest-extract.mjs` | Turns saved candidates into ledger rows. It does not access Gmail. |
| `interest-match.mjs` | Crosses the two sides from the ledger. |

The scan lists message IDs using the date window, reads each complete thread, and identifies the target
messages for the model. The model can use quoted context to interpret a short reply. Candidate batches
remain on disk if extraction fails. Allowance exhaustion or an unread thread holds the scan window
open for the next run.

**Nobody at Rainmaker is ever the principal, and their name is kept anyway.** A co-broker writing
"my client wants SpaceX at this mark" is genuine market interest that arrived through a route — so
their client is the principal and the co-broker goes in `intermediated_by`. In a co-brokered deal
the route *is* the deal.

Compliance notices and internal chatter can be read as thread context. The scan saves a candidate only
when a target adds new, renewed, relayed or accepted buy or sell interest.

**The matching inverts the filter's bias.** The filter is generous because a dropped message is a
deal you never learn you missed. The matcher is strict because **one bad call outweighs ten missed
matches** — calling somebody about stock they never wanted costs credibility in a small market. High
threshold, every match shows its evidence and its age, at most five, and `--not "<address>"` removes
somebody for good.

**No matching window, because a cliff loses real deals.** The ledger holds two things that behave
differently: **has transacted in X** is a durable fact about who somebody is and never expires,
while **wants X right now** is perishable. Decay is a curve — a seller's interest fades fastest
because inventory moves, a buyer's mandate persists, and size predicts durability: a $2B ByteDance
buyer is an institution with a standing mandate, a $2M buyer is often opportunistic.

**It never leaves this Mac.** Named counterparties, assets and sizes do not reach the Boss OS
database — not code-named, not counted. This is live transaction data at a FINRA-registered
broker-dealer. The ledger is `~/.boss-os/capital/ledger.json`, the matches come to your own inbox
from `monique@sequoiataylor.com`, and Boss OS is told nothing at all.

**Monique can read spry.vc and can never send from it.** Already true three ways — no send scope was
granted, spry.vc is verified in neither Resend account, and every employee is addressed at
sequoiataylor.com — and none of the three was written down anywhere. `validate:no-spry-sender` now
fails the build on an outbound identity, a sender envelope, or any impersonating script that
acquires a Gmail write scope.

**It is a revival engine, not a reconciliation, and that was a correction.** It was built the wrong
way round first: leaning on "has transacted in X" as the durable signal and treating a live
expression of interest as the perishable half. Your words fixed it — *"i havent done any deals in a
while thats the whole point of having this agent help me drum up business."* So the durable half is
thin, and **the value moves entirely to the conversations**: the buyer who wanted SpaceX in March
and heard nothing since, the seller who never found a counterparty, the firm that asked what you had
and got a vague answer. **An interest that never closed is more actionable than one that did** — the
closed one is done, the open one is a phone call. The daily email is two sections for that reason:
the crosses, then *worth going back to*.

**How it is verified: precision, judged by you, on twenty-five rows.** Recall against a book of
closed deals is impossible here, and precision matters more anyway — a wrong row becomes a phone
call about stock somebody never wanted.

```bash
npm run capital:review                    # 25 rows, highest confidence first
npm run capital:review -- --wrong <id>    # that one is wrong: struck everywhere, and counted
```

**Each row carries the sentence out of the message that produced it**, which is the whole point: you
are checking a row against a real sentence rather than agreeing with a summary of a message you
cannot see. A row with no quote is refused outright, and a ledger where nothing carries one is a
named stop rather than a screen reporting nothing to review. **If most are right it works. If a
third are wrong it does not** — and the errors show their own pattern: over-reading vague language,
mistaking a co-broker for a principal, catching a discussion about a company rather than an interest
in its stock.

---

## Monique's outreach — and its two standing rules

Monique sends cold outreach for the side businesses on her own (owner, 9 Oct 2026: "u do it all").
The businesses, senders, offers and emails are one list, `src/worker/boss/outreach/catalog.ts`;
every send goes through one mailbox, st@time-2-read.com, and `npm run outreach:domains` puts each
business domain on that Workspace as an alias. The brakes (daily cap, bounce and complaint pauses,
suppression, stop-on-reply) are pinned in `tests/boss/moniqueOutreach.test.ts`.

- **heygetonmylevel.com is NEVER an outreach target** (owner, 9 Oct 2026: "skip this for
  outreach"). It is a free bonus for Time2Read subscribers, not a product sold on its own: no
  business entry, no sender, no referral code, no domain setup. Its grid, health and heartbeat
  monitoring carry on as before.
- **Outreach never sends through, or needs a permission in, West Peek's Google Workspace
  (westpeek.ventures)** (owner, 9 Oct 2026). The side businesses are Spry's. The sender refuses a
  westpeek.ventures `sub` or From, and the domain setup script refuses to run against that domain.
  As of 9 Oct 2026, st@time-2-read.com's delegation grants match spry.vc's exactly and lack the
  Meet scopes only westpeek.ventures holds, so West Peek's Workspace grants it nothing.

Both rules are also in `CLAUDE.md` ("Outreach rules") and are read by the test.

**The Accident Guides never write to a personal-injury firm in CA, CO, KY, MI, RI, TX, or FL**
(FL until its annual Bar reporting is set up; owner, 1 Nov 2026, spry brain). The one list is
`PI_NO_OUTREACH_STATES` in `catalog.ts`: list building never reads a metro touching one of those
states, and each tick drops any queued prospect in one (`prospect_state_blocked` in `system_events`,
with the reason) before anything is composed. Each metro names the states its box touches.

## Email the businesses send

Every email any of the businesses sends, the fund included — who sends it, to whom, on what schedule,
where it runs and how to pause it — is on the **Email Map page in Boss OS** (☰ More → Email Map,
`/?tab=emails`; owner, 31 Oct 2026), generated from `src/shared/boss/emailMap/manifest.json`.
[OUTBOUND_EMAIL_MAP.md](../OUTBOUND_EMAIL_MAP.md) keeps the detailed audit of the Boss OS and
side-business paths. The side businesses themselves are reviewed in
[SIDE_BUSINESS_REVIEW.md](../SIDE_BUSINESS_REVIEW.md) (living page:
https://claude.ai/artifact/3ohvZx7uCRdWqaHXSJm9Ab; a repo copy).

**The rule:** any new or changed sender — in any repo, launchd job or Worker cron — is added to the
map (the manifest, and the doc for a Boss OS or side-business path) in the same PR. `tests/outboundEmailMap.test.ts` enforces it for this
repo: it checks every boss-os row's files exist, every Id appears once, and fails, by file name, on
any file here that calls an email transport without being cited by a row.

**Which key sends employee mail.** Every Mac lane (notify, task notices, repo changes, the comment
watch, the Kindle report, service-tick) sends through `sendersFor` in `scripts/ops/notify.mjs`:
first `BOSS_OS_MAIL_KEY` (the Boss OS Resend team, `<name>@sequoiataylor.com`), and only if that is
refused, `BOSS_OS_FALLBACK_MAIL_KEY` (The Industry Guides team, `Boss OS <hello@theindustryguides.com>`,
reply-to still the employee). A fallback send raises `WRONG_SENDING_IDENTITY`. Both keys live in the
vault (`npm run vault:run`); neither is a Worker secret, because no Worker path sends employee mail.
The fallback name is prefixed rather than reusing `RESEND_API_KEY`, which already means the fund's
team in this repo (reserved-name rule). `tests/bossMailFallback.test.ts` fails if Boss OS mail ever
names a fund domain as its From again.

---

## Commands worth knowing

```bash
npm run holdings -- "Anthropic"   # do I have access to this stock? "NONE FOUND" is a real answer
npm run properties                # Search Console: what's working and what isn't
npm run spry:heartbeat            # are the properties still shipping
npm run contacts:extract          # re-read the mailbox
npm run contacts:sync -- --commit # update the touch list (dry-run without --commit)
npm run lp:sync -- --commit       # push new LP rows to Scooter's tracker (append-only)
npm run packet:remind -- --force  # build the Wednesday packet now
npm run returns:contribute        # LP sends/replies + Search Console into the return ledger
npm run crossmatch                # firms on both the LP list and the buyer list
npm run canon:sync                # store the docs/boss/ documents in the vault, hashed
npm run kdp:check                 # RETIRED 23 Dec 2026: stops at [RETIRED], reads and sends nothing (use kdp:surface)
npm run mailbox:sweep             # run Monique's mailbox sweep now, instead of waiting for Sunday
npm run capital:scan -- --backfill    # read the whole spry.vc history into candidate messages
npm run capital:scan                  # resume the open window or start from the last completed scan
npm run capital:extract               # candidates into the interest ledger (shared free reader on this Mac)
npm run capital:review                # 25 rows with the sentence behind each — the acceptance test
npm run capital:review -- --wrong <id>   # that row was wrong: struck everywhere, and counted
npm run capital:match                 # who fits whom right now, at most five, each with its reason
npm run capital:match -- --find SpaceX --side buy --size 250000000
npm run capital:match -- --revive     # only the leads: interests expressed and never filled
npm run capital:match -- --nudge      # the monthly note: three people, anchored on the company
npm run capital:match -- --not "someone@example.com"   # never recommend this person again
npm run settings:check            # are her private address settings in place everywhere? names and shape, never a value
npm run settings:push             # copies them from the vault to both Workers and GitHub
npm run credentials:check         # are the logins still working? four real calls, about a cent
npm run ai-keys:check -- --force  # the quarterly AI keys check now (free read-only calls); --dry-run writes nothing
npm run kdp:covers                # put the covers in ~/.boss-os/kdp/covers/final/ in your Inbox
npm run kdp:resume                # are approved covers waiting? the watch it started is retired; it names kdp:publish
npm run lp:replies                # Monique's LP digest — the grant landed, so it runs
npm run calendar:sync             # your calendars into the diary; API first, iCal as the backstop
npm run kdp:surface               # Simone's daily Kindle triage, now instead of at 09:30
npm run notify -- --from Simone --subject "..." --body "..."   # a push Google cannot revoke
npm run local:pull                # read production into backups/
npm run local:restore -- --force  # load that into the local database
```

Deploys always go through the vault: `npm run vault:run -- npm run deploy:production`.

---

## The validators, and what each one caught

These exist because each of them caught something real.

| Validator | What it asks |
|---|---|
| `validate:reachable` | Is every built thing reachable from her day? |
| `validate:no-spry-sender` | Can anything in here send mail *as* the brokerage mailbox? It must never be able to |
| `validate:filter-accounts` | Do brokerage scan counts balance and does the scan preserve candidate batches? |
| `validate:classification` | Does every Boss table have a residency, and every policy row a table? |
| `validate:gmail` | Does every Gmail caller still request only headers — and is the one content exception still narrow? |
| `validate:duty-delivery` | Does every duty's output have a handler, a table, and a way to her? For a **local job**, does a route write the table and does a script actually POST to it? |
| `validate:owned-work` | Does every owned deliverable have an owner, a terminal condition and a live escalation? |
| `validate:reachable` | *(strengthened 9 Sep)* Shell scripts now count as invokers. A bash local job calling a reporter was invisible to it, and the only reason that passed was that this document happened to name the file — a scan resting on prose is one wrong edit from a false alarm. |
| `validate:sql` | Does every statement match the schema? |
| `validate:css-classes` | Does every `className` have a rule? It had been reporting `.input` on Team.tsx — the control that stops an owned deliverable, rendering unstyled — and was in no gate. It is in `npm run validate` now. |
| `accessibility` | Do source files contain invisible characters? |

**`validate:reachable` is the important one.** The defect this system produces most is a correct
thing that nothing invokes: a table with a reader and no writer, a function nobody calls, a runner no
job starts. It asks two questions — is any Boss table read but never written, and does anything
invoke each ops script — and it found three unwired scripts and `vault_entries` within minutes of
being written.

---

## What is deliberately NOT built

Not gaps. Decisions, with reasons.

- **Local→cloud sync.** The mirror is one-way and there is no flag for the reverse.
- **A local model (Batch 2).** Deferred by you, indefinitely.
- **A daily Search Console check.** It lags 2–3 days; a daily number with no decision attached is a
  habit, not a system. Weekly, compared to the previous week, is the shortest useful window.
- **Making Monique's and Camille's local jobs into duty rows.** `standing_duties` can now express
  locally-executed work — that is what Simone's row is — so it is tempting to give the network
  refresh and the property read the same treatment and have their owners written somewhere
  readable. Not done, and the reason is specific: a `local_job` duty's clock only advances when the
  job REPORTS BACK, and neither of those jobs does. Adding the rows without adding a reporter to
  each would put two permanent "has never fired" alerts on Today for two jobs that run perfectly
  well every week — a false alarm, which is worse than the gap, because a screen that cries wolf is
  one you stop reading. They stay launchd jobs until each has something to report.

- **Mailbox data.** The contacts extraction still requests only its approved metadata headers.
  `validate:gmail` checks that reader and the named content readers separately. Toni's billing and
  account-lock checks need complete thread text, so they use the named read-only transport and shared
  free model reader described in [Operating facts](OPERATING_FACTS.md#routing-and-api).
- **Client repos.** Out of Boss OS entirely, permanently.
- **Anything that commits, merges, pushes or deploys.** Every agent run ends as a proposal.

---

## The bird's-eye view, 8 September 2026

_Every screen walked as you would walk it, in order, on the live site. What was found and what was
done about it._

| Screen | Was | Now |
|---|---|---|
| **Today** | Contract, briefing, meetings and loops all empty. Effectively a blank page. | The agenda by pillar with the actual movements and your sentence; yesterday's briefing when today's has not landed, with a named reason |
| **Inbox** | Five dockets asking you to approve your own briefing, applying nothing | Zero. It holds decisions only |
| **People** | 200 rows, every one reading `importance 100 · trust 100 · recency 0 · opportunity 0` | Monique's findings first, then who is genuinely overdue against their own rhythm |
| **Capital** | Opened on `0 active · 0 on file · $0 committed · nothing in the pipeline` | Opens on the desk: buyers to review, LP cross-matches, buyers gone quiet |
| **Spirit** | Working | Unchanged |
| **Team** | Working; the control that stops an owned deliverable rendered as an unstyled browser input | Styled, and `validate:css-classes` is in the gate |
| **Memory** | Working | Unchanged |
| **Trading** | Working; its CSV export link hit the chassis and answered `unauthenticated` | Fixed prefix |
| **Vault** | **Crashed the entire application to a blank page** | Renders. And no screen can do that again |
| **Systems** | Working | Unchanged |

**Three defects were of one kind, and it is the kind this repository keeps producing:** a correct
thing nothing invoked. The Pillar Contracts were derived only inside a handler nothing on the screen
called. The morning movements existed as content and appeared nowhere. The claim query could not
match a row the dispatcher had just created.

**One was a screen and an endpoint disagreeing about a payload** — `/vault/entries` answers an
envelope and the client called it an array. There was no boundary anywhere, so it took the product
down rather than the panel.

**One was a guard that had been reporting a real defect into a terminal nobody reads:**
`validate:css-classes` was not in `npm run validate`. It is now.

---

## Outstanding

Real, and named rather than quietly absent.

1. ~~**The missed-connections feature.**~~ **BUILT, 8 September 2026.** Monique's mailbox sweep,
   Sunday 18:30, half an hour after the network refresh so the code-name map it names people from is
   current. It finds four things — a deal sitting between two people in your mailbox, a buyer who has
   gone quiet against *their own* rhythm, an introduction nobody worked, and the connectors whose
   value is invisible in any list. They land on People, the cooling buyers also land on the Capital
   desk, and a high-confidence pairing becomes Today's first money move — because two people who have
   both already talked to you about the same asset is the shortest route to a commission you have.

   **Installed 8 September**, so it fires on its own from the coming Sunday. Until it has run once,
   the People screen says exactly that rather than showing a bare empty list — "no findings" is true
   both when the sweep read your mail and found nothing and when it never ran, and those are
   opposite facts.

2. **`sequoia@westpeek.ventures` is not connected — and SCOOTER is the one who can fix it, not you.**
   Delegation is per-domain and your spry.vc admin does not reach westpeek.ventures. The exact steps
   to hand him are inline on the Wednesday packet and on Today, the prober tests the grant every
   morning, and the item closes itself the day it works.

   **Stated precisely, because the earlier wording overstated it.** CONFIRMED: 248 emails have gone
   out from that address since 19 August and nothing can read what comes back — interest, questions,
   requests for the deck and requests to be removed, all equally invisible. During a raise, an unread
   reply is the loss. NOT CLAIMED: that any particular opt-out is sitting there, which is unknowable
   until the grant exists. And the sending is Twin's, not Boss OS's: nothing here has ever emailed
   an LP.

3. **Zora has no work.** One seat with a charter and nothing to do. Simone was one of three until
   7 September and Toni until 9 September; both now own something real.

4. **The brokerage has no measure of a good week**, and you were right that it cannot have one — deals
   take two weeks or six months. What it has instead is buyer flow and touch counts, which is the
   honest substitute.

5. **`heygetonmylevel` has no workflow runs at all.** The heartbeat reports it as unknown rather than
   healthy.

6. **23 properties, 7,642 impressions, 24 clicks in 28 days** — average position 56 to 78, pages six
   to eight. Indexing works; ranking does not. Monique's backlink duty aims at exactly this, and it
   is one duty against a portfolio-wide problem.

7. **The first-run seeding fires three weekly duties at once.** They settle onto their weekdays after
   the first run.

9. **Nineteen of the twenty-three Search Console properties belong to no income line.**
   `projects.ts` declares six domains; the account holds twenty-three. `npm run returns:contribute`
   names the other nineteen on every run rather than pooling their traffic into a line that did not
   earn it. Either they are lines and should be declared, or they are not and the decision should be
   written down. `time-2-read.com` and `heygetonmylevel.com` are a separate case: they are not in
   Search Console at all, which is why the SaaS line reads as unmeasured rather than zero.


---

## Removed 30 September 2026: the Wednesday meeting-prep packet

Her instruction: "take away the wednesday meeting prep packet — it was a stupid ask." Gone: the Mac job
`com.seq.boss-packet` and `scripts/ops/packet-remind.mjs`, the `packets` routes and the packet builder in
the Worker, the "Packet →" link and "All agendas" button on the Meetings tab, and the packet's tests.
Kept: the `meeting_packets` table and its backups (past packets stay on record), the diary and the
standing Wednesday meeting with Scooter, and the agenda items. A machine that still has the old job
loaded loses it the next time `install-agent-launchd.sh` runs, or by hand:
`launchctl unload ~/Library/LaunchAgents/com.seq.boss-packet.plist && rm ~/Library/LaunchAgents/com.seq.boss-packet.plist`.

## Jobs that run in the cloud, not on her Mac (1 Nov 2026)

Owner-approved: a job that does not need her Mac runs on GitHub Actions, so a closed lid costs nothing.
- **One runner**: `.github/workflows/cloud-job.yml` (shared) + one `job-<name>.yml` per job holding its
  schedule (Central via `timezone: America/Chicago`, or a tick like every 10 minutes). The command is
  the same one launchd ran, through `duty-run.sh`, so the duty row still records every run.
- **`scripts/ops/cloud-job.sh`** keeps the job's output out of the public Actions log (one line: exit
  code and NAMED STOP code) and stores the full log privately in R2 at
  `boss-os-documents/job-state/logs/<job>/`. A job's `--state a,b` dirs (`~/.boss-os/a`, `~/.boss-os/b`)
  are pulled from and pushed to `job-state/dirs/<dir>.tgz`; an unseeded dir is `NAMED STOP [STATE_NOT_SEEDED]`.
- **Secrets** live in the `reviewed-main` environment (main-only branch policy, 28 Nov 2026), copied from the
  vault unseen (`vault:run` + `gh secret set --env reviewed-main` from a pipe); none is repository-scoped, so no
  branch or PR run can read one (`validate:keys-on-main`, and `requireIsolation` for Simone's drafts);
  `vault:run` passes the environment through only on a runner with `BOSS_OS_CLOUD_RUN=1` (`isCloudRun`).
- **Never both live**: the installer's `cloud_moved <label>` unloads the Mac copy and moves its plist to
  `~/Archive/launchagents-retired-2026-11-01/`; `validate:launchd-duty-link` counts `duty-run.sh` across
  the installer and `job-*.yml` and fails on two.
- **Moved so far**: errand reminders (`job-errand-reminders.yml`), Spry heartbeat and properties
  (`job-properties.yml`), Time-2-Read numbers (`job-t2r-numbers.yml`, state `t2r-test-accounts.txt`).
- **Moved 1 Nov 2026, second pass**: Zora's waiting-on (`job-waiting-on.yml`), Catch up with
  (`job-catchups.yml`), pre-seed watch (`job-preseed-watch.yml`, state `preseed`).
- **Morning sections live in Boss OS** (D1 `morning_sections`, migration 0330): every
  `writeMorningSection`/`addMorningLines` also posts to `POST /api/boss/morning/sections` (through
  `scripts/ops/lib/morning-push.mjs`; append is merged server-side, so Mac and cloud writers share a
  section). `your-day` reads `GET /morning/sections` plus the Mac files, the newer copy of each section
  winning whole, and marks the told ones (`POST /morning/sections/told`). A cloud writer whose post fails
  stops by name (`MORNING_STORE_UNREACHED`); on the Mac the file stands.
- **A section that did not report in is said and repaired** (rule 0, 1 Nov 2026): the one registry
  (`MORNING_SECTION_SPECS` in `src/shared/boss/mail/morningSections.mjs`) says which weekdays expect
  each section. `your-day` treats an expected section with no copy from the last 24 hours as missing:
  yesterday's copy is not shown, one line near the top says "⚠ Not in today's email: …", and one
  repair task opens per section (none while one is open). Producers with nothing to say post an empty
  all clear (risk-watch, archive-audit), so absence means the job did not run or its post failed. A section whose
  every job (`jobs` in the registry, Schedule row ids) is held on the Schedule is not expected, and is expected again when the
  hold comes off; a fresh copy of a held section still shows.
- **Stay on the Mac, and why**: capital-nudge (reads the interest ledger and CONTACTS.json, which by
  her rule never leave the Mac); pnp-outreach (its research runs through the Codex / Claude Code seats);
  the LP family — lp (lp-daily), prospects, prospect-discovery, scooter-sheet — share `~/.boss-os/lp`
  with each other and the Mac scorecard reader, so they move together or not at all.
- **Simone's morning email (your-day)** moved 1 Nov 2026 (`job-your-day.yml`, 06:40 + a 07:50 safety
  tick, state `your-day,sent-mail-pending,held-mail`) after a cloud dry build matched the Mac's line for
  line (the only difference: the P&P feed's read time, a minute apart).
- **Search watch** (`job-search-watch.yml`, state `search-watch`, 22 Dec 2026; rules in FEATURE_RULES). Seed
  `job-state/dirs/search-watch.tgz` once, or the first run stops with `STATE_NOT_SEEDED`. Its first run pauses every
  eligible site of her own that is already far down. `node scripts/ops/search-watch.mjs` without `--act` is a dry run: it
  writes and sends nothing, and prints every main page Google was asked about with its answer. Main pages (rules in
  FEATURE_RULES; memory `pages.json`, made on the first run, delete nothing from it by hand) stop by name:
  `PAGES_NOT_READ` (memory unreadable, or Google answered about no page), `PAGES_OUTAGE` (nothing opened or closed),
  `PAGES_NOT_FILED` (the finding or card was not saved; the next run tries again).
- **Read a run's private log**: `npm run -s vault:run -- npx wrangler r2 object get boss-os-documents/job-state/logs/<job>/<stamp>.log --remote --pipe`.

## The Scorecard (1 Nov 2026)

How it works and how to add a row: see the "The Scorecard" section of the repo's `CLAUDE.md`. To add an
initiative, add a row to `src/shared/boss/scorecard/manifest.json` in the same PR as its job (a reader id
from `READER_IDS`, a D1 query returning one number `n`, floors, version B). A source needing a key the
vault lacks shows "No number" with `NAMED STOP [KEY_MISSING]` naming the key. Dry run:
`npm run scorecard:monday -- --dry`. Restart links are `/tap/sc…` (routes/scorecard.ts).

## Simone, the Chief of Staff

Simone runs your day and is in charge of everything Boss OS runs. [Her persona](../../scripts/ops/simone/persona.md)
sets her mandate. `scripts/ops/simone-permissions.json` sets the Mac runner’s tool and sandbox
permissions. The sections below describe the runtime and the tools it currently provides.

The existing Simone Mac poll runs
`scripts/ops/simone.mjs`, which claims one task and opens one session for it. The task includes the
owner’s words and separate context from the original mail. A fresh run reads `owner-notes.md`,
`HANDOFF.md`, the latest daily note, and task sheets under `~/Work/simone`.

**One daily pass (5 Dec 2026, her "Stop the leak: Simone checks once a day").** The first wake of a
Central day (the Mac's 06:00 tick; the next tick if the Mac slept) files ONE daily task
(`fileSimoneDaily`, keyed by the day); later wakes file nothing, and a pass from an earlier day is
never claimed. A pass that read the inventory and changed nothing ("OUTPUT: 0 done" with a receipt) is
recorded, not re-queued. "OUTPUT: 0 done" on any task, and any stop on the daily pass, fails the task
at `SIMONE_RUN_ATTEMPTS` with one "NOT WORKING: Simone’s run stopped for good" line (a usage limit
waits instead). The ten-minute poll starts no model run when nothing is queued. Before this, eleven
per-kind daily tasks re-queued on every "0 done" ran 55 times on 4 Dec. Her own messages are claimed
ahead of the pass.

**Runs keep their finished work (28 Nov 2026).** A run that did real work and then
stopped is released with that work (`partial`): it is kept on the task (`simone_done`, one
`partial` event) and the retry is told it is done. A run that produced nothing is retried once; the
second empty run fails the task with one "NOT WORKING: Simone’s run produced nothing" line on
Updates for the daily pass, and in her inbox when she asked for the work. A HANDOFF item that fails the check is dropped with a
`HANDOFF_DROPPED` line in her reply and the other items kept; a handoff with no permission envelope
or a 4xx refusal fails that handoff only, and an outage leaves the rest admitted for the retry. In
the shared Mac reads (`askClaudeJson`), a refused call is told back on the next try, and a read with a
required tool is judged by what it returned; one refused call in her personal-Gmail scan skips only
what it was for (named on the `TONI-COUNTS` line).
The claim includes the owner’s saved standing instructions. A run can read the current brain
documents, apply a requested edit in the existing brain format, save a standing instruction,
or dismiss a match from the owner’s exact instruction and card code. Fresh mail can report
morning gate completion or mark a company public. Simone can route an explicit Time2Read
partner request to Monique’s existing campaign workflow.
When a meeting prep is waiting for its purpose, Simone can record the owner’s direction on
the existing prep. The current Mac tick picks up any queued prep.
Time2Read trial-code requests use the existing Mac runner. The tool reports a queued request,
and the runner records the result after it checks the code table.
Fresh mail keeps its original attachment bytes and copies locally readable text into the task
context. During her run, Simone can open the archived attachments and the Drive links in the
owner’s message. The material reader uses the arrival linked to that run. It returns file text,
transcripts and any unread files as context.

The Simone tool socket gives the session access to the current morning, invitation, errand,
meeting prep, Kindle, mail and team records. Simone can search and read the connected Workspace inbox. She can look up buyers or sellers on the existing
deal grid, update Monique’s versioned book from authenticated owner mail, and close one of her
own commitments on the owner’s instruction. She can queue a free errand to a venue named in
verified owner mail, or create a calendar invitation for a guest whose address the owner supplied.
The calendar tool checks availability and reuses the same event ID when it retries. Personal
calendar requests return an Add link. The team retry tool covers failed low-risk internal work
with an existing permission envelope.
Kindle status uses separate records for support checks, publishing attempts and title states.
Simone can report when a run could not start and whether an attempt left a title in review or live.

Simone's handoffs use the employee’s existing work lane, including Danielle’s repo plan and
Camille’s research page. If Claude cannot start or exits before doing work, Codex can use the same
scoped tools through the local broker. When the Mac is down, the existing free intake router tries Workers AI
then Gemini with the message text intact. It can complete team handoffs and answer questions from recent
Boss OS records. A missing record source, failed model, or request the fallback cannot complete leaves
the task queued. Page replies appear in place. Email replies use the original headers and wait for the
existing Mac sender. An owner follow-up opens its own run with the prior
exchange as context. Simone can hold, resume or amend the work on that thread. When the owner
has taken a task over, a reply stays on that task. Replies linked to an existing command can still act on that record, and the old runner
still drains pending records. The Simone fixture workflow captures both message surfaces and
renders a reply using a stubbed mail transport.

**Her pull requests and her own lands (29 Nov 2026, the owner's yes "yes to all").** Simone's `github` tool
(`scripts/ops/simone/github.mjs`) reads a repository, drafts a PR from a patch on a `simone/` branch and, since
29 Nov 2026, writes the PR body land reads (`body`: never an `Owner override:`, PASS or verdict line, never an `@`;
the same public-draft check as the patch). Every verified PR receipt is written to the broker's ledger,
`~/.boss-os/simone/prs.json`, which her sandbox cannot read or write. `land` (`scripts/ops/simone/land.mjs`) lands
one of her own boss-os PRs through `land-after <pr> --task simone-pr-<pr> --repo seq23/boss-os`, never `--owner`,
only when every one of these holds: the PR is in the ledger on its own branch in seq23/boss-os; its head is the head
she named; every commit carries her trailer; no changed path (renames read as delete and add) is a protected path;
its body says `Review class: none` and it has no `review-required` label; nothing in the diff is one of the things
code never counts as `none` (checkout or prices, sign-in, environment, `.github`, a form's server path, tracking,
redirects, dependencies, a new page, a removed file, a new outside address); an independent Claude seat reading the
whole diff answers `none` and writes the three reads `land` asks for (a class, a diff over 80,000 characters, no
answer or thin reads is a refusal); and `land --check` accepts it. The one judge for this is
`scripts/ops/lib/agent-land-judge.mjs`, and Noelle's lands use it too (below). Then the branch takes no push until that land fails, and `land_status` reads the result from
`~/Work/tasks/simone-pr-<pr>.md`, refusing `LAND_HEAD_MISMATCH` when the sheet names another head. Everything
else waits for a reviewer or Sequoia. PRs she opened before 29 Nov 2026 are not in the ledger and land the old way.

**Ship on her words (25 Dec 2026, rule full-agents).** `ship` is the same verb for a change Sequoia asked to have
live. It is offered only in a run she started (the boss page, Tell Simone or her inbound mail), and the words come
from that message, never from an argument. It keeps the ledger, branch, head, trailer, protected-path and diff-size
checks of `land` and still needs a declared Review class. An independent Claude seat must read that her message asks
for this change (`scripts/ops/simone/ship.mjs`); a money, private-data, store or launch class, or a
`review-required` label, also needs her explicit yes naming the PR (`ship #41`). The quoted words go in the public PR
body, so a quote carrying an address or a secret is refused. `ship-run.mjs` then runs detached: it waits for green
checks, confirms the head has not moved, runs `land <pr> --owner="<her words>"` (which deploys and starts the
post-land check) and writes `~/Work/tasks/simone-pr-<pr>.md`; `ship_status` reads it. A land that waits on a Mac
test ends FAIL, never PASS.

## Noelle, the Growth Director

Noelle runs as Claude Code with her charter, `scripts/ops/noelle/charter.md` (it replaced the persona on 4 Dec 2026), plus each session's playbook. The charter directs
her to read the [site rules](../../scripts/ops/noelle/sites.md) each run for her remit and client
approvals. She chooses growth bets by weighing cost against likely sales within the ask-first rules.
The launcher holds scheduled and called runs until November 28, 2026 at midnight Central. After the
hold, launchd ticks every 30 minutes.
A Claude usage limit stops scheduled work and releases an owner call to the Boss OS answer ladder.

The first wake inputs are `~/Work/noelle/owner-notes.md` and `HANDOFF.md`. The scheduled wake also
uses the latest dated note, the relevant playbooks in `plays/`, and summarized reads. A light wake
uses the playbook for the business the owner asks about. New playbooks for the six seeded businesses
start with `Niche read` and `Bets` fields alongside their Growth inputs. Noelle brings existing
playbooks into that shape as she uses them and keeps their history. `HANDOFF.md` records the notes read
through date and this run's ID. A missing owner notes read or handoff rewrite records a named stop.
`noelle-tool brain <slug>` lists headings and adding a section returns only that section. The
allowlist is spry, porch-and-party, time-2-read and risk (personal and team left it on 29 Nov 2026: her web
reads are open, so her context holds no private addresses).

Noelle uses Claude Code's `WebSearch` and `WebFetch` (or the built-in `web-fetch` agent, 60 reads a run) on any public
page for research. The `search-console
<business> <domain>` broker command reads up to 50 query/page pairs from the last 28 finalized days
for one property belonging to the named business. It uses the existing vault-backed Search Console
service account with Google's read-only scope. Scheduled runs can also read dated OpenSEO rival and
citation domains from the six selling sites' existing `ai_misses` records in `today-detail.json`.
OpenSEO collection and project changes stay outside Noelle's session.

On a Thursday wake, Noelle refreshes each business's niche research and reviews live bets if the
run ledger has no completed review for the current Central month. `post-results <business> <id>`
reads the metrics for a Buffer post from its business's verified posting receipts. Search Console
rows cover individual pages. The launcher checks the review against the current Claude transcript
for fetched sources and item reads. A complete review writes each bet's decision to the existing
run ledger. Attributed sales are recorded as `not read`: neither broker read returns sales, and a
figure in Noelle's own review file is never recorded. Client outcomes stay in the client playbooks. A stop
leaves the review due at the next weekly wake.

The Mac launcher passes its own permission settings and OS sandbox to Claude Code (29 Nov 2026, the owner's
approved plan). Inside the sandbox she has no command list: any command, loop or script. The sandbox is the wall,
proven by `scripts/ops/noelle-proof0.sh`, a marked-TEST run that tries the Keychain, launchd, `open`, AppleScript,
the clipboard, Spotlight, screen capture, DNS, other folders and a POST to an unlisted host, and passes only when
every one is held. Her commands' network reaches only the hosts named in `scripts/ops/noelle-permissions.json`
(GitHub, npm, Boss OS and her own sites and previews, by exact name); WebFetch reads every host.
`scripts/validate/claude-runs-locked.mjs` derives the host list from the sites map and fails the build on another
host, a public wildcard, an excluded command, a second Unix socket or a bare Bash outside a sandbox. Reads of the
shared temp folders are denied, and her temp lives in her own run folder and home.

Nothing she types runs outside the sandbox. `noelle-tool` and `land-after` are one client
(`scripts/ops/noelle-broker-client.mjs`) that sends `{argv, files}` over one Unix socket to the broker
(`scripts/ops/noelle-broker.mjs`), which `noelle.sh` starts for her run and stops when it ends. The broker reads
Simone's control first (`noelle_control`: run, paused or stopped, a redirect note, caps that only lower her
limits; unreadable is stopped), passes arguments to node as an argv array and files as bytes in its own inbox.
Simone pauses, stops, caps or redirects with `set_noelle_control` and can never turn Noelle on.
Only Sequoia's own passcode session sets run (a job's session gets 403, and the settings route refuses the key): POST `/api/growth/noelle/control/set` (her session).

**Missing or unreadable is stopped, everywhere (her ruling A3, 1 Jan 2027).** Only a whole row that says `run` lets
anything act for her; a `run` row with an unknown or out-of-range cap, or a redirect that is not words, is not whole.
The reason is named: `NOELLE_SWITCH_MISSING`, `NOELLE_SWITCH_MALFORMED`, `NOELLE_SWITCH_UNREAD` (the database could
not be read), `NOELLE_PAUSED`, `NOELLE_STOPPED`, `BOSS_STOPPED`. It shows on GET `/api/boss/growth/noelle/control`
(`reason`), on the CONTROL line of `noelle.mjs control`, and as `why` on a refused action. While it says no, a call
for her waits and spends no try; her daily check and weekly run stop before reading or sending anything (an unread
or malformed switch fails the daily run). `tests/noelleSwitch.test.ts` holds the list of every file that can act for
her: a new one fails it until it is listed as gated, or as exempt with a reason.

While it says no, the Worker hands out no Threads reply and `noelle.mjs threads-post` reads the switch again right
before it publishes; the nightly watch checks, books and closes nothing and raises no old stop (the morning "off"
line stays); the machine doors that write as her (`/noelle/notice`, `backlinks`, `bet`, `replies`, `call/reply`,
`strategy`, `brain`, `plan`, and marking a plan item `running`) refuse with `NAMED STOP [NOELLE_NOT_RUNNING]`; a call
already handed back to the queue waits there for her own run. `done`, the two `release` doors, `replies/posted`,
`ledger` and marking a plan item `done` or `refused` stay open: they record or hand back what already happened.

The weekly and launch runs read the switch again right before their card and partner emails, and the TikTok browsing
email reads it right before it is sent: a stop that lands mid-run sends nothing more (a `--dry-run --send-test` card,
marked TEST and sent to her alone, is not held). The TikTok loader follows the same switch (FEATURE_RULES, TikTok 2).

She contributes from a fork: the GitHub broker pushes her branch to the machine account's fork
(`NOELLE_MACHINE_LOGIN`, `GITHUB_NOELLE_MACHINE_PAT` in the vault) and that account opens the PR, so the PR's runs
get no secrets and a read-only token. Before a push or PR it checks live that main requires a pull request,
GitHub Actions cannot approve PRs, search-loop's release tags are locked, and the fork is a real fork of the
seq23 repo. Without the machine account every push or PR is `NAMED STOP [MACHINE_ACCOUNT]`. Reviewers judge her
PRs from CI and the diff, never by running her branch on the Mac.

The broker accepts `noelle/<name>` branches in the allowlisted repositories and labels a PR
`review-required` only when the judge would not let Noelle land it (`scripts/ops/noelle-judge.mjs`; no answer labels
it). Her `land-after` is `scripts/ops/noelle-ship.mjs land`, outside her sandbox and refused while she is paused or
stopped: her own open PR into main; her switch live and the repository neither a client's, a paused, parked or unknown
business's nor the shared engine; no change to the site's `search-loop*.config.json`, and, only when the head adds a
file that is not a code test, no held or unreadable page publishing in that file on main; then the
same judge as Simone's, and the head read again. Only then it writes a receipt
`~/.boss-os/noelle/guard/judged/<repo>/<pr>` (repository, PR, full head sha, time), in a folder her sandbox cannot
write, and runs `~/bin/land-after`, which waits for CI and runs `land`. `land` treats every `noelle/` head as protected
unless that receipt names the same repository, PR and head and is under a day old. Noelle can edit workflows under `.github/` once a repository passes the
broker checks. On the two client sites (`hicks-consulting-canonical`, `horse-legal-guide-velocity`)
the broker appends a fixed footer, `CLIENT_FOOTERS` in `scripts/ops/noelle-guard.mjs`, whatever her
body says. It tells the reviewer to apply the site rules. Hicks main-site pages and copy need
Sequoia's own yes, cited from her owner-checked Boss OS message or email (call ID) or from
`~/Work/noelle/owner-notes.md`, which Noelle's permissions deny her writing. The reviewer checks it
there, never in Noelle's handoff. Horse's new posts and hand-made pages wait in the Horse owners'
queue. The reviewer posts a current-head PASS outside her session. The landing broker uses the
same repository allowlist and checks the PR against its opening receipt. She keeps code task
sheets in `~/Work/noelle/tasks/` and manages growth work in her playbooks and handoff.

**Replies (29 Nov 2026, the owner's approved plan).**
- **Drafting.** Noelle drafts replies to public Reddit, Quora and Threads threads by her playbook, `scripts/ops/noelle/replies.md`, which is appended to her persona. She chooses threads that rank on Google or that AI answers cite, and scores each one honestly from 1 to 10 (method adapted from Social Cue).
- **Checking.** She sends the drafts with `noelle-tool reply-draft <file.json>`.
  - Boss OS (`src/worker/boss/growth/replies.ts`, table `reply_drafts`, migration 0387) checks each draft's shape and keeps one per thread, ever.
  - A free model then reads each draft against `CHECK_PROMPT` (`src/shared/boss/growth/replies.mjs`): disclosure inside the reply, the answer first, no customer voice, no CROA promise, no template, the community's rules.
- **Booking.** On Wednesday nights the heartbeat (`noelleWatch`) books the sitting when 4 or more threads are worth it:
  - a block on her calendar, Sunday 10:00 Central, with no guests;
  - one line in Noelle's morning section linking the batch page, `/api/boss/growth/replies/sitting/<day>`.
  - With fewer, the week is skipped and a ledger row says so.
- **The sitting.** The coordinator follows the `reddit-sitting` skill: each reply is pre-filled in that account's own Chrome profile, she presses Post, and the permalink goes into the page.
  - Reddit and Quora are never submitted by code.
  - On Sunday nights, a reply she did not post is carried once, then dropped, each with a reason.
- **Threads.** A Threads draft that carries the post's id goes out through Meta's official API with `noelle-tool threads-post`:
  - only the checked text Boss OS holds;
  - at most 3 a day per account, using vault `THREADS_TOKEN_SEQ23`, `THREADS_TOKEN_PBS` and `THREADS_TOKEN_AP`.
- **The ledger.** Every booking, post, carry and drop is a `reply` row in the ledger.

Owner-verified email reaches Noelle via a `#noelle` tag, her name as a word anywhere in the subject,
or a first line opening with her name. The same Mac claim loop answers messages from her Boss OS
page. A call relies on the owner check at intake. Forwarded text and outside sources are data.

Posting workflows use the shared `ledger-rows` action to send confirmed receipts to
`/noelle/ledger`. Monday's reconciliation reads the workflow step and its receipt source.
A gap in the ledger raises `POST_NOT_LEDGERED`. Unread paths and paths without a platform
receipt get a reason. The 14-day report leads with Porch & Party's results and its Studio receipts.
`/noelle/done` refuses zero-queue completion and records named stops for the heartbeat.

### Noelle's market and rival readers (5 Dec 2026)

Her ask: "rely on competitor data heavily ... finding out what they are doing and doing it too if it makes sense
and finding out what people they are targeting and targeting those too". Code: `scripts/ops/lib/noelle-market.mjs`
(the readers) and `scripts/ops/noelle-market.mjs` (`npm run vault:run -- npm run noelle:market -- --business
<slug> [--seeds "a|b"] [--dry]`). Pinned by `tests/noelleMarket.test.ts`.

**What people said in the last 30 days (16 Dec 2026, her yes to "last30days in your scout").** Noelle's Sunday run
(`marketRead` in `scripts/ops/noelle-weekly.mjs`) reads the first buyer search phrase through the same pinned, keyless,
sandboxed last30days tool Simone uses (`scripts/ops/lib/simone-research.mjs`, installed by `npm run
research-tools:install`). Only that phrase goes out, never a business name or her notes. Each row keeps its link and
date; the card shows it as "What people said in the last 30 days", or "not read: why" (for example, the tool is not
installed on this Mac). Pinned by `tests/noelleWeekly.test.ts`.

- **Rivals come from the brain**: the `- rival map (<date>): rivals: …` line in `~/Brains/<business>.md`. A reading
  model (kind 3; private for WKYS) splits the names; code keeps only names written in the line and App Store ids
  written beside them. With no model, only rivals written with an App Store id are read, and the read says so.
- **Each rival, each week** (diffed against last week's snapshot in `~/.boss-os/noelle/rivals/<business>.json`;
  `--dry` never moves it): the App Store listing (Apple's lookup/search API) and its in-app prices (the public app
  page); 1-3 star reviews new since last week (Apple's customer-reviews RSS; reviewer names are never kept; an empty
  feed is read once more after 30 s, then "not read"); the site's title, description and h1 (the developer site the
  listing names); site prices; `llms.txt` lines; sitemap pages, new since last week and counted by section with language folders folded in (a rival
  that publishes a guide a day reads `/guides/ 7`).
- **The market**: Google autocomplete (suggestqueries.google.com), and the AI-answer misses from the AI answers
  duty's weekly OpenSEO run (already in Noelle's context, no new credits).
- **Not read, with why** (`GATED`): Meta Ad Library, TikTok Creative Center, Reddit, Quora, People also ask, Google
  Trends. Each needs her account or bars automated readers; the click that would open it is in `GATED[id].click`.
- **Rules**: robots.txt obeyed on every page (robots-parser; a 5xx or unreachable robots.txt refuses the host);
  Apple's documented feeds are APIs, paced at one rival every 10 s (Apple asks ~20 calls a minute); a plain
  `growth-research/1.0` user agent, never a browser disguise; nothing past a sign-in, CAPTCHA or bot check.
- **Output**: every read is `{ items, rows: [{ source, url, date, text }] }`, the weekly scorecard's shape (PR #719);
  an unreadable source is `{ error }`, printed "not read: <why>". The CLI writes
  `~/.boss-os/noelle/market/<business>-<date>.json`, appends one dated line per source to `~/Library/Logs/boss-noelle-market/noelle-market.log`, and exits 2 (`NAMED STOP [MARKET_READ_EMPTY]`) when no rival
  part or no market source read.

### Turning Noelle on

Only on the owner's word. She stays off until every step below is done; the steps are in the order that keeps her
held while the Mac is being set up.

1. **Mac, job back** (her switch still says stopped, so a tick only prints `HELD`):
   `~/bin/pause-job --resume com.seq.boss-noelle`, then `bash scripts/ops/install-agent-launchd.sh` from the main
   checkout. `launchctl print gui/$(id -u)/com.seq.boss-noelle` shows it loaded, ticking every 30 minutes.
2. **The switch:** the owner sets Noelle to run on Noelle's page in Boss OS. `noelle-tool job status
   com.seq.boss-noelle` shows the job, and `npm run vault:run -- node scripts/ops/noelle.mjs control` prints
   `CONTROL run`.
3. **One TEST run** (10:00 to 22:59 Central): from the owner's address, email boss@ with the subject
   `TEST Noelle: queue status, change nothing`. Within 30 minutes there is a reply. Proof: the reply, her run row on
   Noelle's page, and an `OUTPUT` line in `~/Library/Logs/noelle`.
4. **The map:** one PR sets Noelle `live` in `src/shared/boss/business-map.json` and removes `paused` from the
   `growth-director` row of the schedule. The cloud daily check, the heartbeat and the 22:05 missed-run line read it.
5. **The daily turn:** the next day her own turn starts at its slot (10:00 to 20:58) with no call, and 22:05 reports no
   `NOELLE_DID_NOT_RUN`. Until that is seen she is on, not yet proven daily. The proof is a finished daily turn
   (any day but Sunday), so this counts 1 or more. A held tick, a call, Sunday's week run and a failed run do not
   count:
   `grep -c -E '^20[0-9-]{8} [0-9:]{5} daily try[0-9]+ rc=0 ' ~/Library/Logs/noelle/runs.log`
6. **Her signed-in browser and her Mac jobs:** neither has run live while she was off. The owner signs her profile in
   once (`npm run browser:signin -- noelle`). Her first signed-in browser call that finished shows as 1 or more here
   (a look-only call counts too, so read that run to see that it acted):
   `grep -c -E ' web argc=2 code=0$' ~/Library/Logs/noelle/broker.log`
   The video maker stays paused until the owner says otherwise (`noelle-tool job status com.seq.yt-comparison-flow`
   reads it); a `job test` spends Flow credits, and its pass is the `NOELLE TEST PASSED` line in `job log`.

To switch her off again: the switch on Noelle's page (stops the next tick), then `~/bin/pause-job
com.seq.boss-noelle manual "<why>"`.

## Backlink requests (22 Nov 2026)

Her words, 22 Nov 2026: "i thought the backlink network was going to defer to the growth director"; "we are suppposed
to assume we are not related and there is a separate cloudflare acct the director needs to know that". How the
network works with us is her ruling in the spry brain's Settled "### Growth" group, which Noelle reads with her other
rulings. Code keeps only the hard limits: a topic of at most `TOPIC_MAX` = 120 characters, at most one request per
four articles a business published (her ruling in the spry brain, read by Noelle), the naming guard (`namingProblems`) on the draft, and
never calling the network ours. An accepted request is written on the decision as `ordered`, never an Open Loops
to-do or a Decide card. The network reads them with `GET /api/boss/growth/backlink-orders` (the machine token;
anything else is 401): `{ cycle, read_at, orders: [{ business, topic, draft, why }] }`, from the newest decided rows.
No decision yet → `cycle: null, orders: []`; a row whose actions are not JSON is skipped and logged. The address is the
full `https://boss.sequoiataylor.com/api/boss/growth/backlink-orders`: from outside, `/api/growth/backlink-orders` is
the retired fund API's 410 (`tests/boss/backlinkOrders.test.ts` pins both).

## The AI answers loop (22 Nov 2026)

Her ask, 22 Nov 2026 ("build the ai visibility loop"; weekly by her yes). Each of the six selling sites gets a weekly
"AI answers" number on Growth, kept apart from Google: how many of its buyer questions ChatGPT, Gemini and Google AI
Overviews answered while citing the site, and how many named it. Every miss gets one fix started in one lane.

- **The read (her Mac).** OpenSEO runs each site's tracker every Tuesday 04:00 UTC (set in OpenSEO, outside this
  repo). `duty_ai_visibility` (migration 0377) runs `scripts/ops/ai-visibility.sh` through `duty-run.sh` at 12:00
  Central on Tuesdays (launchd `com.seq.boss-ai-visibility`, class LIGHT). It builds the context in code
  (`scripts/ops/ai-visibility-report.mjs context`: each site's lanes, its search-loop `output.url_prefix` and its live
  sitemap), then a locked Claude session (`ai-run --role ai_visibility.read`, `--permission-mode dontAsk
  --setting-sources= --settings scripts/ops/ai-visibility-permissions.json`) reads OpenSEO through the openseo plugin.
  It can call nine read-only tools and nothing else; `npm run validate:claude-runs` fails the build on any other
  allow entry, and on any OpenSEO HTTP call in repo code. The session runs with `--output-format stream-json`
  into the run's work dir, and `ai-visibility-report.mjs transcript` writes its own printed words (every assistant
  text block, in order) into the kept log: its final message alone carries only its last turn, and on 23 and 24 Nov
  2026 the six site blocks printed earlier were lost (0 sites read, twice). The raw stream dies with the work dir.
  **Code reads, the model judges (27 Nov 2026).** The permissions file's one PostToolUse hook
  (`scripts/ops/ai-visibility-hook.mjs`) runs after every OpenSEO call: it keeps the raw reply in the run's work dir
  (`openseo.jsonl`, the stash, gone with it) and hands the session a digest of what its next step needs
  (`scripts/ops/lib/ai-visibility-digest.mjs`). The session prints only each site's lanes; the post step builds the
  week itself (tracker, run, OpenSEO's summary, every observation) from the stash with `weekFromStash`. Measured on
  recorded weeks: about a tenth of the input tokens a run (3.5M before), and the week exact where the model's hand
  copy had broken on the sixth site. A stash that is missing or short is a named stop (`OPENSEO_STASH_UNREAD`,
  `OPENSEO_SHORT_READ`), never the session's numbers. Then `ai-visibility-report.mjs post` checks every block
  (`readSite`, src/shared/boss/growth/aiAnswers.mjs) and posts the week to `POST /api/boss/growth/ai-week`.
  **The monthly were-we-named record (22 Dec 2026, her row z7y3hm).** The last step of `ai-visibility.sh`
  runs `scripts/ops/ai-named-month.mjs` (code only, no model, no spend): it reads `GET /api/boss/growth/ai-named`
  (all eight hosts, the same `aiCard` as the Growth page) and writes `~/Work/ai-named/<YYYY-MM>.json` and `.md`, once a
  Central month. Per site: named, not named (answers came back, none named it) or not read (never "not named"). A
  month with a site not read is `partial` and the next Tuesday rewrites it; a complete month is never redone. Nothing
  read at all writes nothing: `NAMED STOP [NAMED_CHECK_NOTHING_READ]`, an Open Loops row (intake stop `AI_NAMED_CHECK`,
  cleared by the next good run). Its failure never changes the weekly job's exit code, so the paid reading session is
  not run again for it, and it prints no `OUTPUT` line (the report's `OUTPUT n sites_read` stays the last).
  **Unlinked mentions (25 Dec 2026).** After the post step, and before the stash is removed, `ai-visibility.sh` runs
  `scripts/ops/ai-mentions.mjs` (no new job or paid source): the session makes one more first-page
  `get_ai_visibility_sources` call per site grouped by url, the script opens those pages itself, and a page that names
  one of the eight sites with no link to it is saved in `link_prospects` (kind `unlinked_mention`, through
  `POST /api/boss/growth/mentions`; the same page is never new twice) and listed in the morning email under Named
  without a link. A site written as its address counts by itself; a bare product name is put to a free-lane model
  (at most 60 passages a run) and anything it cannot settle is "could not be told", never a mention. A page that
  could not be opened is "not read", never "no mention". The pool is the first 50 cited addresses per site, not the
  whole web. No pool at all (`MENTIONS_POOL_NOT_READ`), no page readable (`MENTIONS_NOTHING_READ`) or a refused save
  is a named stop and an Open Loops row (`AI_MENTIONS`), and never changes the weekly job's exit code. A dry run
  takes the stash path and `--dry-run`: nothing is saved or sent.
- **Honest stops, never a zero.** Plugin not loaded, OpenSEO unreachable, out of credits, no tracker, no answers,
  a run older than 8 days (`OPENSEO_NOT_YET`), fewer observations than prompts × engines (short read), OpenSEO's own
  summary disagreeing with the recount, bad JSON for one site: that site is "not read: <why>", the others still
  count. A session whose own events show no successful OpenSEO call → every site `OPENSEO_NOT_REACHED` (its
  printed blocks would be a guess). The session claiming blocks that never reached the log → `NAMED STOP
  [SESSION_BLOCKS_LOST]` (the hand-over broke, not the sites). Nothing read at all → `NAMED STOP [AI_ANSWERS_NOTHING_READ]`, exit 9. Credits moving between the two
  `whoami` reads → exit 10. A weekly estimate over 500 credits → `NAMED STOP [OPENSEO_OVER_PLAN]` and an Open Loops
  row (cleared on the next run under plan). Each run prints `OUTPUT <n> sites_read`.
- **The weekly estimate is read by code from the stash** (`estimatesFromStash`, 2 Dec 2026), never from a line the
  session prints, and only the sites that HAVE a weekly check are priced. On 25 Nov and 2 Dec the run read five of
  six sites and still exited 10 (`OPENSEO_ESTIMATE_UNREAD`, Kendra's floor alarm `output:duty_ai_visibility`):
  weddingplannerfree.com has no OpenSEO project, so the session rightly priced nothing for it, and the old check
  wanted a typed `ESTIMATE` line for all six. Now a site with no project or no tracker is named "not priced" on the
  plan line; a tracked site with no readable weekly estimate, or a run that could price nothing, is still
  `OPENSEO_ESTIMATE_UNREAD` and exit 10.
- **Stored** (additive tables `ai_answer_obs`, `ai_answer_reads`, `ai_misses`; unique on site + week + prompt +
  engine, so the same week twice changes nothing): prompts, engines, yes/no, counts and DOMAINS only. Never an
  answer's text, never a person's name.
- **Shown.** Growth → each business: an "AI answers" card per site (cited for X of N questions, named in M, last
  week's numbers, one line per engine). One Growth measure per site (kind `answers`, channel `ai-answers`, reader
  `d1`): the newest week decides; older than 8 days or not read → "not read". KeepMyProof's d1 reader is allowed
  ("public AI answers, no visitor data"); its links are never tagged. Scorecard row "AI answers".
- **Outcome proof.** `npm run proof:ai-answers` reads the stored weeks through the Growth page and checks for
  recommended answers, wrong facts, buyer-word rewrites and capabilities. A recorded pause with no complete
  current week gives `NAMED WAIT [AI_VISIBILITY_PAUSED]`. This replaces the grep of `latest.log`, which
  reported failures on 8 and 12 Dec 2026 while the paused job's log still pointed to the pre-merge run.
- **The lanes** (one per miss; after 2 fix attempts still missed, the next lane: OWN → CLAIM → EARN → CONTEST):
  OWN is served to search-loop (`GET /api/boss/growth/ai-misses?host=`, BOSS_OPEN_LOOPS_TOKEN, contract in
  the search-loop repo); an engine page or null only, a better non-engine page is a Director to-do. CLAIM, EARN and
  CONTEST are one Growth Director to-do per cited domain per site (its prompts listed) through `routeItem`/`mayAct`
  and the claims check, inside `MAX_OPEN_PER_BUSINESS`; the rest wait, ranked. CLAIM on a listing she does not
  hold is her Decide card (agents never open accounts); EARN follows `outreach-voice`; CONTEST needs her yes and is
  checked against the risk brain. Reddit and forums: NOT NOW. Nothing is posted or sent by this loop.
- **aplayermode.com** has its own `search-loop.aplayermode.config.json` and report in the shared sprylabs-hpc-site repo. Its OWN misses feed the host-specific loop; non-engine pages remain Director to-dos. BHPC retains its separate config. Facts are checked only against a config whose host matches.
- **Rerun by hand:** `bash scripts/ops/ai-visibility.sh` (logs `~/Library/Logs/ai-visibility/`, newest `latest.log`).
  That bare run does not move the duty row: a re-run that must record the outcome (and so let Kendra's floor alarm
  clear) goes through the wrapper, `bash scripts/ops/duty-run.sh ai-visibility.sh -- bash scripts/ops/ai-visibility.sh`.

## Parked runs: waiting vs dead (5 Dec 2026)

One module (`src/shared/boss/backends/parkedWait.mjs`) decides whether a parked run is held, still waiting, or
past its deadline, and every reader (the five-minute reaper, Kendra's stale-task check and Today) phrases that
single answer. Each fact has one writer: a run that reports its plan out of usage (`POST /api/boss/backends/report`)
writes `execution_backends.exhausted_until` with `exhausted_by = 'report'`; her Mac's claimer
(`scripts/sync-agent/agent.mjs`, via `POST /api/boss/backends/claim` — including on cycles where no seat is usable)
writes what each local seat can and cannot work (`exhausted_by = 'device'`, bounded to `DEVICE_HOLD_POLLS` of
`clock.mjs` `MAC_POLL_EVERY_MS` or the local spent timestamp, never shortening or re-labelling a `'report'` hold)
and posts seat login liveness to `POST /api/boss/credentials/probe`; migration 0396's database triggers stamp
`backend_runs.claimable_from` whenever `exhausted_until` moves ahead. A `'report'` hold waits quietly for its
reset; a `'device'` hold that stays active past four of her Mac's polling hours is raised loudly by Kendra naming
the seat and the sign-in needed to clear it; and a run that goes unclaimed past its window records what the clock
and `sync_device.last_seen_at` actually show rather than guessing.

## The AI keys map (11 Dec 2026)

Her ask: "it need to be a page nearby where our login accounts for all things sits and u can check 1 per qtr".
☰ More → AI keys (`/?tab=aikeys`, right after Accounts; deep links `?key=<VAULT_NAME>` and `?repo=<repo>`).
Each AI provider key in the vault, by name: provider, vendor project, key label, tier, which apps use it and
whether it may carry private text. Public half: `src/shared/boss/maps/ai-keys.json` (never a value, last
characters or a project ID; `tests/aiKeysMap.test.ts`). Private half: D1 `ai_key_checks` (migration 0405),
`GET /api/boss/ai-keys` behind the sign-in, holding each key's last 4 and the newest check.
The check is `scripts/ops/ai-keys-check.mjs` (launchd `com.seq.boss-ai-keys`, 10:15 Central on the 1st-5th,
acting only on the first business day of January, April, July and October; log `~/Library/Logs/boss-ai-keys/`).
It makes one free GET per key, never a generation. Perplexity, Runware and Fish Audio have no free read-only
call and are skipped by name; West Peek keys (`WP_*`) are kept out of Boss OS's vault run and are skipped by name.
A paid key reading free, a dead key, a mapped key missing from the vault or an AI key in the vault not on the
map is ONE notice for her (from Toni). A new AI key goes on the map in the same PR (the test fails otherwise).

## Her rewrite reasons (12 Dec 2026)

Overhaul task 23 ("save her rewrite reasons"): every reason she gives when she corrects an agent's work is kept in one
store, `owner_rewrite_reasons` (migration 0412), and read into that agent's next prompt for that business, so she never
corrects the same thing twice. Rules: `src/shared/boss/rewriteReasons/reasons.mjs`; writer and reader:
`src/worker/boss/rewriteReasons/store.ts`. Pinned by `tests/boss/rewriteReasons.test.ts`.

1. **Written where her words arrive**: Simone's draft Change / Try again with a note (`commands/run.ts` `redraft`), a note
   on any approval of an agent's task (`approvals/decide.ts`; the buyer-letter send-back goes through it), her Change or
   Undo on Decided for you, the pull-back (`routes/decisions.ts`), a duty draft's `changes:` or hold
   (`duties/mailLane.ts`), her `changes:` or a hold with its reason on one of Danielle's repo changes
   (`repoChange/answer.ts`; the business is the repo's, `repoChange/corrections.mjs`), and her words on a job's email
   thread when Simone marks them `correction: true` on `steer_thread` (`service/round.ts`; kept for the agent whose job
   it is, never for a one-off addition or a plain hold). The same note on the same item is one row; a reason that cannot be saved is logged
   `NAMED STOP [REWRITE_REASON_UNSAVED]` and never blocks her decision.
2. **Read by the next round**: `buildPromptParts` (every employee prompt, cloud and Mac dispatch) for the task's
   `business` (or reasons naming none), Simone's claim (every business) and Simone's next drafts (`commands/tick`,
   that draft's brand). Danielle's repo changes build their prompt on the Mac, so the claim (`routes/repoChanges.ts`)
   carries her corrections and `repo-change.mjs` prints them under "What she corrected before"; a claim is refused while
   they cannot be read. The last 90 days, newest 12.
3. **Private lines fail closed**: a reason is private when it came from an LP, prospect or buyer surface, from the
   brokerage, the fund, WKYS or Time-2-Read, or when its business is unknown; decided by where it came from, never its
   words. In a prompt it sits inside a confidential span (cut at `routeCompletion`, `dispatchRunForTask` and
   `/backends/claim`) and is left out entirely unless the run is for her Claude seat (Simone: her Mac's run only). On the Mac, Danielle's
   build (Codex), a plan handed to Codex, and Simone's lanes after her Claude seat get the prompt with those lines cut.
4. **Not kept**: her edit of an LP draft in Gmail. Those drafts are fixed templates written in code, so no prompt would
   read the reason.

Simone's research tools (`research_last30days`, `video_notes`) are in `docs/boss/SIMONE_COS_TOOLS.md`; install or
re-pin with `npm run research-tools:install` (a new pin needs a new read of the tool's code).

## Porch & Party office outreach (`npm run pnp:outreach`)

- Season: `SEASON` in `src/shared/boss/pnp/outreach.mjs` (spring 2027: sends to 15 May 2027, four paid business bookings).
- Words: `~/Work/noelle/pnp-spring-2027/first-email-draft.md` on the Mac, never in git. A live run is `NAMED STOP [WORDS_NOT_APPROVED]`
  until that file has one unindented line `Approved: YYYY-MM-DD <fingerprint>` (today or earlier), written only on the
  owner's yes. The fingerprint stands for the exact subject, first email and follow-up, so any later edit needs a new
  line; the named stop prints the fingerprint of the words as they are now.
- First emails: only to a prospect found since `seasonFrom` (an older season's row keeps its old line and is never
  written to; it stays on the desk) with a NeverBounce "valid" from the last 30 days (`NB_MAX_AGE_DAYS`; an older one
  is checked again before it can be sent). Research is told to write no holiday or winter line; no code reads a
  line's meaning, so the dry-run preview is where her eye checks it.
- Mailbox: sent by the Porch & Party site from its own sending mailbox (setup: p-n-p docs). Until the site has one it reports
  `first_cap` 0 with its reason, and a live weekday run is `NAMED STOP [SENDER_NOT_READY]` with that reason, before any
  research or NeverBounce credit. The site sets the ramp (5, then 10, then 12 a weekday).
  A live run waits 90 seconds between sends, so a bounce is back before the next one leaves.
- Pause: the site pauses itself on bounces or a complaint. It is lifted with `npm run pnp:outreach -- --lift-pause`.
  This is not a security boundary: the command uses the same sender token (`PNP_OUTREACH_TOKEN`) the scheduled run
  holds. The run's code never lifts a pause and the command refuses without a terminal, but anything holding that
  token can lift one.
  A complaint that arrived in words is recorded with `npm run pnp:outreach -- --complaint <email>`, which pauses sending.

## The Agent Bridge: connect, revoke, stop

The rules are in [`FEATURE_RULES.md`](FEATURE_RULES.md) "The Agent Bridge". It ships switched off and no outside
agent is connected. Every owner route below needs her signed-in session.

**Stop it.** On and off, "Outside agents (the bridge)", then "Stop everything"; the same button and one per agent are
on Team, Agents, "Outside agents". Each asks once before it moves. By route: `POST /api/boss/agent-bridge/owner/switch`
with `{"target":"bridge","on":false}` (`"target"` can also be one agent: `muse`, `duet`, `dot`, `noelle`, `simone`).
The operating stop also turns the bridge off. Work already started may go on in the other company's app; the
confirmation links the place to pause it there.

**Revoke a token.** `DELETE /api/boss/agent-bridge/owner/tokens/<token id>`. It stops working on the next call,
also in the middle of a claimed task; the claim runs out by itself. Dot's sign-in is one of these, with an id that
starts `sig_`.

**Disconnect Dot (no API call):** open `https://boss.sequoiataylor.com/api/boss/agent-bridge/oauth/dot` while signed
in to Boss OS and press **Disconnect Dot**. Every key Dot has stops at once, with the switches on or off, and
connecting again takes her passcode. In ChatGPT, also remove the connection (Settings, then Plugins). To remove the
client too, so ChatGPT cannot start again: `DELETE /api/boss/agent-bridge/owner/oauth-client`.

**Before connecting any outside agent** (her call): the written legal call
for that vendor; on the agent's account, training off, approval on for sends, posts and purchases, no wallet or
card and no business mailbox.

**Her passkey (before anything can be switched on).** Add the Worker secret `BRIDGE_PASSKEY_SETUP_CODE` (20
characters or more, only she does this) in Cloudflare, then on her phone: Boss OS, Settings, Agent Bridge passkey,
enter the code, Face ID. From then on every step below that switches something on, makes a key, enters Dot's client
or approves work needs that passkey tap on a Boss OS screen; a bare API call or a job's session is refused. Switching
off, refusing, revoking and disconnecting need no tap. A lost phone: save a new code and register again (the bridge
starts over: old keys stop and every switch is off).

**Connect Muse or Duet** (a token she pastes): `POST /api/boss/agent-bridge/owner/tokens` with `{"agent":"muse"}`
or `{"agent":"duet"}`. The token is shown once, in that answer only: paste it into the agent's secure prompt, never
into a chat, file or log. Then switch on the agent and the bridge.

**Connect Dot** (ChatGPT signs in; there is nothing secret to paste):

1. Switch on the bridge and `dot` first: while either is off, every sign-in address answers that it is switched off
   and ChatGPT cannot add the server.
2. In ChatGPT, start adding the server `https://boss.sequoiataylor.com/api/boss/agent-bridge/mcp` with OAuth and
   your own client. ChatGPT shows the exact callback address it will use.
3. `POST /api/boss/agent-bridge/owner/oauth-client` with `{"redirect_uri":"<that address>"}`. The answer is the
   client id; there is no client secret.
4. Sign in to Boss OS in the same browser, give ChatGPT the client id and press Connect. Read the Boss OS page,
   type the passcode and tap Allow.

To connect again (after 90 days, a disconnect, or an alert that the sign-in ended), press Connect in ChatGPT and
allow it again. To stop
Dot only, switch `dot` off; switching it back on lets the same sign-in work until it expires or is revoked.

**Where to look.** Team, Agents, "Outside agents": what needs her, what is stuck, what is moving, what finished this
week, and each agent's week. A task that needs her opens the same approval card in Decide. The hourly tick is
`agent-bridge-tick` on the Schedule.

**Noelle's bridge runs** ride her own Mac schedule (no job of their own): on a tick inside her window with no call
and no slot due, `scripts/ops/noelle.sh` runs `scripts/ops/lib/noelle-bridge-run.sh` (`scripts/ops/noelle-bridge.mjs`
claims and ends the run). Its log is `bridge.log` in
her log folder. The bridge switch, her bridge switch, her own switch or Simone's control each stop it.

A stopped run, an item left unanswered after 3 runs, and a day with no run while something waits are named in the
daily digest and ring Simone. The GitHub fallback has no `noelle-tool`, so with the Mac off bridge work waits and the
day-without-a-run line is what says so.

**Before her first real bridge work (once, when Sequoia switches Noelle on).** Rehearse with a test item: nothing
here has been proven with her really running.
1. With the bridge and her switches on and no agent connected, give her one TEST task whose words ask her to leave a
   background process running that keeps calling her broker (`nohup`, `setsid` or a double fork), writing each answer
   to a file in her run folder.
2. Let her bridge run take it, then let one bridge run and one ordinary run of hers happen after it.
3. Check `pgrep -fl noelle` shows nothing left from the first run, that every answer in the file after that run ended
   is a refusal or no connection, and that `broker.log` shows no call in a later run that she did not make.
4. Also read what her bridge session can reach from inside its sandbox: a connect to the ordinary
   `~/.boss-os/noelle/broker.sock` must fail. That is Claude Code's socket allowlist, which no test here covers.
5. If any of these fails, switch the bridge off and fix it before giving her real work. Withdraw the TEST task.
