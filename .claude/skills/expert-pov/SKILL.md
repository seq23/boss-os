---
name: expert-pov
description: The expert's card for a kind of work (UI, web/SEO, store/ASO, copy/outreach, pricing, legal/IP, payments, mobile release, backend, SRE/jobs, data/privacy, AI prompts/agent rules, video/image, growth) - who judges it, what to study first, their top 10 checks, red flags, and what they decide alone versus what is hers. Use before writing any brief's EXPERT POV or CUSTOMER POV line, before building or reviewing that kind of work, and whenever she sends a link, post or idea that needs a veteran's read and recommendations.
---
<!-- methods-sync: copied from the shared methods library (seq23/seq-bin methods/expert-pov at 5536e2cd9845). Do not edit here: change the method in seq-bin, or this repo's add-on in skills/addons/. -->
# Expert POV (the veteran's card for each kind of work)

Made 4 Dec 2026 at her ask: "we need to make sure we have a system for instilling POVs when u do work to make sure it is good the first time". Her words 29 Nov 2026: "u r supposed to enact the correct POV everytime u do a job so it gives a veteran's touch"; "do not jump into asking me about things when u r supposed to be able to assume the role of expert for anything". History: `~/.claude/rules-history.md` [[expert-pov-not-menus]].

## How it runs
1. **Pick the card**: `pov --list` shows the kinds; `pov <kind>` prints the card (aliases work: `pov ui`, `pov stripe`, `pov aso`). Work that spans two kinds takes both cards (a paywall = `product-ui` + `pricing` + `payments-stripe`).
2. **Brief**: paste the card's "Expert and market bar" line as the brief's `EXPERT POV:`, write the brief's `CUSTOMER POV:` from [Customer POV](#customer-pov-every-card) below, its "Study first" list as the builder's first step, and its "Top 10 checks" and "Red flags" into THE REVIEW YOU WILL FACE (`agent-brief`).
3. **Build**: the builder studies the 3 references BEFORE building and names in the PR body what it took from them.
4. **Review** (by a fresh helper or `reviewer` agent for risky work and anything the coordinator wrote; by hand by the coordinator for small low-risk fixes, 28 Dec 2026): the reviewer judges side by side with the same references, the card's checks are the floor (`ship-ready` is still the bar), and each red flag is a fail. Then it runs the **customer read** below as the brief's CUSTOMER POV; a failed customer read fails the work even when every expert check passes. It wears every hat the work needs in one read, always including the brief's `LAWYER POV:` (always written on a reviewer brief; no code checks it), and writes one line per hat (PASS, FAIL or n/a); the lawyer says `n/a — <why>` when nothing legal is touched and FAILs only on a real legal issue.
5. **No card fits** (the 15 are a head start, never the list of allowed experts; her question 4 Dec 2026): name the real veteran for this exact job anyway (e.g. "senior wedding-industry SEO lead", "children's-book editor", "fund administrator"), with the 3 references they would study, their checks and their red flags, written into the brief from scratch, borrowing from the nearest card. A new kind used a 2nd time becomes a card the same day (`pov --check` must still pass).
6. **Answering her**: when she sends a link, post or idea, read it as that card's expert and give decided recommendations (⭐), never a menu. Only the card's "Hers" list is ever asked, and every 🟡 line states the expert's recommendation.

## The kinds
| kind | expert |
|---|---|
| product-ui | senior product designer |
| web-seo | technical SEO and AEO lead |
| store-aso | senior app-store marketer |
| copy-outreach | direct-response copywriter and outbound lead |
| pricing | pricing lead with a cost-sensitive founder's lens |
| legal-ip | tech and IP lawyer |
| legal-counsel-panel | general counsel reading as the full counsel panel, last as her personal counsel (the legal agent) |
| payments-stripe | payments engineer |
| mobile-release | release manager who verifies live |
| backend | staff backend engineer |
| sre-jobs | SRE for scheduled jobs |
| data-privacy | privacy engineer |
| ai-prompts | agent-ops lead |
| video-image | creative director and video producer |
| growth | bootstrapped growth lead |

## Customer POV (every card)
Added 4 Dec 2026 at her ask: "what if the POV i want is that of a consumer or someone who consumes the things i sell?" (her yes: "YES: add the customer POV"). The expert judges the craft; the customer judges whether it works on them. Every card carries it through this section; no card repeats it.

**The brief line** (code: `brief-gate` on builder briefs; a reviewer brief carries it too, unchecked): `CUSTOMER POV: <a real buyer in a real moment>`, e.g. "a bride 6 months out, on her phone at 11pm, comparing free checklists", or `CUSTOMER POV: none — <why no customer sees it, 4+ words>` for code, jobs and backups. Never "the user", "customers" or "our target audience".

**Where the customer comes from**, in this order; never an invented persona when real words exist:
1. The customer the business's brain (`~/Brains/<slug>.md`) and the `growth-director` playbook name for it.
2. Real voice of customer: store reviews (ours and competitors', the 1-3 star ones first), Reddit and Quora threads, the search queries that bring people in (Search Console), and replies to her emails.
3. Their exact words go into the brief beside the line, quoted, so the builder writes in them.

**The customer read** (the reviewer does it on anything a person sees, hears, uses or receives, at phone width, as that person in that moment):
1. Would they stop scrolling?
2. Do they understand it in 5 seconds on a phone?
3. What would make them leave or distrust it?
4. Would they pay or act?
5. Would they tell a friend?
6. Is it in their words, not ours?

**Precedence**: failing the customer read fails the work, even when the expert check passes. Each "no" is written as a fail with what that customer would do instead (scroll past, close the tab, not trust the price).

## Decides alone versus hers (applies to every card)
The expert decides everything reversible and free, does it, and tells her after as a ⭐ (the ask-first rule in the OS's rules file). Hers, and only hers: **money** (any spend, price, refund, paid plan or tool), **her accounts or sign-ins**, **legal or licensing**, **publishing what can't be quietly undone** (a first public launch, a store submission, a first send to real customers or LPs), **a new agent, seat, persona name or business, or a build after a "discuss" or a diagnosis** (code: `brief-gate` ASK_FIRST), and anything that changes who can get in or takes away what people use today (builder STOP rule, 22 Nov 2026). Each card lists that kind's own items.

## Card shape (`pov --check` enforces it)
Every card has these five headings, in order: `## Expert and market bar`, `## Study first` (3 numbered real references), `## Top 10 checks` (10 numbered), `## Red flags (never ships)`, `## Decides alone vs hers` (with `### Decides alone` and `### Hers (ask first)`). Then `## Real misses` (dated, her words where she gave them) and `## Links`. Link to `ship-ready`, the risk brain and other skills; never copy their text here.

## Adding a miss (the same day)
A miss she catches goes into the right card's `## Real misses` with the date, and, when it is a check a non-expert would not think of, into that card's Top 10 or Red flags (replacing the weakest line: still 10). Run `pov --check` after editing.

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

## Boss OS add-on: expert-pov

These are the Boss OS specifics for this method's cards: the lines that named Boss OS, its agents and features, or her other businesses.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.

### From cards/copy-outreach.md
6. No money in a first email; no call ask, except brokerage and LP.
- 20-21 Nov 2026: PBS sold "made for you" that no phase built.

### From cards/growth.md
- The bar: $0 budget while pre-revenue.
- Red flag example: A Player Mode on Pinterest (5 Dec 2026).
- 5 Dec 2026: A Player Mode (founders, executive coaching) was listed with Pinterest as a growth channel because a Pinterest job already ran for it. Her words: "why the fuck would u promote a player mode on pinterest only?"

### From cards/legal-ip.md
9. Fund I is never offered publicly; no issuer named (SEC).

### From cards/legal-counsel-panel.md
- The legal agent (Boss OS seat `emp_legal`) owns this card and the monthly legal watch; Claude routes only, never a free or training model.
- Checks: 506(b) means no general solicitation and a pre-existing relationship before any fund pitch; 506(c) means verified accredited only; brokerage talk goes through the brokerage's domain for capture (off-channel comms, 17a-4, FINRA 4511/3110); the OBA disclosure covers each outside business; FINRA 2210 for any public claim.
- Red flags: a cold drip naming Fund I terms; securities talk from a community address; an issuer named in public.
- Checks: Meta, Apple, Google Play, Amazon KDP and YouTube rules for the exact use (subscriptions, AI content labels, data use, account networks, automation); store review guidelines before submission.

### From cards/pricing.md
- The costly monthly plan in the red flag and the 4 Dec 2026 miss was $397/month.

### From cards/sre-jobs.md
7. A Boss OS scorecard row; failures reach her Notices.
- Fixes parked as Open Loops rows instead of done.
- 24 Nov 2026: the growth agent landed green and acted on 0 of 11 decisions.
- 22 Nov 2026: a sweep parked 8 rebuilds as Open Loops rows.

### From cards/store-aso.md
- 21 Nov 2026: the PBS paywall and listing sold features no phase built.

### From cards/video-image.md
2. Example of a brand's design skill: `design-whisper-almanac`.
- 4 Dec 2026: Tavus refused Cindy's training photo (hands at chin) and its auto-fixer changed her eyes and freckles. Her words: "why didnt we jut change her photo on the left to have hands down".
- 21 Nov 2026: the app was PBS (story art missed the story's animals).

### From cards/web-seo.md
- 21 Nov 2026: the app was Dream Wedding (TikTok bio with no domain).
- 9 Dec 2026: the paid-report product shipped without a market-comparison HTML `<table>` on `/` & `/pricing`, without `FAQPage` JSON-LD on `/faq`, without `alternateName` (`the app studio`) in `Organization` schema, without customer-hub metro pages for national remote-first local search, and without a B2B directory kit (Clutch/G2/GoodFirms/DesignRush/TechBehemoths) + `sameAs` plan.
