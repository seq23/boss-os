/**
 * THE REPO-CHANGE LANE — Danielle changes a grid repository on the owner's word.
 *
 * ─── What this is ──────────────────────────────────────────────────────────
 *
 * Owner, 20 September 2026 ("Plan B"): she emails `boss@sequoiataylor.com` with `#danielle`, a repo
 * name from the grid and/or a Google Drive folder, plus instructions. Danielle then does on her Mac
 * what a Claude Code session did by hand that day for the westpeek.ventures site: reads the
 * package, reads the target repo's RUNBOOK.md, writes a plan whose decisions are split into
 * "decided" and "ask", emails the asks, waits for her answers, builds in a worktree, proves it with
 * the repo's own validators plus screenshots and link checks, opens a PR, LANDS IT ON GREEN
 * (her decision — no second reply), proves it live, and emails the proof.
 *
 * ─── ONE PLACE FOR EVERYTHING THE THREE COMPONENTS MUST AGREE ON ───────────
 *
 * The Worker (intake, the claim routes, the guards), the Mac runner (`scripts/ops/repo-change.mjs`)
 * and the validator (`scripts/validate/the-repo-lane-lands-only-on-green.mjs`) all import THIS file.
 * The task kind, the executor script, the phases, the model per phase, the turn caps, the parse of
 * her sentence and the two guards live here and nowhere else — "two components each keeping their
 * own list" is this repository's most-named defect and this is the shape that prevents it.
 *
 * ─── THE TWO GUARDS ARE PURE FUNCTIONS OVER THE ROW ─────────────────────────
 *
 * `canEnterBuild(row)` and `canLand(row)` decide from the `repo_changes` row alone, so the route
 * that hands out a claim, the runner that would run the phase, and the validator that proves the
 * rule all call the SAME function. A copy of the rule in any one of them is what the validator
 * exists to catch.
 */

import { READ_MODES } from "../intake/intents.mjs";
import { propertyForRepo, isExcluded, whyExcluded, GRID, GRID_OWNER } from "../grid.mjs";
import { PRODUCT_REPOS } from "../commands/parse.mjs";

/** The task-kind token. The Mac lane and `validate:duty-delivery` cross-check it against the script. */
import { sentencesOf, vetoOf } from "../text/wholeSentence.mjs";
import { isOverdue, daysBetween, REPAIR_AFTER_DAYS } from "../openLoops/openLoops.mjs";
import { CHAINS } from "../../models/chains.mjs";

export const TASK_KIND = "repo_change";
/** The executor on her Mac, named once. `install-agent-launchd.sh` must name it too. */
export const EXECUTOR_SCRIPT = "repo-change.sh";
/** Danielle's seat. The lane exists on this desk and no other. */
export const REPO_CHANGE_SEAT = "emp_repo";

/**
 * THE ON-DEMAND LANE, AS ONE RECORD. A standing duty names its executor in its row and
 * `validate:duty-delivery` walks the chain; an on-demand lane has no duty row, so this is the
 * record that validator walks instead: the kind, the shell executor the installer names, the
 * runner the executor runs, the route the runner reports to, and the consumer that parks the kind.
 */
export const MAC_LANE = {
  kind: TASK_KIND,
  executor: EXECUTOR_SCRIPT,
  runner: "repo-change.mjs",
  prompt: "repo-change-prompt.md",
  route: "/api/repo-changes",
  seat: REPO_CHANGE_SEAT,
};

/**
 * The phases, in order. `asking` and `landing` are waiting states the Mac cannot claim: one waits on
 * her reply, the other on the PR's checks. `plan`, `build` and `land` are the three `claude -p` runs.
 */
export const PHASES = ["plan", "asking", "build", "preview", "previewing", "landing", "land", "done", "failed"];
/** The three `claude -p` phases, plus `preview` — the Mac's own deterministic step (find the URL, email her). */
export const RUNNABLE_PHASES = ["plan", "build", "preview", "land"];

/**
 * THE MODEL PER PHASE, IN ONE PLACE. Judgement on the plan (Opus), the edit on Sonnet, the landing on
 * the cheapest rung — `land` is `~/bin/land` plus a curl, and paying Opus prices to watch a script
 * run is the $3.88 briefing again. All three run on her Claude Code seat, so the API bill is $0 and
 * the posture ($2.50/day) is untouched; the caps below bound her Max plan's capacity instead.
 */
export const PHASE_MODELS = {
  plan: CHAINS.models.claude_seat.opus,
  build: CHAINS.models.claude_seat.sonnet,
  land: CHAINS.models.claude_seat.haiku,
};
/* build 150 → 220 (21 Sep 2026): the hashtags backfill across every video finished its commit
 * and ran out of turns before the push and the PR. */
export const PHASE_MAX_TURNS = { plan: 60, build: 220, land: 40 };
/** A hard wall-clock cap per phase, in minutes. `timeout` in the shell wrapper enforces it. */
// A post-land alarm watch may take 180 minutes, after merge/deploy. The old
// 30-minute cap killed the 150-minute prospects proof before the next hourly tick.
export const PHASE_TIMEOUT_MIN = { plan: 25, build: 90, land: 210 };

/**
 * ─── A FAILED POST-LAND STEP IS HER EMPLOYEE'S REWORK, NOT HER EMAIL ───────
 *
 * 21 Sep 2026, rc_m32h8ze2a4hk37pc: Danielle's own channel_about.py (#102) pushed a 2,192-character
 * About text to YouTube, which caps it at 1,000, and the lane emailed the owner a named stop with
 * the 400 in it. Owner, the same evening: "did u fix danielle to stop sending me emails with
 * things she can fix herself? could she not have realized the youtube about text limit and course
 * corrected?" A post-land step's failure is a fact about the change just landed, in the repo the
 * employee just worked in, so the row goes back to BUILD with that output as the brief — a fix
 * PR, landed, the step run again — this many times. Only when the budget is spent is the owner
 * told, and that email lists every attempt. One number, read by the Worker's `/rework` route and
 * by the Mac runner, so neither can keep its own.
 */
export const MAX_REWORKS = 2;

/**
 * NOT TESTED IS NOT FAILED (rule nothing-silent). A post-land step that exits 75 (EX_TEMPFAIL, the code
 * `duty-run.sh` and `land` already use for "not yet" and "could not verify") could not look: its proof
 * is not due or could not be read. It is recorded as not tested, spends no rework, and runs again
 * later. The exit code alone decides, never the step's words.
 */
export const NOT_TESTED_RC = 75;
/** A step's exit code as a whole number, or null when none was reported: a blank is no result, never a 0. */
export function postLandExit(rc) {
  if (typeof rc !== "number" && !(typeof rc === "string" && /^\d+$/.test(rc.trim()))) return null;
  return Number.isInteger(Number(rc)) ? Number(rc) : null;
}
export function postLandVerdict(rc) {
  const exit = postLandExit(rc);
  if (exit === 0) return "passed";
  return exit === NOT_TESTED_RC ? "not_tested" : "failed";
}

/** What a proof entry must hold to count: blank, zero, false and empty hold nothing. */
function holdsSomething(v) {
  if (typeof v === "string") return v.trim() !== "";
  if (typeof v === "number") return Number.isFinite(v) && v !== 0;
  if (typeof v === "boolean") return v;
  return v && typeof v === "object" ? Object.values(v).some(holdsSomething) : false;
}

/**
 * Was a check of the live site or app recorded for a landed change? Only a passing post-land step or a
 * `live_proof` entry that holds something. None means "landed, not yet proven", never "proven live".
 */
export function liveCheckRecorded(liveProof) {
  if (!liveProof || typeof liveProof !== "object" || Array.isArray(liveProof)) return false;
  return Object.entries(liveProof).some(([k, v]) => (k === "post_land" ? postLandVerdict(v?.rc) === "passed" : holdsSomething(v)));
}

/**
 * A check still not tested after this many runs stops running and is shown as NOT PROVEN: never passed, never failed.
 * With the waits below that is about eight days, so a weekly job has had its run.
 */
export const MAX_NOT_TESTED = 12;
export function proofGivenUp(row) {
  return row?.phase === "land" && Number(row.proof_not_tested_count ?? 0) >= MAX_NOT_TESTED;
}

/** How long until a not-tested step runs again. Each run is a model session, so it slows to daily. */
export function proofRecheckDelayMs(timesNotTested) {
  return (Number(timesNotTested) <= 4 ? 6 : 24) * 3_600_000;
}

/**
 * RED CHECKS ARE REWORK TOO (owner, 2 Nov 2026: "just fixed it all"). A pull request whose checks go
 * red before it lands goes back to BUILD on the SAME branch and PR, with the failing checks' output as
 * the brief — the same `rework_count` budget as a failed post-land step. Which kind of rework a row is
 * on is read from the row: a red-checks rework keeps its PR (nothing merged); a post-land rework clears
 * it (the merge stands, the fix is a new PR). Pure.
 */
export function reworkKind(row) {
  if (!(Number(row?.rework_count ?? 0) > 0)) return null;
  return row?.pr_url ? "checks_red" : "post_land";
}

/**
 * What the runner does with red checks: `rework` while the budget lasts (any change, hers or a
 * repair), then `record` for a repair (on the change, never emailed) or `email` for her own request
 * (today's stop). Pure; tests/boss/redChecksRework.test.ts pins it.
 */
export function redChecksAction(row) {
  if (Number(row?.rework_count ?? 0) < MAX_REWORKS) return "rework";
  return isRepair(row) ? "record" : "email";
}

/** How long a claim is honoured before the Worker treats the run as dead and lets another claim it. */
export const CLAIM_LEASE_MS = 4 * 60 * 60 * 1000;

/**
 * THE DECISIONS POLICY — what she is asked and what Danielle decides. Rendered into the PLAN prompt
 * by the runner, and the same words the join-west-peek-main RUNBOOK carries under "Decisions an
 * employee must ask, not make". Kept as data so the prompt cannot drift from the rule.
 */
export const ASK_POLICY = {
  ask: [
    "brand or colourway",
    "the meaning of copy (what a sentence claims, promises or implies)",
    "legal or regulatory wording",
    "removing a public claim",
    "image rights",
    "anything about money",
  ],
  decide: [
    "structure and layout",
    "CSS and styling within the existing system",
    "validators and guards",
    "redirects",
    "asset handling",
    "build wiring and scripts",
  ],
};

/**
 * PRE-APPROVAL IN THE REQUEST (owner, 21 Sep 2026): "I do not care about the decisions — pick
 * everything." Read from the request text only. The phrase is recorded so the finding can name it.
 */
export const PRE_APPROVAL_PHRASES = ["your call", "you decide", "no need to ask", "just do it", "pick everything", "no options"];

export function preApprovalIn(text) {
  const t = String(text ?? "").toLowerCase();
  return PRE_APPROVAL_PHRASES.find((p) => new RegExp(`(?:^|[^a-z])${p.replace(/ /g, "\\s+")}(?![a-z])`).test(t)) ?? null;
}

/** A force phrase anywhere in the request text (not a one-word reply): "… approved to production". */
export function forcePhraseIn(text) {
  const t = String(text ?? "").toLowerCase();
  return FORCE_WORDS.find((p) => new RegExp(`(?:^|[^a-z])${p.replace(/ /g, "\\s+")}(?![a-z])`).test(t)) ?? null;
}

/** `[rc_…]` — the token every email about a change carries, so her reply can name it without headers. */
export function changeToken(id) {
  return `[${String(id).trim()}]`;
}

/** The change id in a subject or body, if it names one. */
export function tokenIn(text) {
  const m = /\[(rc_[a-z0-9]+)\]/i.exec(String(text ?? ""));
  return m ? m[1].toLowerCase() : null;
}

/** A Drive folder URL in the text, normalised to the folder id. */
export function driveFolderIn(text) {
  const t = String(text ?? "");
  const m = /https?:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|open\?id=)([A-Za-z0-9_-]{10,})/i.exec(t);
  return m ? { id: m[1], url: m[0] } : null;
}

/** Every repo name the grid knows, bare. */
export function gridRepoNames() {
  return GRID.flatMap((p) => p.repos);
}

/**
 * ─── REPOS REGISTERED BESIDE THE GRID, BY HER STANDING WORD ────────────────
 *
 * R24 registers a repo the first time she names it by its GitHub address; these are the ones she has
 * named as Danielle's to work in for good, so a bare name in her email ("creator-studios: …") is
 * enough. They are NOT grid properties — the grid is sites.json's grid sites (owner, 10 Nov 2026), pinned by
 * `validate:grid-is-one-list` — and they are recorded beside it, exactly like a
 * `boss_repo_registry` row (migration 0288 writes the same rows there).
 *
 * Owner, 22 Oct 2026: "give Danielle a real executor for repo work in seq23/creator-studios".
 */
export const REGISTERED_REPOS = Object.freeze([
  Object.freeze({ name: "creator-studios", github_repo: "seq23/creator-studios", since: "2026-10-22" }),
]);

/** A registered repo named bare in the text, or null. Same boundary rule as `repoIn`; longest name first. */
export function registeredByNameIn(text) {
  const t = String(text ?? "").toLowerCase();
  const names = [...REGISTERED_REPOS].sort((a, b) => b.name.length - a.name.length);
  for (const r of names) {
    if (isExcluded(r.name)) continue;
    const re = new RegExp(`(?:^|[^a-z0-9_-])${r.name.replace(/[-]/g, "\\-")}(?![a-z0-9_-])`, "i");
    if (re.test(t)) return { repo: r.name, github_repo: r.github_repo };
  }
  return null;
}

/**
 * A grid repo named in the text. Bare name, `owner/name`, or a GitHub URL — the same three shapes
 * `isExcluded` reads, for the same reason. The longest match wins so `local-guides-citation-velocity`
 * is never read as `local-guides-generator`'s neighbour by prefix.
 */
export function repoIn(text) {
  const t = String(text ?? "").toLowerCase();
  const names = gridRepoNames().sort((a, b) => b.length - a.length);
  for (const name of names) {
    const re = new RegExp(`(?:^|[^a-z0-9_-])${name.replace(/[-]/g, "\\-")}(?![a-z0-9_-])`, "i");
    if (re.test(t)) return name;
  }
  return null;
}

/**
 * An EXCLUDED repo named in the text — West Peek, a client micro-site, anything the grid names as
 * out of scope. Returned so intake can refuse with the reason instead of quietly opening ordinary
 * work on a message that plainly asked for a repository change.
 */
export function excludedRepoIn(text) {
  const t = String(text ?? "");
  const m = /\b(?:github\.com\/[\w.-]+\/)?([a-z0-9][a-z0-9._-]{2,})\b/gi;
  let hit;
  while ((hit = m.exec(t)) !== null) {
    const name = hit[1];
    if (/[-_]/.test(name) && isExcluded(name) && whyExcluded(name)) return { repo: name, why: whyExcluded(name) };
  }
  return null;
}

/**
 * ─── ANY REPO SHE NAMES BY ITS GITHUB ADDRESS (R24, 6 Oct 2026) ────────────
 *
 * West Peek OS, 6 Oct 2026: "'registered west peek repos only' is a problem … any new repo we request
 * is allowed." The same for Danielle: `github.com/<owner>/<name>` (any owner) or `seq23/<name>` names
 * a repository the lane may work in even when it is not on the grid. The grid itself is untouched —
 * it is sites.json's grid sites, pinned by `validate:grid-is-one-list` — and a
 * registered repo is recorded beside it (`boss_repo_registry`), never added to it.
 *
 * THE NAMED EXCLUSIONS STILL WIN. West Peek's repos and the client repos are out of Boss OS by her
 * standing rule, and a GitHub link does not change that: `excludedRepoIn` runs first and refuses.
 */
export function registeredRepoIn(text) {
  const t = String(text ?? "");
  const patterns = [
    /github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{2,100}?)(?:\.git)?(?=[\s/#?)\]>"',.;:]|$)/gi,
    new RegExp(`(?:^|[\\s(])(${GRID_OWNER})\\/([A-Za-z0-9._-]{2,100})(?=[\\s)#?,.;:]|$)`, "gi"),
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(t)) !== null) {
      const owner = m[1];
      // A sentence-ending period is punctuation, not part of the name ("…in seq23/creator-studios.").
      const name = m[2].replace(/\.+$/, "").replace(/\.git$/i, "");
      if (!name || isExcluded(name)) continue;
      return { repo: name, github_repo: `${owner}/${name}` };
    }
  }
  return null;
}

/**
 * ─── HER SENTENCE, READ AS A REPO CHANGE ───────────────────────────────────
 *
 * A repo change is a message on Danielle's desk that names a grid repo, a Drive folder, or both.
 * Nothing else is inferred: no repo and no folder means an ordinary instruction, exactly as before.
 * The instruction is the whole readable text — the plan phase reads it in full, and the parse does
 * not try to be clever about which sentence is "the ask".
 *
 * Returns null when the text is not a repo change. Returns `{ excluded }` when it names a repo the
 * grid says is out of scope, so the caller can refuse with the reason rather than guess.
 */
/**
 * ─── A REPO SHE NAMES IN WORDS, NOT ON THE GRID (22 Oct 2026) ───────────────
 *
 * "in the topbarz-voting repo", "repo studio-site", "repository named foo-bar": a repository named
 * in words that is neither on the grid nor already registered is REGISTERED as `seq23/<name>` — a
 * step of the job, never a block (her Porter rule, carried to Boss OS: "any new repo we request is
 * allowed"). The Mac's plan phase clones it; an address that does not exist comes back as the plan
 * phase's own named stop with the exact reply that fixes it. The named exclusions still win.
 */
const NOT_A_REPO_NAME = /^(?:the|this|that|a|an|my|your|our|its|new|same|which|one|any|each|every|git|github|code|main|other|their|her|his)$/i;
export function repoNamedIn(text) {
  const t = String(text ?? "");
  const patterns = [
    /\b(?:in|to|on|for|into|from)\s+(?:the\s+|my\s+|our\s+)?[`"']?([a-z0-9][a-z0-9._-]{2,99})[`"']?\s+repo(?:sitory)?\b/gi,
    /\brepo(?:sitory)?\s+(?:called\s+|named\s+)?[`"']([a-z0-9][a-z0-9._-]{2,99})[`"']/gi,
    /\brepo(?:sitory)?\s+(?:called|named)\s+([a-z0-9][a-z0-9._-]{2,99})\b/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(t)) !== null) {
      const name = m[1].toLowerCase().replace(/\.git$/, "").replace(/[.]+$/, "");
      if (!name || NOT_A_REPO_NAME.test(name) || isExcluded(name)) continue;
      return { repo: name, github_repo: `${GRID_OWNER}/${name}` };
    }
  }
  return null;
}

/**
 * ─── A REPAIR NAMES ITS OWN REPOSITORY (30 Dec 2026) ────────────────────────
 *
 * A repair quotes what broke: alarm words, a failed task's error, a task title, an email subject. Those
 * name sites ("seq23/approvalprep#299"), and `parseRepoChange` took the first grid repo named anywhere over
 * the `seq23/boss-os` address the repair starts with, so Boss OS faults were filed on site repositories and
 * stopped as WRONG_REPOSITORY. An opener now says where its repair goes in `input.repair_target`
 * ("seq23/<name>"). Trusted only on a repair Boss OS opened itself (`repairOriginOf`), never on mail, and
 * the named exclusions still win. Null = none declared, and the words are read as before.
 */
export function repairTargetOf(input) {
  const target = input?.repair_target;
  if (target === undefined || target === null || typeof input.mail_id === "string" || repairOriginOf(input).origin !== "repair") return null;
  const m = new RegExp(`^${GRID_OWNER}/([A-Za-z0-9][A-Za-z0-9._-]{1,99})$`).exec(String(target));
  if (!m) return { excluded: { repo: String(target).slice(0, 100), why: `a repair target is written ${GRID_OWNER}/<name>` } };
  const repo = m[1];
  if (isExcluded(repo)) return { excluded: { repo, why: whyExcluded(repo) ?? "out of scope by the grid" } };
  return { repo, github_repo: `${GRID_OWNER}/${repo}` };
}

/**
 * Where the repair of a failed repo change goes, from what that change recorded. A stop that says the fix is
 * elsewhere ("FIX_BELONGS_IN_SEQ_BIN") goes there, when it names Boss OS, seq-bin or a grid repo; "filed on the
 * wrong repository" goes to Boss OS, which did the filing; any other failure stays on the repository it was on;
 * nothing known is Boss OS's own.
 */
export function repairTargetFor({ error = null, githubRepo = null } = {}) {
  const e = String(error ?? "");
  const code = /\[FIX_(?:BELONGS|IS)_IN_([A-Z0-9_]+)\]/.exec(e)?.[1];
  const named = code?.toLowerCase().replace(/_/g, "-");
  if (named && [SYSTEM_REPO.name, "seq-bin", ...gridRepoNames()].includes(named)) return `${GRID_OWNER}/${named}`;
  if (/\[[A-Z_]*WRONG_REPO[A-Z_]*\]/.test(e)) return SYSTEM_REPO.github_repo;
  return githubRepo || SYSTEM_REPO.github_repo;
}

/** Where the repair of one failed task goes: from its own record, never from the names its error quotes. */
export function failedRepairTarget(task) {
  let input = task?.input;
  if (typeof input === "string") { try { input = JSON.parse(input); } catch { input = null; } }
  return repairTargetFor({ error: task?.error, githubRepo: input?.repo_change?.github_repo });
}

/**
 * `opts.target` (from `repairTargetOf`): the repository a repair declared; no name in the text moves it.
 * `opts.buildAsk`: Simone's triage gave this ask to Danielle as a build (22 Oct 2026). A build that
 * names no repository and no folder is still a repo change — the plan phase finds the repository
 * among the grid and the registered repos, and says which. Without the flag the old rule holds: no
 * repo and no folder is an ordinary instruction.
 */
export function parseRepoChange(text, opts = {}) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const target = opts?.target ?? null;
  if (target?.excluded) return { excluded: target.excluded };
  const gridRepo = target ? (gridRepoNames().includes(target.repo) ? target.repo : null) : repoIn(t);
  const folder = driveFolderIn(t);
  if (!target && !gridRepo) {
    const excluded = excludedRepoIn(t);
    if (excluded) return { excluded };
  }
  // R24 (docs/SERVICE_RULES.md): a repo she names by its GitHub address registers at the door.
  const registered = gridRepo ? null : (target ?? registeredRepoIn(t) ?? registeredByNameIn(t) ?? repoNamedIn(t));
  // Once a build was selected, resolve the product name with the same aliases as the old mail door.
  const productRepo = opts?.buildAsk && !gridRepo && !registered ? PRODUCT_REPOS.find((product) => product.re.test(t)) : null;
  const repo = gridRepo ?? registered?.repo ?? productRepo?.github_repo.split("/")[1] ?? null;
  if (!repo && !folder && !opts?.buildAsk) return null;
  return {
    repo,
    github_repo: gridRepo ? `${GRID_OWNER}/${gridRepo}` : registered?.github_repo ?? productRepo?.github_repo ?? null,
    registered: Boolean(registered),
    property: gridRepo ? propertyForRepo(gridRepo)?.key ?? null : null,
    drive_folder: folder ? folder.id : null,
    drive_url: folder ? folder.url : null,
    instruction: t.slice(0, 20_000),
    pre_approved_phrase: preApprovalIn(t),
    force_phrase: forcePhraseIn(t),
  };
}

/**
 * ─── A HIGH-RISK REPAIR THAT NAMES NO REPOSITORY IS BOSS OS'S OWN (17 Nov 2026) ─────────────
 *
 * tsk_m7mjnn5amvqt1bzj, "Open loop overdue: Unsaved edits in ~/GitHub/boss-os (1 file)": the repair
 * was opened on Danielle's seat, its words ("save them to GitHub in a pull request") classified as
 * repository work, risk high, but `parseRepoChange` found no repository (boss-os is not a grid site
 * and the prompt said `~/GitHub/boss-os`, never `seq23/boss-os`). No repo change, so it fell to the
 * cloud router, where every model is cleared to low risk: "8 of 21 refused at capability". It could
 * never have run. The one desk that does high-risk repository work is this lane.
 *
 * Read as a change: a checkout path `~/GitHub/<name>` names that repository (the named exclusions
 * still win, as `{ excluded }`); anything else is Boss OS's own repository. Pure. The caller
 * (tasks/admit.ts) decides WHEN — a repair Boss OS opened itself, on this seat, classified high.
 */
export const SYSTEM_REPO = Object.freeze({ name: "boss-os", github_repo: `${GRID_OWNER}/boss-os` });
export function systemRepoChange(text) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const parsed = parseRepoChange(t);
  if (parsed) return parsed;
  const path = /(?:~|\/Users\/[^/\s]+)\/GitHub\/([A-Za-z0-9][A-Za-z0-9._-]{1,99})/.exec(t);
  const named = path ? path[1].replace(/[.]+$/, "") : null;
  if (named && !named.startsWith(".wt-") && isExcluded(named)) return { excluded: { repo: named, why: whyExcluded(named) ?? "out of scope by the grid" } };
  const repo = named && !named.startsWith(".wt-") ? named : SYSTEM_REPO.name;
  const github_repo = repo === SYSTEM_REPO.name ? SYSTEM_REPO.github_repo : `${GRID_OWNER}/${repo}`;
  return {
    // A checkout named by path that is not Boss OS is registered beside the grid, like any repo named in words (R24).
    repo, github_repo, registered: repo !== SYSTEM_REPO.name, property: null, drive_folder: null, drive_url: null,
    instruction: `${github_repo} — ${t}`.slice(0, 20_000), pre_approved_phrase: null, force_phrase: null,
  };
}

/**
 * ─── REPAIRS NEVER WAIT ON THE OWNER (owner, 25 Oct 2026) ──────────────────
 *
 * When Boss OS itself opens a repo change to repair something broken — an email the plain check
 * held, a job that failed or was refused, a red check, a self-repair or a rework — Danielle plans,
 * builds and lands it with NO "reply approved" step, and sends at most one short plain report
 * afterwards (What broke / What we did / Status). Work Sequoia asked for keeps its approval email.
 *
 * `origin` on the row is the one fact that tells them apart: "owner" (the default, every door she
 * uses) or "repair" (only the system's own repair openers, which name a kind from REPAIR_KINDS).
 * `planWaitsForOwner` is the one reader: the Worker's /plan route and the Mac runner both ask it,
 * and tests/boss/repairsNeverWait.test.ts pins both directions.
 */
/*
 * A KIND AN OPENER USES MUST BE LISTED HERE (28 Nov 2026). tsk_m8h0f3jhht7v3s7w, the invitations
 * duty's fix job (`invitations_mailbox_unread`, invitations/run.ts), named a kind this list lacked, so
 * `repairOriginOf` read it as HER work: the repo-change door never opened, and it died on the router.
 * `route_blocked_after_her_yes` (queue/consumer.ts `openRouteFixJob`) had the same omission.
 * `validate:repair-kind-known` now fails the build on any `repair_kind` literal not listed here.
 */
export const REPAIR_KINDS = Object.freeze(["held_mail", "failed_task", "refused_run", "red_check", "self_repair", "rework", "waiting_on", "open_loop_overdue", "kendra_alarm", "invitations_mailbox_unread", "route_blocked_after_her_yes", "scorecard_version_b", "site_fall"]);
// site_fall (22 Dec 2026): the daily search watch found a technical fault behind a site's lost Google views (searchWatch/effects.mjs).
// scorecard_version_b (17 Dec 2026): the Scorecard asks a row's seat to make its version B. Only a version B that
// changes no price, free limit, paid service or who is contacted is ever opened this way (scorecard-monday.mjs
// versionBWork); hers get no task, so a repair that takes its defaults never decides one of hers.
export const REPAIR_ANSWER_TEXT = "repair — Boss OS opened this to fix something broken, and repairs never wait on the owner (25 Oct 2026): every ask takes the recommended default";
export const REPAIR_APPROVED_BY = "standing rule: repairs never wait on the owner (25 Oct 2026)";

/**
 * ─── WORK BOSS OS STARTED ITSELF NEVER ASKS HER (owner, 2 Nov 2026) ─────────
 *
 * "I'd rather Danielle have not asked me anything and just fixed it all" — after Zora's register
 * opened a dated check-in (wo_wpp_thin) as an ordinary task, so it ran the owner-request flow: a plan
 * email to approve, then "Stopped work on WPP-llm: the checks failed". A task Boss OS opens on its
 * own — a dated waiting-on action (`origin: "waiting_on"`, or `repair_kind: "waiting_on"`), an
 * overdue open loop, any self-repair — is a REPAIR: no plan email, her own defaults, its own red
 * checks reworked, one line in the morning. Her mail and her console never set `origin`.
 */
export const SYSTEM_ORIGINS = Object.freeze({ waiting_on: "waiting_on" });

/** The origin a task's input declares: "repair" only with a known kind; everything else is hers. */
export function repairOriginOf(input) {
  const o = input && typeof input === "object" ? input : null;
  const kind = o?.origin === "repair" ? String(o.repair_kind ?? "") : o && Object.hasOwn(SYSTEM_ORIGINS, String(o.origin)) ? SYSTEM_ORIGINS[String(o.origin)] : "";
  return REPAIR_KINDS.includes(kind) ? { origin: "repair", repair_kind: kind } : { origin: "owner", repair_kind: null };
}

export function isRepair(row) {
  return row?.origin === "repair";
}

/** Does this row's plan wait for her reply? No for a repair, no for a pre-approved request. */
export function planWaitsForOwner(row) {
  if (isRepair(row)) return false;
  if (row?.pre_approved_phrase && row?.pre_approved_by) return false;
  return true;
}

/**
 * ─── A REPAIR WHOSE REASON IS GONE IS NEVER BUILT (23 Nov 2026) ─────────────
 *
 * The daily chase opens an `open_loop_overdue` repair at 05:00 and writes the loop's id onto the task
 * (`loop_id`). By the time the Mac runs it the loop may have closed itself (an UNSAVED_* row clears
 * the moment the checkout is tidied): on 23 Nov 2026 olp_m7mdf4ha1pm0e40c closed at 08:23 and a full
 * plan/build cycle was still spent on it. This asks, before any phase runs, whether the loop still
 * meets the very condition that opened the repair — the opener's own `isOverdue` and
 * `REPAIR_AFTER_DAYS`, imported, so the two cannot drift. Returns null (go on) or `{ why }` (supersede).
 * A change that already holds a pull request is never thrown away. Pure.
 */
export function loopIdOfTask(taskInput) {
  let o = taskInput;
  if (typeof o === "string") { try { o = JSON.parse(o); } catch { return null; } }
  const id = o && typeof o === "object" ? String(o.loop_id ?? "").trim() : "";
  return id || null;
}

export function openLoopRepairStale(row, taskInput, loop, today) {
  if (row?.origin !== "repair" || row?.repair_kind !== "open_loop_overdue") return null;
  if (row?.pr_url) return null;
  const loopId = loopIdOfTask(taskInput);
  if (!loopId) return null;
  if (!loop) return { why: `the open loop ${loopId} this repair was opened for no longer exists` };
  if (isOverdue(loop, today) && daysBetween(loop.due_date, today) > REPAIR_AFTER_DAYS) return null;
  if (loop.status !== "open") return { why: `the open loop ${loopId} ("${String(loop.title ?? "").slice(0, 120)}") is already ${loop.status || "closed"}${loop.closed_reason ? `: ${String(loop.closed_reason).slice(0, 160)}` : ""}` };
  return { why: `the open loop ${loopId} is no longer more than ${REPAIR_AFTER_DAYS} days late (due date ${loop.due_date ?? "none"}, today ${today})` };
}

/**
 * ─── HER REPLY, READ AS ONE OF THREE THINGS ────────────────────────────────
 *
 * Owner, 21 Sep 2026: the approval step must have zero friction. The plan email carries the whole
 * plan and every ask with a recommended default, and she replies with ONE WORD.
 *
 *   approved   — "approved", "approve", "yes", "go", "land it", "ok" (the whole reply, case and
 *                punctuation aside): every ask takes its recommended default; BUILD starts.
 *   held       — a reply that STARTS with "no", "not approved", "stop" or "changes:": the task
 *                stays in `asking`, her words are kept, nothing builds until she writes again.
 *   answers    — anything else: recorded as her answers; BUILD starts and reads them.
 *
 * The quoted reply below her words is stripped by the mailbox before this sees the text, so
 * "approved" above a quoted plan is still exactly "approved".
 */
export const APPROVAL_WORDS = ["approved", "approve", "yes", "go", "land it", "ok", "okay", "lgtm"];
export const HOLD_PREFIXES = ["not approved", "no", "stop", "changes:", "change:", "hold"];
/** "preview" on a READY plan: approve it with every default, but hold the landing for a second word. */
export const PREVIEW_WORDS = ["preview", "preview only", "preview first", "preview it"];
/**
 * THE FORCE-TO-PRODUCTION BYPASS, NAMED (owner, 21 Sep 2026). She may decide the placeholders do
 * not matter. These exact phrases — and only these, never plain "approved" — take a not-ready plan
 * (or a preview) straight to land-on-green, with who/when/what recorded and a finding raised.
 */
export const FORCE_WORDS = ["approved to production", "force production", "ship it anyway", "land anyway"];
export const FORCED_TEXT = "approved to production — every ask takes the recommended default; the placeholders ship by her instruction";
export const APPROVED_DEFAULTS_TEXT = "approved — every ask takes the recommended default";
export const PREVIEW_DEFAULTS_TEXT = "preview — every ask takes the recommended default; land only after the preview is approved";

/**
 * HER OWN WORDS, AND NOTHING SHE DID NOT TYPE. A Gmail reply carries the quoted thread ("On Mon,
 * Sep 21 … wrote:" and every "> " line after it) and her signature block; on 21 Sep 2026 her
 * one-word "approved." on Simone's ask was read as "her own wording" because the quoted mail made
 * it more than one line — and that wording would have been typed into a subtitle. So a reply is
 * judged on the text ABOVE the first quote marker and the signature, never on the whole message.
 */
export function herWords(text) {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    const t = l.trim();
    const next = (lines.slice(i + 1).find((x) => x.trim()) ?? "").trim();
    // "On Mon, Sep 21, 2026 at 5:32 PM Simone <…> wrote:" — Gmail may wrap "wrote:" onto the next line.
    if ((/^On .{6,200} wrote:\s*$/.test(t)) || (/^On .{6,200}$/.test(t) && /^wrote:\s*$/.test(next)) || /^-{2,3}\s*Original Message\s*-{2,3}$/i.test(t) || (/^From: .+$/.test(t) && out.length > 0)) break;
    if (t.startsWith(">")) continue;
    if (/^(--|—|\*?- )\s*$/.test(t) || /^\*- .+\*$/.test(t) || /^-- $/.test(l)) break; // signature block
    out.push(l);
  }
  return out.join("\n").trim();
}

/*
 * THE READING IS ANCHORED TO HER WORDS (fresh review of #473, 20 Nov 2026). The model decides, inside two hard stops
 * that code holds:
 *   · production without a preview is "forced" only when HER words carry a force phrase (FORCE_WORDS); a model's
 *     "forced" without them is a preview, the safe floor;
 *   · a full approval is "approved" only when her words carry no item numbers and no "but / not / except / unless /
 *     only": "approve 1 and 3, skip 2" read as approved becomes her answers, so a partial approval is never a full one.
 * Pure.
 */
const PARTIAL = /\b\d{1,3}\b|\b(?:but|except|not|unless|only|skip|without)\b|n['’]t\b/i;
const HOLDS_BACK = /n['’]t\b|\b(?:not|no|hold|wait)\b|\?/i;
export function anchoredReading(read, words) {
  const w = String(words ?? "");
  if (read === "forced") return forcePhraseIn(w) ? "forced" : "preview";
  if (read === "approved" && PARTIAL.test(w.replace(/\[[a-z]{2,4}_[a-z0-9]+\]/gi, " "))) return "answers";
  // A preview starts work on her plan, so it needs her go: words that hold it back ("I don't approve this yet")
  // or only ask ("can you show me the phone version first?") are a hold, never a preview (post-land replay, 20 Nov).
  if (read === "preview" && HOLDS_BACK.test(w)) return "held";
  return read;
}

export function readReply(text, read = null) {
  const raw = herWords(text);
  if (!raw) return { mode: "empty", text: raw, by: "KEYWORD" };
  /*
   * THE FIRST READ DECIDES (owner ruling, 19 Nov 2026). When the first read of her reply said what it means
   * (intake/firstRead.ts, its DECISION's `reply`), that is the reading; the words below are the logged last resort.
   */
  if (read && READ_MODES.includes(read)) {
    const mode = anchoredReading(read, raw);
    const text = mode === "approved" ? APPROVED_DEFAULTS_TEXT : mode === "preview" ? PREVIEW_DEFAULTS_TEXT : mode === "forced" ? FORCED_TEXT : raw;
    return { mode, text, by: "FIRST_READ" };
  }
  const first = raw.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  const norm = first.toLowerCase().replace(/[\s.!,;:'"“”‘’-]+$/g, "").replace(/^[\s"“'‘-]+/g, "").trim();
  const oneLine = raw.split(/\r?\n/).filter((l) => l.trim()).length === 1;
  if (APPROVAL_WORDS.includes(norm) && oneLine) return { mode: "approved", text: APPROVED_DEFAULTS_TEXT, by: "KEYWORD" };
  if (PREVIEW_WORDS.includes(norm) && oneLine) return { mode: "preview", text: PREVIEW_DEFAULTS_TEXT, by: "KEYWORD" };
  if (FORCE_WORDS.includes(norm) && oneLine) return { mode: "forced", text: FORCED_TEXT, by: "KEYWORD" };
  const lower = first.toLowerCase();
  // A hold that starts her reply stands only if its whole sentence does (wholeSentence.mjs): "hold it if the numbers
  // are off", "stop the build?" and "last time I said no" are her answers, read as such; "no, not yet" and "stop." hold.
  // A negation is not judged here: a hold is one ("no, not yet" is the plainest hold there is).
  const sentence = (sentencesOf(first)[0]?.text ?? "").toLowerCase();
  for (const p of HOLD_PREFIXES) {
    if (lower === p || lower.startsWith(p + " ") || lower.startsWith(p + ",") || lower.startsWith(p + ".") || lower.startsWith(p + "!") || (p.endsWith(":") && lower.startsWith(p))) {
      // "no" as a prefix must not swallow "note:" / "now use B"; the separators above make sure of it.
      if (p.endsWith(":") || !vetoOf(sentence, { from: 0, to: p.length }, ["CONDITIONS", "REPORTS", "ASKS"])) return { mode: "held", text: raw, by: "KEYWORD" };
    }
  }
  return { mode: "answers", text: raw, by: "KEYWORD" };
}


/**
 * ─── THE GUARDS ─────────────────────────────────────────────────────────────
 *
 * A row may enter BUILD only when a plan exists AND her reply is on the record. "No asks" is not an
 * exemption: the plan always goes to her and her reply is the approval, so a plan with zero
 * questions still waits for "go". That is what makes "a recorded plan approval" a fact on the row
 * rather than an inference from an empty list.
 */
export function canEnterBuild(row) {
  if (!row) return { ok: false, why: "no row" };
  if (row.phase !== "build") return { ok: false, why: `phase is ${row.phase}, not build` };
  if (!row.plan_text) return { ok: false, why: "no plan on the record" };
  if (!row.answered_at || !row.answers_text) return { ok: false, why: "her reply is not on the record — a task with an unanswered ask cannot enter BUILD" };
  return { ok: true, why: "plan written, her reply recorded" };
}

/**
 * ─── A CHANGE THAT IS NOT PUBLISH-READY LANDS ONLY AFTER SHE HAS SEEN THE PREVIEW ──
 *
 * Owner, 21 Sep 2026. `publish_ready` is the PLAN phase's verdict — false whenever a placeholder
 * or a TODO would ship — and `preview_forced` is her word "preview" on a ready plan. Either one
 * means land-on-green does not apply: the PR goes up, the preview email goes, and LAND waits for
 * a SECOND "approved" recorded AFTER that email. `publish_ready` null (a plan that never said) is
 * treated as not ready: the safe direction.
 */
export function needsPreview(row) {
  if (!row) return true;
  if (Number(row.preview_forced) === 1) return true;
  return Number(row.publish_ready) !== 1;
}

/** Her explicit force to production: who and when, both on the row. */
export function isForced(row) {
  return Boolean(row?.forced_by && row?.forced_at);
}

/** The second approval: recorded, and recorded after the preview she was sent. */
export function previewApproved(row) {
  if (!row?.preview_sent_at || !row?.land_approved_at || !row?.land_approval_text) return false;
  return Number(row.land_approved_at) >= Number(row.preview_sent_at);
}

/**
 * A row may LAND only when the PR exists, its checks were recorded green by the lane (not assumed),
 * AND her reply — the plan approval — is on the record. Land-on-green was her decision on 20 Sep
 * 2026; the two recorded facts are what make it a decision she made and not a default she fell into.
 * A change that needs a preview ALSO needs her second "approved", after the preview email.
 */
export function canLand(row, now = Date.now()) {
  if (!row) return { ok: false, why: "no row" };
  if (row.phase !== "land") return { ok: false, why: `phase is ${row.phase}, not land` };
  if (proofGivenUp(row)) return { ok: false, why: `NOT PROVEN: merged, and the post-land check was not tested in ${row.proof_not_tested_count} runs, so it no longer runs by itself` };
  if (Number(row.proof_check_at ?? 0) > now) return { ok: false, why: `merged; the post-land check is not tested yet and runs again after ${new Date(Number(row.proof_check_at)).toISOString()}` };
  if (!row.pr_url || !row.pr_number) return { ok: false, why: "no pull request on the record" };
  if (!row.checks_green_at) return { ok: false, why: "no recorded green check — land on green needs the green to be on the record" };
  if (!row.answered_at || !row.answers_text) return { ok: false, why: "no recorded plan approval — her reply is the approval and it is not on the record" };
  if (needsPreview(row) && !previewApproved(row) && !isForced(row)) {
    return { ok: false, why: !row.preview_sent_at
      ? "this change needs a preview (not publish-ready, or she asked for one) and no preview email is on the record"
      : "this change needs a preview and her second approval — an \"approved\" after the preview email — is not on the record" };
  }
  return { ok: true, why: isForced(row) ? `PR open, checks recorded green, forced to production by ${row.forced_by}` : needsPreview(row) ? "PR open, checks recorded green, her plan approval and her preview approval recorded" : "PR open, checks recorded green, her reply recorded" };
}

/** The preview step may run once the PR exists and no preview email has gone yet. */
export function canPreview(row) {
  if (!row) return { ok: false, why: "no row" };
  if (row.phase !== "preview") return { ok: false, why: `phase is ${row.phase}, not preview` };
  if (!row.pr_url || !row.pr_number) return { ok: false, why: "no pull request on the record" };
  if (row.preview_sent_at) return { ok: false, why: "the preview email already went" };
  return { ok: true, why: "PR open, preview not yet sent" };
}

/** Which phase a claim may run, given the row. Null when the row is waiting on something. */
export function claimablePhase(row) {
  if (!row) return null;
  if (row.phase === "plan") return "plan";
  if (row.phase === "build") return canEnterBuild(row).ok ? "build" : null;
  if (row.phase === "preview") return canPreview(row).ok ? "preview" : null;
  if (row.phase === "land") return canLand(row).ok ? "land" : null;
  return null;
}

/** Is the claim on this row still live? A lease that has run out is a dead run, not a live one. */
export function claimIsLive(row, now = Date.now()) {
  if (!row?.claimed_at) return false;
  return now - Number(row.claimed_at) < CLAIM_LEASE_MS;
}

/**
 * ─── DOES A PLAN NAME A STEP TO RUN AFTER LANDING? ────────────────────────────
 *
 * 26 Oct 2026: two repairs of Camille's report stopped NAMED STOP [POST_LAND_STEP_UNRESOLVED] on a
 * plan that said "Nothing runs after landing." — the sentence the stop itself tells a plan to write.
 * The check matched "after landing" and never read the "Nothing" in front of it. A sentence that
 * says no step runs is now read as exactly that; only a sentence that names a step counts.
 */
const POST_LAND_WORDS = /(after (the )?land(ing)?|post[- ]land|once (it|this) (is )?(landed|merged)|after (it|this) (is )?(landed|merged))\b/i;
const POST_LAND_NONE = /\b(nothing|no (step|command|script|job|action)s?|no post[- ]land (step|command)s?|none)\b[^.\n]{0,40}\b(runs?|is run|to run|happens?|needed|required|after|post[- ]land)\b|\bno post[- ]land\b|post[- ]land( step)?:\s*(none|nothing|n\/a)\b/i;

/**
 * THE GENERAL NONE RULE (27 Oct 2026). `POST_LAND_NONE` above reads a negation only when one of five
 * nouns follows "no" — so "No re-run command runs after landing: the duty's own next scheduled run
 * exercises the change." and three more ordinary English negations read as NAMING a step. A sentence
 * also reads as *none* when its first negator (no|not|none|nothing|never|neither) stands BEFORE the
 * after-land phrase AND the sentence names nothing runnable — no backticked command, no script path,
 * no package-runner invocation. A sentence that names an actual command still NAMES a step however
 * it is negated ("No one else can do it, so after landing run `bin/publish`"), so the 21 Sep catch
 * (a step named with no command resolved for it) is never traded away by this union.
 */
const NEGATOR = /\b(no|not|none|nothing|never|neither)\b/i;
const RUNNABLE_SIGN = /`[^`\n]+`|\b[\w./-]+\.(?:mjs|cjs|js|ts|tsx|py|sh|rb|go)\b|\bnpm\s+run\b|\bnpx\b|\byarn\b|\bpnpm\b|\bbin\/\S+|\bscripts\/\S+|\.venv\/bin\/\S+|\bnode\s+\S+|\bmake\s+\S+/i;

function readsAsNone(sentence) {
  if (POST_LAND_NONE.test(sentence)) return true;
  const phraseMatch = POST_LAND_WORDS.exec(sentence);
  if (!phraseMatch) return false;
  const negatorMatch = NEGATOR.exec(sentence);
  if (!negatorMatch || negatorMatch.index >= phraseMatch.index) return false;
  return !RUNNABLE_SIGN.test(sentence);
}

export function namesPostLandStep(text) {
  return String(text ?? "")
    .split(/(?<=[.!?])\s+|\n+/)
    .some((sentence) => POST_LAND_WORDS.test(sentence) && !readsAsNone(sentence));
}
