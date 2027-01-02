/*
 * SIMONE LANDS HER OWN SAFE FIXES (owner, 29 Nov 2026: "yes to all", to "Simone lands her own green Boss OS fixes
 * that need no review"). Her fix PRs used to go green and then sit. This is the one verb that lands one, and it adds
 * no landing logic of its own: it proves the PR is hers and safe to hand over, then hands it to `land-after`, which
 * runs `land` (review class, CI, merge pinned to the head, deploy). Safety is access taken away, not a promise:
 *
 *   - boss-os only, and only a PR her broker opened (the receipt ledger the broker writes on every verified draft,
 *     which her sandbox can neither read nor write), on its own simone/ branch in seq23/boss-os, never a fork;
 *   - every commit from the merge base carries her trailer, and no path the PR changes (renames counted as delete +
 *     add) is one of her protected paths (persona, limits, permissions, tools, schedule, .github/ and the rest);
 *   - the one judge of an agent's land (lib/agent-land-judge.mjs; Noelle's plain lands are to use it too) must pass it: the body says
 *     `Review class: none` with no review-required label, nothing in the diff is one of the things that is never
 *     "none", and an independent model (a fresh, tool-less Claude seat, never her own session) reading the whole diff
 *     also answers "none" and writes the reads land asks for. Any doubt or no answer is a refusal;
 *   - land's own read-only `land --check` must accept it before anything changes;
 *   - `land` never gets `--owner`, `gh pr merge`, or a token of her own: the argv below is fixed, the PR number is
 *     the only value of hers in it.
 *
 * `ship` (owner, 25 Dec 2026: full agents land, deploy and prove their own work) is the same PR, the same ledger,
 * path and branch checks, landed with `land --owner` carrying the OWNER'S OWN words from the run she started. No
 * argument of Simone's reaches those words. ship.mjs decides whether they cover this PR, and ship-run.mjs waits for
 * green, lands, deploys and leaves the result on the task sheet.
 *
 * A head that moves after the check: the ledger marks the PR landing at the checked head, and the broker refuses any
 * further push to that branch until the land ends in FAIL (github.mjs, LAND_IN_PROGRESS). `land_status` reads the land
 * result off its task sheet and refuses to call it landed when the sheet names any other head (LAND_HEAD_MISMATCH).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { makeRow } from "../../../src/shared/boss/agents/actionCheck.mjs";
import { appendRow } from "../lib/agent-actions.mjs";
import { privateDir } from "../lib/private-dir.mjs";
import { spawn } from "node:child_process";
import { bodyStop, changedFiles, declaredClass, judgeDiff, MAX_CLASS_DIFF, readClass, readVerdict } from "../lib/agent-land-judge.mjs";
import { OWNER_SOURCES, shipGate } from "./ship.mjs";
import { writeSheet } from "./ship-run.mjs";
import { fileURLToPath } from "node:url";

const SHA = /^[a-f0-9]{40}$/;
export const LAND_REPO = "boss-os";
export const LAND_PROJECT = "seq23/boss-os";
const failure = (code, extra = {}) => ({ ok: false, code, ...extra });

// In the cloud her own-PR receipts sit in the runner's own folder: a jailed program can write ~/.boss-os, and a forged
// receipt would make someone else's PR hers.
export const defaultLedgerFile = () => join(privateDir() ?? join(homedir(), ".boss-os", "simone"), "prs.json");
export const defaultTasksDir = () => process.env.LAND_AFTER_TASKS || join(homedir(), "Work", "tasks");
export const sheetSlug = (pr) => `simone-pr-${pr}`;

/** The receipt ledger: `<repo>#<number>` → { branch, opened, landing? }. Unreadable is empty (nothing is hers). */
export function readLedger(file = defaultLedgerFile()) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
export function writeLedger(ledger, file = defaultLedgerFile()) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(ledger, null, 2) + "\n", { mode: 0o600 });
  renameSync(temp, file);
}
/** Called by the broker on every verified PR receipt, so only PRs her own lane opened are ever hers. */
export function recordReceipt({ repo, number, branch }, file = defaultLedgerFile(), now = Date.now()) {
  const ledger = readLedger(file);
  const key = `${repo}#${number}`;
  ledger[key] = { ...(ledger[key] ?? {}), branch, opened: ledger[key]?.opened ?? new Date(now).toISOString() };
  writeLedger(ledger, file);
}

/** Line 1 of the land's task sheet (open or moved to done/), or null when no land was started. */
export function sheetLine(pr, tasksDir = defaultTasksDir()) {
  for (const path of [join(tasksDir, `${sheetSlug(pr)}.md`), join(tasksDir, "done", `${sheetSlug(pr)}.md`)]) {
    if (!existsSync(path)) continue;
    try { return readFileSync(path, "utf8").split("\n")[0].trim(); } catch { return "STATUS: unknown (sheet unreadable)"; }
  }
  return null;
}

/**
 * May the broker push to this branch? A branch whose PR is landing takes no new commit until that land FAILED, so the
 * head land merges is the head this verb checked. Returns null (push allowed) or the refusal code.
 */
export function pushHold(branch, { ledgerFile = defaultLedgerFile(), tasksDir = defaultTasksDir() } = {}) {
  const ledger = readLedger(ledgerFile);
  for (const [key, entry] of Object.entries(ledger)) {
    if (entry?.branch !== branch || !entry.landing) continue;
    const line = sheetLine(Number(key.split("#")[1]), tasksDir);
    if (!line || !/^STATUS:\s*FAIL\b/.test(line)) return "LAND_IN_PROGRESS";
  }
  return null;
}

/** land's own words, trimmed for her: what it refused, never more than 1,500 characters. */
const brief = (text) => String(text ?? "").replace(/\x1b\[[0-9;]*m/g, "").trim().slice(0, 1_500);

/** A ship or land whose sheet has no ending after this long died with its process: it may be started again. */
const RUN_MAX_MS = 3 * 60 * 60_000;

/** The ship run, detached from the broker so a land outlives this tool call. */
function startShip(argv) {
  spawn(process.execPath, [fileURLToPath(new URL("./ship-run.mjs", import.meta.url)), ...argv],
    { detached: true, stdio: "ignore" }).unref();
}

/**
 * A LAND THAT REALLY LANDED, as one action-log row for the weekly powers check: written when its task sheet reads as
 * landed, never when a land is only asked for or started. The same land read twice is one row (call id). A spool that
 * cannot be written is said on stderr and changes nothing about the answer.
 */
export function recordLanded(pr, head, env = process.env, now = Date.now()) {
  try {
    appendRow("simone", makeRow({ agent: "simone", run_id: `land-${pr}`, call_id: `land-${pr}-${head.slice(0, 12)}`, phase: "result",
      tool: "land_deploy", kind: "write", decision: "allowed", outcome: "ok" }, now), env);
  } catch (error) {
    console.error(`simone: the land of #${pr} was not written to the action log (${String(error?.message ?? error).slice(0, 120)})`);
  }
}

/**
 * `args` is her request ({repo, action: "land" | "land_status" | "ship" | "ship_status", pr, head}). `git` runs git in the broker's scratch
 * clone, `gh` runs gh, `exec(command, argv, cwd)` runs land/land-after and resolves {code, out}. Never throws.
 */
export async function simoneLand(args, { gh, git, exec, repoUrl, ledgerFile = defaultLedgerFile(),
  tasksDir = defaultTasksDir(), readClassOf = readClass, verdictOf = readVerdict, hasCredential = () => false, owner, readAskOf,
  detach = startShip, heldBy, record, offMac = Boolean(process.env.BOSS_AGENT_HOME) } = {}) {
  const { action, pr, head } = args;
  const starts = action === "land" || action === "ship";
  const ship = action === "ship";
  const allowed = starts ? ["repo", "action", "pr", "head"] : ["repo", "action", "pr"];
  if (Object.keys(args).some((key) => !allowed.includes(key)) || !Number.isSafeInteger(pr) || pr < 1 ||
      (starts && !SHA.test(head))) return failure("GITHUB_LAND_REQUEST_REQUIRED");
  // ship.mjs: her words are the broker's copy of her message, never an argument.
  const words = OWNER_SOURCES.includes(owner?.source) ? String(owner.words ?? "").trim() : "";
  if (ship && !words) return failure("SHIP_NEEDS_HER_WORDS");
  if (args.repo !== LAND_REPO) return failure("GITHUB_REPO_NOT_AUTHORIZED");
  // A merge and deploy starts on her Mac alone: off it (GitHub or the container) the record of what was already
  // started dies with the turn, so a retry could start the same one again.
  if (starts && offMac) return failure("MAC_ONLY", { why: "Her Mac is away, and landing runs there. Tell her it waits for the Mac." });
  const key = `${LAND_REPO}#${pr}`;
  const mine = readLedger(ledgerFile)[key];
  if (!mine?.branch?.startsWith("simone/")) return failure("LAND_NOT_HER_PR");
  const url = `https://github.com/${LAND_PROJECT}/pull/${pr}`;

  if (!starts) {
    const line = sheetLine(pr, tasksDir);
    if (!mine.landing) return failure("LAND_NOT_STARTED");
    if (!line) return { ok: true, receipt: url, state: "starting", head: mine.landing.head };
    const named = /\b([0-9a-f]{7,40})\b/.exec(line.replace(/^STATUS:\s*\S+\s*\S*#\d+/, ""))?.[1];
    if (/^STATUS:\s*(PASS|DONE|LANDED-UNCHECKED)\b/.test(line) && (!named || !mine.landing.head.startsWith(named))) {
      return failure("LAND_HEAD_MISMATCH", { status: brief(line), head: mine.landing.head });
    }
    if (/^STATUS:\s*(PASS|DONE|LANDED-UNCHECKED)\b/.test(line)) record?.(pr, mine.landing.head);
    return { ok: true, receipt: url, status: brief(line), head: mine.landing.head };
  }

  let pull;
  try { pull = JSON.parse(await gh(["api", `repos/${LAND_PROJECT}/pulls/${pr}`, "--method=GET"])); }
  catch { return failure("GITHUB_COULD_NOT_CHECK"); }
  if (pull?.state !== "open" || pull.base?.ref !== "main" || pull.head?.ref !== mine.branch ||
      pull.head?.repo?.full_name !== LAND_PROJECT) return failure("LAND_NOT_HER_PR");
  if (pull.head?.sha !== head) return failure("GITHUB_HEAD_CHANGED", { head: pull.head?.sha });
  if (!Array.isArray(pull.labels)) return failure("GITHUB_COULD_NOT_CHECK");
  const labelled = pull.labels.some((label) => label?.name === "review-required");
  const declared = declaredClass(pull.body);
  // A ship lands on her words whatever class the body declares; a plain land stops on the label or the body alone.
  if (ship && !declared) return failure("LAND_CLASS_UNDECLARED", { why: "its body has no Review class: none line" });
  const stopped = ship ? null : bodyStop({ labels: pull.labels, body: pull.body });
  if (stopped) return stopped;

  let paths, files, diff;
  try {
    await git(["init", "--bare", "--quiet"]);
    await git(["fetch", "--no-tags", repoUrl, "refs/heads/main:refs/heads/main", `refs/heads/${mine.branch}:refs/heads/pr`]);
    if (await git(["rev-parse", "refs/heads/pr"]) !== head) return failure("GITHUB_HEAD_CHANGED");
    const base = await git(["merge-base", "refs/heads/main", head]);
    if (!SHA.test(base)) return failure("GITHUB_COULD_NOT_CHECK");
    const commits = (await git(["rev-list", `${base}..${head}`])).split("\n").filter(Boolean);
    if (!commits.length || commits.length > 20 || commits.some((sha) => !SHA.test(sha))) return failure("GITHUB_REFUSED");
    const { hasChiefTrailer, simoneProtectedPath } = await import("./chief-signoff.mjs");
    for (const sha of commits) {
      if (!hasChiefTrailer(await git(["show", "-s", "--format=%B", sha]))) return failure("SIMONE_TRAILER_REQUIRED");
    }
    const named = await git(["diff", "--no-renames", "--name-status", "-z", base, head]);
    if (!named) return failure("GITHUB_PATCH_EMPTY");
    files = changedFiles(named);
    if (!files) return failure("GITHUB_COULD_NOT_CHECK");
    paths = files.map((file) => file.path);
    if (paths.some((path) => simoneProtectedPath(path, LAND_REPO))) return failure("PROTECTED_PATH");
    if (heldBy) {
      const held = files.map(({ path, status }) => ({ filename: path, status: status === "D" ? "removed" : "modified" }));
      if (heldBy(held).length) return failure("TECH_HELD_FOR_PERSON");
    }
    diff = await git(["diff", "--no-renames", base, head]);
  } catch { return failure("GITHUB_COULD_NOT_CHECK"); }
  let quote, reads;
  if (ship) {
    if (diff.length > MAX_CLASS_DIFF) return failure("LAND_NEEDS_REVIEW", { why: "its diff is too large to read whole" });
    let judged;
    try { judged = await readClassOf({ title: pull.title ?? "", body: pull.body ?? "", diff }); } catch { judged = null; }
    if (judged === null) return failure("LAND_CLASS_UNCHECKED");
    const gate = await shipGate({ words, pr, title: pull.title ?? "", body: pull.body ?? "", diff,
      classes: [declared, judged, ...(labelled ? ["review-required"] : [])] }, { readAskOf, hasCredential });
    if (!gate.ok) return failure(gate.code, { why: gate.why });
    quote = gate.quote;
    const line = sheetLine(pr, tasksDir);
    if (mine.landing && !/^STATUS:\s*(FAIL|PASS|DONE)\b/.test(line ?? "") &&
        Date.now() - Date.parse(mine.landing.at) < RUN_MAX_MS) return failure("LAND_IN_PROGRESS");
  } else {
    const verdict = await judgeDiff({ repo: LAND_REPO, title: pull.title ?? "", body: pull.body ?? "", files, diff }, { verdictOf });
    if (!verdict.ok) return verdict;
    reads = verdict.reads;
    // land's own read-only check of every description line, before anything changes. A ship skips it: without her
    // words it would refuse for the review her words stand in for; land itself runs every check when it ships.
    const checked = await exec("land", ["--check", String(pr)]);
    if (checked.code !== 0) return failure("LAND_CHECK_REFUSED", { land: hasCredential(checked.out) ? "" : brief(checked.out) });
  }

  // From here the branch takes no push (pushHold) until this land fails, so land merges the head checked above.
  const ledger = readLedger(ledgerFile);
  ledger[key] = { ...ledger[key], landing: { head, at: new Date().toISOString() } };
  writeLedger(ledger, ledgerFile);
  const release = () => {
    const now = readLedger(ledgerFile);
    if (now[key]) { delete now[key].landing; writeLedger(now, ledgerFile); }
  };
  try {
    if (pull.draft === true) await gh(["pr", "ready", String(pr), `--repo=${LAND_PROJECT}`]);
    const again = JSON.parse(await gh(["api", `repos/${LAND_PROJECT}/pulls/${pr}`, "--method=GET"]));
    if (again?.head?.sha !== head) { release(); return failure("GITHUB_HEAD_CHANGED", { head: again?.head?.sha }); }
  } catch { release(); return failure("GITHUB_COULD_NOT_CHECK"); }
  if (ship) {
    try {
      writeSheet(tasksDir, pr, head, "landing", "shipping on her words");
      await detach([String(pr), head, tasksDir, quote]);
    } catch { release(); return failure("LAND_REFUSED", { why: "the ship run could not be started" }); }
    return { ok: true, receipt: url, head, state: "landing", paths: paths.length };
  }
  // A plain land's fixed argv: never --owner, never a value of hers but the PR number. The reads are the judge's.
  const started = await exec("land-after", [String(pr), "--task", sheetSlug(pr), "--repo", LAND_PROJECT, "--reads", reads]);
  if (started.code !== 0) {
    release();
    return failure(started.code === 4 ? "LAND_NEEDS_REVIEW" : "LAND_REFUSED", { land: hasCredential(started.out) ? "" : brief(started.out) });
  }
  return { ok: true, receipt: url, head, state: "landing", paths: paths.length };
}
