---
name: private-data-routing
description: Keeping confidential text away from model routes that may train on it — LP names, deal terms, investor names, children's names and writing, private brain sections. Use when building or changing anything that sends text to an LLM (router, provider row, new model, fallback chain, prompt builder, dispatch) or any document with private parts, in any repo.
---
<!-- methods-sync: copied from the shared methods library (seq23/seq-bin methods/private-data-routing at 1c1a137d3210). Do not edit here: change the method in seq-bin, or this repo's add-on in skills/addons/. -->
> **PRIVATE MAIL.** LP search and brokerage mail stay on paid models only (her words 17 Dec 2026: "for LP search and brokerage i do care and want private"). Her other private mail, calendar and chat follow the OS's one model order file for every model call (its add-on below names the file); read the order there, never retype it here. The data that order file marks as limited also gets everything below (masking, the door, confidential spans).

# Private-data routing

Rules: follow the repo's `AGENTS.md` and the OS's own rules file (credentials and confidential data: LP names and deal terms; every repo is public) and the business's brain's Settled decisions (children's names and writing); this skill is only the how-to.

## 1. Decide the lane from the database, and fail closed
- **The lane comes from the server's own lookup, never from the client.**
- **Doubt resolves to the strict lane**: a guest is family; a child profile without a verifiable account is school; ANY lookup failure is school.
- **Carry the lane through the call tree in async context** — `withPrivacyLane(lane, fn)` / `currentPrivacyLane()` — so a deep call cannot forget it. It must survive awaits and timers.
- **Every function that handles the private text resolves the lane**; a source-reading test checks each one does.

## 2. Remove routes, not words
- **Choose routes by the provider's recorded `data_use`.** Training-permitting or unknown = training.
- **A limited row's order lives in the OS's one order file (named in its add-on below)**: free models run ONLY on masked text. Masking (section 4) swaps every known name from the stored lists (contacts, children, clients and any list the add-on names), and masks deal amounts and totals; if it cannot run or is unsure, the turn skips the masked-only routes (fail closed).
- **The private-only check is the FIRST stage of route choice**, and no later stage (least of all cost) reconsiders it. Only her approved routing card can lift it, where the OS's router offers one (read the router's `approvable` before you say either way); a training route stays training once text has gone to it.
- **Masking is list-driven, not guessed**: names come from the stored lists (LP table, contacts, children, clients), never a model or regex deciding what is a name; a turn naming someone not on a list fails closed (no Gemini).
- **A cheaper route is never chosen silently**; cost never outranks the lane.

## 3. A door before the request exists
- **`assertSchoolSafeRequest(route, url, body)` throws for any route not on the allow-list** before a request object is built.
- **Allowed** (for example): Workers AI direct; OpenRouter with `provider: { data_collection: "deny", zdr: true }`; the OpenAI API. **Refused**: free OpenRouter models, any body missing the ZDR block.
- **When no safe route answers, serve backup content** — never fall back to an unsafe route.
- **Turn off features that cannot meet the lane** (images off for school accounts).
- **The recorded policy file names the same routes as the code** (`config/product_inference.json`), pinned by a test.

## 4. Mask names even on safe routes
- **`maskBody()` → `deidentify(texts, names)` swaps names for gender-matched placeholders** (so pronouns stay right) and returns `restore()` to put them back in the answer.
```ts
const { texts: masked, restore } = deidentify(texts, childNames); // each name -> "Girl A", "Boy B"
assertSchoolSafeRequest(route, url, buildBody(masked));
const answer = await call(route, url, buildBody(masked));
return restore(answer);
```

## 5. Confidential spans in documents
- **Mark private parts `<!-- confidential -->…<!-- /confidential -->`** (brains, briefs, notes).
- **`stripConfidential()` fails closed**: an unclosed open cuts everything after it; a stray close is removed; the cut leaves "(private part removed)".
- **Apply the cut at EVERY exit** — router, dispatch, claim, export, email. One forgotten exit is the whole leak.
- **The validator's self-test removes the cut from each exit in turn and must catch every one** (shape in `rule-zero-shapes`).
- **Only the seat allowed to hold it reads the unstripped text.**

## 6. Aggregates only
- **When names are needed only to exclude (test accounts), read them locally and send only counts.** The exclusion list lives on the Mac outside every repo, never the public repo; "no exclusion list = no numbers".
- **Placeholders in repos, fixtures and mocks**: "an LP", "a secondaries firm", "Child A".

## Guard tests to copy
For a privacy lane:
- [ ] Every provider failing tries only safe routes, then backup content
- [ ] The lane survives awaits and timers
- [ ] Names are restored in the answer
- [ ] The door refuses before the request exists (no fetch is called)
- [ ] The relaxed lane's routing is unchanged
- [ ] Any database failure resolves to the strict lane
- [ ] Every function touching private text resolves the lane (reads the source)
- [ ] The lane lookup is service-role only
- [ ] The policy file and the code name the same routes
For confidential spans: the cut at every exit, each mutation caught by `--self-test`.

## Adding a new model or provider
1. Record its `data_use` from the provider's own terms; unknown stays "training".
2. Add it to the router table; the first stage drops it from private lanes automatically.
3. If it should serve a private lane, it needs a no-training, zero-retention setting in the request body and an entry in the allow-list and policy file — and the guard tests above pass.

## Confidential LP and deal text
- **Names of committed LPs and deal terms are confidential**: never to a free or training-permitting route or any repo, whatever the cost; which paid models read it, and in what order, is the OS's one model order file, never typed here (her call 13 Nov 2026: Codex reads it only on her ChatGPT plan, never an API key); enforced at the router, unknown terms = training, fail closed. LP prospects (LP search, outreach, intro emails, prep, research on them) stay on paid models only (her words 17 Dec 2026, above); replies in outreach threads are read on the capped Claude API only (her answer 16 Dec 2026: "ok keep this to paid models then sinc its important"). Their names still never go in a repo.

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

## Boss OS add-on: private-data-routing

These are the Boss OS specifics for this method: the one order file, its limited row, and the code each section points to.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- Keeping confidential text away from model routes that may train on it — LP names, deal terms, investor names, children's names and writing, private brain sections. Use when building or changing anything that sends text to an LLM (router, provider row, new model, fallback chain, prompt builder, dispatch) or any document with private parts, in boss-os, dailystory or any repo.

> **LP SEARCH AND BROKERAGE MAIL STAY PRIVATE (her words 17 Dec 2026: "i go back and forth on this i really dont care but for LP search and brokerage i do care and want private").** In Boss OS, LP search and brokerage mail stay on paid models only: their whole threads are read with `private: true`, which skips every free lane (`scripts/ops/lib/any-model.mjs`). Other mail follows the live routing: rule `private-data-routes` in `src/shared/boss/rules.json` (her mail's full text, a thread, calendar details and chat never reach a free lane; a sender, subject and short preview may) and the order file, `src/shared/models/chains.json`. Never loosen that routing from here; the live code is the stricter rule. The `wpos_lp` row of chains.json (West Peek OS's real LP data: LP names, commitments, fund terms) is the one masked row: plan seats first, then free models on masked text only (`maskedOnly`), the capped Claude API last. The sections below apply to that row and to dailystory children's data.

- Rules: this repo's `AGENTS.md` and `docs/WORKING_RULES.md` (rule `private-data-routes`; the repo is public, so no LP name or deal term goes in a git file) and the reading app's brain's Settled decisions (children's names and writing); this skill is only the how-to.
- **The lane comes from the server's own lookup, never from the client.** dailystory `supabase/functions/_shared/privacyLane.ts` `resolvePrivacyLane`.
- **Real LP data in the fund's OS: the `wpos_lp` row of `chains.json`** — Claude first, Codex on her ChatGPT plan (plan sign-in, never an API key), Gemini 4 Neon on her Antigravity plan, then free models ONLY on masked text, the capped Claude API last (her ruling 23 Nov 2026, narrowed by plan draft 3 on 4 Dec 2026 to real LP data only). The cap ledger is built (seq23/boss-os #670, merged 4 Dec 2026: a monthly cap with a warning before it (the figures live in chains.json), every claude_api use recorded in D1 `claude_api_ledger`); the cap switch stays OFF until the coordinator turns it on (setting `claude_api_cap_enforced`), so until then the API is recorded and warned on, not stopped at the cap (a ledger that cannot be read still refuses). Masking (section 4) swaps every known name from the LP list, contacts, children and clients, and masks deal amounts and fund totals; if it cannot run or is unsure, the turn skips Gemini (fail closed). Children's data in dailystory keeps its own lane below, unchanged.
- **The privacy check is the FIRST stage of route choice** (boss-os `src/worker/boss/router/policy.ts` `evaluateModel`): restricted text never reaches a cloud model on its own authority. Its refusal is `approvable: true`: only an approved sensitive-routing card lifts it, and no later stage (least of all cost) reconsiders it.
- **Allowed** (dailystory): Workers AI direct; OpenRouter with `provider: { data_collection: "deny", zdr: true }`; the OpenAI API.
- Example: dailystory `supabase/functions/_shared/storyTextProvider.ts:155-180`, `_shared/deidentify.ts`.
- **`stripConfidential()` fails closed**: an unclosed open cuts everything after it; a stray close is removed; the cut leaves "(private part removed)". boss-os `src/shared/boss/brains/brain.mjs` `stripConfidential`.
- **Apply the cut at EVERY exit** — router, dispatch (`src/worker/boss/backends/dispatch.ts`, where it calls `stripConfidential`), claim, export, email. One forgotten exit is the whole leak.
- **The validator's self-test removes the cut from each exit in turn and must catch every one** (`scripts/validate/brains.mjs`; shape in `rule-zero-shapes`).
- **When names are needed only to exclude (test accounts), read them locally and send only counts.** boss-os `scripts/brains/t2r-numbers.mjs`: the exclusion list lives on the Mac outside every repo, never the public repo; "no exclusion list = no numbers".
- From dailystory `src/test/guards/school-privacy-lane.test.ts`:
- From boss-os: the confidential cut at every exit, each mutation caught by `--self-test`.
