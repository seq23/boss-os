# Always-on agents: the $0 setup, and the upgrades when there is a budget

The owner's yes on 26 Dec 2026: "ok great i want that setup" and "keep it as close to $0 as u know". It covers all four full agents: Simone and Noelle (Boss OS), and Wren and Walker (West Peek OS).
Her ask that this be written down: "our plan for $0 with mac gh cloudflare needs to be documented and a potential upgrade when we get a budge tthat might make thing easier should be documented too".

## The $0 setup: three parts, one job each

| Part | Job | Cost |
|---|---|---|
| **The Mac** (set never to sleep, 26 Dec 2026) | Does the heavy Claude work on the plan seats: code, merge, browser, long turns. | $0 extra: the plan seats are a flat fee |
| **GitHub Actions** | The backup for the heavy work when the Mac is off, restarting or offline. | $0: both repos are public, and standard runners are free |
| **Cloudflare Worker** (free tier) | The doorbell. Every minute it notices new mail and stuck cards, keeps state, does the small safe steps, and wakes whichever worker is free. | $0 within the free tier; at most $30 a month for everything on Cloudflare (rule cloudflare-overage) |

### How one piece of work flows
- Mail or a card arrives, and the Worker sees it within a minute.
- It takes a **lease**: one atomic database update on the card. Whoever takes the lease owns the card, so the Mac and GitHub never both work it.
- **If the Mac is up**, the Mac claimer runs the turn. **If it is not** (no recent heartbeat), the Worker starts a GitHub workflow_dispatch run, which runs the turn on the same model order.
- A failed run releases the lease. Every send is claimed once, so a retry never sends twice.
- If the Mac claimer has gone quiet, the Worker's chief watch alerts the chief (Wren, or Simone) first, then the developer.

### What runs where today (26 Dec 2026)
- **Simone:** GitHub lane landed (#1161), but it only answers and doesn't act yet.
- **Noelle:** GitHub lane landed (#1177).
- **Wren and Walker:** their turns are Mac-only. The GitHub lane is being built in West Peek OS. Their Worker sweeps (inbox, watch, chaser, reminders) already run every minute.
- The trigger is **workflow_dispatch**, which needs only a token with Actions: write on one repo. repository_dispatch is not used, because it needs Contents: write.

### Free-tier limits we watch

| Line | Free limit | Our use |
|---|---|---|
| Worker requests | 100,000 a day | a cron every minute is about 1,440 a day, plus mail |
| Worker CPU | 10 ms a call | no model calls run on the Worker's CPU |
| D1 database | 5 GB; 5M reads and 100K writes a day | West Peek OS is at about 377 MB |
| GitHub Actions | unlimited on public repos (standard runners) | — |
| Claude API | no free tier | last lane only, capped: her key $200 a month (Boss OS only), the West Peek key $100 a month (West Peek only) |

### What the $0 setup cannot do
- When the Mac is off, the browser and anything needing her signed-in Chrome wait for the Mac.
- A GitHub run starts in seconds to a minute, not instantly.
- Plan seats have usage limits. When they run out, work waits or drops to a free lane (names masked), and the capped API comes last.

## Upgrades when there is a budget (none is on; each needs the owner's yes)

Prices from the Claude pricing page (platform.claude.com/docs/en/about-claude/pricing) and Cloudflare's published plans, as of 26 Dec 2026. The per-month figures are estimates.

| Upgrade | What it makes easier | Rough cost |
|---|---|---|
| **1. Cloudflare Workers Paid** | 10M requests and 30M CPU-ms a month included, longer CPU per call, more cron triggers, more Durable Object headroom. Removes the free-tier worry and lets the doorbell do more of the small work itself. | **$5 a month** base, plus usage past the included amounts |
| **2. Claude API as a real cloud lane** for the small, safe turns (sorting, drafting a reply for a gate, chasing) | A chief turn with no Mac and no GitHub wait. Haiku 5.5 costs $0.10 / $0.50 per million input / output tokens; Sonnet 5.6 costs $2 / $10. | **Haiku:** about $0.01 a turn. **Sonnet:** about $0.15–0.20 a turn (50K in, 10K out, cached). 4 agents × 30 Sonnet turns a day is about **$500–700 a month**; mostly Haiku, **$20–60 a month** |
| **3. Claude Managed Agents** (Anthropic-hosted agent sessions) | The full agent loop in the cloud, with nothing on the Mac or GitHub to keep alive. The closest thing to "a Claude session that is always on". | tokens at API prices, plus **$0.08 per session-hour** while running |
| **4. A dedicated always-on machine** (for example a Mac mini on wired internet) | The Mac setup without the laptop's risks (battery, lid, travel, Wi-Fi). Browser work runs 24/7 too. | about **$600 once**, plus electricity |
| **5. More plan seats** | More heavy Claude work before limits, still at a flat fee. | per seat, per month |

**Order we'd recommend:**
- Upgrade 1 first: the cheapest headroom.
- Then upgrade 4, the biggest reliability gain for a one-off cost.
- Then upgrade 2 on Haiku only, for the doorbell's small turns.
- Upgrades 3 and 5 only when the work grows past that.

Every paid line keeps its cap and never auto-reloads (rule claude-api-cap). There is no monthly cap on Wren and Walker beyond West Peek's own API credit (her words 26 Dec 2026: "i dont want them capped").

## Her emergency switch: West Peek using her own key
West Peek never reaches her personal Claude API key unless her emergency switch is on (her ask 26 Dec 2026, a rare case). The switch is the Boss OS setting `claude_api_emergency_her_key_until`, which holds the time it runs until, at most 24 hours ahead. It goes off by itself, and her key's own cap still applies. Enforced in `src/shared/models/ledger.mjs` (`poolDecision`) and `src/worker/boss/routes/system.ts`, and pinned by `tests/boss/modelLedger.test.ts`. A one-tap button for it in West Peek OS's settings page is being built next.
