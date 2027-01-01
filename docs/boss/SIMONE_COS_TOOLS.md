# Simone Chief of Staff — Tools, Guardrails & Rollout Notes

Approved plan: `~/Work/tasks/simone-cos-plan.md` (29 Nov 2026).

## Cadence
- **Workers** (Monique, Toni, Danielle, Zora, Camille, Kendra, Imani, Noelle) keep their own daily/weekly schedules.
- **Simone's supervision** runs as a **monthly/quarterly catch-all** (including monthly spot-checks by a different model reading real output — `src/shared/boss/simone/spotCheck.mjs`).
- **Sequoia's own email** ("Mail that needs you" with drafts ready — `src/shared/boss/mail/mailNeedsYou.mjs` — plus direct asks) stays **daily**.
- **Step 0 inbox clean-out** (`scripts/ops/inbox-tidy.mjs`) remains strictly **dry-run** until Sequoia's explicit OK.

## Guardrails enforced in code
1. **Alarm gate (`src/shared/boss/mail/plain.mjs`)**: `KEPT_CAPITALS` keeps `NOT WORKING`, `COULDN'T CHECK`, and `NOT CHECKED` from being held back as shouting while real all-caps shouting still fails.
2. **Own-address sending (`send_outreach`, `src/worker/boss/agents/gatedSend.ts`, checks in `src/shared/boss/commands/simoneMail.mjs`)**:
   - Sends only from `simone@sequoiataylor.com` (Reply-To Simone), after the send gates.
   - Never in Sequoia's name; never asks for money; never `spry.vc`; no credentials; one message per recipient per task; daily cap (`SIMONE_OWN_SEND_DAILY_CAP = 5`). The holds and refusals are in `FEATURE_RULES.md`, "Simone: sending business email".
   - **`send_as_simone` is retired**: it had no gates, so it refuses with `SEND_AS_SIMONE_RETIRED` and sends nothing. Its code is kept (`src/worker/boss/agents/simoneTools.ts`).
3. **Posting (`publish_post`, `src/worker/boss/agents/gatedPublish.ts`, `scripts/ops/lib/simone-publish.mjs`)**:
   - LinkedIn only; Reddit is refused. The first post for a business, and every West Peek post, waits for her yes.
   - The holds and refusals are in `FEATURE_RULES.md`, "Simone: posting to social media".
3. **Drafts for Sequoia's yes (`draft_for_her`)**:
   - Word-for-word drafts in Decide (`Send / Change / Try again`). Gmail Drafts are not set up (nothing writes one), so that channel is refused (`GMAIL_DRAFT_NOT_SET_UP`) until Google "Allow" for `gmail.compose` and the writer exist.
   - Never calls `sendOne` or sends without her tap.
   - **From:** the West Peek mailbox is the default only for West Peek's own mail; any other draft names `from` (`FROM_REQUIRED`), and it must be a mailbox that can send (`FROM_CANNOT_SEND`).
   - **Do-not-contact:** an address that opted out or bounced gets no card (`RECIPIENT_SUPPRESSED`), and her tap checks again before anything goes.
   - Never from Simone's own address (`OWN_ADDRESS_USES_SEND_OUTREACH`): that mail goes through `send_outreach`, which adds the footer and the unsubscribe link.
4. **Search alert chain (`src/shared/boss/growth/searchAlertChain.mjs`)**:
   - GSC & Ahrefs alerts → Danielle fixes at source → Noelle chases after 3 days → Simone's monthly check confirms both.
5. **Monthly per-business goals & KDP-style discipline (`src/shared/boss/scorecard/businessGoals.mjs`)**:
   - Divine 9 businesses vs `$10,000/month by Q4 2027` + personal; read-only money readers; unreadable source = `"not read: …"` (never `$0`); zero goal rows = `NAMED STOP [GOALS_EMPTY]`; client records rejected (`NAMED STOP [CLIENT_DATA_MIXED]`).
   - KDP-style purpose check (`sales` or `growth_for:<business>`), pause adding more until it works, keep/change/stop by playbook stop rules, hands-off on Sequoia's special items.
   - Simone's own Scorecard row: `simone-chief-of-staff` in `src/shared/boss/scorecard/manifest.json`.
6. **Monthly spot-checks (`src/shared/boss/simone/spotCheck.mjs`)**:
   - Reader model must be a different model family than the agent that produced the output; 0 real outputs fails the sample (`NOT WORKING`).

## Free / Open-Source Tools & API Integrations

WebFetch stays off in her runs (`simone-permissions.json`): it would open any URL she writes, and an injected email could
carry her mail out in one. The browser above opens only URLs she did not write. Nothing signs into a site for her: a page
behind a sign-in is a stop with its link.

| Need | Tool / API | Cost / License | Runtime | Guardrails |
|---|---|---|---|---|
| Reading and using public web pages | Her own browser: the broker's `browse` tool (`scripts/ops/lib/simone-browser.mjs`), headless Chrome on the separate profile `~/.boss-os/browser/simone-web` through `scripts/ops/browser.mjs` | Free (Playwright, Apache-2.0) | Mac, in every Simone run (Claude and the Codex fallback) | Never Sequoia's Chrome and never signed in. Opens only a link from Sequoia's request, Simone's WebSearch results or a page it opened; never her Mac or home network; no downloads. Hard stops before any click, typing or choice: a password field, a CAPTCHA or bot check, a card or payment field, or agreeing to terms or a fee policy ends the step with a plain line and the page link for Sequoia (`actionStop`) |
| What people said about a topic in the last 30 days, cited | `research_last30days` (`scripts/ops/lib/simone-research.mjs`): [mvanhorn/last30days-skill](https://github.com/mvanhorn/last30days-skill) at the commit pinned in `scripts/ops/research-tools.json`, installed by `npm run research-tools:install` | Free (MIT); Reddit, Hacker News, GitHub, Polymarket and a keyless web search, no key | Mac, in every Simone run, after the Worker allows open-web work for the run (the browse rule) | Its reasoning model is off and it gets an empty home, a fixed PATH and no key, cookie or sign-in, so nothing of hers reaches a model route. The topic is one line with no link. Every result carries its link, date and engagement; summaries come back fenced as page text. A failure, a timeout or nothing found is a refusal with a code, never an empty answer |
| One YouTube video's transcript | `video_notes` (`scripts/ops/lib/simone-research.mjs`): [JensHeitmann/youtube-to-agent](https://github.com/JensHeitmann/youtube-to-agent) `fetch --whisper never`, at its pinned commit | Free (MIT); the Mac's yt-dlp | Mac, same rule as above | Captions only: never frames, never Whisper, never a download. One video at a time, and only a link from Sequoia's request, her WebSearch results or a research result, so a mail cannot make her fetch a link it wrote. The transcript comes back fenced, cited as `[S1 m:ss]`. No captions is a refusal, never a guess |
| Calendar writes | Google Calendar API | Free | Worker | Accepts only on Sequoia's Go? tap |
| Drive / Docs / Sheets | Drive API (Worker) or Google Workspace MCP | Free, MIT | Worker / Mac | **Strictly no Gmail scope** (`gmailScopeAllowed: false`) so `gmail-metadata-only.mjs` stays intact |
| Traffic analytics | GA4 Data API (`analytics.readonly`) | Free | Worker | Read-only |
| GitHub bot actor | `seq23-bot` (`GITHUB_BOT_TOKEN` in Boss OS vault) | Free | Mac broker | Waiting on Sequoia to invite `seq23-bot` and create fine-grained token |

## Waiting on Sequoia
- **Merge guard-file PR**: `scripts/ops/simone/persona.md` and `src/worker/boss/agents/simoneTools.ts` are protected paths.
- **Google "Allow"** for `gmail.compose` on personal Gmail (needed before `draft_for_her` writes directly to personal Gmail Drafts; also requires merging the `scripts/validate/gmail-metadata-only.mjs` guard update).
- **`seq23-bot` token**: invite `seq23-bot` with write access, create fine-grained token (repos + contents/PRs/actions/workflows), save as vault `GITHUB_BOT_TOKEN`.
- **Step 0 inbox clean-out**: remains strictly dry-run until her OK.
