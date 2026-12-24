# Reducing repeated evidence in agent jobs

Use this guide when a job repeatedly carries large tool replies, source inventories, or instructions through model turns. Code extracts and assembles deterministic facts while the model makes decisions requiring judgment.

## Reference implementation

Start with [Boss OS #588](https://github.com/seq23/boss-os/pull/588) together with its [estimate correction #654](https://github.com/seq23/boss-os/pull/654).

The OpenSEO PostToolUse hook saves raw replies in a temporary private stash and exposes compact evidence to the model. Code reconstructs the report and estimates from the stash. Provider access stays with the existing authorized connector.

- scripts/ops/ai-visibility-hook.mjs handles tool replies.
- scripts/ops/lib/ai-visibility-digest.mjs extracts facts and reconstructs results.
- scripts/ops/ai-visibility-report.mjs assembles the report and validates estimates.
- scripts/ops/ai-visibility.sh owns the temporary stash and lifecycle.
- tests/aiVisibilityDigest.test.ts and tests/aiAnswers.test.ts cover the behavior.

## Applying the pattern

1. Record baseline input tokens, output coverage, verdicts, and required checks from comparable runs.
2. Identify repeated evidence. Define the fields needed for decisions, including stable IDs, source references, prices and conditions, failures, pending states, and pagination completeness.
3. Extract those fields deterministically. Keep source evidence available in the existing private runtime storage. Assemble structured final output in code where possible.
4. Handle missing, malformed, partial, or unread evidence explicitly. Fall back to the original read path where available, or emit the job's named stop. Empty evidence must never silently mean success.
5. Preserve permission locks, approval boundaries, budgets, outputs, and error propagation. Reuse existing helpers such as scripts/ops/lib/claude-lock.mjs.
6. Test synthetic fixtures or authorized local replay for equivalence, incomplete reads, duplicate IDs, malformed output, and safety-critical fields.
7. Use isolated branches and non-draft PRs with Outcome:, ## Self-review, and ## Not built. Obtain approval before merging protected files.
8. Verify production outputs and tokens together after deployment. Compare equivalent workloads across successful runs.

Commit synthetic fixtures and aggregate measurements only. Keep credentials, secret values, personal data, and raw production transcripts out of git, documentation, PRs, and receipts. Never extract connector OAuth credentials to implement this pattern.

## Five adaptations

| Job | Implementation | Review |
|---|---|---|
| Promise check | Boss OS scripts/ops/promise-check.py, invoked by npm run promise:check. Group source references, require stable IDs, validate verdict rows, reconstruct the original TSV. | [#659](https://github.com/seq23/boss-os/pull/659) |
| Porter | West Peek scripts/duties/web-property-change.mjs and its prompt. Supply standing rules plus the active phase, retaining complete LAND receipts. | [#649](https://github.com/seq23/west-peek-os/pull/649) |
| Partner tail | seq-bin scooter-watch.sh and job-evidence.py. Read an issue index once, then inspect relevant issue bodies. | [#229](https://github.com/seq23/seq-bin/pull/229) |
| P&P listings | seq-bin pnp-listings.sh, pnp-listings-job.md, and job-evidence.py. Extract already fetched live offers, retaining browser fallback for ambiguous evidence. | [#229](https://github.com/seq23/seq-bin/pull/229) |
| CI sweep | seq-bin ci-sweep.sh and job-evidence.py. Compact prior probes and markers, preserving red, pending, silent, duplicate-lane, and same-run evidence. | [#229](https://github.com/seq23/seq-bin/pull/229) |

Check PR status before reuse. Promise check was brought into the repository from an ad-hoc audit script. Its new command requires explicit invocation.

## Overnight Codex usage (17 Dec 2026)

Her words: "it shouldnt use so much usage to do these  sweeps and PR reviews and etc....something is off." The Dec 15–17 logs showed the CI sweep making 216 model calls before it failed, post-land engineering reviews running in 13 batches, night repair starting 33 sessions, and one repair spending about 8.9M tokens trying to commit from a sandbox that could not write Git's index. Models were rediscovering failures and fetching PR evidence the wrapper already had.

| Job | Implementation | Review |
|---|---|---|
| Overnight model route | Boss OS `src/shared/models/chains.json` kind 2 `overnight` (Codex, West Peek's Claude seat, Antigravity, her Claude seat, the capped API last; her ruling 24 Dec 2026), read by `chainFor(2, { overnight: true })`. Opt-in; ordinary kind 2 stays Claude first. | [#991](https://github.com/seq23/boss-os/pull/991) |
| CI sweep | seq-bin `ci-sweep.sh` appends only the lanes its GitHub probe flagged; `ci-sweep-prompt.md` no longer asks the model to scan notifications or re-list the fleet. Runs `ai-run --overnight-build`. | [seq-bin #376](https://github.com/seq23/seq-bin/pull/376) |
| Post-land engineering check | seq-bin `post-land-check` writes each PR's description and bounded diff to an evidence file once; a verdict comment carrying the same merge SHA is reused with no model call. | [seq-bin #376](https://github.com/seq23/seq-bin/pull/376) |
| Night repair | seq-bin `night-repair` runs `ai-run --overnight-build`, skips a live failure already handed to Boss OS, and commits the worker's listed files itself. | [seq-bin #376](https://github.com/seq23/seq-bin/pull/376) |

Production proof is pending. The first comparison is the 17 Dec 22:00 CT run's logs against the Dec 15–17 baseline (her task sheet `overnight-codex-usage.md`, review-pending), and the two PRs' Outcome checks are due 18 Dec 2026. Boss OS's own overnight live-outcome repairs (`repo-change.mjs --live-outcome-repairs`) still run ordinary kind 2, Claude first.

One effect of the new order that the logs should show: the sweep and night repair also pass `--routine`, and ai-run's routine wait runs just before the Claude lane. With Codex now ahead of Claude, a Codex usage limit that resets within 24 hours (or gives no reset time, once) ends the run `NAMED STOP [WAIT_FOR_CODEX_RESET]` without trying Claude or Antigravity. Before #991 that wait could not fire for kind 2, because Claude came first.

## Regression cases

- Estimate provenance. The Dec 2 run hit an estimate check despite reading five sites. #654 derives estimates from saved replies. Missing estimates for tracked sites still stop the job. Sites without trackers remain explicitly unpriced.
- Echoed results. Runners can echo prompts. Indent prior-round markers and ignore indented markers when extracting results so old completion text cannot certify a new run.
- Permission isolation. Read-only tools alone do not satisfy the Claude permission lock. Promise check uses the shared lock helper with its own settings file.
- Runtime compatibility. seq-bin can use the Mac system Python. Avoid newer features unless the entrypoint selects a supported interpreter.
- Browser fixture startup. West Peek's Linux sign-in fixture failed before creating DevToolsActivePort. #649 aligns the disposable Linux launch with Playwright's no-sandbox fixture setting and reports startup failure. Cookie persistence and profile ownership assertions remain required. This adjustment belongs to the test fixture.

## Evidence recorded on 3 December 2026

- Dec 2 AI Answers reported 465,930 input tokens, 22,531 output tokens, 32 turns, and five sites read. The estimate stop makes this incomplete operational proof.
- The two focused suites for the corrected OpenSEO implementation passed 93 tests locally.
- Dec 3 reported zero input/output tokens with AI_USAGE_EXHAUSTED and OPENSEO_NOT_REACHED. It provides no post-fix production measurement.
- Porter static prompt bytes fell from 41,937 to 21,860–29,569 depending on phase. Production token savings remain unmeasured.
- Local adaptations passed 58 Porter tests, four Promise tests, 24 permission-lock tests, four evidence tests, 195 sweep assertions, three Partner tail suites, and 11 P&P assertions. West Peek's browser suite subsequently passed all 23 cases locally after installing its required browser.

Production proof for the five adaptations remains pending. Compare input tokens, output completeness, verdicts, and required gates together. Usage exhaustion or reduced prompt bytes alone cannot establish production savings.
