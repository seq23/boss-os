# How our pages get built

One map of how every search page on her sites is found, written, checked, published, measured and
improved, and who decides what. It is part of Noelle's search plan (SEO, AEO, GEO). The same content,
in plain words, is the "How our pages get built" section of Noelle's page:
https://claude.ai/artifact/DspvSJ9PqdksQLwrCdW5fq#pages

Checked against code, configs on `main` and the live sites on 5 Dec 2026. Anything not checked is marked
SUSPECTED. When this doc and the code disagree, the code wins: fix this doc.

## In one minute

- **One shared engine, the Search Loop** (`seq23/search-loop`), runs on every selling site, at $0, on free
  models only. Each site has one settings file (`search-loop.config.json`) and one small workflow that calls
  the engine every day.
- **It finds searches the site can win, writes one page per search, checks it against her search checklist,
  and publishes it only if it passes.** Then it measures each page at 2, 4 and 8 weeks and 90 days and
  improves it, undoes a change that made it worse, or folds a dead page into a stronger one.
- **A cap per site limits how many engine pages can be live.** The cap grows only when the site's Google
  impressions grow (her rule, 3 Nov 2026). Raising it by hand is her call.
- **A few sites also have their own page makers** (the six guide sites, Hicks's Resources calendar,
  WKYS's hand-written landing pages, some content jobs). Those are listed below.
- **Around the pages:** the Monday Search Readiness audit checks every site and queues fixes for Danielle;
  the backlink libraries (an outside publisher) take link requests; competitor "vs" pages are built by hand
  with a skill; every site serves `llms.txt` and pings IndexNow.
- **Noelle steers; the machines run.** She picks the searches and topics to push, sends link requests and
  reads the weekly reports. Nothing in the daily publishing path is an agent.

## The flow

```
 search ──▶ FIND ──▶ WRITE ──▶ GATE ──▶ PUBLISH ──▶ MEASURE ──▶ STRENGTHEN / UNDO / MERGE
 (what people   (weekly)  (daily,   (her        (straight    (2, 4, 8 wks,   (better page kept;
  type and ask             free      checklist,  away, under  90 days; AI     worse change undone;
  AI)                      models)   no invented the cap)     answers)        90 days dead → 301)
                                     facts)                                          │
        ▲────────────────────────── winners seed more searches ◀─────────────────────┘
```

1. **Find (weekly).** Searches come, in this order: AI answer misses (Boss OS `ai-misses`, a page ChatGPT,
   Gemini or AI Overviews left out), comparison searches ("X vs Y", "alternatives"), hand-given `seeds`
   (searches ChatGPT runs before recommending an app, her yes 27 Nov), the site's priority topics, then the
   rest. Sources: Search Console, Google and Bing autocomplete, Bing Webmaster, Brave's top 10 (free credit,
   capped at 70%). Two lanes: about 2 in 3 are searches the site can be #1 for now, 1 in 3 are searches it
   already ranks 8-30 for (her 3 Nov ruling). Never scraped, never paid.
2. **Write (daily).** One page per search, by free models (Gemini free tier, OpenRouter free, Workers AI;
   `NO_FREE_MODEL` if all are out). A search with the same intent as an existing page does not make a new
   page: it becomes a "strengthen" brief for that page.
3. **Gate.** Her Search Readiness checklist (boss-os `checklist.json`) plus safety: nothing invented
   (statistics, reviews, people, credentials), every fact sourced to a page that answers 200, links only
   to allowed targets, no near-duplicate, health and dental sites get a strict claims gate, a product page
   may only say what the site's `product.facts` say. Style misses are notes, never blocks (2 Nov). A failing
   draft gets two fix tries, then is dropped and retried later; never published thin.
4. **Publish.** Straight away, under the site's cap and daily limit. Each page ends in the site's one action
   and is linked from related pages so it is never an orphan (except Horse; see rules).
5. **Measure.** Search Console clicks and position, index status, AI-referral visits, AI-bot hits. Every run
   uploads a `search-loop-week` report; Boss OS reads it into the Monday audit, the Wednesday Spry email and
   Noelle's scorecard.
6. **Strengthen or undo.** Pages near page 1 and pages AI answers leave out are rewritten once, with a
   before/after snapshot; worse after → undone automatically. 90 days with no impressions → merged into a
   stronger page with a 301. Every 30-90 days each page's sources are re-checked; its date moves only when
   its words changed (no fake freshness, risk R-ADV-12).

## Every site

Caps are the live-page ceilings in each site's `data/search-loop/cap.json` on 5 Dec 2026 (they move weekly
with impressions). "Engine version" is what the site's daily job runs.

| Site | Repo | What makes pages | Cap (live pages; per day) | Who approves | Where to look |
|---|---|---|---|---|---|
| wekeepyouspry.com (WKYS) | WKYS | Search Loop; 41 hand-written landing pages incl. the 12-page blitz of 1 Dec (`site/pages/blitz.mjs`) | 15 (fixed in config); 3/day | Nobody (Noelle steers) | `data/search-loop/` |
| keepmyproof.com | keepmyproof | Search Loop (8 seeds) | 31 | Nobody | `data/search-loop/` |
| approvalprep.com | approvalprep | Search Loop (10 seeds); Saturday page-refresh queue | 28 | Nobody | `data/search-loop/` |
| peacebestillapp.com | peace-be-still | Search Loop, slow, faith/health gate (9 seeds) | 19; 3/day | Nobody | `data/search-loop/` |
| weddingplannerfree.com (Dream Wedding) | dream-wedding-builder | Search Loop, slow (5 seeds); `full-safe-autonomy.yml` publishes authority batches (SUSPECTED: limits not read) | 35; 1/day | Nobody | `data/search-loop/` |
| aplayermode.com | sprylabs-hpc-site (`search-loop.aplayermode.config.json`) | Search Loop (5 seeds) | 25 | Menu pages need approval | `data/search-loop-aplayermode/` |
| billionairehighperformancecoach.com | sprylabs-hpc-site | Search Loop, slow | 46; 3/day | Nobody | `data/search-loop/` |
| theindustryguides.com (Industry Guides) | local-guides-citation-velocity | Search Loop, the daily new-page builder for the guide network; health gate | 13 (fixed); 10/day | Nobody | `data/search-loop/` |
| The six guide sites: theaccidentguides.com, dentistryguides.com, neuroevalguides.com, hormonesivhair.com, uscisexam.com, memphisseniorcarehomes.com | local-guides-generator | Fill and repair only: a guide only for a topic on the velocity repo's `missing-guides.json` (1,200+ words, 2 sources), at most 5 a week; plus checks and repairs of existing guides and the lead form. New city only by hand (`add_city_request.yml`) | 5 new guides a week | Nobody | `data/search-loop/<site>/` |
| porchandparty901.com (P&P) | p-n-p | Search Loop; rental inventory pages by hand-run (`inventory-publish.yml`) | 35 | Nobody | `data/search-loop/` |
| horselegalguide.com (Horse, client) | horse-legal-guide-velocity | Search Loop "hidden" question pages (never in menus); published pages frozen; engine v1.22.0 (5 Dec 2026) | 18; 3/day | Hidden pages and fixes: nobody. A hand-made new post: the owners' approval queue in `/admin/` | `data/search-loop/`, `data/search-loop/pending/`, `approvals.json` |
| hicksconsulting.org (Hicks, client) | hicks-consulting-canonical | Search Loop; the Resources calendar (`content-publish.yml`, 08:17 CT slots written by the engine's writer); published pages frozen; engine v1.22.0 (5 Dec 2026) | 10; 1/day | Main-site pages and their copy: Sequoia. Blog, Resources, question pages, fixes: nobody | `data/search-loop/` |
| detoxdenver.org (friend) | dianne-place-recovery-services | Search Loop, slow, health gate; `content_publish.yml` | 19; 3/day | Nobody | `data/search-loop/` |
| cynthiabrowndds.com (friend) | cynthia-brown-dds-site | Search Loop, dental gate; Thursday `content-publish.yml` | 22 | Nobody | `data/search-loop/` |
| virtualagency-os.com (WPP-llm) | WPP-llm | Forwards to westpeek.live since 25 Dec 2026; no pages, Search Loop off | - | - | - |
| guides.time-2-read.com | dailystory | Search Loop OFF (partnerships only, 4 Dec); its 23 pages stay live | 0 new | Nobody | `data/search-loop/` |
| learn.heygetonmylevel.com | heygetonmylevel | Search Loop switched off (`mode: off`; reports only) | - | - | - |

No search work at all: Shirley Brown / WHA, Top Barz, the creator studios (her rulings).

## The pieces around the pages

### Search Readiness (boss-os)
- **The checklist** is data: `src/shared/boss/searchReadiness/checklist.json`; the sites are
  `sites.json`. Her pinned page (https://claude.ai/artifact/NeuuVmH18F9riJqYjVwTEy) is rendered from it
  (`npm run sites:page`); edit the JSON, never the page. The engine's gate uses the same checklist.
- **The Monday audit**, 05:40 (`com.seq.boss-sites-audit`, `npm run sites:audit -- --morning`), checks every
  site with free reads only and puts "The grid repos" into the Monday email.
- **The fix queue**: every failure becomes a brief in `~/.boss-os/search-readiness/fix-queue.json`
  (`npm run sites:fix-queue`). Danielle's repair run works it (section 1b of
  `scripts/ops/ahrefs-audit-fix-prompt.md`); Noelle is her manager for it (24 Nov).

### The backlink network (authority-backlink-network)
- **Three library sites**: founderoperatorlibrary.com, memphisvendorlibrary.com,
  professionalresourcelibrary.com. An outside publisher with its own Cloudflare account (22 Nov): it is
  never named as ours and our sites never link to it.
- **Requests only**: it pulls link requests (business, page, topic) from Boss OS
  `/api/boss/growth/backlink-orders`. Its daily calendar (09:22 CT) queues up to 2 guides per library.
- **1 in 4**: in any 4 weeks, at most 1 in 4 of a library's articles may link to her businesses
  (`REQUEST_SHARE = 0.25` in `scripts/lib/network_calendar.py`).
- **First link up front** (5 Dec, PR #200): a planned business with no link anywhere on the network gets
  one first article outside the 1-in-4 share, at most one per library a week; Time-2-Read never gets one.
  Glory By Us stays in the rotation, last priority.

### Competitor "vs" pages
- Skill `competitor-vs-pages`: reads a rival's robots.txt, llms.txt, llms-full.txt and sitemap, records
  each claim with its URL and date, and builds sourced comparison pages that keep only rows where we
  truly win, with a "not affiliated" line and no logos. Never a rival's name in store keywords.
- The engine also builds comparison searches first (v1.16.0) and names a rival only in a sourced fact.

### llms.txt and IndexNow
- Every engine site serves `/llms.txt` (live 200 on 15 of 16 checked, 5 Dec; guides.time-2-read.com
  answers 404). Both are Search Readiness items (`llms_txt`, `indexnow_key`).
- The engine pings IndexNow with the key the site already serves after it publishes
  (`INDEXNOW_NOT_SENT` note when it can't).

## What Noelle decides, what runs on its own, what needs a yes

| Who | What |
|---|---|
| Runs on its own | The daily Search Loop on every site; the weekly find; checks, strengthens, undos and merges; source re-checks; IndexNow pings; the Monday audit and fix queue; the backlink calendar |
| Noelle decides | Which topics, priority topics and seeds each site pushes; which pages to strengthen first; each site's page limit, up or down (a default, not a stop: see 24 Dec 2026 below); A Player Mode's menu pages; link requests to the libraries; which rivals get vs pages; Danielle's fix order. She reads the week reports on her Sunday run |
| Sequoia's yes | Hicks main-site pages and their copy; any money (none is spent: free models and free credits only) |
| Owners' yes | Horse: a hand-made new post, through the owners' queue in `/admin/` |
| Scooter's yes | Anything public for Top Barz (which has no search work) |

## The rules (her rulings)

- **1 Nov 2026**: one shared $0 search engine on every selling site; every page ends in the site's one action.
- **1 Nov 2026**: the guide generator is fill and repair only: new guides only for missing topics (5 a week),
  checks and repairs for the rest; daily new pages belong to the Industry Guides site.
- **2 Nov 2026**: no petty validation: only safety, structure and big misses block a page; style is a note.
- **3 Nov 2026**: distinct pages only, under a per-site cap that grows with impressions (who raises it: 5 Dec, below).
- **3 Nov 2026**: two lanes: go where we can be #1 now, not only from 10 to 1.
- **3 Nov 2026**: Horse and Hicks published pages are frozen: never edited, merged or undone by the engine.
- **6 Nov 2026**: no named expert reviewer checked; "last updated" dates are never a failure.
- **10 Nov 2026**: only robot-made pages (guides, question pages) are refreshed; hand-written pages are not.
- **22 Nov 2026**: the backlink network is an outside publisher: requests only, 1 in 4, never named as ours.
- **23 Nov 2026**: no banned-word list; a model judges whether copy reads machine-made.
- **25 Nov 2026 (SNAPSHOT)**: Horse hidden pages are never linked from menus or existing pages; Hicks main
  pages wait for her yes; Hicks and Horse numbers never feed her own businesses.
- **27 Nov 2026**: the searches ChatGPT runs before recommending an app become pages (seeds).
- **5 Dec 2026**: v1.20 trusted sources: a product page cites the product's own pages for its facts
  (aplayermode.com had published 0 of 57 drafts, 27 Nov-4 Dec, for want of sources).
- **5 Dec 2026**: v1.21 ZERO_PUBLISHED: a site that publishes nothing 2 runs in a row turns red and opens an
  Open Loops row, never "success".
- **5 Dec 2026**: v1.22 short answers get one rewrite (45-55 words, no new facts) before the gate; the top
  drop reason was answers a few words short.
- **5 Dec 2026**: first link up front on the backlink network.
- **5 Dec 2026**: search page limits and A Player Mode's menu pages are Noelle's call, not Sequoia's (logged in
  Decided for you; her 5 Dec ruling that Noelle asks her only about money, first emails of a new type and client sites).
- **24 Dec 2026**: page limits per site are a default, not a stop. One may be lifted for a blitz or special need
  without asking, dated and with a reason, and said in the report; the quality bar never moves. Her words:
  "yes - u r always allowed to adju the page limits to suit a blitz or special need or whatever". Any older note
  that says raising a site's limit needs her yes is out of date.
- **4 Dec 2026**: Time-2-Read grows through partnerships only, so its search loop is OFF: `mode: "off"` in
  `search-loop.config.json` on both seq23/dailystory (guides.time-2-read.com) and seq23/heygetonmylevel. The 23
  question pages it already published stay live (23 of 23 answered 200 on 5 Dec 2026).
- **5 Dec 2026**: Hicks and Horse run engine v1.22.0 (their Search Loop workflows on `main`); their published
  pages stay frozen.

## For agents: skills and commands

| Name | What it is for |
|---|---|
| `search-loop` skill | Adopt, change, throttle or debug the engine on a site; every named stop and its fix |
| `ship-ready` skill (search.md) | The page shape and the Search Readiness bar; the Monday audit |
| `growth-director` skill | Channel 1 "Search and AI answers": the AI answer loop (OWN, CLAIM, EARN, CONTEST) |
| `competitor-vs-pages` skill | Rival AI-file scan and sourced vs pages |
| `openseo:*` skills | Keyword, AI-visibility and audit research (credits; no buying) |
| `gh variable set SEARCH_LOOP_MODE --body normal\|slow\|off -R seq23/search-loop` | The global switch for every site; `gh workflow run mode-sync.yml -R seq23/search-loop` applies it now |
| `gh workflow run search-loop.yml -R seq23/<repo>` | Run one site now (off `main`: a proof run that commits nothing) |
| `npm run sites:audit` / `sites:fix-queue` / `sites:page` (boss-os) | Search Readiness audit, fix queue, checklist page |
| `npm run check` (search-loop) | Engine validator, unit tests and self-test |

## When it breaks: what to read

| Symptom | Read first |
|---|---|
| A site published nothing | The run's job summary: `ZERO_PUBLISHED` lists the top drop reasons; `BUILD held by the cap` means the cap, not a fault; `data/search-loop/pages.json` `dropped` |
| `NO_FREE_MODEL` | The lane list in the same line: a missing secret, a daily quota, or a model to exclude in `config/free-models.json` |
| Red run | `gh run view <id> -R seq23/<repo> --log-failed \| grep -E 'NAMED\|census\|progress'`; then the `search-loop` skill's stops table |
| Pages "published" but not on the site | The missing-folder trap: check the output folder and `data/search-loop/` exist on `main` (`search-loop` skill, "Proving a run") |
| A page we fixed by hand stopped improving | The engine never re-renders a hand-edited page: fix its words in `drafts/<slug>.json` too |
| Search Readiness red on a site | `~/.boss-os/search-readiness/fix-queue.json` and the Monday email |
| AI answers leave us out | Boss OS Growth page, AI misses; the next run strengthens the named page |
| Backlinks not appearing | authority-backlink-network daily record (receipts) and `docs/SCHEDULE.md` |

## Found on 5 Dec 2026 while writing this

- **Horse: the live code still links hidden pages from existing pages** (up to 2 "Related questions"
  blocks, `scripts/search_loop/fold_question_pages.js`), against the 25 Nov SNAPSHOT. The fix is open as
  seq23/horse-legal-guide-velocity#104 (opened 5 Dec, one check failing). CONFIRMED in code; fix in flight.
- **WKYS ran engine v1.20** (pinned to `f52b09c`), without the v1.21 red alert or the v1.22 short-answer
  rewrite. Resolved the same day: its workflow on `main` now pins `a105b0f`, the v1.22.0 commit. Hicks and
  Horse moved to v1.22.0 too (above).
- **guides.time-2-read.com ran the engine in normal mode** against the partnerships-only ruling. Resolved the
  same day: dailystory's `search-loop.config.json` now says `mode: "off"`, and its 23 pages stay live.
- **ship-ready search.md said the Monday audit runs 06:00**; it runs 05:40 (launchd plist and schedule
  manifest). Corrected in the skill.
