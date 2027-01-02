# The one model order (`chains.json`)

Model plan draft 3, her yes 4 Dec 2026 ("ok yes go with draft 3"). Plan page: the "Model plan: every job, every
fallback" artifact. This JSON is the ONLY place a lane order, a model id or the Claude API cap is written. Boss OS
reads it through `chains.mjs` (any-model.mjs on the Mac and in cloud jobs, freeModel.ts on the Worker); ai-run and
West Peek OS read the same file's shape. It is plain JSON with no dependencies, so another repo can copy or fetch it.

## Shape

| Key | What it holds |
|---|---|
| `cooldownMinutes` | How long a lane that failed is passed over before it is tried again (never "for the whole run"). |
| `claudeApiPool` | The two-key Claude API pool (her ask 9 Dec 2026). `keys.<id>`: `secret` (the vault name), `heldBy` (the scopes that hold the key: Boss OS never holds `westpeek`), `warnCents` (a Notices line in her morning email, once a key-month), `stopCents` (that key refuses with `stop` once `claude_api_cap_enforced` is on), `cycleStartDay` (the day of the month, Central, its credit month starts: hers the 27th; West Peek's the 9th, the day its key was made, an assumption until its Console shows the renewal day), `dollarsSetting` / `maxDollars` (her budget as one Boss OS setting, never above `maxDollars`). `order.<scope>`: the keys a scope tries, first → last (`boss-os`: hers then West Peek's; `west-peek`: West Peek's then hers). A key Anthropic says is out of credit is `creditStop` for its month, switch or no switch. Moving off the first key is `failover`, a named stop written to the ledger (0-cent row, once a key/scope/month); a key the scope does not hold is `unreachable`, never called. `cloudCopy`: the cloud copy's calls, counted as `claude-api-her` on the `seq` key; `subCapCents: null` = no cap of its own, the key's stop holds. `westPeekSide`: how West Peek OS joins (its key lives only in its own vault; it posts rows with `key: "westpeek"` and asks `GET /api/boss/model-ledger/claude-api?scope=west-peek`). |
| `lanes.<id>` | `company`, `where` (`mac` = Antigravity and Codex sign in with a file on her Mac, so they are skipped by name anywhere else; `anywhere`), `pay` (`plan`, `free`, `overage`, `capped`), `how`, and for Antigravity `agyGroup` (the group name `agy usage` prints). `credential`: the allowance the lane spends (two lanes with one credential run out together). `floor`: `any`, or `masked` for a free lane, where private text goes only with names masked and the refused kinds never. A row without either fails `validate:full-agents`. |
| `models` | The concrete model ids. A step names a short model (`opus`, `hydrogen`); `models` resolves it per lane. `gemini_free` lists every free Gemini model: `[0]` is the reading model, and the Worker router and grounded search may ask any of them (the key's answers decide which still work). |
| `geminiKeyPool` | The vault names of every free Gemini key; the free lane rotates through them on 429. |
| `claudeApiPriceMicrosPerToken` | Price per token in millionths of a dollar, for the cap ledger's cents. `longPromptOver` with `longIn`/`longOut`: the price past that many prompt tokens (Haiku). A model with no price is refused before any call. |
| `kinds.<id>` | `name`, `label`, `order` (first → last; each step `{ lane, model?, maskedOnly? }`), for kind 3 `stepUp` / `dealStepUp` (asked once when an answer is unsure), and for kind 2 `overnight` (the whole order an overnight build or repair walks; see below). |

## Kinds

1 high stakes, 2 hard internal, 3 reading and sorting (the default when a caller passes none), 4 public writing in
bulk, 5 her sessions, `first_read` the first read of every email and ask (who it is for, which business or site, what
to do: Claude first, the capped API last; her ruling 9 Dec 2026, "first read = Claude first; sorting = cheap"), `agents` the agents' own sessions (Simone, Noelle): Claude seat, then Antigravity Claude, then Antigravity
Gemini, then Codex, then the free text lanes, then the capped API last (her asks 9 and 14 Dec 2026, "claude first , agy second and codex 3rd";
`agentsChain` in chains.mjs, fail closed; which lanes a free turn may read is under "Agent turns on a free lane" below). **Every kind falls back to the free models**
(Cloudflare, OpenRouter free, Gemini free) before the capped API (her ask 14 Dec 2026; `freeFallbackProblems`, held by
`validate:model-plan-page`), except a private read: her calendar's details and her chat (`private: true` in any-model) skip every
free lane, and mail (`private: "mask-names"`; the Worker's first read) reaches one only after the paid lanes, with
names masked (rule private-data-routes, her words 25 Dec 2026; a sender, subject and short preview may still be
sorted on one). `wpos_lp` West Peek OS
real LP data only. `private_free` (Ask Pearl on Porch & Party, typed questions that may name a customer) is Workers AI
only, with no other fallback: `PRIVATE_KINDS`, and any other lane in it fails `validate:model-plan-page`. `directory_refresh`
(the monthly WKYS directory refresh, which edits public pages) is a Claude plan seat or nothing: `PLAN_ONLY_KINDS`, the same check. `maskedOnly: true` on a step means a free model may
see that kind only with names masked (names only, nothing else; her ruling 9 Dec 2026: "just mask names only"); **only real LP data in West Peek OS is limited** — everything
else, in every system, uses kinds 1–5 with no masking.

**The overnight build and repair route** (her words 24 Dec 2026: "ok we can use westpeek's seat claude for overnight
repairs as a second step and mine can be last just before free models"; before that, 17 Dec 2026: "i would prefer codx be
first for these kind of overnight builds and repairs"). Kind 2 holds `overnight`, the whole order
`chainFor(2, { overnight: true })` returns: Codex, then West Peek's Claude seat (`wp_claude_seat`: its own token from the
west-peek-os vault, never her login), then Antigravity's two lanes, then her Claude seat, and the capped Claude API last.
No free lane is in it: the free lanes are text-only, and a build needs tools. `night-repair` sets `AI_RUN_NO_CREDIT=1`,
so for it the API step is never tried and the chain ends after her seat in a named stop. West Peek's seat is given
repairs on synthetic data only. The order is opt-in: only ai-run's `--overnight-build` asks for it (seq-bin
`ci-sweep.sh` and `night-repair`, both worker kind 2), and every other kind 2 caller still starts on Claude's plan. An
`overnight` that is missing, names a lane the file does not hold or starts on a lane that is not `pay: "plan"` throws
`OVERNIGHT_ORDER_MISSING`; ai-run refuses `--overnight-build` on any other kind. Both overnight callers also pass
`--routine`, and ai-run's routine wait sits just before her own Claude lane: when Codex is out on usage and says it is
back within 24 hours (or gives no time, once) and the lanes before hers could not answer either, the run ends `NAMED STOP
[WAIT_FOR_CODEX_RESET]` and her seat is not used.

The 30 Dec usage safeguard gives bounded routine work its own Codex plan selectors:
`models.codex_seat.routine` for approved simpler rubric/repair work and
`models.codex_seat.routine_escalation` for one bounded targeted escalation or complex daily briefing research/writing.
These are opt-in callers of the same Codex seat, not new provider lanes, paid APIs, or a change to her global default.
The overnight jobs carry their own attempt caps; the daily briefing uses the cheaper model only for the separate rubric
reader and never routes its private reader file to a free model.

## Agent turns on a free lane (`scripts/ops/lib/free-draft.mjs`)

A free lane has no tools: it reads, sorts and drafts. It is handed only her own mail's subject and own words, names
masked by `maskNames.mjs`; a masking failure, an address still readable, a secret, or any other kind of turn (a typed
or spoken ask, which is chat; the daily pass; booked, stuck, agent and tech turns) refuses the lane. The draft is kept
on the item, the item stays open, and it waits for a lane with tools; it is never marked done or sent. The capped API
takes a drafted item only when a tool action is waiting, inside `claude_api_cap_dollars`. The contract
(`src/shared/boss/full-agents.json` `lane_order`) points at this order and never names a lane.

## Rules a reader keeps

- An unknown kind is refused, never read on another kind's order.
- Every lane that fails or is skipped logs one line: lane, reason, next lane.
- **The Claude API is the last resort** (her ruling 11 Dec 2026: "claude api credit should be a last resort when
  everything is out nothing should run on it"). Every chain that holds `claude_api` holds it as its LAST step
  (every kind, `stepUp` and `dealStepUp`), and every use goes through the cap. A walker reaches it only after every plan
  and free lane before it failed. A walker that could not even try an earlier lane (the Worker, a cloud job: the Mac's
  plan lanes do not run there) stops on NAMED STOP [MAC_LANES_FIRST] instead and the work goes to the Mac or waits;
  only a Mac that is down (not seen by the Worker) counts as those lanes being out. No code calls the API lane outside
  a chain walker. `npm run validate:api-last` fails a chain file or a source file that breaks this. WKYS's paid
  product engine keeps its own API route (her words 11 Dec 2026: "the paid wkys is api and thats fine").

## The ledger and the cap (`ledger.mjs`, migration 0389)

- **Where it is written.** D1 `claude_api_ledger` (one row per use, cents, Central calendar month), `model_calls`
  (answered calls by lane and kind) and `cloudflare_month` (one Cloudflare cost total per bill month, which `mayOptionalCloudflareWorkRun` reads).
- **Every claude_api path writes it and asks it first.** The Worker's Anthropic adapter (`router/anthropic.ts`,
  refuses without `claudeApiLedger` in its context); `any-model.mjs` (`apiCredit` through `macLedger`); ai-run's
  credit run and talk (the vault's credit gate, `scripts/vault/credit-gate.mjs`, before the key is handed over;
  their spend is the usage log's `claude-credit` lines, posted by `macLedger().sync()`). At the cap no other vault
  child gets `ANTHROPIC_API_KEY` either.
- **The cap always holds.** At `stopCents` no more calls go out on that key until the next Central month, and the
  next lane in the chain answers instead. No setting turns this off (the old `claude_api_cap_enforced` switch is
  gone; only raising `claude_api_cap_dollars` lets more out). A ledger that cannot be read refuses. Nothing
  reloads Console credit. The first refusal at the cap writes one Notices line per key per credit month. The stop
  is judged on money already spent, so the call that crosses the line can end a little above it. Offline, the Mac
  trusts the last total for 6 hours, plus what it has not posted yet.
- **Her monthly budget is a setting, not code** (her ask 6 Dec 2026). `PUT /api/boss/system/settings/claude_api_cap_dollars`
  with whole dollars ("300") moves `stopCents`, and `warnCents` sits $50 below it. Delete the setting (or set nothing) and
  chains.json's default ($200 / $150) applies. A value outside 1 to 500 is refused when set, and ignored if found.
- **Cloudflare's month.** Her budget is $30 a month for everything on Cloudflare, the $5 plan included (ruling 1 Jan
  2027). Toni's risk watch prices both accounts' per-use charges for the bill month (from the 12th) and posts one total.
  Past $25 of them, used or on pace, the `workers_ai_main` lane stops and one Notices line goes out. No whole read in
  2 days also stops it. Live sites, R2 and D1 are never stopped.
- **Monday.** One Notices line: calls per lane per kind last week, and how many reached the Claude API.
