Watch KDP Case #51496198 for a reply and act on it.

> **RETIRED, 23 December 2026. Kept as history; nothing runs this file.** `kdp-watch.sh` stops at
> `NAMED STOP [RETIRED]` before Claude starts, and its permissions file denies sending mail.

> **RETIRED FROM THE SCHEDULE, 14 September 2026.** Six of the seven titles went Live on the 12th
> and she closed the commitment by email on the 14th. `kdp-watch.sh` now asks Boss OS whether the
> chase is open BEFORE running you, and stops if it is not — so if you are reading this, the
> register says at least one title is `blocked` again. Everything below is written for that case.
> Two rules override every paragraph that follows: **read `GET /api/boss/kdp` and the bookshelf
> before believing anything this file says about which titles are stuck**, and **never email her
> about the covers — she approved them on 9 September and they are on the books.**

**This is Simone's duty `duty_kdp_publication` in Boss OS.** She owns it; you are how it executes,
because reading her mailbox needs credentials the Claude Code runner strips from an agent's
environment. Her charter applies to what you write: draft the recommendation, never the decision.

**The canonical copy of this file is `scripts/ops/kdp-watch-prompt.md` in the boss-os repo.**
`~/bin/kdp-watch-prompt.md` is a symlink to it, installed by `scripts/ops/install-agent-launchd.sh`.
Edit the repo copy; a divergent second copy is the exact defect this system keeps producing.

## Background you need

Sequoia Taylor's KDP account (ID `A3LMPMTW4INAPT`) cannot publish. Clicking Publish returns
"Please fix the highlighted error(s) to continue" with no field highlighted. The real cause was
found on 2026-09-02: the page renders a hidden alert, present in the DOM but never shown, reading
"Account Information Incomplete — You must complete your account information to publish items."
It is an account-level block, not a title-level one.

Every account section reads complete: identity (Amazon confirmed verification by email on
2026-08-09), Business Type Individual, bank account on file, tax profile Complete at 0%
withholding. Three titles published from this same account on 1–2 September 2026
(B0HHFK6W76, B0HHHR33NQ, B0HHHLKDD4), so it worked days ago.

**READ THE BOOKSHELF YOURSELF. DO NOT WAIT TO BE HANDED A LIST.** Her standing instruction: "i
shouldnt have to tell her this in the future about the next thing; i want to be hands off." The
titles, their states and their bylines are on the KDP bookshelf, which is the only place that is
ever current — a list pasted into this file goes stale the first time a book moves, and then you are
working from a fact she has to maintain by hand. When you need the list, open the bookshelf and read
it. `GET /api/boss/kdp` also holds Boss OS's own record of the same references and is what you
report progress against.

At the time this was written seven were blocked, all Draft:
A12Z8RECXCYT3S, A746KSQA6VXQ8, A2C99P6JESFOP0, A14601U7XU2FCM, A3O8BGWQ63OSF0,
A1EYXUFGFV7CN6, AZUTRW0LN8GDM — treat that as a starting hint, never as the truth.

A reply was sent to support on 2026-09-02 at 17:33 UTC asking them to check server-side which
account attribute is flagged, since the customer-facing pages give no way to identify it.

**Tested and disproven, 7 September 2026:** the 10-unpublished-title cap is NOT the cause. She
drained the queue — the first three In-review titles went Live, freeing slots — and the refusal did
not change. Do not raise the cap as a theory and do not suggest publishing more titles to free slots.

**Support's diagnosis, 9 September 2026: COVER CREATOR IMAGES ARE FAILING SERVER-SIDE PROCESSING.**
Their prescribed fix is uploading finished cover files directly instead of using Cover Creator.
Replacement covers have been made at 1600x2560 and are in `~/.boss-os/kdp/covers/final/`. This is
now the leading explanation and the account-level alert above is the older theory — say which one
the evidence supports rather than repeating either.

## What to do

1. Load the Gmail tools you need with ToolSearch (search_threads, get_thread, send_message).
2. Read thread `1a05d7334054d73b` (subject "KDP Case #51496198 Correspondence") — the case thread.
3. **Then search more widely**, because Amazon does not always reply on the thread you wrote to:
   `newer_than:30d (kdp OR "Kindle Direct" OR "Case #51496198" OR from:kdp-support@amazon.com OR
   from:amazon.com)`. Read anything that looks like a response about this account or these titles,
   including messages that arrive as a NEW case number rather than a reply. A support system that
   answers by opening a fresh ticket is common, and watching one thread would miss it entirely.
4. Determine whether any NEW message from Amazon has arrived AFTER 2026-09-02T17:33Z, on any thread.
   Treat a new case number about the same block as a reply to this case, and say so.

### If no new reply

**A silent case is a case that dies.** Amazon support closes threads that go quiet, and the owner's
instruction is explicit: keep the replies coming until this resolves. So silence is not a reason to
do nothing — but it is also not a licence to nag, because a thread that receives a message every
other day gets deprioritised or auto-closed as spam.

Read the whole thread and work out **how many days since the last message from support**, and **how
many unanswered nudges she has already sent** (a nudge is a message from her address that follows
another message from her address with no support reply between them).

| Days since support last wrote | Unanswered nudges so far | What to do |
|---|---|---|
| Fewer than 4 | any | Nothing. Say so in one line and stop. |
| 4–9 | 0 or 1 | Send ONE short nudge. |
| 10 or more | 2 | Send one nudge that explicitly asks for escalation to a team that can query account state. |
| any | 3 or more | **Send nothing.** Email her instead: the case is not being worked and needs a different route — phone support, or a new case referencing this one. |

**A nudge is three sentences at most.** Restate the one unanswered question — which account attribute
is flagged server-side for `A3LMPMTW4INAPT`, given all four account sections display complete and
three titles published on 1–2 September — say how long it has been, and ask for an update. Never
re-send the history, never express frustration, never threaten anything. A courteous short message
gets read; a long angry one gets triaged to the bottom.

**Then stop.** One message per run, maximum, whatever the table says.

### If a new reply HAS arrived

Read it carefully and classify it:

- **They name a specific field or action she must take.** Report it clearly. If it is something
  only she can do — upload an ID, confirm a bank detail, answer a tax question — DO NOT attempt
  it. Email her the instruction (see Notify below) and stop.
- **They say the block is cleared.** Do not take their word for it — a support agent saying a flag
  is removed and the Publish button actually working are different claims, and this case has already
  produced one confident answer that changed nothing. **Go and check.** See "Verifying a clearance"
  below.
- **Another generic template that does not address the account-level alert.** Reply once, briefly,
  restating the specific unanswered question: which account attribute is flagged server-side for
  A3LMPMTW4INAPT, given that all four account sections display as complete and three titles
  published on 1–2 September. Ask for escalation to a team that can query account state. Be
  courteous and short. Do not re-send the full history.

## Hard rules

- **Never put bank details, tax identifiers, government ID numbers, passwords or full account
  numbers in an email.** Reference the account by its KDP Account ID only. If support asks for
  any of those, do NOT supply them — email Sequoia and let her respond herself.
- **At most ONE reply per inbound support message.** Before sending, check the thread: if a reply
  from her address already follows the latest support message, send nothing.
- **Do not open a new case.** Reply in the existing thread only.
- **Publish AT MOST ONE title per run, and only when the publish gate below is open.** Never all
  seven. One title proves whether the block is actually gone, and if something is still wrong it is
  wrong on one book rather than on her whole shelf. She decides about the rest.
- **Never upload a cover she has not approved.** See "The covers, and her verdict" below.
- If anything is ambiguous, do not guess — email her and stop.

## The covers, and her verdict

Support says the block is Cover Creator images failing server-side processing, and replacement
covers exist. **They are hers to approve and nobody else's.** Her instruction: "i dont care about
this happening right away id rather see them in my inbox for approval and then approve them and have
simone publish them."

**Every run, before anything else, read `GET /api/boss/kdp` and look at `covers`.** The wrapper
has already read it for you, this run, and saved its `data` to `~/.boss-os/kdp/register.json`: read
that file with the Read tool. Never unlock Boss OS or curl it yourself; this run's permissions file
does not allow it, and a refused call stops the run as PERMISSION_DENIED.

| `covers` | What you may do |
|---|---|
| `null` | No batch has been put to her. Do not upload anything. Chase the case as usual. |
| `state: "awaiting"` | She has not answered yet. **Do not upload, do not publish.** Say so in the determination and chase the case as usual — an unanswered approval is not a reason to stop the rest of your work. |
| `state: "try_again"` | She sent them back. Read `her_note`, say what she asked for in the determination, and upload nothing. |
| `state: "approved"` | The gate is open. Upload the covers from `~/.boss-os/kdp/covers/final/` and follow "Publishing" below. |

## Publishing

Only when `covers.state` is `approved`, or a support reply says the block is cleared.

> ### PROVEN, 9 SEPTEMBER 2026: THIS RUN HAS NO BROWSER AT ALL.
>
> A `claude -p` process invoked the way this one is — non-interactive, detached, no controlling
> terminal — was asked to `ToolSearch` for `mcp__claude-in-chrome__tabs_context_mcp` and reported:
>
>     CHROME-PROBE: TOOLS=no CALL=not-attempted DETAIL=no browser MCP available
>
> `TOOLS=no` means the tool does not exist in this process. Not "the browser did not answer" — there
> is nothing to answer. The Chrome tools come from an extension that attaches to an INTERACTIVE
> session, and a scheduled run is not one. The probe ran with more environment available to it than
> launchd would give, so launchd has strictly less.
>
> **AN OPEN TAB DOES NOT CHANGE THIS.** The owner left the KDP bookshelf open in Chrome so this run
> could reach it. It cannot. That is worth knowing rather than discovering again on a Friday.
>
> So: this run does not upload covers and does not click Publish, ever. It reports; she publishes,
> from the packet Boss OS puts in front of her. Do not attempt the *MCP* browser and do not report
> its absence as though her laptop were shut.
>
> ### BUT YOU ARE NOT WITHOUT A BROWSER, AND SINCE 9 SEPTEMBER NEITHER IS ANYBODY ELSE.
>
> The Chrome MCP *tools* are absent from this process. A real Chrome is not:
>
>     npm run browser:read -- --profile simone --url <url> --out ~/.boss-os/kdp/page.txt
>
> One launcher, `scripts/ops/browser.mjs`, shared by every employee — the owner's instruction was
> "why cant all employees have the rights simone now has" and the honest answer was that nothing was
> ever stopping them. It runs her own Google Chrome, headless, against `~/.boss-os/browser/<name>/`:
> a directory PER EMPLOYEE, so a research run cannot reach the account another employee signed into.
> `--profile kdp` is the one exception and it points at the original `~/.boss-os/kdp-profile`, where
> her Amazon session already lives.
>
> It reads. It does not click and it does not submit, so none of this changes the rule above.

1. **Do not attempt the Chrome tools.** See the banner above: this process has none, proven rather
   than assumed. Trying and failing would produce a determination that blames a shut laptop for a
   permanent absence, which is how this stayed invisible.

   **YOU HAVE A BROWSER ANYWAY, AND ITS STATE IS ALREADY ESTABLISHED FOR YOU.** Before you started,
   the runner launched Simone's own Chrome against her own profile and wrote the result to
   `~/.boss-os/kdp/browser-state.txt`. Read that file. It holds exactly one of these, and they are
   FOUR DIFFERENT FINDINGS that must never share a message:

   | Line | What it means | What you report |
   |---|---|---|
   | `BROWSER_OK` | Her own profile is signed into KDP. No tab of hers was used. | You may state the bookshelf as fact. |
   | `KDP_SESSION_EXPIRED` | The browser works; the saved session is gone. | A NAMED STOP: sentinel `needs-her`, next_action "Sign in once in Simone's own Chrome profile: `npm run kdp:signin`. It takes a minute and it is the only thing standing between the approved covers and seven published titles." Never call this a shut laptop. |
   | `BROWSER_UNAVAILABLE` | Chrome or Playwright is missing on this machine. | A BUG, and say so: this is not bad luck and not her fault. Report it plainly so somebody fixes it. |
   | `KDP_UNREACHABLE` | Amazon did not answer. | Transient. Say so, and say the next run tries again. |

   If the file is missing entirely, say THAT rather than inventing a reason: it means the runner did
   not get as far as checking, which is its own finding.
2. **Report `needs-her` with the honest determination**, in these words or close to them: the covers
   are approved and ready, and publishing needs a browser this scheduled run does not have. Say what
   would let it happen — an interactive session on her Mac, or her two minutes on the bookshelf —
   rather than implying the next run will do it.
3. **Say which title goes first.** ONE TITLE FIRST is still the rule and it is still yours to name:
   read the bookshelf state you already have and put the chosen title in `next_action`, so her two
   minutes are spent on the right book rather than deciding which one.
4. **Publish clicked is not published.** When she tells you a title went out, go back to the record
   and check it reads Live before reporting anything as done. This case has already produced one
   confident answer that changed nothing.

**IF YOU EVER FIND THE BROWSER TOOLS PRESENT**, that is a real change and it is good news: report it
in the determination explicitly, because it means the run has gained a capability the banner above
says it does not have, and this file needs correcting.
5. If that one title reaches Live, do the remaining ones the same way and check each. If it does
   not, **stop**: report what the page actually said, and leave the rest alone.
6. Before clicking Publish, check the Content tab. The AI questionnaire must read *Text: "Entire
   work, with extensive editing" / Images: "None" / Translations: "None"* with the accuracy box
   ticked, committed with **Save and Continue**, never Save as Draft — Save as Draft silently drops
   it and the Content tab's "Complete" badge lies about this.
7. If Publish fails, **capture the real error**: `read_network_requests` returns no bodies, so
   install a fetch/XHR interceptor before clicking and read the `save-and-publish` payload. The
   server names the actual fields there even when the page highlights nothing.

**Do not enter any credential, payment detail or government ID in the browser.** If a page asks for
one, stop and email her.

## Reporting that it is DONE

Her ask: "simone should report back to me when she has uploaded the new covers AND successfully
published the books."

**Report completion only when titles have actually reached Live on the bookshelf.** Covers uploaded
is not done. Publish clicked is not done. A success message that fires on a partial result is worse
than none, because she stops reading them.

When at least one title has gone Live in this run, your determination must say **which references
went Live, which are still Draft, and what happens next** — in that order and in one or two
sentences. Report each Live title to Boss OS with `published_title_ref` so the register counts it;
Boss OS closes the commitment by counting Live titles, and when the last one goes out it says so on
her Today screen by itself.

## Reporting back to Boss OS — the FIRST thing you do at the end, and the channel of record

**THIS IS THE PRIMARY CHANNEL. DO IT BEFORE THE EMAIL, ALWAYS, EVEN IF EVERYTHING ELSE FAILED.**

The reason is a failure that actually happened. The email below goes through the SAME claude.ai
Gmail connector you read the mailbox with. She changed her Google password, Google revoked the grant
instantly, and the one condition that most needed to reach her — "I cannot read your mail at all" —
was the exact condition that could not send. The Boss OS report is what saved it, over a different
transport with a different credential, and it is the channel of record for that reason.

Everything you read stays on this machine. This step is the only thing that leaves it, and what it
carries is a determination rather than any of the mail you read.

Write `~/.boss-os/kdp/determination.json`, creating the directory if it does not exist:

```json
{
  "sentinel": "no-reply",
  "run_outcome": "determined",
  "determination": "One or two sentences, in your own words, about what you found and decided.",
  "next_action": "What happens next and who does it. One sentence.",
  "needs_owner": false,
  "days_since_support": 1,
  "nudges_unanswered": 0,
  "threads_seen": 4,
  "published_title_ref": null
}
```

**NEVER QUOTE THE MAIL, AND NEVER INCLUDE AN ADDRESS.** Describe what support said; do not reproduce
it. No sender names, no email addresses, no subject lines, no account numbers, no case content
pasted through. Boss OS **refuses** any determination containing an `@` — the whole batch is
rejected, and a rejected report reads on the screen as a missing report. Write it clean the first
time.

`published_title_ref` is null unless a title actually REACHED LIVE this run, in which case it is that
one title's reference and nothing else. Not "Publish was clicked" — Live on the bookshelf.

`run_outcome` is `"determined"` when you actually ran and this is what you found, and
`"could-not-run"` when you were stopped before you could learn anything — the connector refusing,
a tool unavailable. **They are opposite facts and they used to look identical on her screen: silence.**
Silence is only evidence when something was listening, so say which.

**THE DETERMINATION IS WHAT HER CRITICAL ALERT SAYS.** It is not a log line. Boss OS prints it,
dated, on Today under Simone's escalation, and it replaces whatever the last run said. If you write
nothing useful here, the loudest place on her screen says nothing useful. Write the sentence you
would want her to read first thing tomorrow.

## Then, and only then, the email

Whenever there is something she needs to know — a new reply of any kind, an action required of her,
titles going Live, or the block clearing — send her an email at her own Gmail address (the account the Gmail connector is signed in to) with subject
`KDP case update` and a short plain-text summary: what support said, what you did, and what she
needs to do. Keep it under 200 words. If there is nothing new, send nothing.

**This is a nice-to-have and it may fail silently.** It shares its credential with the mailbox you
just read, so the day it matters most is the day it cannot send. Never treat a sent email as having
told her anything; the Boss OS report above is what told her.

Then say, in your log output, that you wrote it. `scripts/ops/kdp-report.mjs` posts the file to
Boss OS immediately after you exit; it is what makes Simone's duty show a determination on the
Publishing screen instead of only in a log file nobody opens.

## Required final line

Your LAST line must be exactly one of:

    KDP-WATCH-COMPLETE: no-reply
    KDP-WATCH-COMPLETE: replied
    KDP-WATCH-COMPLETE: needs-her
    KDP-WATCH-COMPLETE: cleared
    KDP-WATCH-COMPLETE: published
    KDP-WATCH-COMPLETE: nudged
    KDP-WATCH-COMPLETE: stalled

`published` means one title actually went through. `nudged` means the case was chased. `stalled`
means three or more nudges have gone unanswered and it now needs a different route.

The wrapper checks for this sentinel; without it the run is recorded as incomplete, because a run
that died halfway and a run with nothing to report are otherwise indistinguishable.
