# The one model order (`chains.json`)

Model plan draft 3, her yes 4 Dec 2026 ("ok yes go with draft 3"). Plan page: the "Model plan: every job, every
fallback" artifact. This JSON is the ONLY place a lane order, a model id or the Claude API cap is written. Boss OS
reads it through `chains.mjs` (any-model.mjs on the Mac and in cloud jobs, freeModel.ts on the Worker); ai-run and
West Peek OS read the same file's shape. It is plain JSON with no dependencies, so another repo can copy or fetch it.

## Shape

| Key | What it holds |
|---|---|
| `cooldownMinutes` | How long a lane that failed is passed over before it is tried again (never "for the whole run"). |
| `claudeApiCap` | `warnCents` (a Notices line in her morning email), `stopCents` (every `claude_api` lane refuses with the named stop `stop` until the 1st). Cents per calendar month. |
| `lanes.<id>` | `company`, `where` (`mac` = Antigravity and Codex sign in with a file on her Mac, so they are skipped by name anywhere else; `anywhere`), `pay` (`plan`, `free`, `overage`, `capped`), `how`, and for Antigravity `agyGroup` (the group name `agy usage` prints). |
| `models` | The concrete model ids. A step names a short model (`opus`, `hydrogen`); `models` resolves it per lane. |
| `geminiKeyPool` | The vault names of every free Gemini key; the free lane rotates through them on 429. |
| `claudeApiPriceMicrosPerToken` | Price per token in millionths of a dollar, for the cap ledger's cents. |
| `kinds.<id>` | `name`, `label`, `order` (first → last; each step `{ lane, model?, maskedOnly? }`), and for kind 3 `stepUp` / `dealStepUp` (asked once when an answer is unsure). |

## Kinds

1 high stakes, 2 hard internal, 3 reading and sorting (the default when a caller passes none), 4 public writing in
bulk, 5 her sessions, `wpos_lp` West Peek OS real LP data only. `maskedOnly: true` on a step means a free model may
see that kind only with names and amounts masked; **only real LP data in West Peek OS is limited** — everything
else, in every system, uses kinds 1–5 with no masking.

## Rules a reader keeps

- An unknown kind is refused, never read on another kind's order.
- Every lane that fails or is skipped logs one line: lane, reason, next lane.
- Every chain ends in `claude_api`, and every `claude_api` use goes through the cap.
