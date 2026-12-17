## Boss OS add-on: ship-ready

These are the Boss OS specifics for this method and its section files, in their original wording.

### From SKILL.md

- Rules: this repo's `AGENTS.md` and `docs/WORKING_RULES.md`, and her ruling in the `personal` brain → Settled decisions, 19 Nov 2026 "VETERAN QUALITY BAR, HANDS-OFF" (`~/Brains/personal.md` on her Mac). This skill is the how-to.

- 1. **The builder never grades its own work.** (Exception, her ruling 5 Dec 2026: "its too much to have a reviewer look at each post. she uses her POV and quality bar and POV as a laywer on top too": the growth agent's posts, reels, carousels, pins and emails are checked by the growth agent herself against §6, with no reviewer per post. Code, pages and apps still get the fresh reviewer.) A fresh reviewer (a new agent or a model call with no stake, given only the output, the brand note and this checklist) does the review. The route is the coordinator's choice (CLAUDE.md: no standing rule ties a job to a model); Claude for the first of any kind (first video in a lane, first page template, first app screen set, first post on a channel).
- 8. **An agent she talks to (the growth agent, the chief of staff, the fund-side chief of staff, the partner's chief of staff, any new one) passes "does it feel like talking to Claude" before it lands** (her catch 24 Nov 2026: the growth agent was built as a locked form-filler with a fixed list of moves; she cannot build, so the drama carousels approved 22 Nov had no way to exist; her point: the growth agent should feel like talking to Claude itself, and a persona is only a name, a face and a single aim). Two checks, both judged by a fresh reviewer against HER words, never the brief's:
- **Before it lands:** it takes one of her REAL pending asks from idea to done alone (for the growth agent: a drama carousel built, reviewed and posted), reached the way she reaches it (boss@/os@ email or its Boss OS / the fund's OS page), and its reply reads like Claude, not a template. A reviewer PASS on ledger rows, exit codes or tests alone is not a PASS here.
- Print size and bleed right (KDP covers); pins 2:3.
- Her ask 5 Dec 2026: "maybe the quality bar can compare competitors stuff thats out there for quality?" The bar for content is the best work rivals are posting now, not a checklist. Whoever makes the piece (the growth agent for her own posts) runs this before it goes out; §4B and §4C still apply.
- In Boss OS, "the OS's own rules list" is `src/shared/boss/rules.json`, shown on the Working rules page and rendered to `docs/WORKING_RULES.md`.

### From app-review.md

- **No gate she must clear that the store doesn't require** (her words 22 Nov 2026, after a self-made license-tester purchase held two apps). Before any check needs her device, account, sign-in or purchase, confirm that Apple or Google requires it. If it isn't required, send the app, and prove it later by a route that needs nothing from her (CI emulator, RevenueCat sandbox, internal track), or as a dated Open Loops row. The only things that stay ask-first are money, her accounts, legal, and publishing that can't be quietly undone.
- **The run**: the preview workflow calls boss-os `tap-through.yml` on GitHub (never Playwright on the Mac): 390 px, light and dark, a video per journey, a shot per step, every write blocked unless mocked with test values. A red run (DEAD_BUTTON, CONSOLE_ERROR, ERROR_SCREEN, STEP_UNREACHABLE, PROMISE_UNBUILT) blocks `land`; PREVIEW_DOWN, FLOW_INVALID and FLOW_TAPS_NOTHING are named stops, never a pass.
- **The review**: `ship-review --kind tap-through --on-github --flow seq23/<repo>@<branch> --brand <slug> --target <PR preview URL> --pr seq23/<repo>#N`. The reviewer judges the shots, dark sheets and video sheets against this file and the brand skill; every measured failure is a FAIL finding; a stopped run is CAPTURE_INCOMPLETE.

### From design.md

- description: the owner's design standard for every screen, page, dashboard, admin console, operator tool, mock-up and owner email, in every project (built on Boss OS Today v4, approved 31 Oct 2026). Load whenever she says "make it calm", and before designing, mocking up, restyling or reviewing any UI anyone will operate — especially a non-technical person on a phone.
- Her standard, drawn from Boss OS Today v4 (`src/client/boss/pages/Today.tsx`, `components/TodayList.tsx`,
  `components/Shell.tsx`, `styles.css`: its type scale and Today rules) and the party-rental /admin console.
- **One count, computed once, read everywhere** (summary, tab badge, email). Boss: `src/worker/boss/today/list.ts`.
- **Every recommendation carries "Why: …" in one line**; a row that cannot say why comes off (`scripts/validate/a-recommendation-says-why.mjs`; "id rather the capital tab just not list buyers like this").
- **Four ordered levels; a heading is never quieter than what it introduces**: 1 = 21px/600 (the block's own answer) · 2 = 18px/600 (section) · 3 = 16px/600 (sub-heading) · 4 = 15px/400 (body). Her words: "headings should be bold and have diff visual weight than the normal text". Guard: `one-scale-for-the-morning.mjs`.
- **Faces, one job each**: serif for headings and spoken lines (Boss: Cormorant Garamond); sans for body and every control (Karla / Inter); mono for numbers and the small uppercase labels (IBM Plex Mono). A script face is wordmark only, ≥32px.
- **Lists speak while loading** (a reviewer check: the old Boss OS validator found 0 lists and retires with the chassis); a missing value is named ("not tracked yet"), never guessed.
- **Bottom tab bar: at most four primary tabs + "☰ More"** opening a labelled panel above the nav. WHY: "Nine tabs in two rows took ~250 of the phone's 844px" (`Shell.tsx`).
- **The one thing she does from anywhere is a floating pill above the nav** ("✎ Tell the chief of staff"), never a box pushing the list down.
- **Pickers and filters are pull-downs**, not bubble rows. **Deep links for every detail** (`/?tab=brains&brain=<slug>`).
- **Nothing scrolls sideways**: labels `min-width: 8rem`, values wrap under them, `overflow-wrap: anywhere` on user text. Guard: `e2e/boss-phone-layout.spec.ts`.
- **On app screens dark mode is optional, unless the project already has it** (then every new screen keeps it). Boss OS has it: `src/client/boss/styles.css` sets `color-scheme: light dark` and a dark palette under `@media (prefers-color-scheme: dark)` (`:root:not([data-theme="light"])`), so every new Boss OS screen keeps dark mode.

### From design-references/tokens-and-wording.md

- # Tokens and wording (from the approved Boss OS Today v4 mock, 31 Oct 2026)
- Live Boss OS, light (`src/client/boss/styles.css :root`, with the 5 Dec 2026 contrast fixes): `--ground #fdf8f4` ·
  `--card #fffcfa` · `--line #ecdcd6` · `--ink #3d2f33` · `--muted #76646a` · `--gold #c8a45c` · `--gold-deep #86681f` ·
  `--rose #9e4b59` · `--reject #a94444` · `--ok #3f7349`. Dark (same file, `prefers-color-scheme: dark`): `--ground #17120f` ·
  `--card #211a17` · `--line #3d322d` · `--ink #f3ebe4` · `--muted #b9a9a2` · `--gold #d9b56b` · `--gold-deep #e6c47f` ·
  `--rose #e9a5b0` · `--reject #f2978e` · `--ok #93c99d`. Read the file for the rest; it wins over this list.

### From engineering.md

- Her question: "would a 20 yr veteran do this?" The rest of `ship-ready` judges what a person sees; this file judges how the system is built. It applies to every change of any size, by any builder (Claude, Codex, Boss OS employees, the partner tail).
- No → the PR does the rebuild, or names it as a dated Open Loops row with a finish line. Never "noted".
- Found → fixed now, in its own PR if it is big. Size is never a reason to park it (her ruling 22 Nov 2026, after a sweep parked 8 rebuilds as Open Loops rows: "why... instead of asking me if i wanted u to fix them now asap?"). Only a finding that needs her decision, money, or an account only she holds becomes an Open Loops row (date, owner, finish line), and the report says that is why. Never a TODO.
- On the 1st, beside the rules review: per main system (the fund's OS, Boss OS, each business system, each app), "would we build it this way today?" Rebuilds it names are started that day as their own PRs; only her-decision items go on Open Loops.

### From launch.md

- **A rebrand or redesign changes the look, never the search shape** (her call 6 Nov 2026, every site): headings, answer-first copy, question headings, FAQ, schema, service/city words and internal links keep their wording and structure; the preview carries a "Search-safe" note listing any change. **After the redesign lands, run a search-shape audit** (`search-readiness` skill: the boss-os audit for that site, compared item by item with the last result before the redesign); any item that went from pass to fail is fixed that day.
- 7. **Scorecard row** in Boss OS before launch (result that counts, day-30/60 floors, version B) and the `new-job` checklist for any job it adds.

### From operator-console.md

- Learned on the party-rental /admin console (p-n-p PRs #88–#165, `docs/admin-console.md`): an operator about

### From owner-email.md

- description: How to build any email sent to the owner or to an operator by a job, agent or app (morning emails, weekly roundups, problem/repair reports, decision cards, operator to-do lists). Use when writing, changing or reviewing a sender, its template, subject, layout, size, plain-text part or dedupe — in boss-os, west-peek-os, p-n-p or any repo. Not for outreach to outsiders (that is outreach-voice).
- In the origin quote above, the [OS] is Boss OS (her words: "the emails from the boss OS agents").
- The one layout and gate: boss-os `src/shared/boss/mail/plain.mjs`. The morning email:
  `scripts/ops/your-day.mjs` + `src/shared/boss/mail/morning.mjs`. Operator example: p-n-p
  `functions/_lib/todo-email.mjs`. Approving by reply: load `reply-to-approve`.
- **Write a section into the existing rhythm email; never start a new email.** WHY: "ONE morning email from the chief of staff (06:40)". Mondays add "This week" to the same email.
- **Budget 80,000 bytes of HTML** (`EMAIL_HTML_BUDGET`, pinned by `tests/morningSizeAndMatches.test.ts`). WHY: Gmail clips at ~102 KB and hides the bottom half ("never risk the size limit", 24 Oct).
- **Comparable things are one grid** (Company | From → To | Fit | Open ›), best first, capped, "(+N more)". A ⭐ only when every star test in `scripts/ops/interest-grid.mjs STAR` holds.
- **One jargon list (`JARGON` in plain.mjs, each entry `ban`, `plain`, `sample`) and one gate for every sender, Mac or Worker.** Refused: Gmail ids/hex, commands, `/api/` links, PR numbers, `#tags`, UTC times, "I could not read", 3+ bare links.
- **Job codes ride in the `X-Boss-Ref` header**, recorded against the Message-ID her reply quotes; never in visible text.
- **A held email becomes a fix job, never a send.** Guard: `npm run validate:email-plain` runs blurred copies of the bad emails (each must fail) and a sample of every sender (each must pass).
- **Keep a memory of keys and first-shown day** (`src/shared/boss/mail/morningMemory.mjs`, pinned by `tests/morningMemory.test.ts`).
- [ ] Passes `validate:email-plain`; a held email opens a fix job

### From search.md

- Rules: follow `~/.claude/CLAUDE.md` and the site's brain — for the grid, the umbrella brain's Voice + Settled decisions (scope / grid repos, growth loop and waves, backlink network, refresh, protected pages, the fund's community separation); this skill is only the how-to.
- Work from her checklist in code, not generic SEO advice. Source of truth: boss-os `src/shared/boss/searchReadiness/checklist.json` (read the file for the count: host/crawl, every page, entity/structured data, answer engines, discovery/measurement, demand program, links/authority, guards, launch order, free posture, lead-gen + hyperlocal) and `sites.json` (grid sites + coverage manifests).
- Weekly audit: launchd `com.seq.boss-sites-audit` Mon 05:40 → fix briefs in the search-readiness fix queue on the Mac → the program agent's repair run. Order: fixes touching the most buyer prompts (the list in the site brain's Growth roster, kept by growth-director's AI answer loop) run first, then by severity; every fix still lands that week, none is parked. The order is set where the queue is built (boss-os sites audit), with one test.
- 1. **Entity alias & privacy hygiene in `Organization` JSON-LD:** Bind every public brand name and secondary brand alias in `alternateName` (e.g., `["the paid-report product", "the app studio"]`) + wire live external profiles into `sameAs`. **Never** expose private holding-company LLC names in `Organization` JSON-LD or public directories unless legally required.
- **Source of truth stays her checklist** (boss-os `src/shared/boss/searchReadiness/checklist.json`); each line below cites its item id. A new lesson goes into checklist.json first, then here.

### From security.md

- **The owner's password opens every door, on every brand (her ruling 22 Nov 2026).** Guest, crew, host, speaker, sponsor, VIP, operator, console, preview and any new gate accept it and sign her in as the owner. No security fix or review may remove it from a door; a review FAILS any change that makes a door refuse it, and the test tries it on every door from the route list (the community site's PR #118 removed it from the guest door).
