# Boss OS feature rules

Moved word for word from the repo's CLAUDE.md on 16 Dec 2026, headings unchanged (her ask that day: each repo file keeps only commands, traps and pointers; feature specs move into docs). Each section is one feature's owner rulings and names the code and the test that pins it; several tests read their section from this file. Change a ruling here and in its code and test in the same PR.

## Outreach rules

Monique's outreach sends automatically for the side businesses (owner, 9 Oct 2026: "u do it all").
Five rules govern it. Each is enforced in code and pinned by tests in `tests/boss/moniqueOutreach.test.ts`
(its "outreach rules (owner, 9 Oct 2026)" block among them); no test reads this section's text.

1. **heygetonmylevel.com is NEVER an outreach target** (owner, 9 Oct 2026: "skip this for outreach").
   It is a free bonus for Time2Read subscribers, not a product sold on its own. It has no entry in
   `src/worker/boss/outreach/catalog.ts`, no referral code, no sender and no domain setup in
   `npm run outreach:domains`. `NEVER_OUTREACH_DOMAINS` lists it and `assertSenderAllowed` refuses
   it at send time. Its grid, health and heartbeat monitoring are untouched: this rule is outreach only.
2. **Outreach never sends through, or needs a permission in, West Peek's Google Workspace
   (westpeek.ventures)** (owner, 9 Oct 2026). The side businesses are Spry's. The outreach sender
   impersonates only `OUTREACH_MAILBOX` (st@time-2-read.com); `assertOutreachMailboxAllowed` refuses
   any `sub` on westpeek.ventures before a token is minted, `assertSenderAllowed` refuses any From
   on it, and `scripts/outreach/domains.mjs` refuses to run as a westpeek.ventures admin or mailbox,
   for a westpeek.ventures domain, or against a Workspace whose domain list includes it
   (`assertOutreachSetupTarget`, exit 4).
3. **The CAN-SPAM postal address is private runtime data.** It is set per business on Team →
   Outreach (`outreach_domain_state.postal_address`, through the API or D1) and never written into a
   git file, fixture, commit, PR, log or report: the repo is public. Tests use a fake address, and a
   test in `moniqueOutreach.test.ts` scans the repo for the real one. Emails show it in the footer:
   one short line in plain text, 10px muted grey beside the unsubscribe link in HTML.
   A business with no address of its own inherits the one every other business shares, read from
   their rows at send time (`effectivePostalAddress`, engine.ts); a route-ready business refused in
   the sending window for a missing precondition is a NAMED STOP on Today (`outreachStopAlerts`),
   never a quiet skip (16 Oct 2026, Memphis Senior Care Homes sent nothing for two days).
4. **No live send from a domain without SPF, Google DKIM and DMARC** (9 Oct 2026: Gmail blocked
   aplayermode.com and approvalprep.com test sends, `550 5.7.26` DMARC — empty DKIM key under
   `p=reject`). `mailAuthRefusal` (`src/worker/boss/outreach/mailauth.ts`) reads the sender domain's
   TXT records over DNS-over-HTTPS before every live send; a gap or a failed lookup refuses it. Test
   sends to the test inbox still go, so a fixed domain can be proven first.
5. **A reply is read on the capped Claude API first, on a free lane only with names masked, and never guessed** (her
   answer 16 Dec 2026, asked "How should outreach replies be sorted in the cloud?": "ok keep this to paid models then
   sinc its important"; her words 25 Dec 2026: "mask names and move on"). A free lane reads a reply only when the API
   is unavailable or its allowance is used up, never after an unsure paid answer. The
   hourly tick reads each reply in its whole thread at once with `readOnClaudeApi` (`outreach/classify.ts`): chains.json
   kind 3's `claude_api` model through `cappedClaudeApi` (`router/claudeApi.ts`), so every read is a `claude_api_ledger`
   row (caller `outreach_reply`) counted against the cap. It is the one named exception to the API being the last
   resort (rule claude-api-cap; `scripts/validate/claude-api-last.mjs`, `worker-model-exceptions.json`). The cap or the
   credit reached holds that reply and every later one in the tick unread with no call (`allowance-exhausted`); no key,
   a failed call or an answer that breaks the shape holds that reply alone (`unavailable`). A held reply's address gets
   nothing until the next tick reads it, so an unsubscribe is honoured on the first tick that reads it.
6. **Every new email from an address we wrote to is read, in our thread or not** (1 Jan 2027). The mailto opt-out
   and many replies start a new email, so each tick also searches by the writer's address from the first send on.
   Holds for every business, with or without the read-back hold below.

**The screen names every hold** (23 Dec 2026). Team → Outreach shows a business as held, and by which
switch (the business map, the sender pause or the Scorecard: `screenHold`, `outreach/brakes.ts`), even
while the kill switch reads off; with every business held it says nothing sends. Pinned by
`tests/boss/outreachHeld.test.ts`.

**Nothing is sent while replies are unread** (24 Dec 2026). No reply could be read from 8 Dec, when the
outreach mailbox was removed, so an opt-out sent by reply may be unprocessed. While
`replies_unread_since` is set (migration 0436), only the test recipient can be written to, whatever
mailbox is connected (`outreach/replyGap.ts`, enforced in the tick and at the one send door). The hold
ends only through `POST /api/boss/outreach/replies-read-back`, which needs a note saying where those
replies were read and a connected mailbox with no reply unread. With no mailbox the screen and the
tick say "No mailbox connected", not an error. Pinned by `tests/boss/outreachReplyGap.test.ts`.

**A partner's sales reach the ledger through one door per product** (25 Dec 2026). A product's site may
post a sale or a refund total with its own key (`outreach/referrals.ts`, `referralMachineRequest`): it
opens those two posts and nothing else, writes that product's rows only, and takes no buyer name or
email. With no key set it is shut, and one value set as two products' keys opens neither. The keys are
`DW_REFERRAL_TOKEN` (Dream Wedding) and `APM_REFERRAL_TOKEN` (A Player Mode). A refund comes off the
next payout, a computed payout row is never rewritten, and nothing here pays anyone. Every month that
owes money gets its own Decide card, once; a card that failed to raise is raised by the next run.
Pinned by `tests/boss/referralDoor.test.ts`.

**Boss OS does not enforce "first year" for a door's sales.** The door takes no customer id, so every
`order_ref` counts as its own first sale and a renewal reported in year two would be owed 30% again.
A Player Mode's app must stop reporting a customer's sales 365 days after their first; nothing here
stops them. Each renewal must carry its own `order_ref` too: one already held is read as a replay and
not recorded. A Player Mode's partner link is `https://app.aplayermode.com/join?ref=CODE`; on 25 Dec
2026 that page did not read the code and the app reported no sales. Nothing here checks that.

**No tracked link, no promise** (25 Dec 2026). An affiliate brand carries `tracksPartners` in
`outreach/catalog.ts` once a partner's link is read and recorded as a sale; only Wedding Checklist PDF
(Dream Wedding) carries it. Without it a partner who says yes is still recorded, the drafted reply gives
no link, code or share of sales and says links are not open yet and that we will write if they open, and
no first email or follow-up is sent (refused in the tick with a reason the screen shows, and at the one
send door). Test sends to the test inbox still go. Nothing sends a recorded partner their link later or
reminds anyone to. Pinned by `tests/boss/moniqueOutreach.test.ts`.

**A one-off list sends only what she approved** (her yes 23 Dec 2026: "yes to memphis emails"). A business marked
`oneOff` in `outreach/catalog.ts` writes to one approved list, loaded once by
`scripts/ops/outreach-load.mjs` (the list itself never enters this repo): the approved words with no signature added,
one follow-up, no finding of new addresses, no replacement of a bounce, nothing without a send date (`notBefore`)
or before it, and it lands off until turned on by name. It sends from a spare domain of its own (`sendingDomain`),
never theindustryguides.com or memphisseniorcarehomes.com (her words 1 Jan 2027: "we have new domains for all
emails so we dont burn my good domains"), and only once an email from the test inbox to that sender has reached
the mailbox read for replies. The Memphis list: afterinjuryhelp.com, no send date. Every reply from a person raises a Decide card with a plain thank-you draft and no offer.
Pinned by `tests/boss/moniqueOutreach.test.ts`.

## Agents never spend money

Owner, 22 Oct 2026: **"AGENTS NEVER SPEND MONEY."** No Boss OS employee, on any lane, cloud rung or Mac
seat, executes a purchase, checkout, payment, subscription, plan upgrade, top-up or renewal. Each one
prepares everything up to the checkout (the link, the exact price, what it buys and why) and hands it to
her as a decision; she pays. Enforced in code, three places, and pinned by
`tests/agentsNeverSpend.test.ts`, which reads this section:
1. `src/shared/boss/duties/executors.mjs` — `NEVER_SPEND_RULE`, `spendStepIn`, and the `owner_spend`
   capability that no seat in `SEAT_EXECUTORS` holds; `checkAssignment` refuses a spend step for every
   seat. `validate:work-reaches-executor` fails the build if a seat is ever given `owner_spend`.
2. `src/shared/boss/service/practices.mjs` — R32 in `SERVICE_PRACTICES`, so the sentence is in front of
   every employee run (cloud rungs, Mac seats, Danielle's repo lane through `{{PRACTICES}}`).
3. `docs/SERVICE_RULES.md` — R32 [ALL-KINDS], read by `validate:service-rules`.

## Deals: matches and the archive

Owner, 24 Oct 2026. In code in `src/shared/boss/deals/match.mjs` (size, price, age) and
`scripts/ops/interest-grid.mjs` (`otherSides`, `allMatches`, `moniqueFound`), pinned by
`tests/morningFullContext.test.ts` and `tests/dealGrid.test.ts`:
1. **A buy and a sell on the same company match** when sizes fit (partial fills say "fills $15M of
   their $100M"; small orders stack) and prices are within 15% (`DEFAULT_TOLERANCE`; the Matches
   screen offers 5–30%). **A missing price never hides a match**: it ranks below, "worth asking".
   Never two Rainmaker sides, never anyone on her do-not-suggest list (`pairAllowed`). RR-list
   repliers count as Rainmaker through `rainmaker_addresses`, read into `activeLists`; the local
   `capital:rainmaker-repliers` importer uses the existing RR address or an explicit query override.
2. **Age counts.** Fresher first; an order over 30 days is "may be stale — check it's still live";
   over 90 days it leaves the email, grid and Matches (a view, never a deletion).
3. **The grid is 90 days; the Archive is 90 days to twelve months.** A view by the source email's date, never
   a deletion; only the main grid is matched; a new email about an archived order is a fresh row.
4. **Her own deals read "Yours: buyer" / "Yours: seller"** everywhere.
5. **A match is one buyer and one seller on one company, counted once** (24 Oct 2026: "1,305 in all;
   1,359 within the 15% limit" contradicted itself — one broker re-sending an order every week was
   counted every time). `allMatches` collapses order pairs to party pairs (`pairKeyOf`, `orders`), and
   every number quoted comes from `matchCounts`.
6. **Monique found is ONE grid, never hundreds, never Decide** (owner, 25 Oct 2026, mock-up v2):
   company (+N more) | seller → buyer with sizes and prices | fit in plain words (size, price, age: "size fits, prices close, fresh") | "Open ›" to
   the trade's card on the Matches screen, which holds the seller's ready email and Dismiss. At most
   `MAX_EMAIL_MATCHES` (5) rows, one per company, live and within tolerance; a ⭐ match sorts first and
   earns the star only when both prices are known and within 10%, the seller fills at least 25% of the
   buyer or $10M, and both orders are under 14 days (`STAR`, `matchFit`). A row stays until she
   dismisses it or one side goes stale. **No match goes to Decide**: Decide is her own moves (LP
   replies, approvals). Then one way to the Matches screen; no "Still looking" line and no totals line
   (13 Nov 2026). **Only a real match reaches the email** (owner, 18 Nov 2026, `realMatch`): a named buyer
   and seller, sizes that fit, both prices known and close; the rest stay on the Matches screen. Other
   matches on a company are said in words, never "(+N more)". "Outside your email" is up to three firms
   whose filings show a position, each with one known contact, or nothing (`likelyHolderLines`).
   "New deals since yesterday" is a grid too: company | side | size @ price | from | Open ›, one row
   per company and side (`mergeDealRows`). Pinned by `tests/matchGridAndStar.test.ts`,
   `tests/morningSizeAndMatches.test.ts` and `tests/simoneReview18Nov.test.ts`.
6b. **A public company is not a live deal** (owner, 18 Nov 2026): one list (`src/shared/boss/deals/
   publicCompanies.mjs`, seeded Anthropic and SpaceX; setting `public_companies`; GET/POST
   `/api/capital/public`). It grows from her reply "X is public" and from Camille's briefing (IPO
   priced, first trade, direct listing). No new deal, match, "outside your email" line or LP/prospect
   question names it; existing rows close as "now public", never deleted.
6a. **Dismiss is one table** (`capital_dismissed`, `src/worker/boss/capital/dismiss.ts`): the card's
   button, the one-tap link and her reply "dismiss <code>" all write it; the Matches screen, Today
   (the kept morning) and her Mac's morning run all read it. A dismissed pair comes back only on a new
   order (a new size or price). “Dismiss all older than 30 days” confirms its count in-page first
   and writes the same table. Pinned by `tests/boss/dismissMatch.test.ts` and `tests/boss/fridayJobs.test.ts`.
7. **Outward words call her buyers "LPs"** (owner, 24 Oct 2026): match notes, prospect emails, LP
   replies and deal drafts never say "buyer"; a prospect email never names Anthropic (it alludes:
   `NEVER_NAMED`, `src/shared/boss/lp/plan.mjs`). Pinned by `tests/outboundWords.test.ts`.

## World: her first screen, and each office's strip
Owner, 21 Dec 2026: "i need an overview of my world when i log in to boss os … noelle is still not moving b/c i havent really turned
her on so i should seee that visually … and what automated things are moving regardless … and i can pick any employee and go into their office".

1. **"/" opens World.** Today is `?tab=today`; every link in her email to a place on Today still opens Today. World replaces no page: it reads them and links to them.
2. **Order:** since you were last here → waiting on you → not moving, and why (an Off seat first: what waits because of it, what runs anyway) → moving on its own → offices → businesses.
3. **Every number names its source and its age.** A source that did not read is "not read" with the reason, never 0 and never green; older than twice its interval is "stale".
   Sources: Today's list (`today/list.ts`); job runs (`duty_runs`, `standing_duties`); seats (`agents/measured.ts`); site checks (`property_health_readings`); growth (`growth` readings); her last visit (`practice_engagement`, kind `app_open`).
4. **Paused or parked is quiet, never a fault.** It comes from the business map, and so does Off. World never offers to switch a seat on; that stays hers, on the office page.
5. **Each office opens with its strip:** how it is doing, doing now, last results, stuck and who fixes it. West Peek OS seats are named, with no health claim.
6. **Her words, not ours.** No stop codes, file paths, commit ids or "she": `world/plainWords.mjs` turns a job's own reason into a sentence. Everything the waiting count counts can be listed (today's rows, then what is carried over, newest first), and a "Go?" card whose day has passed stops waiting. Pinned by `tests/worldPlainWords.test.ts`.
7. **Read only.** `GET /api/world` and `GET /api/world/office/:id` write nothing. Pinned by `tests/bossWorld.test.ts`, `tests/boss/world.test.ts` and `e2e/boss-world.spec.ts`.

## Emails to her

Owner, 23 Oct 2026 (inbox review: nine Boss OS emails in two days, none useful). Enforced in code and
pinned by `tests/plainEmail.test.ts` ("the rules in docs/boss/FEATURE_RULES.md"), which reads this section, and by
`npm run validate:email-plain`:
1. **One morning email.** Simone's (`scripts/ops/your-day.mjs`). **Rebuilt 21 Dec 2026** (her words: "they suck and there are
   too many "drop for good" buttons where they dont belong"; where this differs from the older order below, this wins): one
   opening sentence built from the same counts as the blocks → the missed-gate block → Decide (three cards, every other one
   named by number) → Still yours to answer (people first, five lines; invitations and failed payments are one line each and
   never "they've waited") → Moving without you (three, in words, never a command's output) → Systems (one line and up to three
   faults; a check that could not run is never "Done") → Decided for you (one line) → her weekly home and hours blocks → Your sites' Google views (only when something changed; see Search watch) → Named without a link (only when a page is new: pages AI engines cited that name a site of hers without linking to it) →
   her own list → Valerie's list. "Drop for good" is only on what comes back until she acts: decisions, waiting items and
   catch-ups. Spirit, briefing headlines and growth while Noelle is off are on their screens; the ancestral hour stays. A
   marked TEST and an agent another system runs are never hers to answer. The older order: Decide → New deals since yesterday (one
   row per company and side) + Monique found (the matches only) (+ Prospect emails, replies only, opened by a totals line) → ✨ Spirit (at most five lines, coaching first:
   the never-miss-twice line, a sky line only when it points at a decision, today's if-then filled in,
   giving as a count, the Ancestors hour only in the month's last two weeks; then one link, "See the
   full sky, body and practice in Boss OS →" — rebuilt 18 Nov 2026). Above Decide: the morning gate
   (1–3 things in bed, then reply "gate done") with a real gratitude line, and on a second missed gate
   day the never-miss-twice call-out (`neverMissTwice`) → Camille's briefing (three one-line headlines and "Read the full briefing →" to its screen — the whole briefing is never
   in Simone's email; it arrives as Camille's own email, rule 11. Simone's waits for the report, 07:45 Central at the latest) → Done for you (≤3, nothing after them)
   → Your open loops (her own overdue rows, five at most) → Decided for you (the count since the last
   email and the newest five; on an empty day one line, "Nothing decided for you yesterday", her ask of
   28 Nov 2026 and the one exception to the rule below) → 📈 Growth, from Noelle (her report, and on
   Mondays Sunday's "This week's schedule" and results against floors; left out when empty) → Your week ahead, from Simone (Mondays only, below) → Catch up with → Porch & Party: To do for
   Valerie (only when her list holds something) → sign-off. **Paused with the brokerage (her ruling 4 Dec 2026):**
   New deals, Monique found and the 8Raise line are not shown, expected or caught up (their `business` in
   `MORNING_SECTION_SPECS` is paused on the business map, below; their 12 duties paused through the duty switch, `POST /api/duties/:id/pause`). **A block with nothing in it is left out** (owner, 13 Nov 2026): no "nothing here" lines. Every other producer writes a section file (`src/shared/boss/mail/morning.mjs`) instead of
   an email. Another email only when it cannot wait: a decision due today, money at risk, a deal moving now.
   **Every decision is in Decide, all of them** (24 Oct 2026: "6 decisions" showed 3 and Today showed
   none): the count is the number shown, each item says who (with their full address), what they
   said, the history, the words that go out in her name word for word ("Send as is" never sends what
   was not shown), and links to its own screen. The run posts the whole morning to Boss OS before it
   sends (`/api/boss/morning`, `src/worker/boss/routes/morning.ts`); Today lists the same decisions
   and every link opens that item (`/?morning=<day>&item=<id>`). Anything an employee can fix is a done
   line, never a decision — a task that failed is ONE fix job per job family and a done line the next
   morning (`failedTaskLines`, `fixJobsToOpen`). **Told once** (owner, 26 Oct 2026,
   `src/shared/boss/mail/morningMemory.mjs`, pinned by `tests/morningMemory.test.ts`): Done for you
   shows an item once, never twice in one email, one short whole sentence each, at most three (the
   full What happened / What we did / Status stays on Today); a Decide item she has already seen is
   one thin line on later days ("Still yours to answer: name · N days · Open ›"), not counted as a
   fresh decision in the subject, shown on three mornings and then only on Today (`withinShowings`,
   13 Nov 2026; an open-loop row the same); a card whose approval she already answered is not carried
   (`answeredUnderneath`). **No card prints a model's own words** (`plainSummary`; the Worker writes one
   plain line). **Work Boss OS started itself never parks waiting on her** (13 Nov 2026): a duty's run
   or a repair is accepted where it lands or ends under a named stop (`runNeedsHerDecision`,
   queue/consumer.ts); only a guard that fired or a run that says the decision is hers raises a card. Pinned by
   `tests/morningFullContext.test.ts` ("Rule 0: everything awaiting her is in Decide").
2. **Decide first, one-tap buttons, plain words.** `layoutEmail` / `layoutProblem`
   (`src/shared/boss/mail/plain.mjs`). Never Gmail ids, commands, /api paths, PR numbers, UTC times,
   #tags, jargon, link dumps or "I could not read".
3. **Problem emails:** What happened → What we did → Status, sent after the fix is running; a stopped
   task is re-checked first; chores (vault, tokens, DNS, unreadable sources) are fix jobs, never her mail.
4. **Where it stands (combined boss fix, 23 Oct 2026):** One morning email from Simone; Mac emails pass
   the plain-email gate before sending. LP replies run daily through the delegation with one-tap send;
   the Tuesday reminder and the connector digest are retired. Deals grid built; its Schedule row
   (`deal-grid`) is a brokerage job, so it is paused while the brokerage is (business map); 90-day lookback;
   Rainmaker and do-not-suggest lists edited by reply. Every morning section goes through
   `writeMorningSection`; a one-tap button is a page (`/tap/<token>`), never an /api link.
   That page says what will happen and shows one button; it never posts itself, because mail scanners open
   links and run scripts (`lib/pressForm.ts`, 21 Dec 2026). A dropped item can be undone there, no sign-in.
5. **The gate makes a failing email plain before it ever holds it** (owner, 25 Oct 2026: every email
   clear, never silently held): `plainOrSimplified` in `postEmployeeMail` (`scripts/ops/notify.mjs`)
   reads `mailGate`, then runs `simplifyForOwner` (`src/shared/boss/mail/plain.mjs`), which moves every line carrying a code
   word, file name, flag, id, markdown or command into an attached "details" file, keeps labelled
   lines' labels, and rebuilds the HTML from the plain text. Only what still fails is held and handed
   to Danielle as a repair; `plainReply` guards the Worker's replies. No code words reach her: file
   names, flags, validators, build and commit words and markdown are in the gate's own checks.
   Every sender's real builder output is pinned by `tests/everySenderPlain.test.ts`.
6. **Never risk Gmail's clip** (owner, 24 Oct 2026: Gmail hides an email over ~102KB behind "View entire
   message"). The HTML must fit `EMAIL_HTML_BUDGET` (80KB, bytes): styles live on the wrapper, not on
   every paragraph; long lists stop on their screen (`MAX_DEAL_ROWS`, `MAX_FOUND_LINES`); past the budget
   `CUT_ORDER` cuts Monique's lines to three, then the deal rows to five. **Decisions are never cut.** Pinned by
   `tests/morningSizeAndMatches.test.ts` (a heavy-day fixture that fails over 80KB).
7. **The practice emails** (owner, 31 Oct 2026: "when i go on long streaks of not opening the boss os app
   and not doing coaching and not hitting my gates u should email me … I need tough love sometimes").
   From Imani, Director of Practice, to her only, through `scripts/ops/practice-nudges.mjs` on the
   errand-reminders tick; Boss OS decides and claims each one (`src/worker/boss/practice/lapse.ts`,
   `practice_nudges`, one per kind per day). **A missed morning gate gets an email of its own**
   (owner, 21 Dec 2026: "when i miss the morning gates and stuff i feel like that neds to be in the morning email in ablock
   like it is but also it warrants a separte email motivating me with tough love"; this replaces 13 Nov's one line). It goes
   from 10:00 Central on the first missed morning, then days 2, 4, 7 and every 3 days, counted from the last MORNING gate she
   closed: only closing it stops the email, not opening the app or a coach talk. The block in Simone's morning email shows
   the same count (GET /practice/lapse-line). Each states the count, her own target and what waits on her, quotes one of HER laws or contract commitments
   (`LAWS`, `COMMITMENTS` in `today/faculty.ts`), gives one A-player line from `practice/lines.ts`
   (never body, weight or food; never cruel; no hustle clichés) and ONE tiny action: the gate's link, or reply "gate done" with no login. The
   midday push carries the day's law while the Midday gate is open. Only THAT she engaged is stored
   (`practice_engagement`), never what she said: coaching stays LOCAL_ONLY. Pinned by
   `tests/boss/practiceLapse.test.ts`.

8. **Email only when she must act** (owner, 7 Nov 2026: "either consolidate the emails or make those
   notifications on some page inside boss os only"). One gate: every Simone/Kendra notice carries
   `needs_her` (`boss_task_notices`, migration 0353), set where it is written by `needsHer`
   (`src/shared/boss/mail/noticeGate.mjs`) from its kind and who asked — never its words. The drain
   (`scripts/ops/task-notices.mjs` `sendNotice`) never emails `needs_her = 0`; what else it emails is
   decided by `doorFor` (rule 12). An answer to work she asked for (research, a prep, a reply to her
   email) goes, however she asked. Open-loop reminders, notices about repairs and duties Boss
   OS started by itself, and the Mac disk line are rows on
   ☰ More → Updates (`/?tab=updates`); the morning email no longer counts them (13 Nov 2026). Pinned by `tests/noticeGate.test.ts`.
9. **One minimum on every email to her; layouts when they fit, never a gate** (owner, 7 Nov 2026,
   personal brain, Settled decisions). `ownerEmail` (`src/shared/boss/mail/ownerLayout.mjs`) is the one
   layout every sender to her uses (Mac senders pass `owner` to `employeeMail`; the Worker's reply uses
   it in `plainReply`): (1) the subject says what it is, with a REF code (`BOS-XXXXXX`, `refCode`) where
   a reply matters; (2) line 1 says why she is getting it and whether she must do anything ("Nothing to
   do." counts); (3) a reply reaches the job (Reply-To the employee, the job token in `X-Boss-Ref`, the
   REF found by `refsForCode` when the thread is lost, `boss_mail_refs.ref_code`, migration 0355).
   Layouts: approve (A: vN, REF, the thing inline, what changed), delivered (D: what she asked for),
   digest (B: the morning email), alarm (C: what broke, what was lost, what is being done, the one
   thing to do), note (the catch-all). An unknown layout is a Note, never refused. The layout rides in
   `X-Boss-Layout` onto `boss_sent_mail.layout`, and ☰ More → Updates shows ONE line counting the
   week's Notes (`notesLine`), so she sees when a new layout is due. Scooter is copied on none. Pinned
   by `tests/ownerEmailMinimum.test.ts`, which builds every sender's real output, fails on a sending
   file with no case and on zero senders, and proves itself on a broken subject, line 1 and reply path.
10. **The minimum is enforced at the send: repair, not block** (owner-approved plan, Wave 4, 13 Nov 2026).
   Every email to her passes `ownerDoor` (`src/shared/boss/mail/ownerDoor.mjs`) on what would be sent:
   the Mac in `postEmployeeMail` (`throughTheDoor`, `scripts/ops/notify.mjs`), the Worker in
   `throughOwnerDoor` (`src/worker/boss/mail/ownerDoor.ts`). A sender that states no layout is no
   longer skipped: it is filed as a Note and line 1 is written. Repaired mechanically: a missing line 1,
   plain-text part, subject, REF or Reply-To, "Nothing to do" above a Decide list, "needs you" on an
   email that needs nothing, ids, paths and UTC stamps (`simplifyForOwner`), a copy to someone else, and
   a second email about the same event in one run. What cannot be repaired is held for the team
   (`NAMED STOP [OWNER_MAIL_HELD]`, a fix job), never dropped and never a question to her; an email that
   truly needs her today (`trulyNeedsHer`: she must act, and it is not about the system's own work) is
   never held: it goes with the best repair and the team gets the fix job. No sender writes her address in this
   repo: `ownerTo` reads `BOSS_NOTIFY_TO` (the vault; the `reviewed-main` environment key on a cloud run). No file holds any of
   her private addresses: four settings, one reader (`src/shared/boss/settings/ownerAddresses.mjs`), a missing one is a NAMED STOP. The weekly count
   is `scripts/ops/owner-mail-count.mjs`. Pinned by `tests/ownerDoor.test.ts`, which fails on any file
   that holds a mail transport and does not send through the door.
11. **The whole report is emailed once a day** (owner, 24 Dec 2026: the brief "should come daily -----where is it?"). Camille's own
   email carries the whole Executive Intelligence Report: every section in the report's order with its reasoning, the dashboard,
   numbered source links and the edition stamp (`scripts/ops/daily-briefing-mail.mjs`, on the same job as Simone's email). It goes
   only to her, from 06:00 Central, once per day (a day marker and an idempotency key), so a report that improves later is not sent
   again. Over the byte budget the source list is cut first, then the longest sections end with a line that links to the screen; no
   section is dropped silently. A morning with no report sends one short line saying why, by 09:30 Central at the latest, and the
   report follows if it is written by the 12:30 Central check. A report that could not be read is never called "no briefing".
   Simone's email keeps its three headlines and link. Pinned by `tests/dailyBriefingMail.test.ts`.

12. **Simone first** (owner, 27 Dec 2026: "if simone is such a full agent she would fix this and step in and this wount
   never have reached me!!! it should only reach me if simone cant fixi t"; "i thought there was a gate if something
   could be fixsed without me?"). A stopped, could-not-do, not-run or unknown notice is **held**, not sent, and rung to
   Simone as a work turn (`src/worker/boss/agents/stuckWork.ts`; a failed card with no notice too). It reaches the owner
   only after Simone records with `cannot_clear` what she tried and what only the owner can do
   (`boss_task_notices.tried`, migration 0442; `src/worker/boss/agents/simoneCards.ts`): one email per stop, and a card
   that starts again and stops again is a new stop. `cannot_clear` needs a real attempt on that card first. Only a missing
   key, a missing private setting (Simone's tools have no network), a paused sign-in and an empty Drive folder go straight
   to the owner. The judgement "can only the owner do this"
   is Simone's, read in context, never a label or a word list; while she cannot run, the notice stays held and the watch
   over her raises it. Pinned by `tests/boss/simoneFirst.test.ts` and `tests/noticeGate.test.ts`.
   **The stuck-work turn has its own walls** (27 Dec 2026): it is its own source (`simone_stuck`), holds the helper and a
   signed-out browser and no mail, calendar, drive or sending tool (`src/shared/boss/simoneStuck.mjs`; a tool not listed
   there is refused, and its own lane’s web search is off). A follow-up Simone booked holds the same hands and walls. The
   browser starts from the owner's own sites (`src/shared/boss/maps/sites.json`, and a page on one of them named in the
   turn) and links on pages it opened, and opens none of the accounts Simone is signed into,
   and its job lines carry ids and codes, never a subject somebody else wrote. **Three tries, 3 hours apart**, then she
   hears: a turn that never ran is not a try. Something only the owner can act on goes to her at once. **Every stopped job
   has a named end** (`simone_matters`: cleared, told_owner or cannot_clear); none drops off the list unnamed.
   Stopped repository work is held the same way (`routes/repoChanges.ts`; the Mac script sends no stop of its own). A
   person's ask the system refuses to run (shutdown, `FREE_ONLY`, the free job list) is answered in plain words when it is
   made (`tasks/admit.ts`). Every file that sends mail declares whether it is gated, reaches the owner at once and why,
   or is not a stop; a new send line turns `tests/ownerNoticeGate.test.ts` red.

**A job that produced nothing has its own email** (her words 24 Dec 2026: "at least send me an email with recs to fix"). The daily jobs check writes one the same day for a producing job at zero with nothing saying why, and for a pause nobody chose: the problem in the subject, then what broke, what was lost, what is being done and one recommendation. Again after two working days if it is still so. Like every stop it is held for Simone first (rule 12) (`src/worker/boss/agents/supervision.ts` `tellHer`; pinned by `tests/boss/supervision.test.ts`).

**Your week ahead, from Simone** (27 Dec 2026). Monday's morning email, and no other day, carries one section, never a
second email and never a model: what only the owner can do, what is due in the next seven days (today included), the
meetings ahead, and what closed or appeared on the list in the last seven days, by Central calendar days. Every dated job
keeps its "Open it" link and none is cut for room (the Monday list it replaces had both). Parked, growth,
proving, check and paused-business rows and anything already said higher up are left out. A source that could not be read
is said in one line; everything read and nothing to say leaves the section out; a section that breaks says so and the
email still goes, and that run ends failed with `NAMED STOP [WEEK_AHEAD_NOT_BUILT]` (a Monday run that sent it logs
`week ahead: N lines`, a count only) (`src/shared/boss/mail/lookAhead.mjs`; pinned by `tests/lookAhead.test.ts`). The
day's sent marker keeps what that email lacked, so every later tick that day ends failed by the same name, never ok, until
a run sends a whole one.

**Simone's weekly powers check** (27 Dec 2026). Once a week, on the Updates page, never an
email: when each power of each full agent was last really used, read only from the log of tool calls and job records.
A power with no log says "no record kept", never "used"; an agent that is off reads "off"; a log that could not be read
is unknown and is tried again the same week (`src/shared/boss/agents/agentUse.mjs`; pinned by `tests/agentUse.test.ts`
and `tests/boss/agentUse.test.ts`).

## Her personal life: the life review, the rest guard, the hours re-measure

Overhaul plan week 4 (4 Dec 2026; her words: "personal life is whatever u think an ai system can help track and
cover"). Pinned by `tests/lifeReview.test.ts`:
1. **Imani's Sunday life review** (`scripts/ops/life-review.mjs`, `duty_life_review`, Sundays 05:30 Central): her
   calendars (next 14 days) and personal mail headers (last 8 days, never a body) → the `life_review` section of
   Sunday's email: Money, People, Life admin, plus the US federal tax dates in the next 30 days.
2. **Private text reaches a free model only masked, and some never** (rule private-data-routes; her answers 16 Dec
   2026: "No, keep them off" and "Yes, previews are fine"; her words 25 Dec 2026: "mask names and move on").
   Her calendar's event details and her chat go only through `readAnyModel` with `private: true`, which skips every
   free lane in any kind, fail closed. A full-mail read (Toni's threads, LP replies and follow-ups, the brokerage deal
   reads, the Ahrefs digest, private Open Loops rows via `PRIVATE_TEXT_READ`, the Worker's first read and outreach
   reply read) uses `private: "mask-names"`: paid lanes first, then a free lane sees the text with names masked by
   `mail/maskNames.mjs`, and a masking failure sends nothing. The masker can miss an all-lowercase or ordinary-word
   name. A sender, subject and short preview may still go to a free lane to sort mail (the inbox clean-out's
   240-character snippet, Invitations 5). Fixtures are invented; nothing of hers is written to the repo.
3. **The rest guard** (`scripts/ops/rest-guard.mjs`, hourly 12:50-23:50 Central): at 12+ distinct hours of her
   typing in a day, Imani (her `duty_rest_guard`, 0410) sends ONE note that day and the notices drain keeps every notice that asks her for
   something (`asksHer`) until the next day; answers to work she asked for still go. Nothing is blocked.
4. **The Monday hours re-measure** (`scripts/ops/hours-measure.mjs`, `duty_hours_measure`, Mondays 05:20): her typed
   messages last week, corrections and where they went (read by the private reader), against the 20-30 Nov
   baseline, in Monday's `hours` section.

## Search Readiness: the checklist enforces itself on the grid repos

Owner, 25 Oct 2026. Her pinned Search Readiness Checklist is data, run every week on every grid repo
site. Pinned by `tests/searchReadiness.test.ts`, which reads this section:
1. **One definition.** `src/shared/boss/searchReadiness/checklist.json` holds every item (the page's
   70, 71 less a6, plus j9, hyperlocal coverage) as an automatic check or a manual item with its reason.
   `npm run sites:page -- --out <path>` renders the pinned page from it; edit the JSON, never the page.
   The page also carries "Where every site stands", one row per site counted from the newest
   `results-<day>.json` (`--results <file>` to pick one). Four lessons of 26 Oct 2026 are automatic
   items, each pinned by a check test: b10 every title names its own site, never a sibling's; e9
   Clarity loads only where a visitor fills a form or buys; h6 a cached build is keyed on every
   tracked file except the workflows; j10 junk lead domains are blocked through the site setting
   `BLOCKED_LEAD_DOMAINS`, never written into public code. j10 knows a lead endpoint by what it does,
   not by its file name (23 Dec 2026): a public server file that reads a submitted form or JSON body
   and takes an email from it. Mailto helpers, quotations, admin routes, signed webhooks and comments
   are not endpoints; a server file that was not read leaves the item unchecked, never passed. In b10 a
   subdomain goes by its whole host or its declared name, never its first word alone.
2. **The grid repos** are `src/shared/boss/searchReadiness/sites.json`: category (side business,
   client, own business), kind, and a coverage entry for every site. Hyperlocal sites list the towns
   inside their radius, the neighborhoods, the local anchors and the service × town pages; the
   generator's guide sites read their own city list. heygetonmylevel.com is IN since 1 Nov 2026
   (reverses the 25 Oct exclusion; its pages lead to Time-2-Read's free week); nothing West Peek,
   nothing of Shirley Brown's senior housing work.
3. **Weekly, Monday 05:40** (`com.seq.boss-sites-audit`, `npm run sites:audit -- --morning`; by hand
   `npm run sites:audit`). Spends nothing: plain GETs, Search Console read-only, free PageSpeed (signed in as the
   Search Console service account; a refused login or used-up quota is not checked, never a pass), `gh` reads.
   Results go into the Monday morning email as "The grid repos" section, told once.
4. **Every failure is a fix brief** in `~/.boss-os/search-readiness/fix-queue.json`
   (`npm run sites:fix-queue`), which Danielle's repair run reads (prompt section 1b) and fixes like an
   Ahrefs finding. Client sites on the grid are fixed too, except a report-only client repo
   (repoPolicy `NO_AUTO_FIX`), whose briefs are recorded as `client_repo`. The Spry Labs download page is PROTECTED: fixed
   only on its own, single-page, Gumroad buy link checked before and after, never cosmetic or bulk. Its
   pinned hash lives in the site's repo (`pin_file`), so a deliberate change moves the pin in the same
   change and that repo's test fails on any other; an unread pin is reported, never passed (23 Dec 2026).
5. **The run measures with main's definition, never a stale checkout's** (26 Oct 2026). The audit
   runs from her own checkout, which nothing updates: it sat at #147 while main held the corrected
   `aplayermode.com` → `sprylabs-hpc-site` mapping, so the run measured the apex against the Expo app
   repo and wrote five fix briefs for files that were there all along. The runner reads
   `checklist.json` and `sites.json` from `origin/<default>` every run (`definitionChoice`, pinned by
   `tests/searchReadiness.test.ts`), says so when the checkout has drifted, and writes the definition
   it used onto the results and the fix queue. A stale definition does not fail; it invents work.
   `npm run sites:audit` also fast-forwards that checkout first (`scripts/ops/self-update-checkout.sh`),
   because the code is loaded before any definition can be read: default branch only, clean tree only,
   strict fast-forward only, every refusal exits 0 so the audit still runs. Never a reset, rebase,
   stash, commit or branch switch in her checkout.
6. **Authority and entity, phase K (31 Oct 2026, the authority audit).** k1 an `entity.json` holds the
   site (or the `entity_file` sites.json names), k2 no `sameAs` on the site's own hosts, k3 at least one
   external profile resolves (a login-walled platform alone is unverifiable, never a pass), k4 the
   `entity_parent` in sites.json holds (`spry-labs`: parentOrganization reaches
   billionairehighperformancecoach.com/spry-labs, directly or through a grid parent; `client` and `own`:
   never Spry Labs, so the friends' businesses and Porch & Party never carry it; the three authority-network
   publications are `own` too, because the owner withdrew their parent-company claim on 11 Oct 2026 and
   `authority-backlink-network` fails its own build if it reappears, so a side business may hold `own` when
   `entity_parent_why` on its row says why), k6 the weekly
   entity-backlink-watch is green and under eight days old. a1-a6 were taken, hence K. **k5 (a named
   reviewer on medical, legal or financial pages) was removed on 6 Nov 2026** ("I'm never getting a real
   reviewer so take that off and do not check for that"), and so was **a6 (lastmod from content, not the
   build date)** ("just refresh it often and keep moving but not a failure"): neither is checked, and
   nothing blocks a reviewer-less page or a frequent date refresh. Pinned by `tests/searchReadiness.test.ts`.
7. **The search growth loop on every selling site (owner, 1 Nov 2026; spec in the spry brain's
   Settled decisions).** A site with a `search_loop` entry in sites.json (its wave: 1 Industry Guides,
   ApprovalPrep, Dream Wedding, the Spry HPC sites, KeepMyProof (6 Nov 2026), Peace Be Still (18 Nov 2026); 2 Time-2-Read, heygetonmylevel; 3 Porch & Party and
   the client sites) is held to the loop's stages, each automatic and reaching only those sites
   (`flag:search_loop`): f2 new pages publish straight away under a quality gate (rewritten from
   "frozen until the query has a number"), f7 low-competition searches found weekly at $0, f8 new pages
   under a per-site cap that grows only with Google impressions, a same-intent search strengthening the
   existing page instead (engine v1.3.0, 3 Nov 2026), f9 every page ends in the site's one
   action, f10 the 2/4/8-week checks strengthen, undo or merge, f11 AI-referral visits and AI-bot reads
   measured, f12 the site runs the shared `seq23/search-loop` engine (a `search-loop.config.json` naming
   the site and its `one_action`, and a workflow that `uses:` the engine). The running stages read the
   site's newest `search-loop-week` artifact (`src/shared/boss/searchLoop/week.mjs`, fetched by
   `scripts/ops/lib/search-loop-week.mjs`); a site with none fails each by name, an unread one is not
   checked. A config set to mode "off" that records why (`mode_reason`, `_mode_why` or `mode_note`) is
   off on purpose: f2 says so with that reason and does not fail; off with no recorded reason fails
   (23 Dec 2026). A known limit is shown with the day it is measured again. The Wednesday Spry Labs
   email carries one "Search loop" line per Spry Labs site of hers.
   **Repo categories decide where a site shows** (`siteSection`; the one list is the Repos map,
   `src/shared/boss/maps/repos.json`, grouped by `categoriesFromMap` (`scripts/ops/lib/repo-categories.mjs`);
   owner, 1 Nov 2026): her sites in "Where every site stands" and her email; Friends & clients in a
   separate "Friends' sites" section, in her email only when one needs her (a named stop). A report-only
   client repo's briefs are `client_repo`, never worked. Client data never feeds her own networks.
8. **Outcomes, not only presence (owner, 2 Nov 2026).** virtualagency-os.com lost ~99% of its Google
   impressions on 25-26 Aug 2026 while the audit scored it 53 checks, 0 failing. Every Monday the audit
   also (a) compares each site's last 28 days of Search Console impressions and clicks with the 28
   before (`search-outcomes.mjs`): red on a fall of more than half (prior window at least 50
   impressions / 10 clicks) or, for a site of 200+ sitemap pages, under one impression per ten pages;
   an unreadable source is "not read: <reason>", never 0; (b) samples five live content pages a week
   per site against b3, b4, b5, c4, c6, d1-d4 and a template-filler test (`page-quality-sample.mjs`),
   notes only, one red line when most of the sample fails. d2 (steps, tables, lists; 23 Dec 2026)
   fails only on a passage of running prose whose first sentence the reader quotes: code finds the
   quote outside every list and table. A quote found only inside one (or on the one line leading into
   one), or not found at all, is "not checked": code never turns the reader's fail into a pass, since a
   FAQ answer, card or layout table can hold prose; (c) queues pages 90+ days old with zero
   impressions in 90 days as fold-into-hub briefs (`consolidation-queue.mjs`, f4), never a deletion.
   Red lines head "The grid repos" section and the checklist page; their briefs are `disposition:
   "weekly"`, worked once in the repair run's first round (`--plan` ONCE lines), never counted as
   workable. Pinned by `tests/searchOutcomes.test.ts` (the real WPP-llm August rows must go red).
   **Slipping (owner, 3 Nov 2026):** impressions 25%+ below the 28 days before on two weekly audits in
   a row (same 50-impression floor; last week from the dated `results-<day>.json` 5-10 days back, or
   recomputed from the same daily rows) is GOLD, never red; 50% stays red. Either one carries a
   read-only diagnosis (`drop-diagnosis.mjs`, read by the runner's `readDiagnosis`): losing pages and
   searches, pages Google stopped showing, URL Inspection on the top five losers, sitemap count against
   last week, commits in the site's repo, the quality sample and fold queue; ≤6 lines, most likely
   first, CONFIRMED or SUSPECTED, unread sources "not read". In latest.json (`gold_lines`, each site's
   `diagnosis`), the site's row on the checklist page and its Monday line. Owner, 9 Nov 2026: on Horse
   (`client_approval`, disposition `client_draft`) fixes land like any site's; only a NEW post or page
   waits for the Horse owners' approval queue (`clientApprovalHold` in orphanPr.mjs). Hicks (`owner_approval` in sites.json) changes
   only with her yes, except repairs to already-published Resources posts (/resources/, /insights/,
   /questions/: `owner_approval_direct_repairs`, `heldForOwner` in ownerApproval.mjs, pinned by
   `tests/hicksResourceRepairs.test.ts`), which are fixed and landed directly (owner, 3 Nov 2026).
   Every other brief there is `owner_approval`, never worked, and a red or gold drop
   raises ONE approval a week (`approvalCard`, POST /api/boss/approvals, shown in Decide) with the
   diagnosis and the proposed plan; an approved plan in the last 14 days releases the next run's
   briefs. A friend's or client's numbers stay in its own row and never reach her own lines.
9. **Leads, not only visits (owner, 3 Nov 2026).** WPP-llm had Google clicks for months and zero
   inquiries, unseen. Each of HER OWN sites (category side_business / own_business) names in sites.json
   a `lead_source` where its one action is already counted (D1 count, Airtable lead table, Stripe or
   Gumroad sales through the Scorecard's readers, Time-2-Read signups, or Cloudflare Web Analytics views
   of the action's path), or `none` with what would track it (`site-leads.mjs`, read by
   `scripts/ops/lib/site-leads-read.mjs`, counts only). Every Monday: "leads: N (was M)" for the last
   28 days against the 28 before, "not tracked yet — …" or "not read: <reason>", never 0; red when
   Google sent 10+ clicks and the action counted zero ("people come, nobody acts"; fewer clicks with
   zero leads is plain, "too few visits to judge"). In latest.json, the
   site's row on the checklist page and the Monday email. **Client sites are never read or reported.**
   Pinned by `tests/siteLeads.test.ts`.
10. **The weekly split (owner, 6 Nov 2026).** The Monday line and `latest.json` (`failure_split`) split
   the failures four ways, counted from this run only (`failureSplit`, `splitLine` in audit.mjs): on
   **new sites** (first audited within 14 days, or new to sites.json), **slipped back** (passed on the
   site's last run that judged it), from **new checklist items** (`added` within 14 days; every item
   carries `added`), and **still open**. No older run's "all clear" is ever repeated. The fix queue
   holds only items checklist.json still holds; a queue written before a removal is filtered again on
   every read (`currentBriefs`). A site whose home page redirects to another site is audited on its
   own host (`auditHost`), and its social card (b6) is read from a page of that host, never the
   other site's home page (`socialCardPage`, 7 Nov 2026).
   **Only a problem on a site counts as one (23 Dec 2026, `verdicts.mjs`).** Separate from it: our own
   data **late** (it ran before and is now overdue; never ran, failed, never uploaded and unreadable
   are problems), **not checked**, and **paused**, which needs a dated ruling: the business map says
   paused or off, or the site's sites.json row carries `search_off` with the date and her words (that
   holds the site whatever the map says). `new_pages_paused` pauses the two checks that measure new
   pages only when nothing new is expected: the engine is off, or its page cap held every new page back.
   A stopped, unknown or unreported engine still fails. A new page that goes out after the pause (read
   from the engine's page list in the site's repo) fails f2; an unreadable list is "not checked". A
   paused check pauses collecting and publishing; a page that is broken or down still fails.
11. **What it covers (owner, 7 Nov 2026, personal brain "Names and groups"; 10 Nov 2026).** Friends'
   sites + all of the Divine 9 (her paid businesses, owner 28 Nov 2026: 5 apps, Time-2-Read with heygetonmylevel free, Industry Guides, the YouTube channels as one, We Keep You Spry; key `divine_9`) + the support systems; there is no selling group (Porch & Party is a
   friends & clients site, 10 Nov 2026). This set IS "the grid": `src/shared/boss/grid.mjs` derives
   from sites.json (plus Whisper Almanac's channel in `_groups.gaps`), held by
   `validate:grid-is-one-list`. Every sites.json row names its `group` (divine_9, friends,
   support) and its `business` from `_groups`; reports name the business first, so an Industry Guides
   vertical (dentistryguides.com) never reads as a business of its own. heygetonmylevel is in. A row
   with `sunsetting` is audited and labelled "sunsetting", and its briefs are recorded, never worked
   (no row carries it today: spryexecutiveos.com, the first, was dropped from Search Readiness entirely
   on 7 Nov 2026 and sits under `dropped` in sites.json). Whisper Almanac is a named gap until its
   site exists. Pinned by `tests/searchReadinessGroups.test.ts`.
12. **Timing and named exceptions (23 Dec 2026).** h5 judges how long a site's pull-request checks
   run: the five newest pushes whose checks finished, each timed by its slowest run. The wait for a
   free machine is reported beside it, never counted, and an unread run is unknown. j9 never calls a
   page missing when the page or a sitemap did not answer.
   Two exceptions live in sites.json, each held to exact addresses: `accepted_links` (g3: links the
   owner keeps on one page, to one domain, up to a count; every repair brief of the site carries them,
   so no repair removes them; nofollow on them is allowed) and `coverage.folded` (j9: an address folded into another page by a redirect
   passes only while the redirect lands, live and listed, on the page named). Pinned by
   `tests/searchReadinessPrTiming.test.ts` and `tests/searchReadinessExceptions.test.ts`.

**Links between our own sites (owner, 23 Dec 2026, replaces the 11 Oct followed-links ruling for g1).**
A link from one grid site to another grid domain may carry nofollow, and no repair ever strips it,
removes the link or makes it followed. g1 fails such a link only when it says sponsored or ugc.
Pinned by `tests/searchReadinessOwnLinks.test.ts`.

## Search watch: a site that loses its Google views

Owner, 22 Dec 2026: "all the sites where the views went down u need to diagnose and fix and figure out how to
auotmatically find out and fix"; "yes build alarm". The weekly check compared clicks only and missed falls in views.

- **One job**, `search-watch` (`scripts/ops/search-watch.mjs`, `job-search-watch.yml`, 05:15 Central), reads every
  Search Console property by day. One reader, `src/shared/boss/searchWatch/gsc.mjs`, shared with the weekly
  search check. A property it could not read is "not read", never zero and never "fine". Each run compares
  Google's list with the site registry, names every site it could not read or Google does not list, and stops by
  name (`GSC_PARTLY_READ`) when more than a quarter are unread.
- **The fall rule** is code (`searchWatch/rules.mjs`); a model decides none of it. Only a sharp fall (RED) is told the
  same day and pauses publishing. A smaller one is told only if the site is still down a week later. Week-on-week and
  slow falls, and pages leaving Google, are recorded only. One message a fall, one when it ends. The thresholds were
  chosen on the same 17 weeks they were replayed on: **review them on 20 Feb 2027**.
- **Rising very fast** is a quiet warning, never a pause: a week of 100 views a day or more, at least four times the
  week four weeks before, on a site whose largest sitemap lists 150 pages or more. At most once in four weeks.
- **It changes three things, on her own sites only, and no page.** (a) It sets a falling site's own
  `search-loop.config.json` (or the file `pageMakers.json` names for that site) to `off`, with fixed words (no view numbers: that file is public), the date and the way back
  written beside it. The setting stops the search-loop page engine; the fallen site's other page jobs that serve
  no other site are held through On and off and let go on release or undo (24 Dec 2026). A job shared with
  sites that did not fall is left running, and the line never says "New pages are paused" while one still runs.
  Views back gives `slow`, 14 days later the old mode. A mode set
  by hand is never changed. (b) A technical fault on her own site with a repo opens one repair card in the repo repair
  lane, inside that lane's limits. (c) A missing or stale sitemap is resubmitted. Removing, merging or hiding pages is
  hers to decide.
- **Who is told.** View numbers go only in her private email. Nothing is ever changed on a client's or friend's site:
  she gets one line about it in that email when it falls and one when it recovers, and it is never named in this repo.
  The first run's lines (every fall already standing) are short: site, how far down, the day the fall was seen, the
  cause or "Cause not known yet" with what is seen today, what was done; the manual actions screen is named once.
  **A cause is named only when dated before the fall** (a page Google had already failed to fetch, one search, pages
  published before). A fault or index count found today is said as seen today, never as why. **A page answering 410
  was removed on purpose**: not a fault, and a sitemap gone with a home page that answers 410 is not one either. The
  one exception: when the home page and three or more other pages all answer 410, it is named as a possible fault, in
  the line and in the repair card. `wekeepyouspry.com` and `virtualagency-os.com` are reported and never acted on.
- **A line never says steady views were lost when they were not** (`searchWatch/shape.mjs`). A fall opened within three
  days of the first day replayed "was already falling when our records start", with no starting number. A site Google
  had shown for under six weeks is a "new site"; fewer than 21 days with views says how few; a "before" figure that was
  a short rise (three times the usual day or more, for under three weeks) says what was usual. Those lines give the day
  the fall really began, not the day it was seen. The fall rule itself does not change.
- **One step back**: `POST /api/search-watch/publishing` `{ "domain", "action": "undo", "date" }`, or the two edits
  written in that site's config.
- **One alarm a fall, with a named owner** (owner, 23 Dec 2026: Porch & Party stayed down on 123 views against 203 and
  nobody owned it). A fall she has been told of (red the same day; a half fall once still down a week) on one of her own
  sites opens ONE Systems alarm, `output:search-fall:<site>:<day the fall opened>`, through
  `POST /api/search-watch/falls` (`searchWatch/alarm.mjs`, `routes/searchWatch.ts`). The watch's memory (`alarms`)
  holds the fall's day once the post went through, so a standing fall, a restart or a retry never makes a second one, and
  a post that failed (the route not yet deployed included) is tried again on the next run. **Owner:** Danielle (`emp_repo`)
  when the cause check found a technical fault on a site the watch may act on; otherwise Noelle (`emp_growth`), and
  Simone (`emp_chief`) holds it, with the note in its text, while Noelle is off on the business map. The Worker decides
  the owner from the registry; a flag sent by the caller cannot name it. No repair task is made for it (the site-fall
  repair card is the work). **It closes** when the fall ends (views back: the watch posts a clear), or when someone
  closes it with the cause written; a closed alarm is never reopened, and a failed read or an outage never closes one.
  A client's or friend's fall is told in her email and never raised. A Search Console read that failed is not a fall.
- **A site's visits not counted by ruling.** KeepMyProof carries no analytics source in `sites.json` (her ruling of
  6 Nov 2026: no analytics there), so the leads line says "not tracked yet" and never reads a Cloudflare beacon.
- **A slow fall feeds the same one alarm** (24 Dec 2026). One under the watch's floors is seen by the Monday audit: views a
  quarter or more down two audits running, gold or red. The audit posts it to the same route with `source: "slip"`
  (`searchReadiness/slip-alarm.mjs`; memory in `slip-alarms.json`; sent again with `sites:audit -- --slips`). **A site has
  one alarm**: a slip joins the one already open; one closed in the last 31 days keeps it quiet, because the audit's
  four weeks still hold that fall; a sharp fall seen later takes the slip's row over. Noelle's, or Simone's while Noelle
  is off. It closes when four-week views are back within a quarter of what they were before the slip, never because both
  windows are now low. A site not read is neither raised nor closed, and a client's or friend's is never raised. In
  `sites.json` Porch & Party is a client, so its fall is an email line only.
- **A page changed outside the search engine is judged by its own numbers** (owner, 24 Dec 2026: "yes fix everything and
  finish everythign"). The same daily job reads the title, main heading and words of every page listed in the sitemaps of
  her own sites (never a client's or friend's) and keeps a fingerprint of each (`searchWatch/edits.mjs`; memory in
  `edits.json`), so a change is seen at the next daily read. Fourteen days after the last change, once Google has those
  days, her email gets one line: the views for the fourteen days before the change and the fourteen after it. Any such
  comparison is followed by one line saying the season and Google's own updates move views too, so it does not prove the
  change caused it. Under 50 on
  both sides is "too few views to judge". Numbers it could not read say so and are asked for again for seven days; they
  are never zero. A page removed since, or sent elsewhere, is not judged. The search engine's own pages keep their
  two-week check. More than three pages of one site with the same kind of result make one line. A page changing on four
  or more days is said to be waiting. The job's public log carries counts, never these views. No AI call, nothing paid,
  nothing on any site is changed.

- **A main page Google does not list is found the same week** (28 Dec 2026, asked: "did we happen to find that our main
  pages are not being listed ?"). Inside the same daily run, once a week a site, Google is asked about each selling
  site's main pages: the home page and up to 14 pages the live home page links to (`searchWatch/mainPages.mjs`, read by
  `scripts/ops/lib/main-pages.mjs`; memory in `pages.json`). Selling sites are the `divine_9` and search-engine rows of
  `sites.json`, minus dropped ones. Files, sign-in, buying steps, legal pages, noindex pages and pages that are gone or
  moved off the site are not main pages. **Listed only on Google's PASS.** A page that could not be read or asked about
  is "not checked": never listed, never missing, and a finding never closes over one. A page is reported once it has
  been live 21 days (its own publish date or the sitemap's, or Google's last crawl; with none, the day it was first
  seen, which is kept). **One open finding a site** (Systems alarm `output:search-pages:`): each week's run rewrites it
  with the pages missing and the pages back, it closes itself when no reported page is still unlisted, and one closed by
  hand stays closed for those pages. While a newer page (under 21 days) is not listed, neither the close nor the morning
  line says every page is listed. Danielle's repair card is opened once a page, on her own sites and Porch & Party (a client row in
  `sites.json`, one of her businesses on the map); Noelle chases once she is on, Simone while she is off. A site the
  watch never acts on is reported with no card. A friend's site is only named in the morning line. **The morning email
  says one line, only when a site gets worse or recovers.** Many sites losing listed pages on one day, or none listed
  anywhere, is Google or the data: nothing is opened or closed (for up to a week). Nothing is ever removed, hidden,
  rewritten or marked noindex. No new schedule, no email of its own, no AI call. A run with sites due in which Google answered about no page, while
  no site has been checked this week, stops by name (`PAGES_NOT_READ`). A site nothing could be checked on while others
  could is not a failed run: the morning line says it once a week and it is tried again daily.

Pinned by `tests/searchWatchRules.test.ts`, `searchWatchRun`, `searchWatchCause`, `searchWatchHold`,
`searchWatchEffects`, `searchWatchAlarm`, `searchSlipAlarm`, `searchWatchEdits`, `searchWatchMainPages`,
`tests/boss/searchWatchFalls.test.ts`, `tests/boss/searchWatchPages.test.ts`.

## Brains: one document per business, read first

Owner, 31 Oct 2026 ("time to work"). One definition, `src/shared/boss/brains/brain.mjs`; stored in D1
(`brains`, `brain_revisions`, migration 0323); pinned by `tests/brains.test.ts` (which reads this
section), `tests/boss/brains.test.ts` and `npm run validate:brains`:
1. **Twenty-four brains.** Thirteen businesses, in scoreboard order (`brokerage` — Spry Ventures (spry.vc), the
   brokerage (status, lead and priority: the business map, below) — `west-peek-ventures` — the fund ONLY — `west-peek` — the community: Rooms,
   TLC, westpeek.live, the join site — `porch-and-party`, `time-2-read` — a Spry Labs company — `spry` —
   Spry Labs, the umbrella for every side business, holding the Industry Guides and what every app shares —
   `a-player-mode`, `dream-wedding`, `keepmyproof`, `approvalprep`, `peace-be-still` — one brain per Spry Labs app
   (4 Dec 2026, migration 0393): its voice, own rulings and defense record line, split word for word out of `spry`;
   app work reads its brain AND `spry` — `wkys` — We Keep You Spry (WKYS), her private AI enablement business (27 Nov 2026, migration 0382), holding the commercial plan, backlog and security notes kept out of the public seq23/WKYS repo — `friends`), `personal`
   (Boss OS itself, Spirit, gates, coaching, her schedule), `risk` ("don't get sued", 1 Nov 2026,
   migration 0329: numbered rules R-AREA-NN for every site and project she touches, each naming where it
   is enforced or "judgment"; a plain document with no confidential data, so any model may read it; Toni
   reads it first; Constance, General Counsel, keeps it each month with `scripts/ops/legal-watch.mjs`, migration 0406), `team` (who's who across her AI teams, a plain document) and `operating-map` (16 Dec 2026, migration 0419: how her whole system runs, a plain document she pastes on the Brains page; Simone reads its opening with her summaries), and three dated archives, `spry-archive`, `wkys-archive` and `personal-archive` (18 Dec 2026, migration 0423: plain documents holding sections moved word for word out of a brain that had grown past what an agent reads first, each under a heading with the date it moved; Settled decisions never move there, and no agent reads one by default), and four topic brains, `spry-growth`, `spry-products`, `wkys-growth` and `boss-system` (18 Dec 2026, migration 0425, seeded bare): real brains with the eight sections that hold what moved out of an oversized parent (`TOPIC_BRAINS`: `spry` → `spry-growth`, `spry-products`; `wkys` → `wkys-growth`; `personal` → `boss-system`). A topic brain is NOT a business (no scoreboard row, no gap count) and not an archive: it is counted for size and age on its own, it binds exactly like its parent, and every reader that loads the parent loads its topic brains too (`withTopicBrains`, `mergeTopicMd`, `readWithTopics`); a topic brain that cannot be read fails the read closed, never a quiet half-read. Restructured by the owner on 1 Nov 2026 (migration 0326): the fund and the community
   are separate brains that link to each other and never repeat each other's facts; `industry-guides` is
   RETIRED into `spry` (`RETIRED_BRAINS`): its row and revisions stay as history, GET/PUT on the slug
   resolve to `spry`, and nothing lists, scores or reads it.
   Every brain but `risk`, `team`, `operating-map` and the three archives has the eight sections in order: Company, Numbers, Priorities, People, Voice,
   Settled decisions, Open questions, Who does what. ONE `## Settled decisions` section, newest first; rulings a later ruling replaced in full move to
   `## History (superseded)` with the newer one named. **Size and shape** (`brainShape`, 4 Dec 2026): target 8,000
   words, named on the Monday brains line past 10,000 (`shapeBit`); a PUT that adds a second Settled decisions
   heading is refused. Gaps are written `[MISSING]`; Settled decisions
   lines read `- YYYY-MM-DD — decision — why`; Numbers is `| Metric | Definition | Source | Value | Last updated |`.
   An optional ninth section, **Growth** (21 Nov 2026), holds Noelle's playbooks (the 10 fields, 4 Dec 2026) in
   the brain the business map names for each business (`playbook` in `business-map.json`): one `### ` entry per
   business, read by code (`src/shared/boss/growth/roster.mjs`); a channel or format not listed there is not
   approved. `npm run growth:check` holds the playbooks to the map and the Social Map (on test copies in CI,
   on the real brains after each hourly brains pull).
2. **The repo is public: seeds are skeletons only.** No real brain content in any git file, fixture,
   commit or PR. `validate:brains` fails the build if a seed is anything but `seedFor(slug, title)`.
3. **Private spans** (LP names, fund terms, deal terms, investor names) are wrapped
   `<!-- confidential -->…<!-- /confidential -->`. They reach her Claude seat (`bk_claude_code`) only.
   Cut, fail closed, at all three exits: `routeCompletion` (every cloud route, before a request exists),
   `dispatchRunForTask` (the row a non-Claude seat claims) and `/backends/claim` (a run handed down to
   another seat). An unclosed mark cuts everything after it.
4. **Every employee reads first** (`buildPromptParts`): the brain(s) of the business(es) they serve, each with its topic brains
   (`EMPLOYEE_BRAINS`; Camille P&P, Monique the brokerage, the fund, the community (her TLC/Rooms-related
   work), time-2-read and Spry Labs — she runs their outreach; Simone, Danielle and Zora read every business summarised, Simone also `personal` and `operating-map`) and a short who's-who from `team`.
5. **Edits** on the Brains screen (one section at a time, history kept) or by email to Simone
   ("P&P brain: add settled decision …", "time-2-read priorities: 1 … 2 …", "spry brain: set Sales to
   3"); every change is a revision, an email one noted "by email".
6. **The scoreboard never invents a number**: "not tracked yet" when a Value is `[MISSING]`;
   `personal`, `risk`, `team` and `operating-map` are not on it. On the 1st, Simone's morning email carries one grid; on Mondays
   one plain line from the weekly check (rule 8, never red).
7. **Her local copy** is `npm run brains:pull` → `~/Brains/<slug>.md`, a topic brain as its own file, with a line near the top of the parent naming its topic brains and of the topic brain naming its parent (private spans kept; passcode
   injected as `BOSS_PASSCODE` by the caller), hourly at :23 (07:00-10:59 aside: the Mac is off until 10:00 and its boot pulls) from launchd `com.seq.boss-brains-pull`,
   installed by `scripts/ops/install-agent-launchd.sh`.
8. **The weekly cohesion check** (plan step 10): launchd `com.seq.boss-cohesion`, Sunday 18:45 Central
   (counts for the week that starts Monday, so Monday's 06:40 email carries it; rebalanced week, 1 Nov 2026), runs `npm run brains:cohesion` (`scripts/ops/cohesion-check.mjs`). It
   moves memory strays (any `*.md` but `MEMORY.md` under `~/.claude/projects/*/memory/`) into
   `~/.claude/memory-archive/<date>/`, never deletes; flags a home `MEMORY.md` grown past an index,
   active repos under `~/GitHub` without a `## Company brain` section (client repos never named,
   `isClientRepo`), skills whose full text the free reader finds contradicts `~/.claude/CLAUDE.md`; restarts a `~/Brains` copy older than 2 hours. It posts to
   `POST /api/boss/brains/cohesion/mac`; `GET /cohesion` folds it with the stale brains into ONE line
   (`cohesionCheckLine`): "Cohesion: all clear", or what it fixed and what it could not. **Rule 0:** no
   Mac record this week reads "the Mac's weekly check did not run this week", never "all clear".
   Pinned by `tests/cohesionCheck.test.ts`.
9. **Time-2-Read's money numbers, weekly** (owner, 1 Nov 2026): GitHub Actions `job-t2r-numbers.yml` (off the Mac 1 Nov 2026),
   Wednesday 07:30 Central (before the Wednesday Spry Labs email), runs `npm run brains:t2r-numbers`
   (`scripts/brains/t2r-numbers.mjs`). Paying subscribers, MRR (at the brain's List price) and free
   signups come from the dailystory Supabase tables; trial starts and trial → paid need a LIVE
   Time-2-Read Stripe key (`T2R_STRIPE_LIVE_RESTRICTED_KEY`; the test key is never used). Her own and
   test accounts are excluded by `~/.boss-os/t2r-test-accounts.txt` (never in the repo; carried to the cloud run as private R2 state).
   Only Value and Last updated change; only aggregates reach Boss OS; a source it cannot read is
   "not read: <reason>" in the cell. Pinned by `tests/t2rNumbers.test.ts`.

## Time-2-Read groups & institutions: Monique's duty

Owner, 31 Oct 2026 ("Monique should do inst sales and i want to find like home school pods and
institutions too"). Rules in `src/shared/boss/t2rGroups/rules.mjs`; the Worker half is
`src/worker/boss/outreach/groups.ts` (desk `/api/boss/t2r-groups`), the Mac job
`scripts/ops/t2r-groups.mjs` (`duty_t2r_groups`, weekdays 10:55 Central). Pinned by
`tests/t2rGroups.test.ts` (which reads this section) and `tests/boss/t2rGroups.test.ts`:
1. **Tiers are data** (`t2r_group_tiers`, migration 0324): 1 homeschool pods, co-ops, microschools;
   2 libraries, after-school programs, literacy nonprofits, tutoring centers; 3 schools and districts,
   **off until Phase 8** (teacher dashboard, rosters, privacy agreements, reading-gain proof). An off
   tier is refused at import, never queued, and refused again at send time (`groupSendGate`).
2. **Public sources only.** Every group keeps the `source_url` its address was published on, and the
   Mac job reads that page before importing; a published role or group mailbox only, never a guess.
3. **NeverBounce "valid" before the first email**; anything else is skipped for good. A bounced
   address is never written to again.
4. **Each group its own 15-day code** (`groupCodeFor`, e.g. MAPLEG15K7Q) through the existing
   governed path to time-2-read's code table (`runCode`, simone-commands.mjs); no group is emailed
   until its code is live. Each code's use is read back from the signups view, per group.
5. **Sent by the outreach engine** as business `time2read_groups` from st@time-2-read.com: at most
   `NEW_GROUPS_PER_WEEKDAY` (10) new groups a weekday, **up to three follow-ups** (day 3, 7, 14 from the first send, four emails at most; the catalog holds two steps, a third or fourth only in words she approved; `cadence.mjs`),
   automatic like all Monique outreach. The words carry no price, no call ask, no "no screens" or
   anti-AI framing, no medical claim and no other language (`outboundProblems`, checked on every build).
6. **Replies:** interest or a question is a card for her; "not now", an unsubscribe, an auto-reply
   or a bounce is filed. A question about price or paying is always a card, with a suggested price
   (`suggestedPrice`). **Monique never quotes**: approved words go to her drafts.
7. **What she reads:** Mondays one line in Simone's email, "Time-2-Read groups: N emailed, N replied,
   N codes in use" (`weeklyLine`); the time-2-read scoreboard's "Institutional pipeline" and "Outreach
   replies" are written by the hourly tick (`feedScoreboard`), a revision only when a number moved.

## The Email Map: every automated email, every business

Owner, 31 Oct 2026: "one Email Map page inside Boss OS, all businesses". Pinned by
`tests/outboundEmailMap.test.ts` ("the Email Map page's manifest covers every sender"):
1. **One list.** `src/shared/boss/emailMap/manifest.json` holds every automated email anything of hers
   sends, grouped by business (Brokerage, West Peek (fund and community), Porch & Party, Time-2-Read,
   Spry Labs, Personal, Creator studios, Friends' sites): what it is, sender, owner, from, to, when,
   where it runs, trigger, how to pause, code paths per repo and launchd labels. The page
   (☰ More → Email Map, `/?tab=emails`, `src/client/boss/pages/EmailMap.tsx`) renders it and nothing else.
2. **A new sender goes on it in the same PR.** The test fails on any file in this repo that sends (a
   transport, or a call to `sendAsEmployee`, `postEmployeeMail`, `sendAs`, `sendOne`, `createInvite`,
   an outreach send…: `SENDING_PATTERNS` in `scripts/ops/lib/email-map.mjs`) with no row citing it, and
   on a cited path that is gone. `npm run email-map:check` reads the other repos on their default branch
   and the Mac's launchd jobs the same way (exit 2 when nothing could be checked): every repo checkout
   of hers in ~/GitHub (parked ones aside) and ~/bin, not only the repos a row already cites (8 Nov 2026).
3. **Public repo.** Business sending addresses only (`BUSINESS_DOMAINS`); she is "You"; never a
   customer, LP, prospect or investor name.
4. `docs/OUTBOUND_EMAIL_MAP.md` stays the detailed audit of the Boss OS and side-business paths that
   Team → Duties reads; every Id there is a manifest row with the same owner. An owners-file entry's
   `duty` names the standing duty that is that path's job, and Team → Duties shows the two as one row
   in the Email Map's words (`pairDutiesWithPaths`, `tests/dutiesAndMapWords.test.ts`, 28 Nov 2026).

## The Social Map: every social account, every business

Owner, 8 Nov 2026: "a canonical map of what repos and sites have social media pages". Pinned by
`tests/socialMap.test.ts` ("the Social Map covers every account and posting job"), which reads this section:
1. **One list.** `src/shared/boss/socialMap/manifest.json` holds every social and profile account of
   every business and friends' site, grouped by business (groups from sites.json `_groups`; friends'
   sites in their own section): site, platform, handle, public URL, status (live_auto, live_manual,
   planned, paused, dead, never), what posts to it (a job with its code and Schedule ids, by hand, or
   nothing) and the decision behind it. The page (☰ More → Social Map, `/?tab=social`,
   `src/client/boss/pages/SocialMap.tsx`) renders it and nothing else. Brains keep the rulings; their
   handle lists point here.
2. **A new account, sameAs or posting job goes on it in the same PR.** The test fails on any file in
   this repo that posts (a platform write endpoint or a Pinterest feed file: `POSTING_PATTERNS` in
   `scripts/ops/lib/social-map.mjs`) or any posting Schedule job (`POSTING_JOB_RE`) with no row citing
   it. `npm run social-map:check` reads every grid site's entity.json sameAs and every repo's posting
   code on its default branch, curls each URL (a login wall is "unverifiable", never dead) and checks
   each live_auto row's job (its feed's newest pin, its workflow's last run, its launchd log); exit 2
   `NAMED STOP [SOCIAL_MAP_NOTHING_CHECKED]` when no repo could be read. A live TikTok account in the TikTok
   account map (`src/shared/boss/growth/tiktokAccounts.json`) has exactly one row here, carrying its code as
   `account_code`.
3. **Weekly, inside the Sunday cohesion check** (`scripts/ops/cohesion-check.mjs`, `socialMapFlag`):
   a gap is one clause in Simone's Monday cohesion line, never an email.
4. **Public repo.** Business accounts only: handles and public profile URLs, never an email address
   outside `account_email`, never a person's own profile (`privacyProblems`).
5. **Every account sits under its own brand's address** (her ruling, 8 Nov 2026): never her personal
   Gmail. Each row's `account_email` is a role address on one of the grid's own domains, written masked (her
   ruling, 8 Nov 2026: the first two letters, `**`, `@` and the full domain, he**@porchandparty901.com),
   "<domain> mailbox" for a named mailbox there, "personal — move" (the personal address itself is never
   written), "no account" or "unknown" (`accountEmailProblems`). The rows still "personal — move" are one
   clause in the Monday cohesion line until they move (`personalMoveRows`). The three publications share
   one WordPress.com account, he**@founderoperatorlibrary.com, by decision. **The brokerage address is
   brokerage-only** (her ruling, 10 Dec 2026: "platform and side accounts use [the side-accounts Gmail];
   [her spry.vc mailbox] is brokerage-only"): a lane of any other business on it, written in full, masked or as
   "spry.vc mailbox", is refused (`BROKERAGE_ONLY_EMAIL`, `isBrokerageAddress`).

## The maps: Repos, Domains, Sites, Accounts

Owner, 8 Nov 2026 ("do all the maps we maybe missing"; read in this order: Repos → Domains → Sites →
Accounts → Emails → Social → Schedule). One manifest each in `src/shared/boss/maps/` (`repos.json`,
`domains.json`, `sites.json`, `accounts.json`), rendered by `src/client/boss/pages/Maps.tsx`
(☰ More → Repos, Domains, Sites, Accounts; deep links `/?tab=sites&repo=<repo>` and the like). They
join the older maps on three keys, `repo`, `business` (a brain slug) and `domain`, in
`src/shared/boss/maps/chain.mjs`; a row of the older maps whose repo cannot be derived is "not linked",
counted, never guessed. ONE guard, `tests/infraMaps.test.ts`: every key resolves, and no map holds an
unmasked email address (addresses are written masked, her ruling: `st**@time-2-read.com`). A new repo,
domain, site, login or vault key goes on its map in the same PR. No weekly drift job (her rule: the
simplest thing that works); a refresh is a by-hand read of Cloudflare and the vault's key names.
**AI keys** (her ask, 11 Dec 2026) sits right after Accounts (`/?tab=aikeys`): `ai-keys.json` names every AI
provider key in the vault with its project, tier, apps and private-text rule; its last 4 characters and the
quarterly check live only in the private store (`ai_key_checks`, behind the sign-in). Pinned by
`tests/aiKeysMap.test.ts` and `tests/boss/aiKeys.test.ts`; how it runs: `docs/boss/OPERATIONS.md`.

## The business map: live, paused, parked or off

Her yes to the redo plan, 4 Dec 2026, item 7. `src/shared/boss/business-map.json` is the ONE place that says
whether a business, unit, agent or system switch runs, until when or what, its lead and her words. Read through
`src/shared/boss/businessMap.mjs` by the morning email (`pausedSections`, and a Decide card on a pause's day or an
off agent's `askEvery` weekday), the growth dashboard (`growth/scoreboard.mjs`, `routes/growth.ts`) and the
Schedule page; none keeps a status of its own, and a key the map lacks is not live. A ruling writes the map and its
brain in one change; `npm run map:check` (also printed after every brains pull) says DRIFT when a brain's dated
ruling newer than `asOf` names something on the map or a quoted ruling is gone, and UNREAD (exit 3, never PASS) when
a brain cannot be read. Pinned by `tests/businessMap.test.ts`.
**A pause silences what the entry's `jobs` lists** (her ruling 5 Dec 2026, KDP paused and handed to Noelle): `rows`
(Schedule rows; `duty-run.sh` asks `scripts/ops/map-gate.mjs` first and skips with `SKIPPED [PAUSED_BY_OWNER]`, exit 0,
before anything opens), `scorecard` (not judged or emailed) and `decide` (approval kinds kept out of Decide, still in
the Inbox); a roster business that is not live keeps its read-only daily loop but sends no morning line. Setting the
entry back to `live` resumes all of it. Pinned by `tests/kdpPaused.test.ts`.
A GitHub job the map lists under `jobs.workflows` of a parked, paused or off entry stays off even when its own
`paused` note is gone: nothing skips it, so `npm run schedule:check` reports it as switched on where it should not be. The note is never deleted to match what
runs (23 Dec 2026: three heygetonmylevel search jobs had been switched back on on GitHub and their notes were then
removed). Pinned by `tests/schedulePaused.test.ts`.
Search Readiness also reads the map, without a `jobs` entry: an entry that is `paused` or `off`, with a dated ruling
and before its `until` day, has its site's recurring search checks shown as paused (Search Readiness 10). `parked`
does not: parked stops growth and outreach, never search (her ruling 11 Dec 2026).

## The department map

Her words, 1 Jan 2027: "add the department map to step 5 for both". Boss OS has nine departments in
`src/shared/boss/departments.mjs`, each with one owner seat and one result, and every live seat is in exactly one.
Work nobody was named for goes to the owner of its department, then to the lane's oldest seat. Code compares seat and
department ids, never the name she reads, and a work item's department is its owner's (nothing is stored on it). A new
seat or a new kind of work goes on the map in the same PR. Naming a department gives a seat no new power. West Peek OS
keeps its own map in its own repo. Pinned by `tests/boss/departments.test.ts`.

## The Schedule: every scheduled job, every system

Owner approved the rebalanced week, 1 Nov 2026 ("record it somewhere the brain and the system doesn't
forget"). Pinned by `tests/schedule.test.ts`, which reads this section's files:
1. **One list.** `src/shared/boss/schedule/manifest.json`: the approved week (one line per job, her
   words, "emails you"), "Every day", "Not shown", and every scheduled job (`rows`) with its slots in
   Central and its real trigger (a duty, launchd labels, a repo file and its crons, or a West Peek OS
   job). The page (☰ More → On and off, `/?tab=schedule`, `src/client/boss/pages/Schedule.tsx`) renders
   it and nothing else. The approved plan as approved is `docs/boss/WEEKLY_SCHEDULE.md`.
2. **A new or moved job goes on it in the same PR.** The test fails when an installer launchd job or a
   migration-built duty has no row or runs at another time; `npm run schedule:check` (on her Mac)
   does the same against the live duties, the installed plists (each Hour moved back from the Mac's
   zone, so an unpinned plist shows up an hour early) and the crons on every non-client repo's default
   branch. A line of the week whose jobs are still moving in another repo is `pending` and printed as
   WAITING, never passed silently.
   A Mac job that was never installed reads paused: its row carries `notInstalled` beside the reason,
   the check prints it as NOT INSTALLED on every run, and fails it the day it is installed.
   The GitHub half also runs every morning on GitHub (`npm run schedule:check -- --github`,
   `.github/workflows/job-schedule-check.yml`, 04:20 Central, 23 Dec 2026: the full check only ran inside
   a paused Mac job, and the page drifted): each repo's crons and switched-on or off state. A repo or a
   list GitHub will not give is "could not check", never on or off; the live duties, her Mac's launchd
   jobs and a private repo are printed as NOT CHECKED. A repo in no category is named and not read.
3. **Every Mac time is Central.** The installer writes Central hours and `lint_plist` moves them to the
   Mac's zone (`scripts/ops/plist-central.mjs`); ~/bin and how-we-know install through the same file.
   **The Mac's day** (her ruling 21 Nov 2026, every day): heavy work 22:00-06:55, the Mac OFF 07:00-10:00,
   everything else from 10:00, and every morning job done by 06:30 with twice its worst measured runtime
   to spare. Each mac row names its class (`macWindow`: HEAVY, MORNING, LIGHT, ANY; a MORNING row its
   `worstMin`); `plist-central.mjs` puts seq-bin's `mac-window run <class> <label>` in front of every job
   (a job woken outside its window waits and runs once when it opens), every installer reloads through
   seq-bin's `launchd-reload` (a paused job keeps its pause), and `npm run mac-day:check` proves the plists.
4. **Every repo a row names sits in one of her repo categories** (`categoriesFromMap` over the Repos
   map, `src/shared/boss/repos/categories.mjs`; pinned by `tests/schedule.test.ts`): friends' and clients'
   repos are shown apart, never as hers (the Email Map groups them under Friends' sites).
5. **The Spry Labs weekly** (Wednesdays 10:25 Central, on the private container runner, event
   `container-spry-weekly`; launchd `com.seq.boss-spry-weekly` retired 14 Dec 2026,
   `scripts/ops/spry-weekly.mjs`): each side business's repo computes its week on Wednesday morning,
   sends no email, and uploads a `spry-weekly-summary` artifact (`src/shared/boss/spryWeekly/sources.mjs`);
   Camille sends ONE email, a short section per business. A report that did not arrive is a plain line
   and a fix job, never silence (rule 0).
6. **On and off** (23 Dec 2026, "shouldnt there be all jobs in one place?"). The page opens on what is on
   (`src/client/boss/pages/OnOff.tsx`, `GET /api/boss/switches`), the week sits under it as "When things
   run". It shows, and (24 Dec 2026, step 2, "i feel like the other session wp xmas blitz 1 can just do 1-4
   and u do the rest") Off really stops a job where a safe, reversible switch exists. Pinned by
   `tests/switchModel.test.ts`, `tests/boss/switches.test.ts`, `tests/switchFlip.test.ts`,
   `tests/boss/switchFlip.test.ts`, `tests/switchPosting.test.ts` and `tests/boss/switchPosting.test.ts`:
   - **Off is a want, the page says only what was read back.** A tap, "Noelle off" and "Stop everything" each
     record a want (`switch_wants`: key, holder, was_on, lifted_at); `src/worker/boss/switches/flip.ts`
     turns open wants into the real off every five minutes and on each tap. Three switches reach a job: a
     Boss OS duty (`pauseDuty`), a Mac job (`~/bin/pause-job`) and a GitHub workflow of hers
     (disable, then cancel its queued and running runs). Her Mac does the last two:
     `scripts/ops/switch-report.mjs`, every 5 minutes from `GET /switches/wants` (the Worker's GitHub key
     may only read, so the Mac uses her own `gh` sign-in). While the Mac is asleep or off a GitHub job keeps
     running and the page keeps saying Turning off. It never touches `com.seq.post-land-check`,
     `com.seq.resume-paused` or itself, resumes only a pause whose reason starts "Boss OS switch", and
     re-enables only a workflow it disabled itself (its own record, `~/.config/boss-switch-workflows.json`).
     A friend's repo is see only and is never switched, and neither is a database backup, a keep-alive, the key
     check or a job a customer is waiting on (`NEVER_WORKFLOWS`). A job shows **Turning off** until the read back
     agrees; a stale or missing read is never Off. Cloudflare crons, Buffer and West Peek OS have no switch
     here: the confirmation names them first ("Stays on:"), and they are never shown as stopped.
   - **Pin feeds, creator studios and affiliate links ask before they post**
     (`GET /api/public/posting/<name>`, `src/shared/boss/switches/posting.mjs`): the answer is post yes or
     no, plus the held windows. A sender that cannot read it (no answer in 3 seconds, a bad shape, a 404 or
     500) holds. A studio or site answers `x-posting-switch: on|held|unreadable` at its own
     `/api/posting-switch`, and only that read back counts. A pin held by a stop never floods out later:
     pins dated from the stop onward move later by the length of the stop. Porch & Party's studio stays on
     under Noelle off and stops under Stop everything. So does the Approval Prep email series people asked for with its free sample. Friends' and client studios are never switched.
     The Dream Wedding pin feed does not obey yet and is named as still running.
   - **Many holders, one hold.** Her Off, Noelle off and Stop everything can hold the same job; it comes back
     only when none holds it, and only if every asker saw it on (a job that was already off stays off).
     A duty paused by Simone or by hand is never resumed by Undo. A Mac job differs in one way: it comes
     back unless an asker saw it off, because a tap made while the Mac is asleep has no read and the Mac
     still pauses it on waking. The page keeps asking until a report posted after Turn on shows it loaded;
     a day without that raises a Systems alarm, and the ask is never dropped on a timer.
   - Search stays on in Stop everything unless the setting `stop_everything_keeps_search` is `no`.
   - Six groups (every row's `kind`, filed by what the job does; rows sharing a workflow file name share a
     group), a by-business view, West Peek and friends' sites "See only" and
     left out of her counts, and timed GitHub jobs the list does not describe under "Not on the list yet".
   - A state is read where the job runs: hourly by the Worker (GitHub workflow states, Buffer queues, pin
     feeds, the studios' and sites' posting answers) and by her Mac (`scripts/ops/switch-report.mjs`: its loaded jobs and the Cloudflare timers, two
     places that answer apart). A GitHub job also needs a timer still in its file, unless the Worker's clock
     starts it. A Worker the account does not list is "not deployed" (off); a repo on the Schedule that the
     GitHub key does not list is named as not read.
   - The Mac reads each Wrangler file from its repo's GitHub origin, never from the files a checkout under
     `~/GitHub` holds. A repo it cannot fetch, or a file origin does not have, is named as not read and the run
     fails; no older copy stands in.
     **On** = one way of starting it was seen open; **Off** = every way was seen closed; anything unread or
     old is **Not checked**, never Off.
   - A Buffer account the page cannot check (no key on the server, no answer, or not read lately) is listed
     as **Not checked** with its queues, never Off and never left out. The page says how many listed
     accounts were checked, and that posts from an account with no key here do not show.
   - A note that says off (a `paused` sentence, the business map, a switched-off duty, the Mac's paused
     list) is a reason beside the state, never the state: a job that is on anyway is listed first as
     "On, but you said off", one line each, opened for its note.
   - A group with some on and some off says **SOME OFF**. The headline counts only jobs that post (a row with
     `posts: false` writes or prepares). "Checked" is the oldest read on the page. An always-on check that is
     off with no note is named at the top.
   - The read only reads: GitHub GET calls, Buffer queries and public pages. While "stop everything" is
     on, the hourly read is off and the read back after a stop reads instead (`switches/stopRead.ts`).
   - **New pages, by site** (24 Dec 2026, "yes fix everything and finish everythign"). The same page lists each of
     her own sites with every job that adds pages there (`switches/pageMakers.json`: the search engine, content
     releases, reposting to other places). Pause records one want per job (holder `pages:<domain>`); Turn on
     lifts only that pause. A site reads **Paused** only when every job on its list is read back off; asked and
     not read back is **Pausing**; a job not read lately is **Not checked**. A job shared with other sites pauses
     them too, and the confirmation names them first. A site with no scheduled page job says why it cannot be
     paused. Client and friends' sites are not listed, and social posts are not pages (their own switches). A
     new own site fails the test until it is listed. A search engine whose own settings file says off (or frozen,
     or the one shared setting off) is off whatever its workflow says, and the row says who turned it off;
     settings not read lately are never **On**. Resume also asks the search watch's undo and says so if that
     failed; a mode set by hand is never changed. Jobs the watch holds beside the engine follow what the engine
     answered: held only if the hold happened, let go only when the watch lets go. Pinned by
     `tests/boss/pagePause.test.ts`, `tests/boss/switches.test.ts` and `tests/pagePauseMac.test.ts`.

## The validator matrix: every validator × repo

Owner, 1 Nov 2026 ("New repos start lean": every validator is listed in its repo's registry AND in the
central matrix). Pinned by `tests/validatorMatrix.test.ts` and `tests/boss/validators.test.ts`:
1. **One module.** `src/shared/boss/validators/matrix.mjs`: the key a validator's name compares by,
   the review-file reader, a repo's registry (`registryFrom`: package scripts, validator files, CI
   step names, from `origin/<default>`), `buildMatrix` and the Monday words (`matrixFlagWords`).
2. **Sources stay on her Mac.** Every `~/.boss-os/reviews/validators-<repo>.json` (written by each
   repo's clean-up agent: name, protects, why, kind safety · behaviour · central-seo, runs) is picked
   up by its file name; nothing in this repo lists the repos. `npm run validators:matrix`
   (`scripts/ops/validator-matrix.mjs`) prints the census; exit 2 `NAMED STOP
   [VALIDATOR_MATRIX_NOTHING_CHECKED]` when there is no review file.
3. **Weekly, inside the Sunday cohesion check** (`scripts/ops/cohesion-check.mjs`): the matrix is
   posted to `POST /api/boss/validators` (setting `validator_matrix`, stamped on arrival) and the page
   (☰ More → Validators, `/?tab=validators`, `src/client/boss/pages/Validators.tsx`) reads it back.
4. **Flagged, never blocking**: a matrix row its repo does not carry, or a validator a repo carries
   that the matrix lacks, is one clause in Simone's Monday cohesion line. Duplicates across repos are
   shown on the page as candidates for one shared check.

## The Scorecard: nothing runs unmeasured

Owner ruling, 1 Nov 2026 (personal brain, Settled decisions). Pinned by `tests/scorecard.test.ts`:
1. **One list.** `src/shared/boss/scorecard/manifest.json`: one row per initiative (result that counts,
   a reader per floor, day-30 and day-60 floors, version B, owner). Every Schedule job is in exactly one
   row's `jobs` or in `exempt` with a kind and a reason; a new job, sender, outreach series, pin feed or
   page loop with neither fails the build. Rules: `src/shared/boss/scorecard/scorecard.mjs`.
2. **The Monday run** (`npm run scorecard:monday`, daily 05:50 Central on the private container runner,
   event `container-scorecard`; launchd `com.seq.boss-scorecard` retired 14 Dec 2026;
   judging on Mondays; `-- --dry` judges and records nothing) reads each source
   (`scripts/ops/lib/scorecard-readers.mjs`, counts only), applies the states in `STATES`, records to
   `/api/boss/scorecard` and writes the "📊 Scorecard" section of Simone's morning email. Zero rows or
   every row unreadable is a NAMED STOP.
3. **Money is not judged before 1 Jul 2027** (owner, 4 Dec 2026: "do not judge money until after 1H of 2027").
   A floor that reads money (`judgesMoney`: Stripe, RevenueCat, paid Gumroad, KDP sales and KU pages) is read and
   shown, but before `MONEY_JUDGED_FROM` it never starts version B, a pause or an alarm: the row is judged on its
   activity floor, or is "Too early" when every floor is money. Pinned by `tests/moneyNotJudged.test.ts`.
4. **The page** is ☰ More → Scorecard (`/?tab=scorecard`). **Kendra's sweep** (`npm run scorecard:sweep`,
   the 1st, 10:50) gives anything running with no row a default row.
5. **Nothing turns off without her** (owner, 16 Dec 2026: "we def need some intelligence and POVs by experts
   behind any changes that could turn something off"; "im not comfortable killing anything"). The Scorecard
   never pauses on its own: a miss after version B is "Pause proposed" and waits for her tap (Pause it or
   Keep running). Only a pause she approved is carried out, through each job's own switch (never a deletion),
   read back, and recorded Paused only when every switch held; each switch is its kind, repo and name, and
   every Paused row has a one-step restart link. Pinned by `tests/scorecard.test.ts` and
   `tests/boss/scorecardTaps.test.ts`.
6. **Version B is made, not assumed** (owner, 16 Dec 2026). A miss asks the row's `agent` seat for version B
   ("Making version B"; the repository seat builds it as a `scorecard_version_b` repair). Its days count only
   from the day it is confirmed live (`versionB.liveOn` in the manifest, or `--b-live` on her Mac). A row whose
   version B touches prices, free limits, paid services or who gets contacted (`versionB.hers`) is never built
   by an agent: it waits for her, and `liveOn` on it needs her yes. Each proposed pause carries one expert
   review from the row's channel (`channels.json`), checked against the facts before she sees it. Pinned by
   `tests/scorecardLearning.test.ts`. **A held posting row asks for none:** while the posting switch holds a row
   that posts (`POSTING_SENDERS` in `scripts/ops/scorecard-monday.mjs`), no version B is asked and none goes to
   repairs; the row says why, and it is asked afresh once posting is on. A switch that cannot be read does not
   count as on. The morning email counts a held row as waiting on posting, never as making version B. Pinned by `tests/scorecard.test.ts`.

## A repair goes where its opener says

30 Dec 2026. A repair card quotes what broke, and those words name other repositories. An opener that quotes
names its repository in `input.repair_target` ("seq23/<name>"); intake trusts it only on a repair Boss OS
opened itself, and no name in the text moves it (`repairTargetOf`). A repair about a failed change takes its
target from that change's record (`repairTargetFor`), never from the alarm's words. Pinned by
`tests/boss/repairTarget.test.ts`.

## Open Loops: everything approved but not finished

Owner ruling, 1 Nov 2026 (personal brain, Settled decisions). Pinned by `tests/boss/openLoops.test.ts`:
1. **One list in D1** (`owner_open_loops`, migration 0331; `open_loops` is the older Today day-loops
   table; a POST with an open row's title keeps that row, so the same title is one row), rules in `src/shared/boss/openLoops/openLoops.mjs`, API `/api/boss/open-loops`, page
   ☰ More → Open Loops (`/?tab=loops`). Not finished (finish line, next step, owner, date) and Parked
   ideas (no dates, no chasing). Her rows waiting on an open `blocked_by` step are hidden and counted.
2. **Chased by the Worker's hourly tick** (`runOpenLoopsDaily`, once a day from 05:00 Central): the
   "open_loops" section of Simone's morning email (registered in `MORNING_SECTION_SPECS`, so a missing
   copy is flagged). **The safety net** (owner, 31 Dec 2026: "there needs to be a safety net for these thins in case u
   didn get ot it hat day"; it replaced the one Danielle repair per row three days late of 1-2 Nov 2026): a team row a
   day past its day and not edited that day goes to Simone's work list, who does it or starts a builder (one message a
   day, ten rows, the never-handed first); three days past it reads **FAILED** (Not working on the page, named in the
   morning email); a wait on someone else (a parked team row with a day) is nudged, then nudged again three days later,
   and three days after an unanswered second nudge becomes her decision. A row's day is its `next_date` when it is a
   check or a wait, else its `due_date`; a work row with only a suggested day is handed to Simone and never reads FAILED
   (14 Dec 2026). An overdue row that needs her (her row, her account, a key, money, legal, her decision, or nothing
   written; `overdueRoute`) writes ONE plain reminder on day 1, then every 3 days, at most 3 per date — a row on the
   Updates page, never an email (owner, 7 Nov 2026); her overdue rows are the morning email's "Your open loops": hers,
   the same title once, five at most, each on three mornings (13 Nov 2026), then up to five FAILED team rows.
3. **Repos' named stops report in** through `POST /api/boss/open-loops/intake` with the machine token
   `BOSS_OPEN_LOOPS_TOKEN` (vault): upsert by `repo#STOP`, closed "outcome reached" when cleared.
   How to adopt: `docs/open-loops.md`. Seed rows are posted at runtime, never written in the repo.
4. **A row closes itself when its proof passes; her view is hers** (owner, 4 Dec 2026, the 30-day plan).
   The daily run (`closeProvenLoops`) reads each open row's `proof_pr` (any section) and closes it on the PR's
   newest `Outcome check (live): PASS` comment by the repo owner's account, the reason carrying the verdict's
   link; FAIL, COULDNT-CHECK, no verdict or GitHub not answering leave it open (a FAIL or COULDNT-CHECK is stored, rule 7). The page and its mirror show
   by default only her rows and long builds (`long_build`, migration 0391: a store build, release or device
   check), the rest behind one "Agent work" toggle (`inHerView`). Pinned by `tests/boss/openLoopsProof.test.ts`.
5. **Four states, weekly** (owner, 5 Dec 2026: "start over … open / parked / not yet proven / needs decision").
   A row's state is derived, never stored twice (`stateOf`): open (not_finished with a suggested day), parked (parked,
   growth), unproven (proving), decide (section `decide`, or an open row with no day: nobody could place it). Writers
   may send `state` instead of `section`; "open" with no day gets today. `due_date` is a hard deadline only when the
   item has one, `link` one http(s) link (migration 0399). Her one-line edits are `~/bin/loop` (seq-bin); the weekly
   board is its mirror page. Pinned by `tests/boss/openLoopsWeekly.test.ts`.

6. **What earns a row** (her ask, 11 Dec 2026): her decision, money, her accounts, a wait with its trigger, a long or
   multi-file build; never a ruling (rules.json) or same-day work. The add path's model read refuses the rest; a row
   moved back twice or with no real owner is a repair item; `scripts/ops/open-loops-audit.mjs` labels every open row,
   read-only. `docs/open-loops.md`. Pinned by `tests/boss/openLoopsScope.test.ts`.
7. **Groups: a check is not unfinished work** (owner, 25 Dec 2026: "make sure open loops is updated and i think u
   should overhaul the open loops groups --b/c checks for next day prob need their own section ?"; her view of 31 Dec
   2026 is rule 8). One rule puts each row in exactly one group (`groupOf`, `boardOf`), used by the page, the route
   (`group`, `bucket` on each row), Today's line and the morning email. In page order: **Decide** (her open Decide and
   untyped rows that no open step blocks, and rows in `decide`), with rows waiting on one of those folded under it;
   **Projects**; **Checks** (only waiting to be proven: `proving`, a row typed Check, a row with a `proof_pr` that has
   not failed, or a row marked `is_check`; the failed ones shown, the rest folded, sub-headed Late, Today, Tomorrow,
   This week, Later by the Central day); then **Not sorted yet** (an older team row with no type; dated more than 14
   days out folds under "Later, with a date"), To repair, Parked ideas and Closed. A row whose last live check FAILED,
   or a team row three or more days past its day, is `broken` and is counted and shown with the Checks. A row with no
   type is never hidden: it keeps the group its other fields give it. A list that cannot be read says "Could not
   check", never that it is empty. A row is a check only by its fields, never by its words. FAIL and COULDN'T CHECK are
   stored in `check_result` (migration 0441; post-land-check's writer and the daily proof read store it; in `proving`,
   only a FAIL newer than the row's last change counts); an older row is read from the dated stamp at the START of its
   next step only. A stored result is cleared only when the row moves into `proving` or a writer sends `check_result`
   itself, so an edit to a row already in `proving` keeps it. A check's finish line, which may be a command, folds under
   "How it is checked". "Agent work" is one count of every row this view leaves out among Not sorted yet, Later,
   parked and growth rows, never Checks; its button shows whenever that count is above 0. The page's top line counts only
   the unsorted rows in her view (hers and long builds) and says nothing about them at 0; the "Not sorted yet" heading
   counts the rows listed under it and shows only when one is listed. A row typed Decide or Project
   is never kept from the morning email or Today because its title holds a word such as "agent": the type decides. A
   FAILED row always reaches the morning email. Pinned by `tests/boss/openLoopsGroups.test.ts` and
   `tests/yourDay.test.ts`.
8. **What a row is to her, and Friday** (owner, 31 Dec 2026: "most things should be mine and your things are like
   checks for the day after"; "one big thing per week on fri"). `row_type` (migration 0457) is **Decide** or
   **Project** (hers: decisions, money, accounts and every project she directs) or **Check** (a dated check the team
   runs). A Decide or Project row is owned by her and is never a check; a Check is never in her name, and handing a row
   across that line with only a Who edit clears its type, so it shows where its new owner puts it; on the page the Type
   field follows Who as she changes it, and a refused Save says why. A row with no type
   is older: nothing was sorted by the build, and its type is set row by row. `loop add` without a type saves as before.
   **This Friday**: she picks one of her open projects that is not waiting on an earlier step, for the coming Friday (`POST /api/boss/open-loops/:id/friday`,
   the day set by the server's Central clock); picking again replaces that Friday's pick, and a project picked for an
   earlier Friday is not offered again until every open project has had its turn. Pinned by
   `tests/boss/openLoopsTypes.test.ts`.

## Decided for you: every consequential decision made for her

Owner, 28 Nov 2026 ("an central place to look for all decisions you made for me (that are consequential
in any way)"; her yes "yes and yes"). What counts: [`docs/boss/DECIDED_FOR_YOU.md`](docs/boss/DECIDED_FOR_YOU.md).
Pinned by `tests/boss/decidedForYou.test.ts`:
1. **One list in D1** (`decision`, migration 0386; `decisions` is the older investor-wealth table), rules in
   `src/shared/boss/decisions/decisions.mjs`, API `/api/boss/decisions` (behind the session), page
   ☰ More → Decided for you (`/?tab=decided`). A row is never deleted; the same `source_ref` twice is one row.
2. **Written by** `npm run decided -- --by … --what … --why … --undo … --kind …` (vault-run, exits non-zero
   with a NAMED STOP when refused), Simone's consequential tools (`simoneDecision`, at `/api/simone/tool`)
   and Noelle's published notices (`noelleDecision`, at `/api/growth/noelle/notice`). West Peek Ventures
   decisions are refused (`FUND_DECISION_REFUSED`): fund text stays in West Peek OS, where it is masked.
3. **Her answer**: Keep records it; Change or Undo first writes a dated Settled-decisions line into that
   business's brain (the brains' own save path, `saveBrainBody`), then sets the status and opens ONE
   Open Loops row for Claude to do it. A brain that cannot be written leaves the decision unanswered.
4. **The morning email's "Decided for you"** (section `decided`, expected daily, written by the hourly
   tick's `runDecidedDaily` from 05:00 Central): a store that cannot be read says "couldn't read decisions".

## Invitations: Simone's Go? card

Owner-approved plan, 8 Nov 2026. Rules in `src/shared/boss/invitations/invitations.mjs`; the duty is
`duty_invitations` (migration 0359), a Worker job on the hourly tick at 06:00 Central
(`src/worker/boss/invitations/run.ts`); her taps are `src/worker/boss/invitations/tap.ts`. Pinned by
`tests/boss/invitations.test.ts` and `scripts/validate/spry-vc-never-sends.mjs`:
1. **One card per invitation** in the "invitations" morning section (so in Simone's email and on Today,
   never an email of its own): title, when in Central, from, where, how it came in; Yes, go · No · Not
   sure. Deduped by calendar UID, or sender + day + title. Not invitations: newsletters, list webinars,
   ticket receipts, anything already answered.
2. **Her tap is the only OK to send.** The duty reads read-only (gmail.readonly: the Spry Ventures inbox, every
   personal Gmail account she connected, plus her Workspace calendars) and never sends; a GET never acts; the
   POST claims the row (`claimTap`) before `act` can send. Spry Ventures mail is never sent from and its
   calendar never written: a Yes there puts it on her calendar and she answers in Gmail.
   **Which inboxes (her rulings 17 Dec 2026: "spry ventures - A ; westpeek ventures - B").** The Spry
   Ventures inbox is read (A). The West Peek Ventures inbox's MAIL is left alone unless her own direct,
   time-limited OK is running (B): the record her authenticated sick-day email writes (72 hours by
   default, seven days at most, off by itself; `mailOkRunning` in `src/worker/boss/agents/simoneAccounts.ts`,
   the `mailWaitsForOk` mark in `invitations.mjs`). Without one it is skipped, not counted as unread, and
   no daily line says so (it is her standing choice). Her West Peek calendar is not an inbox and stays on.
   Wren taking over the West Peek Ventures inbox is a goal, not built.
   **The Time-2-Read inbox is gone** (her words 21 Dec 2026: "st@time-2-read is gone i took it away"): it is in no
   mailbox list (`BRAND_MAILBOXES` is empty) and the duty never signs in to it.
   **Her connected Google accounts** (her yes 21 Dec 2026, to adding her
   connected personal accounts alongside the ones Simone already reads): every `simone_google:account:*` setting that has a saved
   sign-in (`simoneConnectedAccounts`) and is switched on is read with its own read-only token
   (`simoneConnectedReadToken`, GET only). Each is labelled "your personal Gmail", is never writable (a Yes puts the
   event on her calendar and sends nothing). **Its own primary calendar is read too** (her yes 21 Dec 2026: "Connected
   accounts have no calendar read, only mail"): the next 60 days, Google Calendar `events.list`, GET only, with the same
   token (one token fetch per account per run, shared by mail and calendar); only invites whose answer from her is
   still `needsAction` become cards, deduped with the mail path by calendar UID. Such a card says to answer in Google
   Calendar herself; Simone never answers, accepts or declines in a connected calendar. A calendar Google will not hand
   over (or one with more than six pages of events) is unread with Google's reason code only, never "nothing waiting".
   An account switched Off is not read and the
   section says so. If Google refuses the saved sign-in for good (a deleted account, a revoked grant), that morning is
   the one named stop and the one fix job; the account is then marked refused and later mornings skip it with a
   plain line ("connect it again on her accounts page") instead of failing the duty or retrying daily. **Her accounts
   page says so too**: "Google refused Simone's saved sign-in on <date, Central> — Disconnect, then Connect it again";
   Disconnect then Connect clears the refusal and switches the account on. An outage or an
   unset OAuth client is not marked: it is unread and tried again the next morning. The connect flow takes a
   consumer gmail.com address (Google must confirm it) with only the three read-only scopes. The sign-in has **30 minutes** to finish (was 10; the state stays single-use and
   tied to her session), and a failed connect comes back as `?google=error&reason=<code>` (expired, scopes, address,
   brokerage, vault, already, google), one plain sentence each on the page, never Google's own words. The OAuth client itself
   (`BOSS_SIMONE_GOOGLE_CLIENT_ID` and `_SECRET`) is set on the Worker by the coordinator.
3. **An outside RSVP page is never fetched**: it is a button for her.
4. **Asked at most twice**: first morning, once more 3 days before, dropped on the event day. Not sure
   comes back exactly once (3 days before, or the day after under 3 days away). **An ask counts only when its
   morning email went** (13 Nov 2026, `uncountUnsentAsks`): a card on a morning email that was never sent is
   asked again the next morning.
5. **Claude reads an eligible email's subject and first 800 characters only** (the `first_read` chain,
   `src/worker/boss/invitations/run.ts` `claudeInviteReader`), Spry Ventures and connected personal Gmail mail included (and West Peek
   Ventures mail only while her OK runs). It is a preview
   read, so with her Mac down a free lane may sort it before the capped Claude API (rule private-data-routes,
   her words 16 Dec 2026: "Yes, previews are fine"); this read never sends a whole message body. A model
   outage uses the prose rules.
   No message body is stored. A place she switched Off on Simone's accounts page is not read, and the
   section says so; the sick-day switch never stops this duty.
6. **Rule 0**: `OUTPUT n invitations`; an inbox it cannot read is NAMED STOP [INVITES_MAILBOX_UNREAD]:
   a line in her email, the duty marked failed, one fix job a day.

## The daily briefing: written for her, graded before it ships

Her words 21 Dec 2026: "make sure our full agents are delivering this quality of stuff and using what they know about us".

1. The daily is written in steps. Step 1 researches the world without her private reader file. Step 2 writes "What this means for you" and "Since the last issue" with the reader file, on Claude then Codex only, never a free model and never the web-research step. The reader file is built at claim time in memory, is never stored, and fails closed: if her brains cannot be read, those two sections are not written and the issue says so in its header.
2. A separate grader answers the same 12 questions about the draft. Her 30 Dec 2026 overnight usage safeguard: one full daily research, for-you and grading pass; at most one targeted repair of the named faults and one regrade before 06:40 Central. Keep the earlier draft unless the grade improves, then stop. What is still wrong ships in the header as "Could not verify:". A grade that never came back is "not graded", never a pass. Daily Codex research, personal writing and repair use the strong central Codex selector; the separate rubric reader uses the cheaper routine selector on the same plan seat. No change to the weekly report’s model and repair ceiling or the quality floor. The private Codex steps explicitly disable web search, shell network access and app/remote-plugin tools; the daily private steps also ignore the user’s general MCP configuration while retaining the same plan authentication and explicit model.
3. An issue with no headlines is "Incomplete today" and is never shown as the briefing.
4. A dashboard change is recomputed from the quote's own prior close; a live quote is labelled live, not a close; a change that does not reconcile is left blank with its reason.
5. Brokerage is paused: the briefing prepares, checks or waits, and never gives trade advice, fees or projections.
6. Plan seats only (her words 24 Dec 2026: "if codex is exhausted it can use claude or antigravity -------a free model might not work
   as well so its fine to skip it"). Claude on her plan writes it, then Codex, then Antigravity on her Google plan: the order is
   kind 2 of `src/shared/models/chains.json`, with Claude first. A spent or unusable seat which left no usable issue can give the same run to the next eligible plan seat. A partial issue with headlines stands immediately, with its shortfalls; no automatic full rerun or floor-miss handoff. If a task never reached a seat, the five-minute recovery may dispatch once more before 11:30 Central (at most two automatic task admissions); a finished claimed attempt with no usable issue stops with its recorded failure. A later owner-requested Run Now remains explicit, and can repair a usable earlier draft. No free model and no paid API writes it. Her Mac takes no work from 07:00 to 10:00 Central, so no seat is asked then. With every seat out, one short email says so
   (Emails to her 11).
7. Antigravity writes the daily only, never the weekly. It is handed the public request, spec, market and sky files, never firm
   context (brains, notices, practices), the reader file or a private span, so on a morning it writes, "What this means for you" and
   "Since the last issue" are not written (item 1's gap lines say so) and no second reader grades or repairs the issue (the header says
   it was not graded). It runs with AI credits off and no commands or file writes. A link is kept only when it resolves to the
   publisher's own page and answers; a claim resting only on a dropped link is dropped with it.
8. **Camille's signals** (her yes 1 Jan 2027: "these are the only 3 to put back in"). Step 2 also names at most three things in
   the day's news a department should act on. Each becomes one task for that department's owner, who answers act, defer, reject or
   hold, with a reason. Each rests on a source in that issue. None goes to a paused business, and the same source is not sent to
   the same department again for 14 days. No extra model run and no email; a morning with none is normal.

## The weekly briefing: Monday's issue on private-company secondaries

Her words: "i need simone to deliver me these things with this same quality ... using what they know about us…pulling out how the news applies to us and all the things."

1. One duty, `duty_exec_weekly`, Mondays 02:30 Central, files one issue per Monday in `weekly_briefings` (never in the daily's `executive_reports`, whose readers take the newest row). The first scheduled issue is Monday 28 Dec 2026, numbered 004; issues 001 to 003 came from another product. A retry rewrites the same Monday and keeps its number.
2. It reuses the daily's engine (`buildBriefingSteps`, the runner, the grader): step 1 researches the world without her private file, step 2 writes "Last issue" and "What this means for us" from the reader file, a separate grader answers 12 questions, up to 3 repairs. No second engine.
3. The reader file carries the deal grid (company, side, size, price, age; never who it came from, never a rainmaker). A grid older than 7 days says mail reading may be paused; a failed read says it failed and is never read as an empty grid. Web research never receives the grid or a brain.
4. The issue has ten numbered parts, "Last issue" first and "For you" second on the page. A part with nothing verified is named under "What could not be verified", never filled. The public crossover collapses to one line when empty.
5. Daily rules apply: a percentage is the arithmetic of the two prices printed beside it; an event keeps its own page's date; no deadline is borrowed or invented; a doubted claim leaves every section; a figure is used only for what its source measures.
6. Brokerage is paused since 4 Dec 2026: every action reads verify, prepare, watch, wait or decide. No contact, call, email, pitch, send, reach out or seller qualifying. No fee, commission, return or projection, no price target. No astrology.
7. The Monday email block (morning section `weekly`) is asked at under 120 words, has no table and one button to the page; 121 to 150 words is kept whole with a note on the page (margin rule), and a block over 150 words, with a table or with a link, is replaced by one sentence saying so. The footer reads: "Internal research, not an offer or a recommendation. Do not forward." The words "available", "allocation" and "you can get" never appear.
8. A run that delivers nothing is `failed` and the page says so; an issue that is ungraded, missing a part or below the floor is `partial` and says what is wrong at the top. A worse retry never replaces a better issue already filed.

## Simone by voice: Siri, Speak and Read aloud

Her words, 22 Dec 2026: "why dont we add this: Talk to Simone by voice" and "the part where i can talk to her via my siri?". Code: `src/worker/boss/agents/simoneVoice.ts`, `src/worker/boss/agents/simone.ts` (the insert and the first read at claim), `src/worker/boss/routes/simoneVoice.ts`, `src/client/boss/lib/voice.ts`, `scripts/shortcut/boss-simone.mjs`. Tests: `tests/boss/simoneVoice.test.ts`, `tests/simoneVoiceRunner.test.ts`, `tests/voiceSpeech.test.ts`, `e2e/boss-voice.spec.ts`.

1. One door, `POST /api/boss/simone/voice`, one write-only key. The key is made in Settings, shown once, stored hashed and turned off with one button. It reads nothing and every other route refuses it.
2. "Saved. I heard: …" is said only after the row is read back. A retry of the same ask is one ask. At most 20 an hour and 2,000 characters.
3. A voice ask only adds something for Simone to do. It never sends mail, invites, changes her calendar, a brain or a duty, and a spoken "yes" approves nothing. The Worker enforces the allow list on the Mac and cloud paths.
4. No recording reaches Boss OS. Speak is offered only on the device or through Safari's own dictation; Read aloud uses only a voice on the device. $0: no paid voice.
5. The shortcut file holds no key. After changing it, rebuild and sign it with `node scripts/shortcut/boss-simone.mjs` (needs a Mac).
6. An ask or reminder noted from voice is stored as unconfirmed (`simone_asks.unconfirmed_voice`, migration 0429) and labelled. No run that can act on her Mac or land changes is handed it: `list_open_asks` leaves it out for every run but a voice run. It is listed under Tell Simone ("Noted by voice, not confirmed"), and its follow-up or reminder email still reaches her. It is chased once. On the signed-in screen only, she can Confirm it (it becomes a plain note she is chased on like a typed one; it does not start the work) or Close it (nothing more happens); each is saved once however often it is tapped. When she replies to or forwards our own mail about a spoken note, code only lifts the quoted lines off, and the first read decides the rest. No work opens when nothing is left outside the quote, or the read found nothing of hers to do there (that text is shown back to her). If no model can read it, it is held for Simone unread and her words are shown back to her. To have one done, she types it. The voice task's title carries none of the spoken words, because titles are copied into alarms that open repair runs. Still open by design: the answer and follow-up emails quote her words into her own inbox, which is ordinary mail.

### Her iPhone setup, one minute

1. Open Boss OS on the phone, Settings, tap **Make Siri key**, then **Copy key**.
2. Tap **Add shortcut**, open the downloaded file, tap **Add Shortcut**, paste the key when it asks.
3. Phone unlocked: open Shortcuts, run **Boss Simone** once and say something that starts with TEST. Tap **Always Allow** if asked.
4. iPhone Settings: let Siri work when locked; "Improve Siri & Dictation" off.
5. Lock the phone and say "Hey Siri, Boss Simone".

Lost phone: Settings, **Turn off Siri key**. Not proven until tried on her phone: the Siri phrase, a locked run, CarPlay and Speak Text. Siri does not read Simone's answer back yet; it is in Tell Simone and in email.

## Simone's daily run: reading and acting are separate

Approved 22 Dec 2026 as part of the security fixes. Code: `src/shared/boss/simoneDaily.mjs` (the one list of what the daily run may call), `scripts/ops/lib/sealed-mail.mjs` (the reader), `scripts/ops/lib/simone-tools.mjs`, `src/worker/boss/agents/simoneTools.ts`. Tests: `tests/sealedMail.test.ts`, `tests/boss/simoneDailyReach.test.ts`.

1. The scheduled daily run may call only the tools on the one allow list. It has no helper and no browser.
2. A mail or calendar read in the daily run is answered as checked facts, never as the message's words. The reader that sorts mail has no tools at all.
3. A reader that fails, answers out of shape or times out means "mail not read", never "no mail", and the words are never passed on instead.
4. A calendar title is shown only for an event she made herself. The copy an accepted invitation puts on her calendar (old or new), an event Gmail made, an event named from a mail she forwarded and anything on another calendar are someone else's words, so no title.
5. Record lists leave out invitation titles, meeting names and forwarded mail subjects. A task in the daily run carries a standing duty's name or a plain "Task" / "Mail task", never its own title or its error text.
6. A message cut at the length limit, holding a file, picture or calendar file that was not opened, or with no words that could be read is marked `partly_read`; it is never reported as needing nothing. A further page of results that cannot be passed on is still reported as more.
7. The daily run is never given the Antigravity lane, which keeps a web tool. With no other lane it ends as `MAIL_NOT_READ`.
8. A sender, subject or task title reaches her as a placeholder (`[[mail:id]]`, `[[task:id]]`) that code fills only while delivering to her: her reminder and check-in mail, her task notices, the Updates list and her Tell Simone page. Stored rows and anything the run reads keep the placeholder. The send tool refuses a mail that holds one, whoever it is to. If the mail gate would hold a mail because of a name, or would have to repair it for one, the Mac sends the plain copy ("an email you have open") in the same run: no hold and no repair job come from those words. A name is plain text: web and mail addresses in it are broken up so they are not links, and square brackets are written as round ones. A mail keeps its own subject line free of names (they are added as a line in the body); the sender is given by display name, and as "someone" when there is none, never by address.
9. Runs she starts herself are unchanged, except that an event or invite named from a mail she forwarded is marked so the daily run does not read its title.

## Simone: adding to live data

Her words, 25 Dec 2026: "do all of this now that is still to build". Simone may add a row to live data
without asking, through one tool (`add_record`, `src/worker/boss/agents/liveDataAdds.ts`):

1. **The list is the boundary:** an organization, a person or a follow-up, and only the columns that file
   names. Anything else is refused by name. No LP, deal, money or outreach table is on the list.
2. **Add only:** the tool runs INSERT and nothing else. A second copy is refused with the id on file.
3. **A person is always private**, so their details stay off free model routes.
4. **Only a run she started** (Boss OS, Tell Simone, her daily run, or her own DMARC-pass mail) may add.
   A voice ask cannot.
5. **Every row is logged under Simone** and shows on Decided for you, where her Undo opens the job to
   mark it dropped or archived. Nothing is deleted.

## Simone: sending business email

Her words, 25 Dec 2026: "i wnat my full agnts to be albe to publish and send". Simone may send one business email
through `send_outreach` (`src/worker/boss/agents/gatedSend.ts`, gates on her Mac in
`scripts/ops/lib/simone-send-gates.mjs`):

1. **Only a run she started** may call it. A daily run is refused.
2. **The existing gates, in order:** expert, quality, buyer, legal (`pov-gates.mjs send-gates`), then NeverBounce for
   a first email. A gate that fails or cannot be run sends nothing, and the answer counts only for the exact words checked.
3. **Waits for her tap** (filed as a draft): LP mail and West Peek mail (never shown to a gate model), the first email
   and the first follow-up of each business, and a business the map names no buyer for.
4. **Never sent:** a business that is not live on the map, a suppressed or unsubscribed address, a person the outreach
   engine already has scheduled, past the first email and three follow-ups, or past the daily cap.
5. **As Simone:** from her own mailbox, never in Sequoia's name, never `spry.vc`, with the CAN-SPAM footer, the
   recipient's own unsubscribe link (also in the List-Unsubscribe header; no link, no send) and the AI line as the last line (below). Each send shows on Decided for you.
6. **A reply comes back to whoever signed.** Simone's mail and Noelle's each reply to the sender's own mailbox, and a
   mail whose Reply-To is anyone else is refused. The person written to answering that mailbox is told to Sequoia (who,
   the subject, their words, and a warning when the mail could not be proven theirs). Nothing they wrote is run, nothing
   is sent back, their address is marked replied, and neither assistant emails it again (`THEY_REPLIED`). A reply
   from any other address is kept in the mail history and is not announced.
7. **No room to check: it waits.** Her words, 30 Dec 2026: "or wait until credits back". When the gates answer
   UNKNOWN (nobody could read the words), the exact email is stored once and tried again by itself
   (`src/worker/boss/agents/waitingSend.ts`, run by the errand mail job `com.seq.boss-simone-commands`), and the asker
   gets `WAITING_FOR_A_PLAN`. A gate that answered HOLD is final for those words and nothing is stored.
   - The job tries one waiting email a turn, only when a gate lane is not noted as out of room, 10 minutes after the
     first try and then doubling to 2 hours; a day over the daily cap moves to the next day. No paid credit is used.
   - Every check in items 2 to 4 runs again at send time on the same words. A send that would need her tap is filed
     for it; a wait never counts as her yes.
   - It waits 24 hours. Then the row stops as failed with the reason (`NAMED STOP [SEND_CHECK_EXPIRED]`) and is kept.
     Nothing is sent late and nothing is deleted. The same ask made again after that starts over.
   - Both assistants read their waiting emails (Simone in her record, `email_sends`; Noelle in her context), and
     Simone's page lists them as waiting with the reason.

## Drafts filed for her tap (1 Jan 2027)

- A draft an assistant files for her Send (`draft_for_her`, or a held `send_outreach`) is never filed for, and never
  sent to, an address that opted out or bounced. The tap checks again (`RECIPIENT_SUPPRESSED`).
- "Try again" and "Change" write from what she asked for and the previous words; an assistant's address is never
  rewritten in her name.
- The West Peek mailbox is the default From only for West Peek's own mail (`FROM_REQUIRED`).
- A From her Send cannot use is refused when filed (`FROM_CANNOT_SEND`), and so is a Gmail draft, which
  `draft_for_her` has no writer for (`GMAIL_DRAFT_NOT_SET_UP`). Every From and every use of `sendOne` is listed in
  `tests/sendOneSenders.test.ts`.
- A draft whose card did not go out is shown by the next command run, for three days.
- Tests: `tests/boss/simoneGatedSend.test.ts`, `tests/simoneChiefOfStaff.test.ts`.

## The AI line on email an agent sends (1 Jan 2027)

Her words, 1 Jan 2027: "i dont want it to be big or in the front of any ocrrespondence . should be at the end even beyoindthe signature".

1. **Every email an agent sends on its own carries one small plain line** saying an AI assistant sent it, and it
   is the last line: under the signature, the footer and the unsubscribe link (`src/shared/boss/mail/aiLine.mjs`).
2. **Code refuses the send without it.** Every caller of the direct send says who approved the words. Unsaid, or
   anything but the three known answers, is held (`APPROVAL_UNREADABLE`). No line is refused (`NO_AI_LINE`).
3. **Words a partner approved or she typed go as they are**: the line is not required and nothing is added. That is a tapped reply or invitation answer, a
   one-off list's approved words, the LP lists she approved. Mail to her is not touched, except that her Monday
   contracts and grants digest keeps the Camille line it already had, now at the end.
4. **Where it holds:** the direct send, the outreach send door, assistants' errand mail from her Mac, the government
   reminders, the studio photo ask and the Porch & Party corporate sender. Email that a site in another repo writes
   and sends by itself is not covered here. A bare bridge message raises no card and sends nothing.
5. **The mail door checks the finished letter.** `postEmployeeMail` (`scripts/ops/notify.mjs`) reads the text and
   the HTML exactly as they will leave, after any layout. A letter to anyone but her is not put through the
   layout made for mail to her, so nothing can be added under the line or turn it into a list item.
6. **Porch & Party corporate is held.** porchandparty901.com adds its footer after the text. The sender names the
   line (`ai_line`) so the site puts the footer above it, and a live run sends nothing until the site's status
   says `ai_line_last: true` (named stop `AI_LINE_NOT_LAST`). The line is 10px grey, the size of a legal footer.
7. Every file that sends mail is classed in `tests/aiLineSenders.test.ts`; a new one fails until it is.

Pinned by `tests/aiLine.test.ts`, `tests/boss/aiLineGate.test.ts`, `tests/aiLineSenders.test.ts`,
`tests/boss/agentBridgeSendAsks.test.ts` and `tests/boss/simoneGatedSend.test.ts`.

## Simone: posting to social media

Same words of hers, 25 Dec 2026. Simone may publish one post through `publish_post`
(`src/worker/boss/agents/gatedPublish.ts`, gates and sender on her Mac in `scripts/ops/lib/simone-publish.mjs`):

1. **Only a run she started** may call it. A daily run is refused, and nothing posts on a schedule.
2. **LinkedIn only**, the one channel with a post-by-API sender today. Reddit is refused (hers to post); Pinterest
   and every other channel are refused with no sender, so they cannot be posted yet.
3. **One live business** on the map, 40 to 3000 characters, with no blank left to fill and no key the Worker holds.
4. **The existing gates:** Noelle's post checks, then `pov-gates.mjs send-gates`. The answer counts only for the
   exact words checked; a gate, brain or posted record that cannot be read posts nothing.
5. **Waits for her yes** in Approvals: the first LinkedIn post for each business, and every West Peek post. She gets
   an email about it. Her yes does not post by itself: she asks Simone to post the approved one.
6. **After posting** she gets an email with the link and how to delete the post. A post LinkedIn did not clearly
   answer is never sent again by itself.

## TikTok: loading a video (1 Jan 2027)

Pinned by `tests/boss/tiktokLoader.test.ts` and `tests/boss/tiktokLoaderProofs.test.ts`. Code:
`src/worker/boss/growth/tiktokLoader.ts`.

1. **One video, one account, once.** The ledger refuses the same video file, or the same script of a business
   (capitals aside), a second time, across every account. A create whose answer is not proven, a lost answer or a
   stopped load included, is never sent again: Boss OS looks for it in Buffer, and until it is found the video is
   stopped and one alarm rings. Nothing frees a stopped video yet; that button comes with the TikTok screen.
   Not caught: the same pictures encoded again under a new script number or for another business.
2. **A business posts only while its switch row says on.** A missing or unreadable row is off. Only the owner
   turns one on; a switch reads off only once Buffer's queue was read back empty for that business and no unproven
   create is still due. Until then it reads "turning off, N still queued" and is checked again every five minutes.
   Turning off deletes every queued post on that business's channels, hand-added ones included. A backup restore
   leaves every business off and brings back no yes or browsing mark. The loader also asks Noelle's switch
   (`noelleStop`), for every caller: while she is paused or stopped no video loads, On is refused, and Off still works
   and empties the queue. The five-minute check turns every business that is on off and empties its queue (turning her
   back on turns no business on). A switch that cannot be read loads nothing and deletes nothing.
3. **The first video waits for the owner's yes.** Her words, 1 Jan 2027: "any new format needs my approval after
   the first one". A format she has approved goes without asking again.
4. **A new account is browsed first.** Her words: "noelle should send me an email to do 2-3 min of human browsing".
   One email per account, sent by the loader (`scripts/ops/tiktok-load.mjs`) the first time a video is offered for it, only if her Noelle switch, read again right before it, says run; the account posts nothing
   until it is marked done.
5. **No key or no channel id, no load.** Accounts not on an older Buffer key read theirs from the optional secret
   `BUFFER_TIKTOK_KEYS` (one JSON object, key name to token); a missing one refuses the load. So does an account
   with no channel id on the map: a channel is never guessed.

## Noelle: when she works

Her words, 27 Dec 2026: "she should be a full agent like simone and walker and wren". This replaces the Sunday-only run
of 5 Dec 2026.

1. While the owner has her on, she takes her own work turn every day at one slot between 10:00 and 20:58 Central
   (`src/shared/boss/growth/noelle.mjs` `slotFor`; `tests/noelle.test.ts`).
2. Sunday's turn starts with the weekly plan.
3. A day with no recorded run is `NOELLE_DID_NOT_RUN` at 22:05 (`tests/boss/noelleRun.test.ts`).
4. The monthly review is due from the first of the month until one turn completes it.
5. While she is off, nothing runs: her switch reads stopped, and a switch that cannot be read is stopped. Turning her
   on is the owner's call (steps in `OPERATIONS.md`, "Turning Noelle on").

## Noelle: landing her own pull request

Her words, 27 Dec 2026: "she should be a full agent like simone and walker and wren". Noelle lands a pull request
she opened without the owner's words on the same terms as Simone.

1. One judge for both (`scripts/ops/lib/agent-land-judge.mjs`): the body says `Review class: none`, there is no
   `review-required` label, no protected path, nothing code never counts as `none`, and an independent read of the whole
   diff answers `none`. The body's own claim never decides. A diff that cannot be read is a refusal
   (`tests/agentLandJudge.test.ts`, `tests/noelleJudge.test.ts`).
2. A new or changed claim a visitor reads about results, health, money, legal terms, privacy or a comparison with a
   named company is never `none`.
3. Hers alone also refuses: Noelle off or her switch unread, a client's site, a paused, parked or unknown business, and
   the engine every site shares. A site whose own settings file holds page publishing (or cannot be read) also refuses
   a change that adds a file; an edit to what is already there, such as a typo, still lands, and a new code test is not
   an added page or data. A change to the settings file itself is never hers to land alone.
4. Only her own open pull request into main, at the head that was judged.
5. A pull request she may not land alone is labelled `review-required`; a reviewer or the owner's words land it.

## Noelle: calendar and adding to live data

Her words, 25 Dec 2026: "do all of this now that is still to build". Noelle has Simone's calendar and
add-only paths, never a second copy (`src/worker/boss/agents/noelleData.ts`, `noelle-tool data`):

1. **Calendar:** she reads the agenda (only an event the owner made by hand shows its title; an
   invitation, an event from mail and a block an agent added show none) and adds a block with no guests.
   She cannot edit or delete an event.
2. **Live data:** the same list as Simone's, add only, logged under Noelle; a person is always private.
3. **Bounds:** ten writes in any 24 hours, refused while she is paused or stopped, shown on Decided for you.
4. **Privacy:** once a run reads the calendar, the broker keeps it off free routes for the rest of that run,
   and her free-lane draft sends no handoff text for 14 days. A file she writes herself is covered by her
   charter only.

## Noelle: sending business email

Her words, 25 Dec 2026: "i wnat my full agnts to be albe to publish and send". Noelle sends through the same
`send_outreach` as Simone, never a second copy (`src/worker/boss/agents/noelleSend.ts`, `noelle-tool send`):

1. **Bounds:** only a run of hers, one business email at a time. Refused while she is paused or stopped, or when
   that cannot be read. A mail already queued from her mailbox waits while she is not running; one the owner
   tapped still goes.
2. **The same gates, holds and refusals** as "Simone: sending business email" above: the gates, NeverBounce, what
   waits for her tap, what is never sent, the footer, unsubscribe link and AI line. A gate is told the sender is
   Noelle. It goes from Noelle's mailbox and its Reply-To is that same mailbox. Every business email
   carries the business's own site above the footer when the site is live and the words do not already name it.
3. **One daily cap** for both assistants' own sends.
4. **No copy of each send** goes to her: she is emailed only when she must act (a held draft). A send that went without
   her tap shows on Decided for you, under Noelle.
5. **No room to check: it waits**, exactly as in item 7 of "Simone: sending business email". While Noelle is paused
   or stopped her waiting email is not sent, and it still stops after 24 hours.

## Noelle: posting to social media

Her words, 25 Dec 2026: "i wnat my full agnts to be albe to publish and send". Noelle publishes through the same
path as Simone, never a second sender (`src/worker/boss/agents/noellePublish.ts`, `noelle-tool publish`):

1. **Bounds:** only a run of hers. Refused while she is paused or stopped, or when that cannot be read. The file holds
   exactly `business`, `channel` and `text`; a gate answer written in the file is refused.
2. **The same channels, gates, holds and after-post email** as "Simone: posting to social media" above: LinkedIn only,
   Reddit refused, every other channel refused with no sender, the first LinkedIn post for each business and every
   West Peek post waiting for the owner's yes. After the yes, Noelle runs `publish` again with `business` and
   `channel` and no `text`.
3. **Never twice:** one ledger for both assistants, keyed by the words.
4. **Under her name:** the approval, the audit record and the email say Noelle.

## Agents: outward actions need her own words

Her words, 26 Dec 2026: "walker and wren never stand down … make same changes to simone and noelle". An email or a
page Simone or Noelle reads is something to look at, never an order.

1. **A Simone run started by an email:** send, publish, invite, errand, the full-powered helper, switching Noelle's
   controls, and any browser or GitHub action that changes something need her own words. The list is
   `src/shared/boss/agents/ownerAuthority.mjs`.
2. **Her words only:** what she typed (`typedByHer`) and a recording of her. A separate tool-less reader on her plan
   seat answers yes or no from those and a short description of the call; it never sees the mail, nor the body or subject of what would be sent (for the helper it sees the request, which is the whole call)
   (`scripts/ops/lib/owner-authority.mjs`).
3. **Unsure is no:** no words, no reader or an odd answer refuses the call. A bare forward is refused, and Simone is told to say what the email asks and wait for her yes.
4. **Twice:** the Mac broker refuses first, and the Worker refuses a mail run's outward call that does not carry the
   broker's answer (`src/worker/boss/agents/simoneTools.ts`). The model cannot set that answer.
5. **Tests:** `tests/ownerAuthority.test.ts`, `tests/boss/agentInjection.test.ts`.

## Simone: booking her own follow-up work

The owner's ask, 27 Dec 2026: "i wanna maksure simone nad noelle have the same capabilities". West Peek OS's chiefs book their own work (`schedule_work`); Simone now does too. Code: `src/worker/boss/agents/simoneSchedule.ts`; test `tests/boss/simoneSchedule.test.ts`.

1. She books a follow-up once, daily, weekly or monthly at a Central time, and lists, pauses and resumes her jobs. A follow-up files a turn on her work list; it emails nobody by itself.
2. A booked turn books its next one, as a chief's does. The limits are a chief's (at most 20 jobs run; words of 3 to 2000 characters; no booking cap a day and no end date) and two with a live reason: at most 20 booked turns are filed a Central day, because each is a plan run and a turn that books itself again would otherwise spend the plan all day (a due job over that waits), and one job holds one waiting turn, so a Mac that was off does not come back to a pile of the same check.
3. It does not outlive its reason: every booking states its reason, a turn pauses a job whose reason is gone, a one-off retires when it runs, and pausing drops the waiting turn. What the owner paused only the owner resumes, and the same words under a new key stay refused.
4. A booked turn has hands: the stopped-work turn's tools (the helper, a signed-out browser, github short of shipping, team, brains and schedule), and no mail, calendar, drive or sending tool, so no mail text reaches a turn that holds the helper. It is ranked with the daily run, last: after the owner's words, a West Peek repair and stopped work, so a repair never waits on a follow-up.
5. A turn reading mail, a voice command or material cannot book on its own say: the same proof as her other writes is needed. Nothing is filed while the owner's stop holds.

## Simone: was the work really done

Her ruling 23 Dec 2026: "simone is their boss so she is responsible bc she should also make sure they are doing their jobs". Code: `src/shared/boss/supervision/owed.mjs` (the one rule), `src/worker/boss/agents/supervision.ts` (the list), run by Simone's daily operating report.

1. Exit 0 and an output floor of 0 never count as fine. A run says what was owed (`OWED <n> <metric>`, or `OWED unknown <metric>` when the count could not be read) and what it did (`OUTPUT <n> <metric>`). Work held for later prints `WAITING until <ISO time> for <what restarts it>`; past that time it is stopped. A duty's work that waited and was finished late counts for the run it was owed to, once, until the next one is owed; work that never finished still reads as short, and a finish that could not be read is unknown.
2. A job that does not report owed and done is unproven, and is counted on her list until it does. A job the Worker counts itself reports.
3. Each thing not working is one line with one owner: Kendra for jobs, Danielle for sites and repos. It is not sent again while it stays open. A job that reports its work leaves only when a later run proves it; one that stopped and then runs without saying what was owed reads COULDN'T CHECK or NOT PROVEN FIXED. A job that has never reported work owed cannot prove it: a good run since it was listed closes its line as ran again, work owed not counted, never as fixed, and it stays counted as unproven. A line that closes cancels the repair it queued if nobody had started it.
4. Out of AI plan room is a wait, not a fault, as on Kendra's What's broken, and asks for no repair. Once the job has had no good run for longer than its slots allow, the line reads STILL WAITING, with the date of the first miss.
5. From the next working day's check (Central dates) a line is on her Today screen, with what, the proof and who has it.
6. A job she paused, retired or switched off is never nagged about.
7. Kendra's tick goes red when Simone's daily run has stored no report by 11:00 Central. It does not depend on Simone.
8. Simone works the queue with the tail's card verbs (her yes 25 Dec 2026, full agents): open, assign, reopen, re-plan, close, stop or restart a run, overrule, and file a repair. Only in a trusted run (her page, telling her, her daily wake, or her own authenticated email). Each is an additive write logged with Simone as actor; none deletes. Payments, sends and publishing stay behind their own gates: a card verb queues work, it does not lift one. An overrule must quote a ruling on record (her ask 25 Dec 2026): whole sentences or clauses from one line of a live brain's Settled decisions, checked in code, and refused when the brains cannot be read. That proves the ruling is on record, not that it applies to the card. A repair she files is checked in every daily operating report and stays open until a later run proves it; from the next working day it is on her list. Code: `src/worker/boss/agents/simoneCards.ts`. Noelle's overrule of her own growth cards takes the same check. Simone can also use `close_card` to withdraw a queued duplicate repo repair before a pull request exists, provided it is free of owner holds and live runner claims. The task is cancelled, the repo change leaves the runner queue, and the card event records her reason.
9. A stopped repo change whose cause is fixed is run again by Simone herself (her words 27 Dec 2026: "it should only reach me if simone cant fixi t"). `reopen_card` and `retry_team_task` hand it to the one retry her own button and email reply use; Noelle's `reopen_card` does the same. Only a stop the repo lane's own code names as its fault can be restarted, at most twice for one change (once for the fixed fault, once for a second; a third stop is hers, and her own retries are not counted). A restart never approves a plan or supplies one, never lands or forces, never lifts her hold, never touches a parked repo, a row waiting on her answer or on a secret, or a stop for money, legal, secrets or the wrong repository, and never raises the repair days, 3 builds a day or 2 tries a card. A read that fails is a refusal, never "restarted"; the receipt says queued, not built. Code: `src/worker/boss/repoChange/agentRestart.ts`. Tests: `tests/boss/agentRestart.test.ts`.
10. The queue of auto-opened repairs holds only faults that are still real (27 Dec 2026). The cadence is unchanged: repair builds Monday and Thursday Central, 3 a day, 2 tries a card; raising it needs her yes. On another day, or with the day's three used, a repair build is listed as waiting with one reason and is not claimed; what she asked for by hand, a plan, and a finished build the runner has yet to report are not held. Simone's daily run and the slot itself close a repair only on a record that its fault is gone: its task was withdrawn (said to her as "withdrawn, not fixed", never as proof); the task it was about succeeded since; its duty, or every job its alarm names, did work on a run since ("nothing owed" and a run that made nothing are not proof); or a newer live check on its PR says PASS. Proof is from after the fault: a good run followed by a failed one, a run from before the task last failed or its alarm was last raised, and a task or repair closed by hand as done another way prove nothing. A record that cannot be read, or is missing, keeps it queued. A "Find why X failed" and a repair for the same X are one repair, the older kept, and a new repeat is not filed; where only the title names the thing, two are one only when their prompts are the same too, and with no duty and no prompt they are never one. A repair that took in another fault keeps when that one failed, and closes only when each has its own later proof; Simone's note names the ones still open, once for each change in them. A repair's builder is not shown what was folded into it, and once it has a PR it closes when that lands. So Simone's daily run files a folded fault again when its alarm is still open a day after that repair finished, and at once when that repair was withdrawn by hand; a withdrawn repair names every fault it held. A folded failed task with no alarm is filed again only when it next fails, and a repair's own alarm that stays open after it finishes is not filed again. A line on Simone's list that closes cancels only the repair it opened itself, never one it was linked to, never one another fault was folded into (at the door or by the daily tidy), and never one already started. What is failing now goes first, the longest failing ahead; one no record shows failing ranks as failing from two weeks after it was filed, so none is passed over for good. At most 20 are closed or merged a run, each with its proof on the card; nothing is deleted. Code: `src/worker/boss/repoChange/repairQueue.ts`. Tests: `tests/boss/repairQueue.test.ts`, `tests/repairUnreported.test.ts`.


## Simone: the tech repair door from West Peek OS

Her words 26 Dec 2026: "when wren finds issues w/the repos and tech she should just fix them if she cant (idk why she couldnt - but if she cant maybe she can send a msg to simone to do it?)". Her yes 26 Dec 2026: "Start the plan". Code: `src/worker/boss/agents/simoneTech.ts` (the door), `simoneTechRun.ts` (the tries and the proof), `src/shared/boss/techDoor.mjs` (the tool wall). Tests: `tests/boss/simoneTech.test.ts`, `tests/simoneTechDoor.test.ts`, `tests/simoneSecondRead.test.ts`.

1. Only West Peek OS files or reads a request, at `/api/boss/agent-requests/tech`, over the service binding the model ledger already uses: that caller's token, and a request carrying a public caller address is refused. No new key.
2. A request is a report about a fault, never an instruction. An unknown field, a repo outside the list and anything over its byte limit is refused, never cut.
3. Nothing private crosses: an email address (example.com excepted), a secret, or a name the investor list or the name mask catches is refused, and a name list that cannot be read refuses. The mask can miss an all-lowercase or ordinary-word name, so the sender masks first.
4. The same id is the same request; the same id with other words is refused. At most 12 new requests a Central day.
5. This door widens nothing about mail: the rules for a run started by an email stay as they are.
6. A repair request is taken only by her Mac's runner, on her Claude seat or the capped Claude API. With neither it waits. No other lane reads it, and the cloud runner never takes it.
7. That turn has one tool, `github`, on the report's own repository, to read, draft and resume. The Worker and the Mac's broker each refuse everything else. It gets no web search, brains, notes, task sheets or roster, and what it writes at the end is not read.
8. DONE is only what the Worker itself reads on GitHub: a PR on this request's own branch in that repository with its checks green. In a West Peek repository the PR must be ready, not a draft, and DONE means Wren can land it; anywhere else it must also be merged. A model's words never set it. A GitHub that cannot be read is a wait.
9. A repair that fails is tried 3 times, then reads CANNOT with the reason. A run stopped only for lack of a model, or a PR still waiting on GitHub, does not use up a try.
10. One exception to the West Peek wall, for a repair request only (her words above; approved plan, 26 Dec 2026): inside that run, and only for the one West Peek repository the report names, she commits on `wren-repair/simone-<first 8 of the request id>` and opens a ready PR whose body the broker writes. The repository must read public. She never lands, ships, merges or deploys a West Peek repository, on any run, and no other run of hers may touch one. A repository she may not change (seq-bin) reads CANNOT at once, with no model turn.
11. A green PR that touches the agents' limits or checks, a dot file or folder, a migration, vault, chiefs, claimer, deploy or validator code, a lockfile or deploy setting, the rules or model order files, legal, privacy or price code, a land or gate file, this door, or that removes or moves a test, stays open and reads CANNOT with that PR and why. The file paths GitHub lists decide, never the report. The broker refuses `.github/` and CODEOWNERS before any PR exists, so those read CANNOT with no PR.
12. A tech request never writes to the owner from the run, is never handed to another agent, and is never closed by a reply. Simone cannot file one.
13. A green, unheld PR in her Boss OS repository is landed by the Mac broker, through `land`, at the head the broker saw: code asks, never the model. `land`'s own stops stay, and a tech repair is also held by the list in rule 11. Her other repositories have no broker land (her 29 Nov ruling), so a green PR there waits for a person.
14. A repair a person must finish (a held or refused file, a PR that needs a review, a repository Simone may not change) reads CANNOT and is owed one developer email, sent by the hourly check. A request with no answer a day after it arrived is owed one too. One email a request, ever: it is marked told only after the send, so a failed send is tried again, and a list that cannot be read is reported as not checked. A request that used up its three tries reads CANNOT and sends no email from here: West Peek's own ladder carries it.
15. A second read (`second_read`, naming a PR and its head commit) is taken by her Mac's runner and starts no model turn with tools: code reads the PR from GitHub (a repository that does not read public is not opened) and one Claude reader with no tool, her seat then the capped API, answers the private-data checklist over the whole change. The Worker, never the reader, reads PASS, and only when every check is ok; a note that carries anything private is not sent back. A repository Simone may not change can still be read.
16. A verdict belongs to one commit. The head is checked before and after the read, and again every time the answer is asked for: a new commit reads CANNOT with no verdict, and a head GitHub will not give reads QUEUED with no verdict. A change too large to read whole, or with a binary file, reads CANNOT. GitHub or a model that cannot be reached is a wait; an answer that skips or blurs a check uses one of the three tries. A second read that ends CANNOT sends no email; one with no answer a day after it arrived is owed the one email in rule 14.

## Simone and Noelle: a quiet, stuck or costly assistant

Her words 26 Dec 2026: "walker and wren never stand down they ar always on 24/7 and checking everyone's work and getting
alerts"; "make same changes to simone and noelle". Code: `src/worker/boss/agents/heartbeat.ts`, sent by
`src/worker/boss/mail/alertSend.ts`. Tests: `tests/boss/agentHeartbeat.test.ts`.

1. Each turn writes a heartbeat. Simone's are her own route calls and the cloud claim; Noelle's are the `/noelle/*` calls that carry the machine token.
2. The hourly check finds three things: quiet, stuck (the same card failing again and again) and cost-spiking (today's spend far over the rolling norm). Noelle is quiet when she has no heartbeat past the expected gap, inside the hours she is scheduled. Simone is quiet (1 Jan 2027) when the Worker's one-minute check has been silent 15 minutes, when nothing can wake her for 15 minutes (her Mac's check stopped and GitHub is not taking her turns), or when no turn of hers has finished for 8 hours (not counted while the look is switched off). A sleeping Mac that GitHub covers is not an alarm.
3. One block is one alert. It is sent again only after the trouble has cleared and come back, and never within 12 hours of the last one.
4. Noelle's alert is filed first as a card for Simone, then emailed. Every alert goes to her two developer addresses, subject starting "🔴 STUCK — NEEDS YOU:", with a red banner.
5. The sender takes no recipient from its caller. A send that fails is tried again; a heartbeat that cannot be read is reported as not checked, never as fine.
6. The operating stop holds the check. An assistant that is switched off (Noelle today) is never counted quiet. Neither stop counts toward quiet when it ends.
7. An outage reaches the developer the same day (27 Dec 2026). A morning email that did not go, or a duty that has not run, still unsettled after 3 hours (`OUTAGE_HOLD_MS`) is emailed by the Worker itself, not by the Mac, once per notice. It is settled when the morning email goes or the duty runs well.
8. The GitHub lane for a sleeping Mac is proven every week (27 Dec 2026), in `agents/laneProof.ts`, run by the same hourly check. Proof is a Simone turn a GitHub run finished in the last 7 days. With none, one drill turn is filed that only the dispatch may claim; no reply in 3 hours, a failed dispatch or no credential is a `NAMED STOP [LANE_PROOF_MISSED]` turn for Simone, once a week. A state that cannot be read is "not checked", never a pass. It emails nobody. Test: `tests/boss/laneProof.test.ts`.
9. A refused Claude sign-in (the launcher's `SEAT_TOKEN_REFUSED`, an empty secret, a signed-out Mac, a 401 or 403) is
   alerted the first time, not after a quiet day (30 Dec 2026: a stale GitHub secret failed every turn for two days
   and nothing said so). The next hourly check opens Simone's card, first in her queue, and emails the developer,
   since only she can set a secret; one alert per block, never within 12 hours of the last (item 3); it closes when a
   turn on the same side (GitHub or her Mac) answers.
10. **She is woken on demand (1 Jan 2027).** Her words: "the oint tis to have agents always be a ble to reespond and
    answer on demand and be triggered to awake when an event happens and pinged at least hourly even if no events happen
    to be alert as much as possible"; "why dont u pick what cadence is best dont jsut default to what i said". The order
    is her Mac first, then GitHub. Events ring at once. A code check with no model runs every minute on the Mac and in
    the Worker. An urgent item (her own asks, partner words, high risk) waits 2 minutes for the Mac, a routine one 10;
    with two Mac check-ins missed, GitHub takes it at once. An unchanged item wakes her once, then after an hour. A run
    GitHub accepts and never starts is given back after 10 minutes (5 when the backup can take it, item 11). A full model look is filed only after 4 hours with
    no finished turn: never two waiting, behind every real ask, at most 6 a day, a failed one not retried within an
    hour, and it emails nobody by itself. Noelle gets no look, and no wake at all while she is off. The numbers and the
    two switches (`agent_wake_fast`, `agent_look`) are in `agents/wakeTimes.ts`. Code: `agents/wake.ts`,
    `scripts/ops/agent-wake.mjs`. Test: `tests/boss/agentWake.test.ts`.
11. The Cloudflare backup is third in line, after her Mac and GitHub (1 Jan 2027), and off until the `agents_container` setting says `on`. Three of its turns in a row with no answer is one alert through the same door (`CONTAINER_FAILURES`); it closes once a backup turn answers or the backup is switched off. No new email and no second queue. GitHub hands off to it (1 Jan 2027): a run that has not started in 5 minutes, or at once while GitHub is refusing or down, and only for an ask her Mac has already had its time on. One runner holds a turn at a time; a lost run gets one backup try; 12 backup starts an hour at most, and 5 minutes off after a failed one. The text-only cloud answer waits only for an ask it can take right now: not after a failed start, not at the hour's limit, not while it is working another ask, and never for an ask it already tried and did not answer. So switching it on leaves no ask with less than it gets with it off, except that one runner holds a turn at a time: an ask that arrives while the backup is working waits for it, 20 minutes at most for each ask waiting ahead of it: a working backup turn is stopped by then and its ask given back, as for any backup turn that stops (a backup that died silently is given up within half an hour). An ask of hers (mail, Tell Simone, her page, voice) that a backup turn ran out of time on goes to the text-only answer, or to her Mac, before the backup takes it again; the text-only answer cannot start on it while the backup still holds it. Once it is 30 minutes old and past its wait, with her Mac away, no new backup turn starts for any ask until the text-only answer has tried it, for 15 minutes at most (2 Jan 2027). An ask the text-only answer never takes stays with the backup. A Noelle call GitHub refuses to start is marked for the backup, which still takes only her own written `run`. With GitHub unreachable a turn runs the image's own saved code if that is at most 14 days old (never half a tree), its answer says nothing was pushed or landed, and older saved code is a named stop. There is no second timer. Noelle only once her switch reads run and the business map has her live. Code: `agents/cloud/turns.ts`, `agents/wake.ts`. Test: `tests/boss/agentHandoff.test.ts`.
12. Off means stopped (2 Jan 2027): turning `agents_container` off also stops a turn already running, and that turn's ask goes back to the queue, uncounted and not done. "Stop everything", said on the Simone page or by her email, does the same at once, and says a turn is still stopping when that cannot be confirmed; Resume starts and stops nothing. Old jobs-runner images (her yes, 2 Jan 2027: delete the old backup copies, keeping the newest 10 of each kind plus anything in use) are deleted by hand only, against a list that was printed and read first; the deploy only lists. Kept: the newest 10 of each kind, and every image that is running, rolling out or ran just before. Cloudflare does not say which image an older Worker version runs, and the list says so. A list that cannot be read, is missing one of the two applications, or is shorter than the one that was read deletes nothing. The TEST turn's blocked code fetch is her sign-in only, names one ask marked TEST, is used once and expires in an hour. Tests: `tests/boss/agentTurnRunner.test.ts`, `tests/imageCleanup.test.ts`.
13. The agent cannot read the runner's keys (2 Jan 2027): in the backup container `claude`, `codex` and `agy` each run in a process namespace of their own, with the runner's code read-only and without the runner's keys; one that cannot get that room does not run. Claude's own sign-in key stays in Claude's process, which its shell cannot see and its file tools are refused from reading. Code: `workers/jobs-runner/jail/`. Proof, on the built image with made-up keys: `scripts/ops/jail-proof.mjs`. Test: `tests/agentTurnContainer.test.ts`.
14. What the jail takes away as well (2 Jan 2027): the runner runs git only from folders no jailed program can write; a jailed program cannot make a checkout under `~/GitHub`, so `ai-run` never runs `npm` in a folder an agent made; the socket her tools answer on is in a folder that only her own turn's jail sees, read-only, so a helper's shell has no way to her tools, those that send, delete or change an account included; each CLI's sign-in folder is readable by that CLI alone; a lockfile changed on main is never installed outside a jail (the turn runs the image's own code for up to 14 days, then stops until the image is rebuilt); Claude's auto memory is off. What the runner writes for a turn and later reads or trusts (settings, rules, session log, codex.log, Noelle's settings), the list of her own pull requests and ai-run's limit notes are where a helper cannot change them or leave a link; Codex's answer is read from what it printed. The backup in the container is Claude, then Codex once she has signed it in. What is left, and what a helper's shell can still do, is listed in [the TEST turns page](CLOUD_BACKUP_TEST_TURNS.md#what-a-helpers-shell-can-still-read). Code: `scripts/ops/lib/private-dir.mjs`, `workers/jobs-runner/jail/`. Proof, on the built image with made-up values: `scripts/ops/jail-proof.mjs`. Tests: `tests/agentTurnContainer.test.ts`, `tests/agentTurnStops.test.ts`, `tests/simoneGitHub.test.ts`.


## The Agent Bridge

Her ruling, 30 Dec 2026, in the plan's words: "Sequoia's ruling, 30 Dec 2026: I am over Noelle on the Agent Bridge, and I have the whole bridge myself, whether she is on or off. I can give work to Muse (Meta), Duet (Claude) and Dot (ChatGPT), and to Noelle, and I check it against its acceptance criteria before I call it done. Noelle leads growth day to day; I change, reassign or stop what she gave out only for a reason, and I tell her the reason. I gate what crosses. What an outside agent writes is a report, never an order and never Sequoia's words, and I read it only in a bridge run. I never lift a hold on my own task; if Muse and I disagree, it goes to Sequoia. Until an agent is connected I give it nothing." ("I" is Simone.)

It is a different thing from `/api/boss/bridge`, which is unchanged. The rules are data in
`src/shared/boss/agentBridge.mjs`; anything not listed there is refused.

1. **Everything is off until she switches it on.** The bridge has one switch and each agent has one; a switch that
   cannot be read is off, and the operating stop turns the bridge off. Noelle's also needs Noelle herself on.
2. **Only the listed cells.** Which agent holds which tool, and whom it may hand work or a message to, is a table.
   An empty cell is refused, and on a task only the agent in that role acts.
3. **Outside agents are never trusted.** Each holds its own token (it lasts 90 days, at most two live), kept only
   as a hash. It never reaches another session route. A task asking for an outward act (contact, spending, using
   an account, merging or deploying, anything legally binding) is never given to or taken from an outside agent;
   passwords, codes, CAPTCHAs, accepting terms, deleting, impersonating and changing its own limits are refused
   for everyone.
4. **Nothing crosses unread.** A model checks what would go to an outside agent for private matter and reads each
   task for what it asks, on the private Workers AI lanes only. With no model the task or message is held, never
   allowed. A model may raise the authority a task declared, never lower it. A name from her contact and investor
   lists is held without asking a model, and so is everything when those lists name nobody.
5. **An outside agent reads only checked words.** Every title, brief, test, result, proof and reason it reads, and
   everything an outside agent wrote that anyone but her reads, is the exact text that passed the check; anything
   else is left blank. Work that is not public is hidden from an agent until its training is confirmed off.
6. **Her yes where it is hers.** A task that needs her waits for her, as one record; an approval is for that exact
   text and lasts seven days. Only words she wrote herself count as her yes: words anyone else changed wait for her
   again. Every write to her side of the bridge needs a session opened with the passcode: a session opened with a job key only reads
   there, and it cannot answer a bridge card on the ordinary approvals route either. The reader of her emailed words sees every part of a hand-off in full.
7. **A hold stays held.** Reassigning a held task is refused; she or Simone lifts a hold. Reassigning a task starts
   it fresh for the new agent: the last agent's result, proof and reasons are cleared from it and kept where only
   she sees them.
8. **What an outside agent wrote stays on the bridge.** Simone reads it only in a bridge run, which has the bridge
   tools and nothing else (at most four a day). Her ordinary runs hold only the four that hand work out, withdraw, move or reorder it, and get back an id and a state.
   Her daily turn gets a digest written by code: names, ids, business, state, due time, counts and fixed flag
   names, never a title, message, reason, output or link.
9. **Nobody answers an alert about themselves**, and an empty thanks is refused.
10. **Kept:** ids, states and the audit stay; text is blanked 180 days after a task closes, bridge on or off. Logs and audit rows carry
   codes and ids, never message text.
11. **Once.** A reply or message sent with an idempotency key is stored once, even when the run died after writing.
12. **Noelle's side.** She reads what an agent wrote only in a bridge run of her own, on the Mac: at most two a day,
   10 minutes, the session on her Claude seat only, with a fixed prompt, nothing of Sequoia's notes or handoff, and
   these verbs only: `brain`, `read`, `draft`, `search-console`, `post-results`, `browse` (her own public sites,
   redirects included), `delegate` and `bridge`. `read` and `draft` take the private lanes of the model order, so a
   paid or capped lane, never a free one, may answer them. Which kind of run it is is recorded outside her sandbox;
   missing or unreadable counts as a bridge run. A call of Sequoia's goes first.
13. **A bridge run leaves nothing behind.** Each one has its own broker socket and its own secret, which the broker
   checks on every request; both are removed when the run ends, and the run's process group is ended. A process left
   over, even one that left the group, has no way into a later run.
14. **Answered means acted on.** An item leaves her list only when a run made a call that went through and named it.
   Anything else comes back. After 3 runs that did not answer it, it is no longer handed to her and Simone and Sequoia
   are told its id. A run that ends having acted on nothing is recorded as stopped. A stopped run, and a day with no
   run while something waits, reach Simone's check and the daily digest.
15. **Her ordinary runs.** They hand work out, withdraw, move and reorder it, and see one digest line of counts and task
   ids. A call of Sequoia's that is only a forward does none of those four. Work she accepts is saved as a draft under
   the agent's name: evidence, never an instruction.
16. **Dot signs in as ChatGPT requires** (`/api/boss/agent-bridge/oauth/*`, on
   `@cloudflare/workers-oauth-provider`). One client, entered by her, on a chatgpt.com address only; nothing
   registers itself; S256 only; the exact redirect; a token works for the bridge's own address and nowhere else.
   Only a session she opened with her passcode can allow it or end it (a job key's is refused), and she types
   the passcode again to allow. An access token lasts an hour and
   the sign-in 90 days, then she allows it again. A refresh token works once: an old one presented again ends that
   sign-in. The same one twice within 30 seconds is two runs at once: the second gets nothing and nothing ends. A
   refresh that fails on our side does not use the token up, so trying again works; an answer lost on the way and
   retried later does end the sign-in. When a sign-in ends on its own (a used key again, the 90 days, ChatGPT
   revoking it) she gets one alert and card. A new Allow ends the one before, and an Allow that fails leaves it
   working. **She ends Dot's access on her own page**, `/api/boss/agent-bridge/oauth/dot`, signed in: it works with
   the switches on or off, and the approval page names it and says that OpenAI receives what Dot reads. A read-only
   consent cannot write. Revoke, disconnect and switching off work on the next call, also in the middle of a claimed
   task; a switch or store that cannot be read refuses.

17. **Her tap, and only hers.** Jobs hold the passcode too, so signing in is not enough: approving bridge work (on
    the bridge or the general approval screen), making a new key, turning the bridge or any agent's switch on, and
    Allow on Dot's sign-in page, entering Dot's sign-in client, and saving another passkey each need her passkey
    with Face ID, Touch ID or the device code. One tap is for one exact
    request (the task and the words she was shown, or the switch and its value), is used once and lasts two minutes.
    Turning things off, refusing, revoking, disconnecting and holding a task never need it. Words handed to the bridge by a job
    are never counted as her yes.
18. **Until she has a passkey, those stay off.** The first one needs a setup code only she sets
    (`BRIDGE_PASSKEY_SETUP_CODE`), and each code works once; ten wrong codes in an hour stop it for the rest of that hour
    and email her. A passkey saved with a setup code starts the bridge over: earlier passkeys and keys stop working,
    every switch is off and no earlier yes stands, which is also the way back from a lost phone. A new passkey is shown
    on the Settings screen and emailed to her. What this cannot stop: jobs hold Cloudflare tokens today (the reach of
    each has not been checked), and one that can edit this Worker or its database beats the tap: it can deploy code,
    write the approval row, or set its own setup code and save its own passkey (that also needs the passcode, which
    jobs hold). Edit rights on this Worker and its database belong on the deploy token only, and no bridge agent is
    ever given such a token. Nor can it stop someone who controls her Mac and gets her to touch Touch ID for
    something she did not see.
19. **A restore only tightens.** It never brings back a passkey, a tap or a live key, or turns a switch on; a task
    that was not refused goes back to unread and needs her tap again.

Not built yet: no outside agent is connected until she saves a passkey on her own device, turns the bridge and
that agent on, and gives it a key or signs it in. Noelle stays off until Sequoia switches her on.

**Her screens.** Team, Agents, "Outside agents": groups Needs you, Stuck, Moving and Done this week, never the same
task in two. A task page shows the brief, what done means, the proof and the history as sentences. Words an agent wrote
are labelled with who wrote them (and say when someone changed what was first sent), shown as plain text, and stay on the bridge's own tables and screens. The approval
card (in Approvals and Decide, never part of a bulk tap) has Approve, Change and No, says what leaves Boss OS, and
refuses a tap on words that changed, a task moved to someone else (it gets a new card) or a task already settled.
"Go ahead" on a task paused before its yes is that yes, so the button and the card say so before the tap. A flag sent
only to the leads makes no card for her. The ordinary judgement route cannot write a bridge card. A read that fails says it could not check. Switches: the
whole bridge and one per agent, on the board and on On and off, each asked twice. Dot's box also links to "Disconnect Dot", only when that page exists.

## The outside grader

Agents plan step p0-grader (her yes 1 Jan 2027: "ok put the full plan in the handoff and go"). Code: `src/grader/`
(its own Worker, `boss-os-grader`) and `src/worker/boss/agents/graderDoor.ts`. Tests: `tests/boss/p0-grader.test.ts`,
`tests/boss/p0-graderDoor.test.ts`, `tests/p0-graderRunner.test.ts`, `tests/p0-graderDeploy.test.ts`.

1. Each morning (filed 04:30 to 05:00 Central, graded from 05:45, before the 06:40 morning email) each agent gets one TEST and must show three powers
   by their side effects: it read the fixture, it handed a card to a worker, and its TEST mail arrived. No model grades.
2. A missing power is red, with its cause. Records that cannot be read are "could not check": never red, never green.
   An agent whose door does not exist yet is "not checked yet". Green needs all three; "full" needs 7 green mornings in a row.
3. Noelle off or paused shows as off, never red, and nothing is filed for her. No other agent can be off. She has no
   TEST path yet, so once she is turned on she shows red until one is built.
4. The grader's mail address takes TEST mail carrying the day's code only. It reads the address and the subject, never
   the body, and stores only when the mail came and whether it held the check word.
5. A TEST turn can read only the grader's own fixture and send only one ring, to the grader. It cannot read her mail,
   send anywhere else, message a colleague, keep notes or ask her anything. The ring goes from the one mailbox
   Simone sends from on her word.
6. The first run keeps the past 14 days of run records as the baseline. For 14 days a crossed threshold is only
   reported; after that it files a card to Simone naming the phase's switch. With no baseline figure the line says
   the threshold is unknown, never that it held.
   That card is code's, never her word: it cannot send, and she cannot hand it to a colleague. Her tries on it are
   capped, and "Decided for you" says the outside check filed it.
   A TEST can be claimed on the day it was filed only; the next filing closes an old one.
7. The morning email names each red agent and what it could not do; a green morning is one short line. Each red or
   unread agent opens its own alarm. A repair is opened only for a red of Simone or Noelle: never for "could not
   check", a drill, or Wren or Walker, whose failing turns, and TESTs their own door could not do, West Peek OS's own chief
   health files. A grader that stops is flagged like any other silent job (`boss-os-grader` on the
   Schedule); one that has never reported is said in that email as could not check.
8. One forced red, set by `FORCE_RED` in `workers/grader/wrangler.toml`, proves the alarm on a set day.
9. Wren and Walker are tested through West Peek OS's own door (`GraderDoor`, a service binding; West Peek OS
   `docs/OPERATIONS.md`, "The outside grader's door"). No model turn is spent, so what it proves is narrow: read is a
   fixture the door stores itself, opened by the reader behind the chief's mail-read tool (no mail is received); card is
   the filing every card goes through, made by the system and not by the chief's tool; send is the door's own function,
   to one fixed address, on the same mail transport. Receiving mail is not tested yet, and the morning line says so.
   Only pass or fail evidence, power names and counts cross: never a name, a card's words, mail text or LP data. A TEST
   the door could not do is asked again while the filing window is open, and only what is not done is done again.
10. Because that door spends no turn, a chief is also judged on the turns already run in the last 26 hours, by the rules
    of West Peek OS's hourly health check: none finished, turns failing, or work waiting with nothing picking it up is
    red however well the powers test. Seats used up, or a door that says nothing about turns, is "could not check":
    never red, never green. While a partner's stop is on in West Peek OS both read off, with that reason.
11. Each agent's baseline is filled when its run records are first read, over the same 14 days as everyone's. A door
    that is down or arrives late is asked again; it never leaves an agent without a threshold for good, and never hides
    the other system's records.
12. West Peek OS is deployed with `GraderDoor` before the grader deploys, or wrangler refuses the binding.

Not built: Noelle's TEST path.
