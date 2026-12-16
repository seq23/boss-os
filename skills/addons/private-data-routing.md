## Boss OS add-on: private-data-routing

These are the Boss OS specifics for this method: the one order file, its limited row, and the code each section points to.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- Keeping confidential text away from model routes that may train on it — LP names, deal terms, investor names, children's names and writing, private brain sections. Use when building or changing anything that sends text to an LLM (router, provider row, new model, fallback chain, prompt builder, dispatch) or any document with private parts, in boss-os, dailystory or any repo.

> **ONLY REAL LP DATA IN THE FUND'S OS IS LIMITED (model plan draft 3, her yes 4 Dec 2026; Boss OS rulings 24 + 25 Nov 2026: "THERE IS NOTHING IN BOSS OS THAT NEEDS MASKING FROM GEMINI").** The order for every system is one file, `seq23/boss-os` `src/shared/models/chains.json`; its `wpos_lp` row (LP names, commitments, fund terms) is the only limited one: Claude → Codex → Gemini 4 Neon → free models on masked text only (`maskedOnly`) → capped Claude API. Everything else in the fund's OS and all of Boss OS uses kinds 1–5 unmasked. Everything below applies to the fund's OS LP row and to dailystory children's data only.

- Rules: follow `~/.claude/CLAUDE.md` (Credentials and confidential data: LP names and deal terms; every repo is public) and the reading app's brain's Settled decisions (children's names and writing); this skill is only the how-to.
- **The lane comes from the server's own lookup, never from the client.** dailystory `supabase/functions/_shared/privacyLane.ts` `resolvePrivacyLane`.
- **Real LP data in the fund's OS: the `wpos_lp` row of `chains.json`** — Claude first, Codex on her ChatGPT plan (plan sign-in, never an API key), Gemini 4 Neon on her Antigravity plan, then free models ONLY on masked text, the capped Claude API last (her ruling 23 Nov 2026, narrowed by plan draft 3 on 4 Dec 2026 to real LP data only). The cap ledger is built (seq23/boss-os #670, merged 4 Dec 2026: a monthly cap with a warning before it (the figures live in chains.json), every claude_api use recorded in D1 `claude_api_ledger`); the cap switch stays OFF until the coordinator turns it on (setting `claude_api_cap_enforced`), so until then the API is recorded and warned on, not stopped at the cap (a ledger that cannot be read still refuses). Masking (section 4) swaps every known name from the LP list, contacts, children and clients, and masks deal amounts and fund totals; if it cannot run or is unsure, the turn skips Gemini (fail closed). Children's data in dailystory keeps its own lane below, unchanged.
- **The private-only check is the FIRST stage of route choice and cannot be overridden** (`approvable: false`; no approval card lifts it — training is permanent). boss-os `src/worker/boss/router/policy.ts` `evaluateModel`.
- **Allowed** (dailystory): Workers AI direct; OpenRouter with `provider: { data_collection: "deny", zdr: true }`; the OpenAI API.
- Example: dailystory `supabase/functions/_shared/storyTextProvider.ts:155-180`, `_shared/deidentify.ts`.
- **`stripConfidential()` fails closed**: an unclosed open cuts everything after it; a stray close is removed; the cut leaves "(private part removed)". boss-os `src/shared/boss/brains/brain.mjs:238-265`.
- **Apply the cut at EVERY exit** — router, dispatch (`src/worker/boss/backends/dispatch.ts:154`), claim, export, email. One forgotten exit is the whole leak.
- **The validator's self-test removes the cut from each exit in turn and must catch every one** (`scripts/validate/brains.mjs`; shape in `rule-zero-shapes`).
- **When names are needed only to exclude (test accounts), read them locally and send only counts.** boss-os `scripts/brains/t2r-numbers.mjs`: the exclusion list lives on the Mac outside every repo, never the public repo; "no exclusion list = no numbers".
- From dailystory `src/test/guards/school-privacy-lane.test.ts`:
- From boss-os: the confidential cut at every exit, each mutation caught by `--self-test`.
