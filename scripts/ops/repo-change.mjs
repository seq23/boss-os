#!/usr/bin/env node
/**
 * DANIELLE'S REPO-CHANGE LANE — the runner on her Mac.
 *
 * ─── What one tick does ─────────────────────────────────────────────────────
 *
 *   1. Ask Boss OS what is claimable (`GET /api/repo-changes/claimable`). Nothing → NAMED STOP
 *      [NOTHING_CLAIMABLE], exit 7, with the waiting rows and their reasons in the log. That is the
 *      ordinary tick, and it is loud about being ordinary.
 *   2. For every row in `landing`, ask `gh pr checks` and record what it said — green moves the row
 *      to `land`, which makes it claimable in the same tick.
 *   3. Claim ONE phase at a time (one live run per task, enforced by the Worker), pull the Drive
 *      package if there is one, read the target repo's RUNBOOK.md (BLOCK if there is none), compose
 *      the phase prompt from `repo-change-prompt.md`, and run a FRESH model on the engine the phase's
 *      role names in src/shared/boss/aiRoles.mjs (`runPhaseModel`; owner, 3 Nov 2026): build on Codex
 *      through `ai-run --role worker`, plan and land on `claude -p` with the phase's model and turn
 *      cap, all under a hard wall-clock cap. Fresh context per phase.
 *   4. Read the JSON the phase wrote, email her (the plan and its asks; the DONE proof; a named
 *      stop), and report to the Worker with the email's id — the Worker refuses a report that
 *      claims she was told without the id that proves it.
 *
 * ─── What lives where ───────────────────────────────────────────────────────
 *
 * The models, the turn caps, the timeouts, the parse and the two guards are in
 * `src/shared/boss/repoChange/lane.mjs` — imported here, restated nowhere. The Worker enforces the
 * guards at the claim; this file ALSO checks `canEnterBuild` / `canLand` on the row it was handed,
 * so a Worker bug cannot hand it a phase it may not run. Belt and braces, same rule both ends.
 *
 * ─── Never a bare `wrangler deploy`, never a merge outside `~/bin/land` ─────
 *
 * The LAND phase runs `~/bin/land <pr>`, which verifies green, merges, watches main and deploys per
 * repo — or refuses. This file never calls `gh pr merge`, never dispatches a workflow, and the
 * validator `the-repo-lane-lands-only-on-green.mjs` fails the build if it starts to.
 */

import { builtTodayLine, builtTodayProblem } from "../../src/shared/boss/engineering/builtToday.mjs";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync, symlinkSync, statfsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PHASE_MODELS, PHASE_MAX_TURNS, PHASE_TIMEOUT_MIN, ASK_POLICY, TASK_KIND, EXECUTOR_SCRIPT,
  canEnterBuild, canLand, canPreview, needsPreview, isForced, changeToken, gridRepoNames, APPROVED_DEFAULTS_TEXT, PREVIEW_DEFAULTS_TEXT, FORCED_TEXT, MAX_REWORKS, postLandExit, postLandVerdict, liveCheckRecorded,
  REGISTERED_REPOS, isRepair, planWaitsForOwner, openLoopRepairStale, loopIdOfTask, namesPostLandStep, redChecksAction, reworkKind,
} from "../../src/shared/boss/repoChange/lane.mjs";
import { GRID_OWNER } from "../../src/shared/boss/grid.mjs";
import { sendersFor, employeeMail, postEmployeeMail, filesAt, FALLBACK_STOP, ownerTo } from "./notify.mjs";
import { generateRunbook, readWranglerToml, readWranglerJson, mayRunFromRunbook, runbookSecretNames, secretNamesInSource, vendorPageFor } from "./lib/runbook.mjs";
import { vaultLookup, envForRepoRun } from "../lib/vault-env.mjs";
import { stripConfidential } from "../../src/shared/boss/brains/brain.mjs";
import { servicePracticesBlock } from "../../src/shared/boss/service/practices.mjs";
import { waitDetail, threeParts, missingSecretLine, neededMissing } from "../../src/shared/boss/service/waits.mjs";
import { planSeatEnv, seatEnv, seatLine } from "./lib/seat-env.mjs";
import { lockedArgs, refusals } from "./lib/claude-lock.mjs";
import { refsIn } from "../../src/shared/boss/mail/plain.mjs";
import { ownerEmail } from "../../src/shared/boss/mail/ownerLayout.mjs";
import { repairReport, plainSentence, ownerTextProblems } from "../../src/shared/boss/repoChange/repairReport.mjs";
import { addMorningLines } from "../../src/shared/boss/mail/morning.mjs";
import { detectUsageLimit } from "../lib/seat-usage-limit.mjs";
import { roleFor } from "../../src/shared/boss/aiRoles.mjs";
import { runAs, codexLimitNote } from "./lib/ai-run.mjs";
import { PROVEN_TAG, provenOutcome } from "./lib/proven-outcome.mjs";
import { bodyStop, changedFiles, judgeDiffNow } from "./lib/agent-land-judge.mjs";
import { CODEX_BUILD_NOTE, codexExecArgs, codexSeatUsable, finishCodexBuild, helpMentions, runWithCodexFallback } from "../lib/codex-seat.mjs";
import { resolveDeviceId, missingDeviceIdMessage } from "./device-id.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..", "..");
const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
const PROMPT_FILE = process.env.REPO_CHANGE_PROMPT ?? join(HERE, "repo-change-prompt.md");
const WORK_ROOT = process.env.REPO_CHANGE_WORK_DIR ?? join(homedir(), ".boss-os", "repo-change");
const GITHUB_DIR = process.env.REPO_CHANGE_GITHUB_DIR ?? join(homedir(), "GitHub");
const LAND = process.env.REPO_CHANGE_LAND ?? join(homedir(), "bin", "land");
const TO = ownerTo();
const CLAUDE = process.env.REPO_CHANGE_CLAUDE ?? "claude";
const OUTCOME_READ = process.env.REPO_CHANGE_OUTCOME_READ ?? join(homedir(), "bin", "outcome-read");
const DRY = process.argv.includes("--dry-run");
/** The lane's own name, cross-checked by `validate:duty-delivery` against the script and the kind. */
export const LANE = { kind: TASK_KIND, executor: EXECUTOR_SCRIPT };

const NOTHING_CLAIMABLE = 7;
let cookie = "";
const say = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const stop = (code, tag, why) => { console.error(`NAMED STOP [${tag}] ${why}`); process.exit(code); };

// ─── Boss OS ──────────────────────────────────────────────────────────────────

async function unlock() {
  if (!process.env.BOSS_PASSCODE) stop(4, "NO_PASSCODE", "this runs through the vault: npm run vault:run -- node scripts/ops/repo-change.mjs");
  const res = await fetch(`${ORIGIN}/api/boss/auth/unlock`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }),
  });
  if (!res.ok) stop(5, "UNLOCK_FAILED", `Boss OS refused the passcode (${res.status}).`);
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
}

async function api(path, body) {
  const res = await fetch(`${ORIGIN}/api/boss/repo-changes${path}`, {
    method: body ? "POST" : "GET",
    headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data: json?.data ?? null, error: json?.error ?? null, hint: json?.hint ?? null };
}

// ─── Email, as Danielle ───────────────────────────────────────────────────────

/**
 * DANIELLE'S "STOPPED WORK ON …" EMAIL, IN THE PROBLEM LAYOUT (owner, 23 Oct 2026, rule 3; combined
 * boss fix): What happened → What we did → Status, with ONE Decide button that opens the change on
 * Boss OS, where she can try again (with what to change, typed there) or drop it — no written reply
 * needed. Replying to the email still works; the change's code rides in the hidden header.
 * Pure, so tests/plainEmail.test.ts runs every stop through the send-time gate.
 */
/**
 * Only the checks that failed, in words (23 Nov 2026 live read: "recorded what failed: Cloudflare Pages:
 * pass, build validate: fail" listed a passing check under what failed). Pure.
 */
export function failedChecksWords(detail) {
  const failed = String(detail ?? "").split(/,\s*/).map((x) => /^(.+?):\s*(?:fail|failure|failed|error|timed_out|cancel|cancelled)$/i.exec(x.trim())?.[1]).filter(Boolean);
  if (!failed.length) return "what failed";
  return `which check failed (${failed.slice(0, 3).join(", ")}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""})`;
}

export function stoppedMail({ id, repo, reason, happened, did, origin = ORIGIN }) {
  const subject = `Stopped work on ${repo ?? "your package"}: ${reason} ${changeToken(id)}`;
  // The owner layout (7 Nov 2026): a stop on her own request is an alarm (C), with its REF.
  return ownerEmail({
    who: "Danielle",
    layout: "alarm",
    why: `Danielle stopped work on the ${repo ?? "package"} change you asked for`,
    act: "Open the change to try again or drop it, below",
    subject,
    broke: happened,
    doing: did,
    status: "Stopped, waiting on you. Open the change to try again, say what to change, or drop it. Replying to this email works too.",
    decide: [{ title: `Try again or drop the ${repo ?? "package"} change`, body: "One tap opens it with both choices and a box for what to change.", buttons: [{ label: "Open the change", url: `${origin}/?tab=systems&change=${encodeURIComponent(id)}` }] }],
    refs: refsIn(subject),
  });
}

/**
 * A REPAIR'S ONE REPORT (owner, 25 Oct 2026): What broke / What we did / Status, plain English, no
 * code words — `repairReport` writes it and falls back to stock sentences for anything the plan
 * phase wrote that fails `ownerTextProblems`. The full proof stays in the run log on her Mac.
 */
export function repairDoneMail(row, plan, at = Date.now(), proven = false) {
  const plain = plan?.in_plain && typeof plan.in_plain === "object" ? plan.in_plain : {};
  // A failed job is named by its own title when the plan wrote nothing plain: "Your "Executive
  // Intelligence Report" job stopped before it finished." says which one; the stock line does not.
  const job = /^Find why "([^"\n]{3,80})" failed/.exec(String(row.instruction ?? ""))?.[1];
  const named = job && row.repair_kind === "failed_task" ? `Your "${job}" job stopped before it finished.` : null;
  const r = repairReport({ kind: row.repair_kind, whatBroke: plain.what_broke ?? named, whatWeDid: plain.what_we_did, live: proven || "unproven", at, facts: factsFor(row) });
  if (named && r.whatBroke !== plainSentence(plain.what_broke) && plainSentence(named)) r.whatBroke = plainSentence(named);
  return ownerEmail({ who: "Danielle", layout: "alarm", why: proven ? "Danielle fixed something that broke" : "Danielle made a fix, not yet proven", act: "Nothing to do", subject: r.subject, happenedLabel: "What broke:", broke: r.whatBroke, doing: r.whatWeDid, status: r.status, done: /^done\b/i.test(String(r.status ?? "")), refs: [String(row.id).toLowerCase()] });
}

/**
 * A REPAIR'S RESULT IS ONE LINE IN SIMONE'S MORNING "DONE FOR YOU", NEVER A SEPARATE EMAIL (owner,
 * 2 Nov 2026: "I'd rather Danielle have not asked me anything and just fixed it all"). Plain by
 * construction: `repairReport` swaps anything that fails the owner check for a stock sentence. Pure.
 */
export function repairDoneLine(row, plan, at = Date.now(), proven = false) {
  const plain = plan?.in_plain && typeof plan.in_plain === "object" ? plan.in_plain : {};
  const r = repairReport({ kind: row.repair_kind, whatBroke: plain.what_broke, whatWeDid: plain.what_we_did, live: proven || "unproven", at, facts: factsFor(row) });
  return `${proven ? "Danielle fixed it" : "Danielle made a fix, not yet proven"}: ${r.whatWeDid}`;
}

/** An alarm repair's report may say only what its recorded facts hold (the instruction carries them). */
function factsFor(row) {
  return row?.repair_kind === "kendra_alarm" ? String(row.instruction ?? "") : null;
}

/**
 * What the runner does when a PR's checks go red, as data (pure): rework while the budget lasts, for
 * ANY change; past it, a repair is recorded on the change (no email) and her own request gets the
 * stop email. `emails` is the only path that writes to her.
 */
export function redChecksPlan(row) {
  const action = redChecksAction(row);
  return { action, emails: action === "email" };
}

/**
 * ─── DANIELLE'S PLAN EMAIL, IN PLAIN WORDS (owner, 25 Oct 2026) ─────────────
 *
 * "I want to change X so that Y. Reply approved to go ahead." — then 2 to 4 plain bullets. The plan
 * phase writes `in_plain` (change, so_that, bullets); a sentence that fails the owner check
 * (`ownerTextProblems`: no file names, flags, code words, markdown, ≤25 words) is replaced by a
 * plain stock line, so the email is plain by construction. Her questions, each with its default,
 * are in the one Decide card. Everything technical — what was decided, the plan in full, the
 * post-land step — rides as the attached file, never in the body. Pure.
 */
export function planMail({ row, out, chosen, asks = [], step = null, ready = true, placeholders = [], log = null }) {
  const plain = out?.in_plain && typeof out.in_plain === "object" ? out.in_plain : {};
  const ok = (t) => (t && String(t).trim() && ownerTextProblems(String(t)).length === 0 ? String(t).trim().replace(/[.!?]+$/, "") : null);
  const what = ok(plain.change);
  const why = ok(plain.so_that);
  const pre = Boolean(row.pre_approved_phrase);
  const head = what ? `I want to change ${what}${why ? ` so that ${why}` : ""}.` : `I want to make the change you asked for on ${chosen}${why ? `, so that ${why}` : ""}.`;
  const bullets = (Array.isArray(plain.bullets) ? plain.bullets : []).map(plainSentence).filter(Boolean).slice(0, 4);
  if (bullets.length < 2) bullets.push(...["Nothing changes until you reply approved.", "I check it works before it goes live, and email you when it is done."].slice(0, 2 - bullets.length));
  // Not publish-ready is said in the FIRST line, in plain words; the unfinished parts are a bullet.
  const notReady = ready ? "" : " It is not ready to go live yet, so you see a preview first.";
  if (!ready) bullets.unshift(`It has ${placeholders.length} unfinished part${placeholders.length === 1 ? "" : "s"}; the attached plan names them.`);
  if (step) bullets.push("One more step runs after it goes live; the attached plan says which.");
  // The pick is the agent's own sentence; it keeps its own full stop (23 Nov 2026 live read: "…any of the four..").
  const askText = (a) => (typeof a === "string" ? a : `${a.question ?? ""} My pick: ${String(a.default ?? "none given, say which").trim().replace(/[.!?]+$/, "")}.`);
  const subject = pre ? `Building ${chosen} now, as you said` : `Plan for ${chosen}: reply approved to go ahead`;
  // The owner layout (7 Nov 2026): a plan waiting on her word is "approve this" (A), with its REF.
  return ownerEmail({
    who: "Danielle", subject, layout: pre ? "delivered" : "approve",
    // Not publish-ready is said in line 1 (25 Oct 2026), and a pre-approved build says how to stop it.
    why: pre ? `${head}${notReady} You pre-approved this, so I am building it now` : `${head}${notReady}`,
    act: pre ? "Nothing to do. Reply stop within the build to hold it" : "Reply approved to go ahead",
    decide: pre ? [] : [{
      title: "Reply approved to go ahead",
      body: [asks.length ? `Approved takes my pick on ${asks.length === 1 ? "the question" : `all ${asks.length} questions`} below. Reply with your own answers to change one.` : "Reply no to hold it, or changes: and what you want different.", ...(ready ? ["Reply preview to see it before it goes live."] : [])].join(" "),
      details: asks.map((a, i) => `${i + 1}. ${askText(a)}`),
    }],
    details: bullets,
    refs: refsIn(changeToken(row.id)),
    footer: `The full plan is attached.${log ? " The run log is on your Mac." : ""}`,
  });
}

async function email(subject, text, files = [], prelaid = null, owner = null) {
  if (DRY) { say(`DRY RUN — would email "${subject}"`); return "dry_run"; }
  const senders = sendersFor("Danielle");
  if (senders.length === 0) return null;
  for (const sender of senders) {
    const { from, key } = sender;
    const res = await postEmployeeMail(sender, employeeMail(sender, { to: TO, subject, text, files, prelaid, owner: owner ?? (prelaid ? null : { layout: "note", why: subject }) }), undefined, { alert: "repo-change" });
    if (res.ok) {
      const id = (await res.json().catch(() => ({})))?.id ?? "sent";
      say(`emailed ${TO} from ${from}: ${subject}`);
      if (sender.fallback) say(FALLBACK_STOP);
      return String(id);
    }
    say(`${from} refused: ${res.status} ${(await res.text()).slice(0, 140)}`);
  }
  return null;
}

/**
 * THE PLAN'S OWN MARKDOWN, AS PLAIN LINES (25 Oct 2026): headings become `{ heading }` details, a
 * table row becomes one short line (its cells joined by "—", never its pipes), a quote keeps its
 * words, and — the fault that let a command survive — every wrapped line of a paragraph or a list
 * item is joined back into ONE line before anything downstream reads it a sentence at a time.
 * Bold markers are dropped; `layoutEmail`'s own cleaner does the rest (ids, commands, caps).
 */
export function renderPlanLines(markdown) {
  const debold = (s) => s.replace(/\*\*/g, "");
  const out = [];
  let para = [];
  let bullet = null;
  const flushPara = () => { if (para.length) { out.push(debold(para.join(" "))); para = []; } };
  const flushBullet = () => { if (bullet !== null) { out.push(debold(bullet)); bullet = null; } };
  for (const raw of String(markdown ?? "").replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) { flushPara(); flushBullet(); continue; }
    if (/^\|.*\|$/.test(line)) {
      flushPara(); flushBullet();
      if (/^\|[\s|:-]+\|$/.test(line)) continue; // the "|---|---|" separator row says nothing
      const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => debold(c.trim())).filter(Boolean);
      if (cells.length) out.push(cells.join(" — "));
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      flushPara(); flushBullet();
      out.push({ heading: debold(line.replace(/^#{1,6}\s+/, "")).replace(/[:.]?$/, "") });
      continue;
    }
    if (/^>\s?/.test(line)) { flushBullet(); para.push(line.replace(/^>\s?/, "")); continue; }
    if (/^(?:[-*•]|\d+[.)])\s+/.test(line)) { flushPara(); flushBullet(); bullet = line.replace(/^(?:[-*•]|\d+[.)])\s+/, ""); continue; }
    if (bullet !== null) { bullet += ` ${line}`; continue; }
    para.push(line);
  }
  flushPara(); flushBullet();
  return out;
}

// ─── The phase run ───────────────────────────────────────────────────────────

function render(template, vars) {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => (k in vars ? String(vars[k] ?? "") : `{{${k}}}`));
}

/** The prompt file's common header plus ONE phase section, so a phase never sees another's orders. */
function phasePrompt(phase, vars) {
  const src = readFileSync(PROMPT_FILE, "utf8");
  const sections = src.split(/^## PHASE: /m);
  const header = sections[0];
  const own = sections.slice(1).find((s) => s.toUpperCase().startsWith(phase.toUpperCase()));
  if (!own) throw new Error(`repo-change-prompt.md has no "## PHASE: ${phase.toUpperCase()}" section`);
  return render(`${header}\n## PHASE: ${own}`, vars);
}

/**
 * THE TWO PROMPTS OF ONE PHASE. `prompt` is what every engine may read: her corrections (REASONS) with the private lines
 * cut. `claudePrompt` keeps them, and only spawnClaude, her Claude seat, reads that name. A new engine that forgets this
 * gets the cut one.
 */
export function phasePrompts(phase, vars, reasons) {
  const own = String(reasons ?? "").trim();
  const none = "(none on record)";
  return {
    prompt: phasePrompt(phase, { ...vars, REASONS: stripConfidential(own).trim() || none }),
    claudePrompt: phasePrompt(phase, { ...vars, REASONS: own || none }),
  };
}

function spawnClaude({ phase, prompt, claudePrompt = prompt, cwd, log, model, maxTurns, timeoutMin }) {
  return new Promise((resolve) => {
    appendFileSync(log, `\n=== ${phase} starting ${new Date().toISOString()} model=${model} max-turns=${maxTurns} timeout=${timeoutMin}m cwd=${cwd} ${seatLine(process.env)}\n`);
    if (DRY) { appendFileSync(log, "DRY RUN — claude not invoked\n"); return resolve({ rc: 0, timedOut: false, code: 0, out: "", err: "", isError: false }); }
    /*
     * ON HER SEAT, NEVER ON AN API KEY. This process runs under `vault:run`, so `process.env` carries
     * ANTHROPIC_API_KEY; handed to the CLI it overrides her login, disables the claude.ai connectors,
     * and bills an account with no credit ("Credit balance is too low", 21 Sep 2026 — both of her
     * first jobs died in 3 s). `seatEnv` strips every ANTHROPIC_* / CLAUDE_* auth override.
     * ON THE SEQ.TAYLOR PLAN TOKEN, MAC INCLUDED (her words 9 Dec 2026: "Boss OS on the seq.taylor token"):
     * `planSeatEnv` hands the CLI that one token and nothing else; the Mac login only when no token exists.
     */
    /*
     * THE LOG CARRIES THE TRANSCRIPT. 21 Sep 2026: a build that had committed, pushed and opened
     * how-we-know #103 died on "Reached max turns (150)" and its log was five lines, so nobody
     * could see she was done. stream-json in, one readable line per assistant paragraph, tool call
     * and tool result tail out.
     */
    /*
     * LOCKED TO THE BUILDERS' LIST (24 Nov 2026). builder-permissions.json is the whole of what a
     * plan or land phase may do (read, edit, git, gh, npm run, node, land); subagents, other Claude
     * runs, her settings, money connectors, merges outside land, deploys and secrets are refused, and
     * every refusal is written to the log as NAMED STOP [PERMISSION_DENIED] with its DENIED lines.
     * `land` is found on PATH (the folder LAND lives in), so its allow rule names no home path.
     */
    const child = spawn(CLAUDE, ["-p", claudePrompt, "--model", model, "--max-turns", String(maxTurns), ...lockedArgs("builder"), "--output-format", "stream-json", "--verbose"], {
      cwd, env: { ...(planSeatEnv(process.env) ?? seatEnv(process.env)), PATH: `${dirname(LAND)}:${process.env.PATH ?? ""}` }, stdio: ["ignore", "pipe", "pipe"],
    });
    let raw = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 10_000); }, timeoutMin * 60_000);
    let buf = "";
    // What a spent plan needs to be recognised: the final `result` event's text and the stderr tail.
    let resultText = "";
    let isError = false;
    let errTail = "";
    const noteResult = (line) => { try { const ev = JSON.parse(line); if (ev.type === "result") { resultText = String(ev.result ?? ""); isError = Boolean(ev.is_error); } } catch { /* not JSON */ } };
    child.stdout.on("data", (d) => {
      buf += d.toString(); raw += d.toString();
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        noteResult(line);
        for (const t of transcriptLines(line)) appendFileSync(log, t + "\n");
      }
    });
    child.stderr.on("data", (d) => { appendFileSync(log, d); errTail = (errTail + d.toString()).slice(-4000); });
    child.on("close", (rc) => { clearTimeout(timer); noteResult(buf); for (const t of transcriptLines(buf)) appendFileSync(log, t + "\n"); appendFileSync(log, `\n=== ${phase} exited rc=${rc} timedOut=${timedOut}\n`);
      const denied = refusals(raw);
      if (denied.length) appendFileSync(log, `NAMED STOP [PERMISSION_DENIED] denied=${denied.length} — refused by builder-permissions.json\n${denied.map((x) => `DENIED ${x.tool}: ${String(x.command).replace(/\s+/g, " ").slice(0, 200)}`).join("\n")}\n`);
      resolve({ rc, timedOut, code: rc, out: resultText, err: errTail, isError, denied: denied.length }); });
  });
}

/**
 * Did Claude Code stop because her plan's usage is spent? Returns the notice's own words, or null.
 * A run that finished without error is never inspected, and `detectUsageLimit` never reads long
 * output, so a build that merely DISCUSSES limits is not mistaken for one.
 */
export function claudeSpentUsage(r) {
  if (!r || r.timedOut) return null;
  if (r.code === 0 && !r.isError) return null;
  const hit = detectUsageLimit({ stdout: r.out ?? "", stderr: r.err ?? "" });
  return hit.limited ? hit.snippet : null;
}

/** The first flag the installed `codex exec --help` does not mention, or null when it supports them all. */
async function codexLacks(flags) {
  const r = spawnSync("codex", ["exec", "--help"], { encoding: "utf8", timeout: 20_000, env: seatEnv(process.env) });
  const help = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  if (!help.trim()) return "`codex exec` (the codex command could not be run)";
  return flags.find((f) => !helpMentions(help, f)) ?? null;
}

/** Run `codex exec` in the same working directory with the same prompt on stdin. */
function spawnCodex({ phase, prompt, cwd, log, timeoutMin, addDirs }) {
  // Only the job folder is added: no git directory (31 Oct 2026). Codex's sandbox keeps git metadata
  // read-only even when it is named, so Codex EDITS and the runner commits (finishCodexBuild).
  const writable = [...new Set(addDirs ?? [])];
  if (phase === "build") prompt = `${prompt}${CODEX_BUILD_NOTE}`;
  return new Promise((resolve) => {
    appendFileSync(log, `\n=== ${phase} handed to Codex ${new Date().toISOString()} cwd=${cwd} writable=${writable.join(",")}\n`);
    // No OPENAI_* either: Codex must use the ChatGPT Plus login in ~/.codex, never bill an API key.
    const env = Object.fromEntries(Object.entries(seatEnv(process.env)).filter(([k]) => !/^OPENAI_/i.test(k)));
    const child = spawn("codex", codexExecArgs(writable), { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 10_000); }, timeoutMin * 60_000);
    let out = ""; let err = "";
    child.stdout.on("data", (d) => { out += d.toString(); appendFileSync(log, d); });
    child.stderr.on("data", (d) => { err += d.toString(); appendFileSync(log, d); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, rc: -1, timedOut, out, err: `${err}\n${e.message}`, isError: true }); });
    child.on("close", (code) => { clearTimeout(timer); appendFileSync(log, `\n=== ${phase} (Codex) exited rc=${code} timedOut=${timedOut}\n`); resolve({ code, rc: code, timedOut, out, err, isError: code !== 0 }); });
    child.stdin.end(prompt);
  });
}

/**
 * Run the phase's model: Claude Code, and — ONLY when it reports her plan is out of usage — Codex on
 * her ChatGPT Plus seat, same worktree, same prompt less the private corrections (29 Sep 2026; phasePrompts). The phase reads its result from a
 * FILE the model writes, so which model wrote it does not change how the phase is judged. Any other
 * Claude failure is the phase's failure, unchanged; a hand-over is written to the job log.
 * UNPROVEN against the live CLI until she runs a repo change with Claude Code out of usage.
 */
/** The JSON object a worker printed last, when it could not write the result file itself. */
export function lastJsonObject(text) {
  const t = String(text ?? "");
  for (let end = t.lastIndexOf("}"); end > 0; end = t.lastIndexOf("}", end - 1)) {
    for (let start = t.lastIndexOf("{", end); start >= 0; start = t.lastIndexOf("{", start - 1)) {
      try { const v = JSON.parse(t.slice(start, end + 1)); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* keep looking */ }
    }
  }
  return null;
}

/**
 * ONE PHASE, ON THE ENGINE ITS ROLE NAMES (owner, 3 Nov 2026). The role is read from
 * src/shared/boss/aiRoles.mjs (`repo_change.<phase>`), never decided here:
 *   worker (build)        → `ai-run --role worker`: chains.json kind 2, Claude's plan seat first, then
 *                           Codex on her ChatGPT plan and the rest of that order. A run that ends on a
 *                           Codex limit comes back as `codexLimit` and the phase WAITS for the reset.
 *   brain (plan, land)    → Claude Code with the phase's named model and turn cap (`runClaude`).
 * `deps` is injected by the test (tests/aiRolesRunner.test.ts).
 */
export async function runPhaseModel(opts, deps = {}) {
  const key = `repo_change.${opts.phase}`;
  if (roleFor(key) !== "worker") return (deps.brain ?? runClaude)(opts);
  // ai-run APPENDS the whole transcript to --out; the last JSON object in it is the result.
  const lastMessage = opts.outFile ? `${opts.outFile}.last-message.txt` : undefined;
  const prompt = `${opts.prompt}${opts.phase === "build" ? CODEX_BUILD_NOTE : ""}
If the job folder is not writable to you, end with the result JSON object as your LAST message instead; the runner saves it.`;
  if (opts.log) appendFileSync(opts.log, `\n=== ${opts.phase} on ai-run --role worker ${new Date().toISOString()} cwd=${opts.cwd}\n`);
  const workerEnv = {
    ...process.env,
    AI_RUN_CODEX_REASONING: process.env.AI_RUN_CODEX_REASONING || "low",
    AI_RUN_AGY_GEMINI_MODEL: process.env.AI_RUN_AGY_GEMINI_MODEL || "gemini-4-carbon-medium",
    AI_RUN_AGY_WEEKLY_FLOOR: process.env.AI_RUN_AGY_WEEKLY_FLOOR || "30",
  };
  const r = await (deps.runAs ?? runAs)(key, { prompt, cwd: opts.cwd, network: true, out: lastMessage, addDirs: opts.addDirs ?? [], timeoutMin: opts.timeoutMin, env: workerEnv, onOut: opts.log ? (d) => appendFileSync(opts.log, d) : undefined });
  if (opts.outFile && !existsSync(opts.outFile) && !r.codexLimit) {
    const saved = lastJsonObject(lastMessage && existsSync(lastMessage) ? readFileSync(lastMessage, "utf8") : r.out);
    if (saved) writeFileSync(opts.outFile, JSON.stringify(saved, null, 2));
  }
  return { code: r.code, rc: r.code, timedOut: r.timedOut, out: r.out, err: r.err, isError: r.code !== 0, servedBy: "codex", codexLimit: r.codexLimit ?? null, unavailable: r.unavailable ?? null };
}

function runClaude(opts) {
  if (DRY) return spawnClaude(opts);
  return runWithCodexFallback({
    runClaude: () => spawnClaude(opts),
    runCodex: () => spawnCodex(opts),
    limited: claudeSpentUsage,
    usable: () => codexSeatUsable(homedir()),
    supports: codexLacks,
    addDirs: opts.addDirs ?? [],
    onLine: (line) => appendFileSync(opts.log, `${line}\n`),
    phase: opts.phase,
  });
}

/** One stream-json event → the readable lines it deserves. Exported for the validator's self-test. */
export function transcriptLines(line) {
  let ev; try { ev = JSON.parse(line); } catch { return line.trim() ? [line] : []; }
  const out = [];
  const stamp = new Date().toISOString().slice(11, 19);
  if (ev.type === "assistant" && Array.isArray(ev.message?.content)) {
    for (const c of ev.message.content) {
      if (c.type === "text" && c.text?.trim()) out.push(`[${stamp}] ${c.text.trim().replace(/\n+/g, " ").slice(0, 600)}`);
      if (c.type === "tool_use") out.push(`[${stamp}] → ${c.name} ${JSON.stringify(c.input ?? {}).slice(0, 220)}`);
    }
  } else if (ev.type === "user" && Array.isArray(ev.message?.content)) {
    for (const c of ev.message.content) {
      if (c.type === "tool_result") {
        const body = typeof c.content === "string" ? c.content : Array.isArray(c.content) ? c.content.map((x) => x.text ?? "").join(" ") : "";
        const tail = body.trim().split("\n").filter(Boolean).slice(-2).join(" | ");
        out.push(`[${stamp}] ← ${c.is_error ? "ERROR " : ""}${tail.slice(0, 300)}`);
      }
    }
  } else if (ev.type === "result") {
    out.push(`[${stamp}] === result: ${ev.subtype ?? ""} turns=${ev.num_turns ?? "?"} cost=$${Number(ev.total_cost_usd ?? 0).toFixed(2)} ${ev.is_error ? "ERROR" : ""} ${String(ev.result ?? "").replace(/\n+/g, " ").slice(0, 300)}`);
  }
  return out;
}

/**
 * ─── A RECOVERABLE STOP RESUMES ITSELF ──────────────────────────────────────
 *
 * What a phase leaves behind decides whether its death is a stop for her or a continuation for
 * the lane. A commit on the branch, a pushed branch, an open PR, a plan draft: state. Max-turns
 * exhaustion, a timeout with state behind it, a missing result file — all resume the SAME phase
 * on the next tick with a continuation note, up to three times; only then, or with no state at
 * all, is she emailed a stop, and it says what she can do. Detected from the worktree and gh,
 * never from the exit code.
 */
export const MAX_CONTINUATIONS = 3;
export const MAX_BUILD_ATTEMPTS = Number(process.env.REPO_CHANGE_MAX_BUILD_ATTEMPTS) || 2;
// Deferred ticks leave build logs too, and the Side Business Review stop counted 71 of them as builds.
// Only a model dispatch is an attempt.
// Her own retry (`retriedAt`) starts the count again; older logs stay as history. A time not read counts the log.
export function priorBuildAttempts(dir, currentLog, retriedAt) {
  return readdirSync(dir).filter((name) => {
    const path = join(dir, name);
    if (!name.startsWith("build-") || !name.endsWith(".log") || path === currentLog) return false;
    if (!/^=== build on ai-run --role worker /m.test(readFileSync(path, "utf8"))) return false;
    const stamp = /^build-(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.log$/.exec(name);
    const started = stamp ? Date.parse(`${stamp[1]}:${stamp[2]}:${stamp[3]}.${stamp[4]}Z`) : NaN;
    return !Number.isFinite(retriedAt) || !Number.isFinite(started) || started > retriedAt;
  }).length;
}

function stateBehind({ phase, dir, repo, repoPath, buildPath, branch }) {
  const facts = [];
  if (phase === "build" && buildPath && existsSync(buildPath)) {
    const ahead = spawnSync("git", ["log", "--oneline", "origin/main..HEAD"], { cwd: buildPath, encoding: "utf8" }).stdout.trim();
    if (ahead) facts.push(`commits on ${branch}: ${ahead.split("\n").length} (${ahead.split("\n")[0].slice(0, 80)})`);
    const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: buildPath, encoding: "utf8" }).stdout.trim();
    if (dirty) facts.push(`uncommitted changes in the worktree: ${dirty.split("\n").length} file(s)`);
    const pushed = branch ? spawnSync("git", ["ls-remote", "--heads", "origin", branch], { cwd: buildPath, encoding: "utf8" }).stdout.trim() : "";
    if (pushed) facts.push(`branch ${branch} is pushed`);
    const pr = prForBranch(repo, branch);
    if (pr) facts.push(`PR #${pr.number} is ${pr.state} (${pr.url})`);
    return { facts, pr };
  }
  if (phase === "land") {
    const landed = readJson(join(dir, "landed-post-land-failed.json"));
    if (landed?.merge_sha) facts.push(`already merged as ${landed.merge_sha}; only the post-land step is outstanding`);
    return { facts, pr: null };
  }
  if (phase === "plan") {
    if (existsSync(join(dir, "plan-draft.md"))) facts.push("a plan draft exists (plan-draft.md)");
    return { facts, pr: null };
  }
  return { facts, pr: null };
}

function prForBranch(repo, branch) {
  if (!repo || !branch) return null;
  const r = spawnSync("gh", ["pr", "view", branch, "--repo", `seq23/${repo}`, "--json", "url,number,state,headRefName"], { encoding: "utf8" });
  if (r.status !== 0) return null;
  try { const j = JSON.parse(r.stdout); return j?.url ? { url: j.url, number: Number(j.number), state: j.state } : null; } catch { return null; }
}

function continuationCount(dir, phase) {
  const f = join(dir, `continuations-${phase}.json`);
  const j = readJson(f) ?? { count: 0, notes: [] };
  return { file: f, ...j };
}

function readJson(path) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

function repoPathFor(repo) {
  if (!repo) return null;
  const p = join(GITHUB_DIR, repo);
  return existsSync(join(p, ".git")) ? p : null;
}

/** `gh pr checks`, read as a verdict. */
function checksFor(repo, prNumber) {
  const run = spawnSync("gh", ["pr", "checks", String(prNumber), "--repo", `seq23/${repo}`, "--json", "name,state,bucket"], { encoding: "utf8" });
  if (run.status !== 0) {
    const err = (run.stderr ?? "").trim();
    if (/no checks reported/i.test(err)) return { state: "none", detail: "gh: no checks reported on this pull request" };
    return { state: "unknown", detail: `gh pr checks exited ${run.status}: ${err.slice(0, 300)}` };
  }
  let rows = [];
  try { rows = JSON.parse(run.stdout || "[]"); } catch { return { state: "unknown", detail: "gh printed something that is not JSON" }; }
  if (rows.length === 0) return { state: "none", detail: "gh: zero checks on this pull request" };
  const detail = rows.map((r) => `${r.name}: ${r.bucket ?? r.state}`).join(", ");
  if (rows.some((r) => r.bucket === "fail" || r.bucket === "cancel")) return { state: "red", detail };
  if (rows.some((r) => r.bucket === "pending")) return { state: "pending", detail };
  if (rows.every((r) => r.bucket === "pass" || r.bucket === "skipping")) return { state: "green", detail };
  return { state: "pending", detail };
}

/*
 * "NO CHECKS REPORTED" IS A WAIT, NEVER AN ANSWER (16 Nov 2026, rc_m7fktx5ggr9vtcq5 / PR #417).
 * GitHub registers a PR's check runs a few seconds after the PR exists (#417: opened 13:34:58Z,
 * checks started 13:35:03Z). The lane read the checks inside that window, got "no checks reported"
 * and failed a repair whose eight checks then all passed. Inside NO_CHECKS_GRACE_MS of the PR, "none"
 * is pending; past it, "none" is green only where no workflow runs on a pull request at all and the
 * repo's own validators passed — a repo with a PR gate that queued nothing is a named stop.
 */
export const NO_CHECKS_GRACE_MS = 10 * 60_000;

/** The `on:` block of a workflow file (top-level key to the next top-level key), or "" when none. */
function onBlock(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const start = lines.findIndex((l) => /^["']?on["']?\s*:/.test(l));
  if (start < 0) return "";
  const out = [lines[start].replace(/^["']?on["']?\s*:/, "")];
  for (const l of lines.slice(start + 1)) {
    if (/^\S/.test(l) && !/^#/.test(l)) break;
    out.push(l);
  }
  return out.map((l) => l.replace(/#.*$/, "")).join("\n");
}

/** True when any workflow's `on:` names pull_request(_target); false when none do; null with nothing to read. */
export function prTriggeredWorkflows(files) {
  const list = (files ?? []).filter((f) => f && typeof f.text === "string");
  if (list.length === 0) return null;
  return list.some((f) => /(^|[\s\[,{-])pull_request(_target)?\b/.test(onBlock(f.text)));
}

/** Read the change's own worktree first (a PR that adds the first workflow counts), then the repo's checkout. */
function prChecksExpected(row) {
  for (const dir of [join(WORK_ROOT, `wt-${row.id}`), repoPathFor(row.repo)]) {
    if (!dir) continue;
    const wf = join(dir, ".github", "workflows");
    if (!existsSync(wf)) { if (existsSync(join(dir, ".git"))) return false; continue; }
    try {
      const files = readdirSync(wf).filter((f) => /\.ya?ml$/i.test(f)).map((f) => ({ name: f, text: readFileSync(join(wf, f), "utf8") }));
      return prTriggeredWorkflows(files) ?? false;
    } catch { continue; }
  }
  return null;
}

/** When the PR was opened, from GitHub; null when gh cannot say. */
function prCreatedAt(repo, prNumber) {
  const run = spawnSync("gh", ["pr", "view", String(prNumber), "--repo", `seq23/${repo}`, "--json", "createdAt", "--jq", ".createdAt"], { encoding: "utf8" });
  const t = run.status === 0 ? Date.parse((run.stdout ?? "").trim()) : NaN;
  return Number.isFinite(t) ? t : null;
}

/** The whole rule for a "none" verdict: pending inside the grace, green only with no PR gate, else none. */
export function noChecksVerdict({ prWorkflows, since, now = Date.now(), graceMs = NO_CHECKS_GRACE_MS, proof = null }) {
  const age = Math.max(0, now - (Number.isFinite(since) ? since : now));
  const mins = Math.round(age / 60_000);
  if (age < graceMs) {
    return { state: "pending", detail: `no checks registered yet ${Math.round(age / 1000)}s after the pull request opened; GitHub takes a moment to queue them, so this is a wait (grace ${Math.round(graceMs / 60_000)} min)` };
  }
  if (prWorkflows === false && proof?.validators_passed === true) {
    return { state: "green", detail: `no workflow in this repo runs on a pull request; the repo's own validators passed on the Mac before the PR (recorded in the proof): ${(proof.validators ?? []).join(", ")}` };
  }
  const why = prWorkflows === true
    ? "this repo has a workflow that runs on pull requests, yet GitHub queued nothing — most likely a workflow file GitHub cannot parse (zero jobs) or a paths filter that skipped it"
    : prWorkflows === false
      ? "this repo has no workflow that runs on pull requests, and no passing local validators were recorded"
      : "this repo's workflows could not be read";
  return { state: "none", detail: `gh: no checks reported ${mins} min after the pull request opened; ${why}` };
}

/** The failing checks' own output (the tail of `gh run view --log-failed`), as the rework's brief. Best effort. */
function failedCheckOutput(repo, prNumber) {
  const run = spawnSync("gh", ["pr", "checks", String(prNumber), "--repo", `seq23/${repo}`, "--json", "name,bucket,link"], { encoding: "utf8" });
  let rows = [];
  try { rows = JSON.parse(run.stdout || "[]"); } catch { rows = []; }
  const ids = [...new Set(rows.filter((r) => r.bucket === "fail").map((r) => /\/actions\/runs\/(\d+)/.exec(String(r.link ?? ""))?.[1]).filter(Boolean))].slice(0, 2);
  const parts = ids.map((id) => {
    const v = spawnSync("gh", ["run", "view", id, "--repo", `seq23/${repo}`, "--log-failed"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    const tail = String(v.stdout ?? "").trim().split("\n").slice(-60).map((l) => l.replace(/^[^\t]*\t[^\t]*\t/, "")).join("\n");
    return tail ? `run ${id}:\n${tail}` : "";
  }).filter(Boolean);
  return parts.join("\n\n").slice(-3000);
}

// ─── The service rules, for this lane (docs/SERVICE_RULES.md) ──────────────────

async function serviceApi(path, body) {
  const res = await fetch(`${ORIGIN}/api/boss/service${path}`, {
    method: body ? "POST" : "GET",
    headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => null);
  return { ok: Boolean(res?.ok), status: res?.status ?? 0 };
}

/**
 * A build's own copy of the repo, on its branch. A retry finds the branch an earlier try left on this Mac after its
 * copy was swept, and `-b` refuses a name that exists: 18 repairs died on that on 27 Dec 2026. A branch already here
 * is checked out as it is, never reset with `-B` (that drops commits never pushed), then only fast-forwarded: to
 * GitHub's copy when the branch was pushed, else to main. A copy whose folder is gone but which git still lists holds
 * its branch too, so that one record is cleared first.
 */
export function addBuildWorktree(repoPath, wt, branch, run = spawnSync) {
  const git = (...args) => run("git", args, { cwd: repoPath, encoding: "utf8" });
  if (!existsSync(wt)) git("worktree", "remove", "--force", wt); // this path only, never `prune`; a no-op when unlisted
  const pushed = Boolean(git("ls-remote", "--heads", "origin", branch).stdout.trim());
  const from = pushed ? `origin/${branch}` : "origin/main";
  if (git("rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).status !== 0) return git("worktree", "add", wt, "-b", branch, from);
  // 0 is yes and 1 is no; anything else is git failing to compare, which is its own stop, never "diverged".
  const isIn = (a, b) => git("merge-base", "--is-ancestor", a, b);
  const back = isIn(branch, from);
  if (![0, 1].includes(back.status)) return back;
  const behind = back.status === 0;
  const ahead = pushed && !behind ? isIn(from, branch) : null;
  if (ahead && ![0, 1].includes(ahead.status)) return ahead;
  if (ahead?.status === 1) {
    return { status: 1, diverged: branch, stderr: `${branch} on this Mac and on GitHub have each moved on; both are kept, join them by hand` };
  }
  const add = git("worktree", "add", wt, branch);
  if (add.status !== 0 || !behind) return add;
  const forward = run("git", ["merge", "--ff-only", from], { cwd: wt, encoding: "utf8" });
  if (forward.status !== 0) git("worktree", "remove", "--force", wt); // made a moment ago; the next try starts over
  return forward;
}

/** Why the copy was not made. Git can fail on a full disk with only "unable to write file", so the disk is read here. */
export function worktreeFailure(wt, add, statfs = statfsSync) {
  const said = String(add.stderr || add.error?.message || "").trim();
  let free = null;
  try { const s = statfs(dirname(wt)); free = s.bavail * s.bsize; } catch { /* unread: git's words stand alone */ }
  // The disk leads only when git's own words point at it; on any other failure low space is a footnote.
  const noRoom = /no space left|ENOSPC/i.test(said);
  const low = free !== null && free < 1e9;
  const mb = free === null ? "" : `${Math.round(free / 1e6)} MB free`;
  const failed = `git worktree add ${wt} failed: ${said.slice(0, 300)}`;
  if (noRoom && free !== null && !low) return `GIT FOUND NO ROOM ON THE MAC'S DISK (${mb} when read just after). ${failed}`;
  if (noRoom || (low && /unable to write/i.test(said))) return `THE MAC'S DISK IS FULL OR NEARLY FULL${mb && ` (${mb})`}. ${failed}`;
  return low ? `${failed} (The Mac's disk also has only ${mb}.)` : failed;
}

/** R24/R25 — a repo with no checkout on this Mac is cloned from GitHub, never a stop for her. */
export function cloneRepo(githubRepo, name, log, run = spawnSync) {
  if (!githubRepo || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(githubRepo)) return null;
  const target = join(GITHUB_DIR, name);
  const r = run("gh", ["repo", "clone", githubRepo, target], { encoding: "utf8", timeout: 300_000 });
  if (log) appendFileSync(log, `=== gh repo clone ${githubRepo} rc=${r.status}\n${(r.stderr ?? "").slice(0, 2000)}\n`);
  return r.status === 0 && existsSync(join(target, ".git")) ? target : null;
}

/**
 * R25/R26/R28 — THE REPO'S RUNBOOK, OR ONE GENERATED FROM ITS OWN FILES. Until 6 Oct 2026 a repo with
 * no RUNBOOK.md was a NO_RUNBOOK stop only she could clear; now the lane reads package.json and the
 * wrangler config (the deploy route is read, never guessed), writes RUNBOOK.generated.md into the
 * change's work dir, and the build commits it. Returns what the lane needs from it.
 */
export function runbookFor(repo, githubRepo, repoPath, workDir) {
  const own = join(repoPath, "RUNBOOK.md");
  let text;
  let generated = false;
  let path = own;
  if (existsSync(own)) {
    text = readFileSync(own, "utf8");
  } else {
    const pkg = readJson(join(repoPath, "package.json"));
    const toml = existsSync(join(repoPath, "wrangler.toml")) ? readWranglerToml(readFileSync(join(repoPath, "wrangler.toml"), "utf8")) : null;
    const jsonc = ["wrangler.jsonc", "wrangler.json"].map((f) => join(repoPath, f)).find((f) => existsSync(f));
    const wrangler = toml ?? (jsonc ? readWranglerJson(readFileSync(jsonc, "utf8")) : null);
    const sources = ["src/index.ts", "src/index.js", "src/worker.ts", "worker.js", "functions/_middleware.ts"].map((f) => join(repoPath, f)).filter((f) => existsSync(f)).map((f) => readFileSync(f, "utf8"));
    text = generateRunbook({ repo, githubRepo, pkg, wrangler, sourceNames: sources }).text;
    path = join(workDir, "RUNBOOK.generated.md");
    writeFileSync(path, text);
    generated = true;
  }
  const secrets = [...new Set([...runbookSecretNames(text)])];
  return { text, path, generated, mayRun: mayRunFromRunbook(text), secrets };
}

/**
 * R26 — THE MODEL ASKS, THE RUNNER RUNS. `needs_runs: [{ script, env, args }]` in a phase's result is
 * run here as `npm run <script> -- <args>`, only for a script the runbook names under
 * `## Danielle may run`, with exactly the vault names the lookup allowed (`envForRepoRun`) — the
 * model never sees a value. Each run is recorded: script, env, exit, one line.
 */
export function runRequested(needs, { mayRun, allowed, cwd, log, run = spawnSync }) {
  const out = [];
  for (const n of (Array.isArray(needs) ? needs : []).slice(0, 10)) {
    const script = String(n?.script ?? "");
    const env = n?.env === "production" ? "production" : "preview";
    if (!mayRun.includes(script)) { out.push({ script, env, exit: null, line: "refused: not under ## Danielle may run in the runbook" }); continue; }
    const args = Array.isArray(n?.args) ? n.args.map(String).slice(0, 20) : [];
    const r = run("npm", ["run", script, "--", ...args], { cwd, encoding: "utf8", timeout: script === "alarm:watch" ? (180 + 1) * 60_000 : 600_000, env: { ...envForRepoRun(process.env, allowed), BOSS_RUN_ENV: env } });
    const line = `${(r.stdout ?? "").trim().split("\n").pop() ?? ""}`.slice(0, 300) || `${(r.stderr ?? "").trim().split("\n").pop() ?? ""}`.slice(0, 300);
    if (log) appendFileSync(log, `=== may-run ${script} (${env}) rc=${r.status}\n${(r.stdout ?? "").slice(-4000)}${(r.stderr ?? "").slice(-2000)}\n`);
    out.push({ script, env, exit: r.status, line });
  }
  return out;
}

/** R27 — the record Cloudflare asked for, recorded and emailed ONCE in three parts; her Mac re-checks it. */
async function askForDns(row, repo, records, log) {
  const r = await serviceApi("/dns-waits", { change_id: row.id, repo, records });
  if (!r.ok) { say(`dns waits not recorded (${r.status})`); return; }
  for (const rec of records.slice(0, 5)) {
    await email(`One DNS record to add for ${rec.host} ${changeToken(row.id)}`, [
      "Sequoia,", "",
      `This is Danielle. ${repo} is built; one thing at your DNS provider makes ${rec.host} reach it.`, "",
      waitDetail("DNS_RECORD", { record: { host: rec.host, type: rec.type, name: rec.name, target: rec.target, txtName: rec.txt_name ?? null, txtValue: rec.txt_value ?? null, liveAt: rec.live_at ?? null } }),
      "", `Run log on your Mac: ${log}`, "", "— Danielle, Technical Program Manager",
    ].join("\n"), [], null, { layout: "note", ref: String(row.id).toLowerCase(), why: `${repo} is built, and one DNS record at your DNS provider makes ${rec.host} reach it`, act: "Add the one record below; your Mac checks it by itself" });
  }
}

/** Screenshot paths from a proof, made absolute against the change's worktree or work dir. */
export function screenshotPaths(proof, row) {
  const list = Array.isArray(proof?.screenshots) ? proof.screenshots : [];
  return list.map(String).filter((p) => /\.(png|jpe?g|webp|gif|pdf)$/i.test(p)).slice(0, 12)
    .map((p) => (p.startsWith("/") ? p : join(WORK_ROOT, `wt-${row.id}`, p)));
}

// ─── The arc ─────────────────────────────────────────────────────────────────

/** A stop's reason in her words, for the subject line (owner, 22 Oct 2026: no codes she has to decode). */
const STOP_WORDS = {
  CHECKS_RED: "the checks failed", NO_CHECKS: "no checks ran", DRIVE_EMPTY: "the Drive folder was empty",
  PHASE_STUCK: "the work got stuck", POST_LAND_STEP_FAILED: "the step after going live failed",
  PR_CLOSED_UNMERGED: "its pull request was closed without merging", JUDGE_NO_ANSWER: "its review never came back",
};
export function stopWords(tag) {
  return STOP_WORDS[tag] ?? String(tag ?? "a problem").toLowerCase().replace(/_/g, " ");
}

/** The words her stop email carries. `words` replaces the usual lines when trying again would not pick up. */
export function stopNote(row, tag, why, log, words = {}) {
  const reason = words.reason ?? stopWords(tag);
  const did = words.did
    ? `${words.did}${row.pr_url ? ` The pull request is ${row.pr_url}.` : ""}`
    : `I kept everything done so far${row.pr_url ? `, including the open pull request (${row.pr_url})` : ""}, so trying again picks up where it stopped.`;
  return {
    reason,
    happened: `I stopped work on ${row.repo ?? "the package you sent"} because ${reason}: ${String(why ?? "").slice(0, 300)}`,
    did: `${did}${log ? " The full run log is on your Mac." : ""}`,
  };
}

/** Why the copy was not made, and what to tell her. Two diverged copies stop every retry, so it says that. */
export function worktreeStop(wt, add, statfs) {
  if (!add.diverged) return { why: worktreeFailure(wt, add, statfs) };
  return {
    why: String(add.stderr),
    words: {
      reason: "the work on your Mac and on GitHub no longer match",
      did: `I kept both copies of ${add.diverged}: the one on your Mac and the one on GitHub. Trying again will not join the two. They have to be joined by hand, and a Claude session on your Mac can do that.`,
    },
  };
}

async function fail(row, tag, why, log, words) {
  setAside += 1;
  /*
   * A REPAIR NEVER EMAILS HER A DECIDE (owner, 25 Oct 2026; 26 Oct: "Try again or drop the boss-os
   * change" reached her twice for Camille's report, naming no change). The stop is recorded on the
   * change and its task; the morning's one "Done for you" line carries it, and the failed task's
   * family is reopened as ONE fix job, never one per failure.
   */
  if (isRepair(row)) {
    const recorded = await api(`/${row.id}/failed`, { failure: `NAMED STOP [${tag}] ${why}`, notified_message_id: null, run_log: log });
    if (!recorded.ok) say(`NAMED STOP [FAILURE_NOT_RECORDED] ${recorded.status} ${recorded.error ?? ""}`);
    say(`NAMED STOP [${tag}] ${why} (a repair: recorded, not emailed)`);
    return;
  }
  // HER OWN REQUEST (27 Dec 2026): no email from here. The Worker holds the stop for Simone first; these are the
  // words the email carries if she cannot clear it (`stoppedMail`, laid out by task-notices.mjs).
  const stop = stopNote(row, tag, why, log, words);
  const reported = await api(`/${row.id}/failed`, { failure: `NAMED STOP [${tag}] ${why}`, run_log: log, stop });
  if (!reported.ok) say(`NAMED STOP [FAILURE_NOT_RECORDED] ${reported.status} ${reported.error ?? ""}`);
  say(`NAMED STOP [${tag}] ${why}`);
}

/*
 * WHAT THIS RUN OWED AND DID (25 Dec 2026). Owed is every change phase it found claimable; done is a phase that
 * ran to its end without being handed back or failed. repo-change.sh turns the last line into OWED and OUTPUT.
 */
export function phaseCount() {
  const owed = new Set();
  const done = new Set();
  const again = new Map(); // `id:phase` of each check that could not look yet, and when it runs again (NaN: not told)
  return {
    owe: (key) => owed.add(key),
    // It is running now: what an earlier pass said of it no longer counts.
    start: (key) => { again.delete(key); done.delete(key); },
    // A change landed from the CI watch, or in the same run as its build, was never listed: it is owed from here.
    putOff: (key, at) => { owed.add(key); again.set(key, at); },
    finish: (key) => { if (!again.has(key)) done.add(key); },
    lines: () => {
      const out = [`REPO_CHANGE_COUNT ${owed.size} ${done.size}`];
      // Only when every phase left is itself such a check, by name and never by number: work that really stopped must
      // never read as waiting.
      const times = [...owed].filter((key) => !done.has(key)).map((key) => again.get(key));
      if (times.length && times.every((at) => Number.isFinite(at))) {
        out.push(`WAITING until ${new Date(Math.min(...times)).toISOString()} for the next check after going live`);
      }
      return out;
    },
  };
}
const count = phaseCount();
let setAside = 0; // release() and fail() calls: a phase that made one did not get its work done
const countLine = () => { for (const line of count.lines()) console.log(line); };

async function release(row, reason, log) {
  setAside += 1;
  const r = await api(`/${row.id}/release`, { device_id: DEVICE, reason, run_log: log });
  if (!r.ok) say(`NAMED STOP [RELEASE_FAILED] ${r.status} ${r.error ?? ""}`);
}

let DEVICE = "";

/**
 * A REPAIR WHOSE REASON IS GONE IS NEVER BUILT (23 Nov 2026): an open-loop repair whose loop has
 * closed (or is no longer late enough) is superseded before any model is spawned. The loop is read
 * once from Boss OS, with Boss OS's own Central day; the verdict is `openLoopRepairStale` (lane.mjs).
 * An unreadable loop list never supersedes: the run goes on as before.
 */
async function supersededAsStale(row, log) {
  const loopId = loopIdOfTask(row.task?.input);
  if (row.origin !== "repair" || row.repair_kind !== "open_loop_overdue" || !loopId || row.pr_url) return false;
  const res = await fetch(`${ORIGIN}/api/boss/open-loops`, { headers: { cookie } }).catch(() => null);
  const json = res?.ok ? await res.json().catch(() => null) : null;
  const loops = json?.data?.loops;
  const today = json?.data?.today;
  if (!Array.isArray(loops) || !today) { appendFileSync(log, `=== open loop ${loopId} not read (${res?.status ?? "no answer"}); the run goes on\n`); return false; }
  const stale = openLoopRepairStale(row, row.task?.input, loops.find((l) => l?.id === loopId) ?? null, today);
  if (!stale) return false;
  const reason = `nothing left to repair: ${stale.why}`;
  appendFileSync(log, `=== ${reason}\n`);
  const r = await api(`/${row.id}/supersede`, { reason });
  if (!r.ok) { say(`NAMED STOP [STALE_REPAIR_NOT_SUPERSEDED] ${r.status} ${r.error ?? ""}`); await release(row, `runner found the repair stale but could not supersede it: ${reason}`, log); return true; }
  say(`superseded ${row.id}: ${reason}`);
  return true;
}

/**
 * A REPAIR THAT FOUND ITS OUTCOME ALREADY TRUE closes as done, and only when the recorded live check passes as code
 * runs it again (lib/proven-outcome.mjs) and Boss OS finds every fault folded into it proven too. False = not
 * proven, and the block is a failure as before.
 */
async function settledAsProven(row, out, phase, log) {
  if (out.blocked?.tag !== PROVEN_TAG || (phase !== "plan" && phase !== "build")) return false;
  if (!isRepair(row) || row.pr_url || Number(row.rework_count ?? 0) > 0) return false;
  const check = provenOutcome(row.task?.input, { githubDir: GITHUB_DIR, reader: OUTCOME_READ });
  appendFileSync(log, `=== ${PROVEN_TAG}: ${check.proven ? check.reason : `not proven, ${check.why}`}\n`);
  if (!check.proven) return false;
  const r = await api(`/${row.id}/settle-proven`, { device_id: DEVICE, reason: check.reason });
  // Refused (a folded fault unproven, or a Worker without this door) is not settled: a failure, as before.
  if (r.status === 409 || r.status === 404) { appendFileSync(log, `=== ${PROVEN_TAG}: not settled, ${r.error}\n`); return false; }
  if (!r.ok) { say(`NAMED STOP [PROVEN_REPAIR_NOT_SETTLED] ${r.status} ${r.error ?? ""}`); await release(row, `the live check passed but the repair could not be settled: ${check.reason}`, log); return "held"; }
  say(`settled ${row.id}: ${check.reason}`);
  return "settled";
}

async function runPhase(claim) {
  const row = claim; // the claim response is the row plus phase/model/max_turns/task
  const phase = claim.phase;
  const dir = join(WORK_ROOT, row.id);
  mkdirSync(dir, { recursive: true });
  const log = join(dir, `${phase}-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
  say(`── ${row.id} ${phase} (${row.repo ?? "package"}) → ${log}`);

  // An open-loop repair whose loop already closed is superseded before anything is spent.
  if (await supersededAsStale(row, log)) return;

  // Belt and braces: the Worker checked, and so does the runner.
  if (phase === "build" && !canEnterBuild(row).ok) { await release(row, `runner refused build: ${canEnterBuild(row).why}`, log); return; }
  if (phase === "land" && !canLand(row).ok) { await release(row, `runner refused land: ${canLand(row).why}`, log); return; }
  if (phase === "preview") {
    if (!canPreview(row).ok) { await release(row, `runner refused preview: ${canPreview(row).why}`, log); return; }
    await sendPreview(row, log);
    return;
  }

  // The package, pulled fresh at PLAN time; reused after.
  const packageDir = join(dir, "package");
  if (row.drive_folder && phase === "plan") {
    if (!process.env.GSC_SERVICE_ACCOUNT_JSON) { await fail(row, "NO_DRIVE_CREDENTIAL", "GSC_SERVICE_ACCOUNT_JSON is not in the vault, so the Drive package cannot be read.", log); return; }
    const pull = spawnSync(process.execPath, [join(HERE, "drive-pull.mjs"), row.drive_folder, packageDir], { encoding: "utf8", env: process.env });
    appendFileSync(log, `=== drive pull rc=${pull.status}\n${pull.stdout ?? ""}${pull.stderr ?? ""}\n`);
    if (pull.status === 3) {
      // R21: an empty folder is watched, not a dead end — the Mac's pass sends this change back to PLAN when files land.
      await serviceApi("/drive-watches", { change_id: row.id, text: row.drive_url ?? `https://drive.google.com/drive/folders/${row.drive_folder}` });
      await fail(row, "DRIVE_EMPTY", `the Drive folder is still empty, or not yet shared with the account your Mac reads (${row.drive_url ?? row.drive_folder})`, log);
      return;
    }
    if (pull.status !== 0) { await fail(row, "PACKAGE_UNREADABLE", `drive-pull.mjs exited ${pull.status}: ${(pull.stderr ?? "").trim().split("\n").pop() ?? ""}`, log); return; }
  }

  // The repo and its RUNBOOK. At PLAN time the package may name the repo; the phase output says which.
  let repo = row.repo;
  let repoPath = repoPathFor(repo) ?? (repo ? cloneRepo(row.github_repo ?? `${GRID_OWNER}/${repo}`, repo, log) : null);
  if (repo && !repoPath) { await fail(row, "REPO_UNREACHABLE", `${GITHUB_DIR}/${repo} is not on this Mac and \`gh repo clone ${row.github_repo ?? `${GRID_OWNER}/${repo}`}\` failed — the address may be wrong or the repo private to another account.`, log); return; }
  const runbook = repoPath ? runbookFor(repo, row.github_repo ?? `${GRID_OWNER}/${repo}`, repoPath, dir) : null;
  if (runbook) say(`secret names declared for ${repo}: ${runbook.secrets.join(", ") || "none"}`);
  /*
   * ─── THE LANE BUILDS IN ITS OWN WORKTREE, SO A DIRTY MAIN CHECKOUT IS NEVER HER PROBLEM ──
   *
   * 21 Sep 2026, rc_m32h946mv0eybxhj: stopped REPO_HAS_UNCOMMITTED_CHANGES because how-we-know's
   * main checkout carries loop/state/*.json that the repo's own Mac lanes rewrite continuously —
   * that checkout will never be reliably clean, and "somebody is working in there" was the wrong
   * reading. Porter's lane in west-peek-os never had this stop: it builds in
   * `git worktree add <path> -b <branch> origin/main`, with node_modules symlinked. So does this
   * one now. PLAN only reads. LAND runs from the main checkout (`~/bin/land` needs it) and the
   * post-land step after it; if main cannot fast-forward, `land` says so as its own named stop.
   */
  let buildPath = repoPath;
  let branch = row.branch ?? null;
  if (phase === "build" && repoPath) {
    // A rework builds on a fresh branch off origin/main: the first one is merged, and a worktree
    // re-made on it would start from a tip that main already contains.
    const fix = Number(row.rework_count ?? 0) > 0 ? `-fix${row.rework_count}` : "";
    branch = branch ?? `work/rc-${row.id.replace(/^rc_/, "").slice(-8)}${fix}`;
    const wt = join(WORK_ROOT, `wt-${row.id}`);
    const fetch = spawnSync("git", ["fetch", "origin", "--prune", "-q"], { cwd: repoPath, encoding: "utf8" });
    if (fetch.status !== 0) { await fail(row, "REPO_UNREACHABLE", `git fetch in ${repo} failed: ${(fetch.stderr ?? "").trim().slice(0, 300)}`, log); return; }
    if (!existsSync(wt)) {
      const add = addBuildWorktree(repoPath, wt, branch);
      if (add.status !== 0) { const s = worktreeStop(wt, add); await fail(row, "WORKTREE_NOT_MADE", s.why, log, s.words); return; }
      appendFileSync(log, `=== worktree ${wt} on ${branch}\n`);
    }
    const nm = join(repoPath, "node_modules");
    if (existsSync(nm) && !existsSync(join(wt, "node_modules"))) { try { symlinkSync(nm, join(wt, "node_modules"), "dir"); } catch { /* the model can npm ci */ } }
    buildPath = wt;
  }

  /*
   * A RESULT THAT WAS NEVER REPORTED IS REUSED, NOT REDONE. A build that opened a PR and then could
   * not reach Boss OS must not run again and open a second PR; a plan that was written and could
   * not be emailed must not cost another Opus run. The result file stays until its report lands
   * (`.reported` marker); a fresh run starts only when there is nothing unreported on disk.
   */
  const outFile = join(dir, `${phase}.json`);
  const reportedMark = outFile + ".reported";
  const markReported = () => writeFileSync(reportedMark, new Date().toISOString());
  if (phase === "land" && existsSync(join(dir, "landed-post-land-failed.json")) && existsSync(outFile) && !existsSync(reportedMark)) markReported();
  const unreported = existsSync(outFile) && !existsSync(reportedMark);
  if (existsSync(outFile) && !unreported) { writeFileSync(outFile + ".previous", readFileSync(outFile)); spawnSync("rm", ["-f", outFile, reportedMark]); }
  /*
   * A FAILED PHASE'S OUTPUT IS CONSUMED. 21 Sep 2026, rc_m32h8ze2a4hk37pc retried after
   * POST_LAND_STEP_FAILED: the previous land.json (post_land not_invoked) was still on disk with
   * no .reported marker, so "never reported is reused" reused it, claude never ran, and the row
   * failed again on the same stale file. A named stop IS the report of that output.
   */
  const failOut = async (tag, why) => { await fail(row, tag, why, log); markReported(); };
  const landedFile = join(dir, "landed-post-land-failed.json");
  const landedEarlier = phase === "land" && existsSync(landedFile) ? readJson(landedFile)?.merge_sha : null;
  const start = phase === "land" && !landedEarlier && !unreported && !DRY ? landStart(row, repo, repoPath) : null;
  if (start) {
    appendFileSync(log, `=== land start: ${start.state} ${start.sha ?? start.head ?? start.why}\n`);
    say(`land start ${row.id}: ${start.state} ${start.sha ?? start.head ?? ""}`);
  }
  if (start?.state === "reads") {
    // Recorded against the head it was read at.
    const reviews = join(WORK_ROOT, "reviews", row.id);
    mkdirSync(reviews, { recursive: true });
    writeFileSync(join(reviews, `reads-${start.head.slice(0, 12)}.json`), JSON.stringify({ pr: row.pr_url, head: start.head, reads: start.reads, at: new Date().toISOString() }, null, 2));
  }
  // `fail`, never `failOut`: nothing was written yet, and a mark with no land.json would hide the next landing's report.
  if (start?.state === "refused") { await fail(row, "READS_REVIEW_OWED", start.why, log); return; }
  if (start?.state === "closed") { await fail(row, "PR_CLOSED_UNMERGED", start.why, log); return; }
  const unansweredFile = join(dir, "land-unanswered.json");
  if (start?.state === "unread") {
    const times = (readJson(unansweredFile)?.times ?? 0) + 1;
    if (times >= MAX_UNANSWERED) { spawnSync("rm", ["-f", unansweredFile]); await fail(row, "JUDGE_NO_ANSWER", `asked ${times} times, and ${start.why}`, log); return; }
    writeFileSync(unansweredFile, JSON.stringify({ times }));
    say(start.why); await release(row, start.why, log); return;
  }
  if (start) spawnSync("rm", ["-f", unansweredFile]);
  const mergedSha = start?.state === "merged" ? start.sha : null;
  // `land` itself refuses any other head (seq-bin land, HEAD_MOVED_SINCE_REVIEW). Set here, never left to the prompt;
  // every engine's environment starts from this one, and the next phase starts without it.
  if (start?.state === "reads") process.env.LAND_JUDGED_HEAD = start.head; else delete process.env.LAND_JUDGED_HEAD;
  /*
   * R5/R6/R28 — THE VAULT FIRST. Look up the runbook's secret names by exact name, then by vendor
   * prefix. Found keys are injected into the repo's own runs, never into the model. The result
   * identifies which missing keys are dependencies of this change.
   */
  const lookup = vaultLookup(runbook?.secrets ?? []);
  const recordWaits = async (names) => { if (names.length) await serviceApi("/secret-waits", { change_id: row.id, names }); };
  const missingLines = lookup.missing.map((n) => missingSecretLine(n, vendorPageFor(n), lookup.searched.join(", ")));
  const vars = {
    PRACTICES: servicePracticesBlock(Array.isArray(claim.constraints) ? claim.constraints : []),
    RUNBOOK_NOTE: runbook?.generated ? `GENERATED — the repo had no RUNBOOK.md, so the lane read one out of its package.json and wrangler config: ${runbook.path}. Read it; in BUILD, copy it to the repo root and commit it on the change's branch.` : "the repo's own RUNBOOK.md.",
    MAY_RUN: (runbook?.mayRun ?? []).map((k) => `\`${k}\``).join(", ") || "(none declared)",
    SECRETS: [
      lookup.found.length ? `In the vault and injected by name into the repo's own runs: ${lookup.found.join(", ")}.` : null,
      Object.keys(lookup.by_vendor).length ? `Found by vendor prefix: ${Object.entries(lookup.by_vendor).map(([w, h]) => `${w} → ${h.join(" / ")}`).join("; ")}.` : null,
      missingLines.length ? `MISSING FROM THE BOSS OS VAULT — report and copy the handoff line only for keys this change requires:\n${missingLines.join("\n")}` : null,
    ].filter(Boolean).join("\n") || "none needed (the runbook names no secrets).",
    CHANGE_ID: row.id, TOKEN: changeToken(row.id), REPO: repo ?? "(not named — read the package)", REPO_PATH: (phase === "build" ? buildPath : repoPath) ?? "(none yet)",
    MAIN_CHECKOUT: repoPath ?? "(none yet)",
    POST_LAND_COMMAND: row.post_land_command ?? "(none — the plan named no post-land step; post_land MUST be null)",
    POST_LAND_PROOF: row.post_land_proof ?? "(none)",
    ALREADY_LANDED: landedEarlier ? `YES — merged as ${landedEarlier} on a previous tick. Do NOT run ${LAND} again; write that merge_sha, re-check the live proof, and run ONLY the post-land step.`
      : mergedSha ? `YES — GitHub shows this pull request already merged as ${mergedSha}. Merged is not deployed: run exactly \`${LAND} ${row.pr_number}\`, with no reads. It merges nothing; it watches main and finishes the deploy. Write that merge_sha. If it stops, report its NAMED STOP as your block, with the merge_sha. Then prove it live and run the recorded post-land step, if there is one.`
      : "no",
    READS: start?.reads ?? "(none)", READS_HEAD: start?.head ?? "(none)",
    GRID_REPOS: [...gridRepoNames(), ...REGISTERED_REPOS.map((r) => `${r.name} (${r.github_repo}, registered)`)].join(", "), GITHUB_DIR,
    PACKAGE_DIR: row.drive_folder ? packageDir : "(no Drive package was linked)", DRIVE_URL: row.drive_url ?? "",
    INSTRUCTION: row.instruction, PLAN: row.plan_text ?? "",
    ANSWERS: ["approved", "preview", "forced"].includes(row.answers_mode) || [APPROVED_DEFAULTS_TEXT, PREVIEW_DEFAULTS_TEXT, FORCED_TEXT].includes(row.answers_text)
      ? `${row.answers_text}. ${isRepair(row) ? "No reply is needed for a repair:" : "She replied with a single word of approval:"} take the recommended default on EVERY question below, exactly as written in its "default" field.`
      : row.answers_text ?? "",
    ASKS: (row.asks ?? []).map((a, i) => `${i + 1}. ${typeof a === "string" ? a : `${a.question ?? JSON.stringify(a)} — default: ${a.default ?? "(none)"}`}`).join("\n") || "(none)",
    DECIDED: (row.decided ?? []).map((d) => `- ${typeof d === "string" ? d : JSON.stringify(d)}`).join("\n") || "(none)",
    PR_URL: row.pr_url ?? "", PR_NUMBER: row.pr_number ?? "", BRANCH: branch ?? "", OUT_FILE: outFile, WORK_DIR: dir,
    ASK_LIST: ASK_POLICY.ask.map((a) => `- ${a}`).join("\n"), DECIDE_LIST: ASK_POLICY.decide.map((d) => `- ${d}`).join("\n"),
    LAND: basename(LAND), PROOF: row.proof ? JSON.stringify(row.proof, null, 2) : "{}",
    REWORK: reworkKind(row) === "checks_red"
      ? `YES — rework ${row.rework_count}/${MAX_REWORKS}. Your pull request ${row.pr_url ?? ""} did NOT land: its checks went red. ${String(row.rework_note ?? "").slice(0, 3000)} That failure is yours to fix, in this repo, now (owner, 2 Nov 2026: "I'd rather Danielle have not asked me anything and just fixed it all"): read the failing output, find the cause, fix it at source on THIS branch, run the same checks locally, push to the SAME pull request (never a second one), and report that PR. Never skip, loosen or delete a test to get green. Do not ask the owner anything.`
      : Number(row.rework_count ?? 0) > 0
      ? `YES — rework ${row.rework_count}/${MAX_REWORKS}. Your previous PR for this change LANDED (merge ${(() => { try { return JSON.parse(row.reworked_merge_shas ?? "[]").join(", "); } catch { return "?"; } })()}) and then the recorded post-land step \`${row.post_land_command ?? "?"}\` FAILED: ${String(row.rework_note ?? "").slice(0, 1500)}. That failure is yours to fix, in this repo, now: read the step's own output, find the cause in the script or the content it pushes (a limit, a format, a missing field — not a credential unless the output names one), fix it at source, add a guard that would have caught it before the request left the Mac, and open a NEW pull request on this branch. The step runs again after this PR lands; it must exit 0 then. Do not ask the owner anything the output already answers.`
      : "no — a first build.",
    CONTINUATION: (() => { const c = continuationCount(dir, phase); if (!c.count) return "no — a fresh start."; const b = stateBehind({ phase, dir, repo, repoPath, buildPath, branch }); return `YES — continuation ${c.count}/${MAX_CONTINUATIONS}. The previous attempt: ${c.notes?.at(-1)?.note ?? "(no note)"}. What is already there: ${b.facts.join("; ") || "(nothing readable)"}. Do not redo it; verify it and FINISH — write ${outFile} first if the result already exists.`; })(),
    REPAIR: isRepair(row)
      ? `YES — Boss OS opened this itself (${row.repair_kind ?? "a repair"}: something broken, a dated check-in or an overdue loop), not her. Work Boss OS started never asks her (25 Oct and 2 Nov 2026: "I'd rather Danielle have not asked me anything and just fixed it all"): there is no plan email and no reply. Every decision is yours — take your own recommended default on anything you would have asked, list it under "decided" with the default as the decision; "asks" MUST be empty — and write in_plain.what_broke and in_plain.what_we_did for the one line in her morning email after it lands.`
      : "no — she asked for this; the plan goes to her for one word.",
    PRE_APPROVED: row.pre_approved_phrase
      ? `YES — she wrote "${row.pre_approved_phrase}" in the request. Every decision is yours: put what you would have asked under "decided" with your recommended default AS the decision and the reason. "asks" MUST be an empty list; the Worker refuses a pre-approved plan that asks.`
      : "no — ask what policy says to ask.",
  };
  const repairBuild = phase === "build" && isRepair(row) && !unreported;
  // Cap repeated initial builds; deferred ticks do not spend an attempt.
  const priorBuilds = phase === "build" && !unreported && Number(row.rework_count ?? 0) === 0
    ? priorBuildAttempts(dir, log, claim.retried_at)
    : 0;
  const attemptLimit = repairBuild ? 2 : MAX_BUILD_ATTEMPTS;
  if (priorBuilds >= attemptLimit) {
    await fail(row, "BUILD_ATTEMPTS_EXCEEDED", `this change already ran ${priorBuilds} build attempts without opening a PR (cap ${attemptLimit}, to protect Codex/Antigravity quota). What you can do: read the last log in ${dir}; reply "try again" if you want another run.`, log);
    return;
  }
  const prompts = phasePrompts(phase, vars, claim.rewrite_reasons);
  // How many of her corrections rode along, never what they say: the run's log, and one fixed file a check can read.
  const carried = `her corrections in this ${phase} prompt: ${typeof claim.rewrite_reasons === "string" ? (claim.rewrite_reasons.match(/^- \d{4}-\d{2}-\d{2} /gm) ?? []).length : "not sent by Boss OS"}`;
  say(carried);
  try {
    const logs = join(homedir(), "Library", "Logs", "repo-change");
    mkdirSync(logs, { recursive: true });
    appendFileSync(join(logs, "corrections.log"), `${new Date().toISOString()} ${row.id} ${carried}\n`);
  } catch (error) { say(`corrections.log not written: ${error.message}`); }
  if (repairBuild) {
    const slot = await api(`/${row.id}/build-start`, { device_id: DEVICE, claimed_at: row.claimed_at }).catch(() => null);
    if (slot?.status !== 201 || typeof slot.data?.day !== "string") {
      const said = slot?.status === 409 ? String(slot.error ?? "Repair build slot unavailable.") : "";
      const wait = slot?.status !== 409
        ? "NAMED STOP [REPAIR_QUOTA_UNAVAILABLE] No repair build slot could be confirmed."
        : said.startsWith("NAMED STOP [") ? said : `NAMED STOP [REPAIR_CADENCE_WAIT] ${said}`;
      appendFileSync(log, `${wait}\n`);
      say(wait);
      // Boss OS closed the repair with its proof: there is no claim left to give back.
      if (wait.startsWith("NAMED STOP [REPAIR_ALREADY_FIXED]")) return;
      await release(row, wait, log);
      return;
    }
    say(`REPAIR_BUILD_RESERVED ${slot.data.day}`);
  }
  const { rc, timedOut, servedBy, waitForSeat, waitWhy, codexLimit, unavailable } = unreported
    ? (say(`reusing the unreported ${phase}.json from the previous tick; the model is not run again`), { rc: 0, timedOut: false })
    : await runPhaseModel({
      phase, ...prompts, cwd: (phase === "build" ? buildPath : repoPath) ?? dir, log, outFile,
      model: claim.model ?? PHASE_MODELS[phase], maxTurns: claim.max_turns ?? PHASE_MAX_TURNS[phase], timeoutMin: PHASE_TIMEOUT_MIN[phase],
      addDirs: [dir],
    });
  // A CODEX LIMIT WAITS FOR ITS RESET (owner, 3 Nov 2026): released as a named note, never failed and
  // never handed to Claude; the next tick after the reset claims the phase again.
  if (codexLimit && !existsSync(outFile)) {
    const note = codexLimitNote(`repo change ${row.id} ${phase}`, codexLimit);
    appendFileSync(log, `${note}\n`);
    await release(row, note, log);
    say(note);
    return;
  }
  if (unavailable && !existsSync(outFile)) {
    const note = `NAMED STOP [${unavailable}] the ${phase} phase's worker could not start; released for the next tick.`;
    appendFileSync(log, `${note}\n`);
    await release(row, note, log);
    say(note);
    return;
  }
  let out = readJson(outFile);
  /*
   * A BUILD CODEX EDITED IS COMMITTED, PUSHED AND OPENED BY THE RUNNER (31 Oct 2026). Codex's sandbox
   * cannot write git metadata (rc_m62y71yasdwmdp7k: a finished repair, GIT_METADATA_READ_ONLY, no PR),
   * so this process — outside the sandbox — does the git steps after Codex exits. It never merges; the
   * PR goes through the checks watch and the LAND phase's `~/bin/land` like every other build.
   */
  if (phase === "build" && servedBy === "codex" && buildPath) {
    const fin = finishCodexBuild({ cwd: buildPath, repo, branch, out, run: (cmd, args, o) => spawnSync(cmd, args, { cwd: o.cwd, encoding: "utf8" }) });
    if (fin.ok) {
      out = fin.result;
      writeFileSync(outFile, JSON.stringify(out, null, 2));
      appendFileSync(log, `=== Codex edited; the runner committed, pushed ${out.branch} and opened ${out.pr_url}\n`);
    } else {
      appendFileSync(log, `=== the runner did not open a PR for Codex's build: [${fin.tag}] ${fin.why}\n`);
    }
  }
  if (!out && waitForSeat) {
    await release(row, `Claude Code is out of usage and ${phase} waits for its reset (${waitWhy ?? `Codex cannot run ${phase}: its sandbox cannot write the git metadata ~/bin/land needs`})`, log);
    say(`${row.id} ${phase} waits for the Claude seat to reset; released, not failed.`);
    return;
  }
  if (!out) {
    const model = servedBy === "codex" ? "Codex" : "Claude";
    const why = timedOut ? `the ${phase} phase on ${model} hit its ${PHASE_TIMEOUT_MIN[phase]}-minute wall and was stopped` : `${model} exited ${rc} and wrote no ${phase}.json`;
    const behind = stateBehind({ phase, dir, repo, repoPath, buildPath, branch });
    // A build whose PR already exists needs no more model turns: the result is on GitHub.
    if (phase === "build" && behind.pr && behind.pr.state === "OPEN") {
      out = { branch, pr_url: behind.pr.url, pr_number: behind.pr.number, proof: { continuation: `build.json written by the runner from GitHub's state after ${why}: ${behind.facts.join("; ")}` } };
      writeFileSync(outFile, JSON.stringify(out, null, 2));
      appendFileSync(log, `=== build.json synthesised from state: ${behind.facts.join("; ")}\n`);
    } else if (behind.facts.length) {
      const c = continuationCount(dir, phase);
      if (c.count < MAX_CONTINUATIONS) {
        const note = `${why}; state behind it: ${behind.facts.join("; ")}`;
        writeFileSync(c.file, JSON.stringify({ count: c.count + 1, notes: [...(c.notes ?? []), { at: new Date().toISOString(), note }] }, null, 2));
        await release(row, `continuation ${c.count + 1}/${MAX_CONTINUATIONS}: ${note}`, log);
        say(`continuation ${c.count + 1}/${MAX_CONTINUATIONS} for ${row.id} ${phase}: ${note.slice(0, 200)} — the next tick finishes it.`);
        return;
      }
      await recordWaits(lookup.missing);
      await fail(row, "PHASE_STUCK", `${why}, after ${MAX_CONTINUATIONS} continuations. State behind it: ${behind.facts.join("; ")}. What you can do: open the log (${log}) — the transcript shows the last step; reply "try again" to give it three more, or finish the last step by hand and reply "try again".`, log);
      return;
    } else {
      // A phase that died never said which keys it needs: keep them all, so an arriving key still resumes it.
      await recordWaits(lookup.missing);
      await fail(row, "PHASE_DID_NOT_COMPLETE", `${why}, and nothing was left behind — no commit, no branch, no PR, no draft. Its silence is not a result. What you can do: read the log (${log}); reply "try again" to run it once more, or send the instruction again with more detail.`, log);
      return;
    }
  }
  /*
   * A BLOCK AFTER THE MERGE IS THE POST-LAND STEP FAILING, NOT A STOP TO HER (21 Sep 2026,
   * rc_m33avf9cd0njg79t). The land prompt once said a failed step "is a block"; Danielle merged
   * cleanly, her step failed, she wrote {blocked: {tag: "POST_LAND_PROOF_FAILED"}}, and that
   * block-shaped result walked past the rework branch below straight to the owner's inbox — the
   * rework guard could not reach what it governed. A land-phase block that carries a merge_sha on
   * a row with a recorded post-land step IS that step's failure: it is reshaped into `post_land`
   * here, and the rework branch (MAX_REWORKS, /rework) decides, exactly as for an honest rc.
   */
  // GitHub's sha stands. A block stays a block: merged is not deployed, and only `land` finishing says it is.
  if (mergedSha) out.merge_sha = mergedSha;
  if (phase === "land" && out.blocked && out.merge_sha && row.post_land_command && !out.post_land) {
    const tag = String(out.blocked.tag ?? "BLOCKED").replace(/[^A-Z_]/g, "_");
    out.post_land = { command: String(row.post_land_command).trim(), rc: 1, output_tail: `NAMED STOP [${tag}] ${String(out.blocked.why ?? "")}`.slice(0, 1500), proof: null };
    delete out.blocked;
    say(`land reported a block (${tag}) after merging ${out.merge_sha}: that is the post-land step failing, and it is routed as one.`);
  }
  // Register waits before reporting a block so an arriving key can still resume the change.
  const missingRequired = neededMissing(lookup.missing, out.needs_secrets);
  if (lookup.missing.length && (!Array.isArray(out.needs_secrets) || out.needs_secrets.some((n) => !lookup.missing.includes(n)))) {
    say("This phase did not say clearly which keys it needs; every missing key is recorded as a wait.");
  }
  await recordWaits(missingRequired);
  if (!missingRequired.length && lookup.missing.length) {
    say("No secret waits recorded for this repo-change phase (no declared missing dependency).");
  }
  const proven = await settledAsProven(row, out, phase, log);
  if (proven) { if (proven === "settled") markReported(); return; }
  if (out.blocked) { await fail(row, String(out.blocked.tag ?? "BLOCKED").replace(/[^A-Z_]/g, "_"), String(out.blocked.why ?? "the phase named a block without a reason"), log); markReported(); return; }

  // R26 — the repo's own `## Danielle may run` scripts, run here on the model's request, each recorded.
  const runs = runRequested(out.needs_runs, { mayRun: runbook?.mayRun ?? [], allowed: lookup.allowed, cwd: (phase === "build" ? buildPath : repoPath) ?? dir, log });
  if (runs.length) out.proof = { ...(out.proof ?? {}), runs };
  // R27 — a record she must add at a registrar: recorded (read back, never guessed) and emailed once in three parts.
  if (Array.isArray(out.dns_records) && out.dns_records.length) await askForDns(row, repo, out.dns_records, log);

  if (phase === "plan") {
    const chosen = out.repo ?? repo;
    // R24: the grid, the repo she named (registered at the door, row.repo), or a repo registered for
    // good beside the grid (REGISTERED_REPOS) — a triaged build that named no repo lands on one of these.
    const standing = REGISTERED_REPOS.find((r) => r.name === chosen);
    if (!chosen || (!gridRepoNames().includes(chosen) && chosen !== row.repo && !standing)) { await failOut("NOT_HER_REPO", `the plan names "${chosen ?? "nothing"}" as the repository; that is neither on the grid nor the repo your email named. Grid: ${gridRepoNames().join(", ")}. Reply with the GitHub address (github.com/owner/name) and it is registered and planned.`, log); return; }
    const chosenPath = repoPathFor(chosen) ?? cloneRepo(row.github_repo && chosen === row.repo ? row.github_repo : standing?.github_repo ?? `${GRID_OWNER}/${chosen}`, chosen, log);
    if (!chosenPath) { await fail(row, "REPO_UNREACHABLE", `${GITHUB_DIR}/${chosen} is not on this Mac and could not be cloned from GitHub.`, log); return; }
    runbookFor(chosen, `${GRID_OWNER}/${chosen}`, chosenPath, dir);
    const asks = Array.isArray(out.asks) ? out.asks : [];
    const decided = Array.isArray(out.decided) ? out.decided : [];
    /*
     * A POST-LAND STEP IS A RECORDED COMMAND, RESOLVED HERE OR REFUSED HERE. rc_m32h8ze2a4hk37pc
     * (21 Sep 2026) planned "After land: loop/channel_about.py pushed from the Mac", recorded no
     * command, landed, and then failed on `undefined exited undefined`. A plan whose text names a
     * step to run after landing and carries no `post_land_step.command` stops NOW — before a build,
     * long before a merge — and says what is missing.
     */
    const step = out.post_land_step && typeof out.post_land_step === "object" ? out.post_land_step : null;
    // A sentence saying nothing runs after land is not a step (namesPostLandStep, lane.mjs, 26 Oct 2026).
    // A repair's "instruction" is Boss OS's own machine text quoting the failed task's error — which
    // can quote this very stop's sentence, naming a step by complaining one was named. Boss OS
    // quoting its own complaint is not her naming a step, so a repair reads its plan alone; her own
    // instruction is always read (27 Oct 2026 — otherwise this stop repairs itself forever).
    let namesStep = namesPostLandStep(isRepair(row) ? String(out.plan_text ?? "") : `${out.plan_text ?? ""}\n${row.instruction}`);
    if (namesStep && !(step && typeof step.command === "string" && step.command.trim()) && isRepair(row)) {
      // REPAIRS NEVER STOP HERE: a repair whose plan names a step without a command resolves to
      // "nothing runs after land", recorded in the log, and goes on to build.
      say(`POST-LAND: ${row.id} is a repair; its plan names a step with no command, so nothing runs after land.`);
      namesStep = false;
    }
    if (namesStep && !(step && typeof step.command === "string" && step.command.trim())) {
      await failOut("POST_LAND_STEP_UNRESOLVED", `the plan (or her instruction) names a step to run after landing and resolves no command for it. Name it exactly in plan.json as post_land_step: { command, proof } — or state in the plan that nothing runs after land. Nothing was built.`, log);
      return;
    }
    if (step && !namesStep && !isRepair(row)) { await failOut("POST_LAND_STEP_UNNAMED", `plan.json carries a post_land_step (\`${String(step.command).slice(0, 120)}\`) that neither her instruction nor the plan text names. Only a step she or the plan named runs after land.`, log); return; }
    /*
     * THE ENGINEERING BAR, ANSWERED IN THE PLAN (owner ruling, 19 Nov 2026; ~/.claude/skills/ship-ready/engineering.md):
     * "built from scratch today, would it look like this?" A plan without the answer is refused before anything is built,
     * repairs included; the answer opens the plan she reads and the one on the record.
     */
    const builtProblem = builtTodayProblem(out.built_today);
    if (builtProblem) {
      await failOut("BUILT_TODAY_UNANSWERED", `the plan does not answer "built from scratch today, would it look like this?" (${builtProblem}). Read ~/.claude/skills/ship-ready/engineering.md and write plan.json's built_today: { answer: "yes" | "no", different }. Nothing was built.`, log);
      return;
    }
    out.plan_text = `${builtTodayLine(out.built_today)}\n\n${String(out.plan_text ?? "").trim()}`;
    const ready = out.publish_ready === true;
    const placeholders = Array.isArray(out.placeholders) ? out.placeholders.map(String) : [];
    if (!ready && placeholders.length === 0) placeholders.push("(the plan marked itself not publish-ready without naming what would ship as a placeholder)");
    /*
     * REPAIRS NEVER WAIT ON THE OWNER (owner, 25 Oct 2026). A change Boss OS opened itself to fix
     * something broken sends NO plan email: the Worker files the plan straight into build, and the
     * only email is the short plain report after it lands. `planWaitsForOwner` is the one reader.
     */
    if (!planWaitsForOwner(row)) {
      if (isRepair(row)) {
        const r = await api(`/${row.id}/plan`, { device_id: DEVICE, plan_text: String(out.plan_text ?? ""), decided, asks, publish_ready: ready, placeholders, ask_message_id: null, written_by: claim.model ?? PHASE_MODELS.plan, run_log: log, repo: chosen, ...(step ? { post_land_step: { command: String(step.command).trim(), proof: step.proof ? String(step.proof) : null } } : {}) });
        if (!r.ok) say(`NAMED STOP [PLAN_NOT_RECORDED] ${r.status} ${r.error ?? ""} — a repair plan, not emailed by rule, and Boss OS was not told.`);
        else { markReported(); say(`planned a repair (${row.repair_kind ?? "repair"}): no plan email by rule; building next.`); }
        return;
      }
    }
    const planFile = join(dir, "plan.txt");
    writeFileSync(planFile, String(out.plan_text ?? "").trim());
    const laid = planMail({ row, out, chosen, asks, step, ready, placeholders, log });
    const subject = laid.subject;
    const messageId = await email(subject, "", filesAt([planFile]), laid);
    if (!messageId) { await release(row, "plan written but the email could not be sent; will retry next tick", log); say("NAMED STOP [PLAN_NOT_SENT] Resend refused every sender; the plan is on disk and the claim is released."); return; }
    const r = await api(`/${row.id}/plan`, { device_id: DEVICE, plan_text: String(out.plan_text ?? ""), decided, asks, publish_ready: ready, placeholders, ask_message_id: messageId, written_by: claim.model ?? PHASE_MODELS.plan, run_log: log, repo: chosen, ...(step ? { post_land_step: { command: String(step.command).trim(), proof: step.proof ? String(step.proof) : null } } : {}) });
    if (!r.ok) say(`NAMED STOP [PLAN_NOT_RECORDED] ${r.status} ${r.error ?? ""} — the plan was emailed and Boss OS was not told.`);
    else { markReported(); say(`planned: ${asks.length} ask(s), ${decided.length} decided; waiting on her reply.`); }
    return;
  }

  if (phase === "build") {
    if (!out.pr_url || !out.pr_number) { await failOut("NO_PULL_REQUEST", "the build phase ended without a pull request; a build with no PR is not a build.", log); return; }
    const r = await api(`/${row.id}/build`, { device_id: DEVICE, branch: out.branch ?? branch ?? null, pr_url: out.pr_url, pr_number: Number(out.pr_number), proof: out.proof ?? null, written_by: claim.model ?? PHASE_MODELS.build, run_log: log });
    if (!r.ok) { say(`NAMED STOP [BUILD_NOT_RECORDED] ${r.status} ${r.error ?? ""} — the PR is open; the next tick reports it without building again.`); return; }
    markReported();
    if (r.data?.phase === "preview") {
      say(`built: ${out.pr_url}; this change needs a preview — claiming the preview step now.`);
      const claimed = await api(`/${row.id}/claim`, { device_id: DEVICE });
      if (claimed.ok) await sendPreview(claimed.data, log); else say(`preview not claimed now: ${claimed.error ?? claimed.status}`);
      return;
    }
    say(`built: ${out.pr_url}; now watching its checks.`);
    // Watch the checks in this same run for a while, so a quick CI lands in the same tick.
    await watchChecks({ ...row, repo, pr_url: out.pr_url, pr_number: Number(out.pr_number), proof: out.proof ?? null, built_at: Date.now() }, log, 15);
    return;
  }

  if (phase === "land") {
    if (!out.merge_sha) { await failOut("NO_MERGE_COMMIT", `the land phase wrote no merge_sha; ${LAND} did not report a merge.`, log); return; }
    const proof = out.live_proof ?? {};
    const forcedList = Array.isArray(row.forced_placeholders) ? row.forced_placeholders.map(String) : [];
    /*
     * THE POST-LAND STEP SHE ASKED FOR (21 Sep 2026: "after landing, run bin/<script> and attach
     * the proof"). The LAND phase runs only a step the instruction or the plan named, after
     * ~/bin/land, and reports it under `post_land`. A step that failed is a named stop: the land
     * stands, the proof does not, and the DONE email does not go until the proof exists.
     */
    const wanted = row.post_land_command ? String(row.post_land_command).trim() : null;
    const postLand = wanted && out.post_land && typeof out.post_land === "object" && typeof out.post_land.command === "string" ? out.post_land : null;
    if (wanted && (!postLand || postLandExit(postLand.rc) === null)) {
      writeFileSync(join(dir, "landed-post-land-failed.json"), JSON.stringify(out));
      await failOut("POST_LAND_STEP_NOT_RUN", `${repo} landed as ${out.merge_sha}, and the recorded post-land step \`${wanted}\` was not run (the land phase reported ${out.post_land ? JSON.stringify(out.post_land).slice(0, 200) : "no post_land"}). The merge stands; reply "try again" and only the step runs.`, log);
      return;
    }
    if (postLand && postLand.command.trim() !== wanted) {
      writeFileSync(join(dir, "landed-post-land-failed.json"), JSON.stringify(out));
      await failOut("POST_LAND_STEP_DIFFERS", `${repo} landed as ${out.merge_sha}; the post-land step run was \`${postLand.command}\` and the recorded one is \`${wanted}\`. Only the recorded step counts.`, log);
      return;
    }
    /*
     * NOT TESTED IS NOT FAILED. Exit 75 means the step could not look yet: no rework, no stop, no DONE
     * email. The merge is kept on disk so the next claim runs only the step (ALREADY_LANDED).
     */
    if (postLand && postLandVerdict(postLand.rc) === "not_tested") {
      writeFileSync(join(dir, "landed-post-land-failed.json"), JSON.stringify(out));
      markReported();
      const detail = `\`${postLand.command}\` exited ${postLand.rc} (not tested) after ${repo} landed as ${out.merge_sha}. Output: ${String(postLand.output_tail ?? "").slice(0, 1500)}`;
      const r = await api(`/${row.id}/not-tested`, { device_id: DEVICE, merge_sha: out.merge_sha, rc: Number(postLand.rc), detail, run_log: log });
      if (!r.ok) {
        say(`NAMED STOP [NOT_TESTED_NOT_RECORDED] ${r.status} ${r.error ?? ""} — ${detail.slice(0, 200)}`);
        await release(row, `post-land check not tested, and Boss OS did not record it: ${detail}`, log);
        return;
      }
      const gaveUp = r.data?.not_proven === true;
      // Given up is this phase's last word (Today shows NOT PROVEN), so nothing is left to restart.
      const nextAt = r.data?.next_check_at ? new Date(r.data.next_check_at).getTime() : NaN;
      if (!gaveUp) count.putOff(`${row.id}:land`, nextAt);
      const line = gaveUp
        ? `NOT PROVEN: ${repo} is merged, but its check after going live could not run in ${r.data.times_not_tested} tries, so it is not tested. It no longer runs by itself. ${row.pr_url}`
        : r.data?.times_not_tested === 1 ? `${repo} is merged, but its check after going live is not tested yet. It runs again by itself; nothing to do.` : null;
      if (line) {
        try { addMorningLines("notices", { lines: [line] }); }
        catch (e) { say(`NAMED STOP [MORNING_LINE_NOT_WRITTEN] ${e?.message ?? e}`); }
      }
      say(`${gaveUp ? "NOT PROVEN" : "NOT TESTED"} for ${row.id}: ${gaveUp ? "no more checks" : Number.isFinite(nextAt) ? `runs again after ${new Date(nextAt).toISOString()}` : "runs again on a later tick (Boss OS gave no time)"}; no rework used. ${detail.slice(0, 200)}`);
      return;
    }
    if (postLand && postLandVerdict(postLand.rc) === "failed") {
      /*
       * HER EMPLOYEE'S REWORK, NOT HER EMAIL (21 Sep 2026, rc_m32h8ze2a4hk37pc). The step that
       * failed is the employee's own script against the change she just landed: the fix is hers to
       * make. The merge stands; the row goes back to BUILD with the failure as its brief, the next
       * tick opens a fix PR on a fresh branch, lands it and runs the step again. Only past
       * MAX_REWORKS is the owner written to, and that stop lists every attempt.
       */
      const tail = String(postLand.output_tail ?? "").slice(0, 1500);
      const attempt = `\`${postLand.command}\` exited ${postLand.rc} after ${repo} landed as ${out.merge_sha}. Output: ${tail}`;
      const reworks = Number(row.rework_count ?? 0);
      if (reworks < MAX_REWORKS) {
        const r = await api(`/${row.id}/rework`, { device_id: DEVICE, merge_sha: out.merge_sha, rc: Number(postLand.rc), reason: attempt, run_log: log });
        if (r.ok) {
          markReported();
          // The next build starts clean: the old worktree (on the merged branch) and this land's
          // outputs would otherwise be reused as if they were the fix.
          for (const f of ["build.json", "build.json.reported", "land.json", "land.json.reported", "landed-post-land-failed.json", "continuations-build.json", "continuations-land.json"]) spawnSync("rm", ["-f", join(dir, f)]);
          if (repoPath) spawnSync("git", ["worktree", "remove", "--force", join(WORK_ROOT, `wt-${row.id}`)], { cwd: repoPath, encoding: "utf8" });
          say(`REWORK ${reworks + 1}/${MAX_REWORKS} for ${row.id}: the post-land step failed and the fix is Danielle's — back to build with the output as the brief. ${attempt.slice(0, 200)}`);
          return;
        }
        say(`rework not recorded (${r.status} ${r.error ?? ""}); stopping to the owner instead.`);
      }
      writeFileSync(join(dir, "landed-post-land-failed.json"), JSON.stringify(out));
      let shas = []; try { shas = JSON.parse(row.reworked_merge_shas ?? "[]"); } catch { shas = []; }
      await failOut("POST_LAND_STEP_FAILED", `${repo} landed as ${out.merge_sha}, and the post-land step you asked for failed: \`${postLand.command}\` exited ${postLand.rc}. ${tail.slice(0, 600)}${reworks ? ` Danielle reworked it ${reworks} time(s) already (${shas.join(", ")}) and the step still fails; the budget of ${MAX_REWORKS} is spent. Her note from the last rework: ${String(row.rework_note ?? "").slice(0, 400)}` : ""}`, log);
      return;
    }
    const liveProof = postLand ? { ...proof, post_land: postLand } : proof;
    const proven = liveCheckRecorded(liveProof);
    const subject = `${repo} is ${proven ? "live" : "changed, not yet proven live"}${isForced(row) ? `, with ${forcedList.length} placeholder${forcedList.length === 1 ? "" : "s"} as you said` : ""} ${changeToken(row.id)}`;
    const text = [
      "Sequoia,", "",
      ...(isForced(row) ? [`Landed to production with ${forcedList.length} placeholder${forcedList.length === 1 ? "" : "s"} by your instruction: ${forcedList.join("; ") || "(none named)"}. Forced by ${row.forced_by} on ${new Date(Number(row.forced_at)).toISOString()}.`, ""] : []),
      `This is Danielle. ${repo} is ${proven ? "landed and proven live" : "landed, not yet proven: no check of the live site or app was recorded"}.`, "",
      `Pull request: ${row.pr_url}`, `Merge commit: ${out.merge_sha}`,
      "", "LIVE PROOF",
      ...(proven ? Object.entries(proof).map(([k, v]) => `- ${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`) : ["- none recorded"]),
      ...(postLand ? ["", "POST-LAND STEP (as you asked)", `- ran: ${postLand.command} (exit ${postLand.rc})`, `- proof: ${postLand.proof ?? "(none recorded)"}`, `- output: ${String(postLand.output_tail ?? "").slice(0, 1200)}`] : []),
      "", "WHAT WAS PROVEN BEFORE THE PR", JSON.stringify(row.proof ?? {}, null, 2),
      ...(Number(row.rework_count ?? 0) > 0 ? ["", `REWORKED ${row.rework_count} time(s) before this landed clean: the post-land step failed on ${(() => { try { return JSON.parse(row.reworked_merge_shas ?? "[]").join(", "); } catch { return "?"; } })()} and I fixed my own script rather than write to you.`] : []),
      "", `Checks: ${row.checks_detail ?? "recorded green"}`,
      ...(missingRequired.length ? ["", ...missingRequired.map((n) => missingSecretLine(n, vendorPageFor(n), lookup.searched.join(", ")))] : []),
      "", `Run log on your Mac: ${log}`,
      "", "— Danielle, Technical Program Manager",
    ].join("\n");
    /*
     * A REPAIR LANDED IS ONE LINE IN THE MORNING'S "DONE FOR YOU" (owner, 2 Nov 2026), never its own
     * email. Only if the line cannot be written (rule 0: never silent) does the short report go.
     */
    let doneLine = null;
    if (isRepair(row)) {
      const line = repairDoneLine(row, readJson(join(dir, "plan.json")), Date.now(), proven);
      try { addMorningLines("notices", { lines: [line] }); doneLine = line; say(`repair landed: one morning line, no email — ${line}`); }
      catch (e) { say(`NAMED STOP [MORNING_LINE_NOT_WRITTEN] ${e?.message ?? e} — sending the short repair report instead.`); }
    }
    const repairMail = isRepair(row) && !doneLine ? repairDoneMail(row, readJson(join(dir, "plan.json")), Date.now(), proven) : null;
    const messageId = doneLine ? null : repairMail
      ? await email(repairMail.subject, repairMail.text, [], repairMail)
      : await email(subject, text, filesAt(screenshotPaths(row.proof ?? {}, row)), null, { layout: "delivered", ref: String(row.id).toLowerCase(), why: `The ${repo} change you asked for is ${proven ? "live" : "changed, not yet proven live"}`, act: "Nothing to do" });
    if (!messageId && !doneLine) { say("NAMED STOP [DONE_NOT_SENT] landed, and the DONE email could not be sent; the row stays in land until it can."); await release(row, "landed; DONE email not sent — retry the email next tick", log); writeFileSync(join(dir, "landed-unreported.json"), JSON.stringify(out)); return; }
    const r = await api(`/${row.id}/land`, { device_id: DEVICE, merge_sha: out.merge_sha, live_proof: liveProof, done_message_id: messageId ?? undefined, done_line: doneLine ?? undefined, run_log: log });
    if (!r.ok) say(`NAMED STOP [LAND_NOT_RECORDED] ${r.status} ${r.error ?? ""} — it landed and she was told; Boss OS was not.`);
    else {
      markReported(); say(`done: ${out.merge_sha}, ${proven ? "proven live" : "not yet proven live: no check recorded"}`);
      const wt = join(WORK_ROOT, `wt-${row.id}`);
      if (existsSync(wt) && repoPath) spawnSync("git", ["worktree", "remove", "--force", wt], { cwd: repoPath, encoding: "utf8" });
    }
  }
}

/**
 * ─── THE PREVIEW, FOUND AND SENT ──────────────────────────────────────────
 *
 * A Cloudflare Pages repo gets a branch deployment per PR; its URL is the `environment_url` on the
 * GitHub deployment the Pages integration creates for the branch. A Workers repo (creator-network's
 * state Worker) has no preview deployment at all — so the email says so in words and carries the
 * PR, the screenshots and the validator output instead. Either way the email goes and the row moves
 * to `previewing`; what never happens is a landing.
 */
function previewUrlFor(repo, branch, prNumber, waitMinutes) {
  const deadline = Date.now() + waitMinutes * 60_000;
  for (;;) {
    const list = spawnSync("gh", ["api", `repos/seq23/${repo}/deployments?ref=${encodeURIComponent(branch)}&per_page=5`], { encoding: "utf8" });
    let deployments = [];
    try { deployments = JSON.parse(list.stdout || "[]"); } catch { deployments = []; }
    for (const d of Array.isArray(deployments) ? deployments : []) {
      const st = spawnSync("gh", ["api", `repos/seq23/${repo}/deployments/${d.id}/statuses?per_page=5`], { encoding: "utf8" });
      let statuses = [];
      try { statuses = JSON.parse(st.stdout || "[]"); } catch { statuses = []; }
      const ok = (Array.isArray(statuses) ? statuses : []).find((x) => x.state === "success" && (x.environment_url || x.target_url));
      if (ok) return { url: ok.environment_url || ok.target_url, how: `GitHub deployment ${d.id} (${d.environment ?? "preview"})` };
    }
    // A PR check whose details link is a *.pages.dev URL is the other shape the Pages app uses.
    const checks = spawnSync("gh", ["pr", "view", String(prNumber), "--repo", `seq23/${repo}`, "--json", "statusCheckRollup"], { encoding: "utf8" });
    try {
      const roll = JSON.parse(checks.stdout || "{}").statusCheckRollup ?? [];
      const hit = roll.find((c) => /pages\.dev/.test(String(c.detailsUrl ?? c.targetUrl ?? "")) && /success|completed/i.test(String(c.conclusion ?? c.state ?? "")));
      if (hit) return { url: hit.detailsUrl ?? hit.targetUrl, how: `PR check "${hit.name ?? hit.context}"` };
    } catch { /* no rollup yet */ }
    if (Date.now() > deadline) return null;
    spawnSync("sleep", ["30"]);
  }
}

async function sendPreview(row, log) {
  const proof = row.proof ?? {};
  const found = previewUrlFor(row.repo, row.branch ?? `refs/pull/${row.pr_number}/head`, row.pr_number, 8);
  const placeholders = Array.isArray(row.placeholders) ? row.placeholders.map(String) : [];
  const subject = `Preview of ${row.repo}: reply approved to make it live ${changeToken(row.id)}`;
  const text = [
    "Sequoia,", "",
    `This is Danielle. ${row.repo} is built and the pull request is open: ${row.pr_url}`, "",
    found
      ? `PREVIEW: ${found.url}  (from ${found.how})`
      : `NO PREVIEW DEPLOYMENT EXISTS FOR THIS REPO — ${row.repo} is not a Cloudflare Pages site (a Workers repo deploys only on land), so there is no branch URL to open. The PR, the screenshots and the validator output below are the preview.`,
    "",
    ...(placeholders.length ? [`It ships with ${placeholders.length} placeholder${placeholders.length === 1 ? "" : "s"}: ${placeholders.join("; ")}.`, ""] : []),
    "SCREENSHOTS", ...((proof.screenshots ?? []).map((p) => `- ${p}`)), "",
    "VALIDATORS", ...((proof.validators ?? []).map((v) => `- ${v}`)), `- passed: ${proof.validators_passed === true ? "yes" : "NOT RECORDED"}`, "",
    "REPLY \"approved\" TO LAND IT (on green). Reply \"changes: …\" to hold it. Reply exactly \"approved to production\" only if you mean to ship the placeholders as they are — that is recorded as your instruction.",
    "", waitDetail("PREVIEW_APPROVAL", { what: found?.url ?? row.pr_url }),
    "", "— Danielle, Technical Program Manager",
  ].join("\n");
  // R18: the screenshots ride on the email (attached up to 10 MB, the rest named with where they are).
  const messageId = await email(subject, text, filesAt(screenshotPaths(proof, row)), null, { layout: "approve", ref: String(row.id).toLowerCase(), why: `A preview of the ${row.repo} change you asked for is ready`, act: "Reply approved to make it live, or changes: and what to change" });
  if (!messageId) { await release(row, "preview ready but the email could not be sent; will retry next tick", log); say("NAMED STOP [PREVIEW_NOT_SENT] Resend refused every sender; the claim is released."); return; }
  const r = await api(`/${row.id}/preview`, { device_id: DEVICE, preview_url: found?.url ?? null, preview_message_id: messageId, run_log: log });
  if (!r.ok) say(`NAMED STOP [PREVIEW_NOT_RECORDED] ${r.status} ${r.error ?? ""} — the preview was emailed and Boss OS was not told.`);
  else say(`previewed: ${found?.url ?? "(no deployment; PR + screenshots)"}; waiting on her second word.`);
}

/**
 * ─── THE SHARED REVIEWER BEFORE ANYTHING LANDS (grid row 6f, owner 19 Nov 2026: "the veteran of 20
 * years where nothing looks and feels and sounds like AI created it") ───────────────────────────────
 *
 * Danielle never grades her own build. When the checks go green on a change that shows a person
 * something (a preview deployment, or the screenshots her build took at 390 px and desktop), the one
 * shared reviewer (ship-review.mjs) judges that real output, once per PR head. PASS puts the
 * `Ship-ready: PASS — …` line in the PR body, where ~/bin/land reads it; FAIL is a red check: the
 * findings go back to BUILD as the rework brief, like any failing check. A reviewer that could not run
 * leaves the change waiting for the next tick, never landed unreviewed.
 * Returns { state: "pass" | "fail" | "none" | "unavailable", lines, why }.
 */
export function shipReviewArgs(row, { previewUrl = null, shots = [], out }) {
  const target = previewUrl ?? shots.join(",");
  return [join(HERE, "ship-review.mjs"), "--kind", previewUrl ? "page" : "images", "--target", target,
    "--builder", `Danielle's repo lane, change ${row.id}`, "--subject", `repo-change:${row.repo}#${row.pr_number}`,
    "--pr", `seq23/${row.repo}#${row.pr_number}`, "--out", out];
}

function shipReviewFor(row, run = spawnSync) {
  const shots = screenshotPaths(row.proof ?? {}, row).filter((p) => /\.(png|jpe?g|webp)$/i.test(p) && existsSync(p));
  const preview = previewUrlFor(row.repo, row.branch ?? `refs/pull/${row.pr_number}/head`, row.pr_number, 0);
  if (!preview && !shots.length) return { state: "none", lines: [], why: "nothing a person sees: no preview deployment and no screenshots in the build's proof" };
  const head = run("gh", ["pr", "view", String(row.pr_number), "--repo", `seq23/${row.repo}`, "--json", "headRefOid", "-q", ".headRefOid"], { encoding: "utf8" });
  const sha = String(head.stdout ?? "").trim().slice(0, 12) || "unknown";
  const out = join(WORK_ROOT, row.id, `ship-review-${sha}`);
  const done = readJson(join(out, "verdict.json"));
  if (done?.verdict) return { state: done.verdict === "PASS" ? "pass" : "fail", lines: [done.line, ...(done.findings ?? []).map((f, i) => `${i + 1}. ${f.where ? `[${f.where}] ` : ""}${f.what}`)], why: "reviewed this head already" };
  const r = run(process.execPath, shipReviewArgs(row, { previewUrl: preview?.url ?? null, shots, out }), { encoding: "utf8", env: process.env, timeout: 30 * 60_000, maxBuffer: 16 << 20 });
  const lines = String(r.stdout ?? "").split("\n").filter((l) => /^(Ship|Launch)-ready:|^\d+\. /.test(l));
  if (r.status === 0) return { state: "pass", lines, why: "" };
  if (r.status === 1) return { state: "fail", lines, why: "" };
  return { state: "unavailable", lines, why: (String(r.stderr ?? "").match(/NAMED STOP \[[A-Z_]+\][^\n]*/) ?? [`ship-review exited ${r.status}`])[0] };
}

/**
 * WHAT THE LAND PHASE STARTS FROM (1 Jan 2027: green PRs 1292 and 1293 stopped READS_MISSING, since `land` asks for
 * the expert's, buyer's and lawyer's reads and nobody in the lane wrote them). A PR already merged is settled as
 * merged; `land` then only finishes its main run and deploy. An open one takes its reads from the judge Simone and Noelle already land through
 * (`lib/agent-land-judge.mjs`): a fresh tool-less model reads the whole diff at this head, never the builder or the
 * land phase. What it refuses is owed to a reviewer or the owner. It is asked here, now, so no file a build could
 * have written is ever read back as a review.
 * Returns { state: "merged", sha } | { state: "reads", head, reads } | { state: "refused" | "closed" | "unread", why }.
 */
/** How many times a landing waits for an answer before it fails by name: each try can cost a model call. */
export const MAX_UNANSWERED = 5;
export function landStart(row, repo, repoPath, { run = spawnSync, judge = judgeDiffNow } = {}) {
  const slug = row.github_repo ?? `${GRID_OWNER}/${repo}`;
  const at = `${slug}#${row.pr_number}`;
  const unread = (why) => ({ state: "unread", why: `NAMED STOP [READS_REVIEW_OWED] ${at} has no independent review to give \`land\` its reads: ${why}. The lane's judge owes it and is asked again on the next tick. Nothing was landed.` });
  const sh = (cmd, args) => {
    const r = run(cmd, args, { cwd: repoPath, encoding: "utf8", timeout: 120_000, maxBuffer: 32 << 20 });
    return r.status === 0 ? String(r.stdout) : null;
  };
  let pr = null;
  try { pr = JSON.parse(sh("gh", ["pr", "view", String(row.pr_number), "--repo", slug, "--json", "state,title,body,labels,headRefOid,baseRefName,mergeCommit"])); } catch { /* unreadable */ }
  if (pr?.state === "MERGED" && pr.mergeCommit?.oid) return { state: "merged", sha: pr.mergeCommit.oid };
  if (pr?.state === "CLOSED") return { state: "closed", why: `${at} was closed without merging, so there is nothing to land. Nothing was landed.` };
  if (pr?.state !== "OPEN") return unread(pr?.state ? `GitHub shows the pull request ${pr.state}` : "the pull request could not be read");
  const head = String(pr.headRefOid ?? "");
  const refused = ({ code, why }) => ({ state: "refused", why: `a reviewer or Sequoia owes the review of ${at} at ${head.slice(0, 12)}: the lane's judge will not give its reads (${code}: ${why}). Nothing was landed. Once they land it, retry this change and it settles as merged.` });
  const byBody = bodyStop({ labels: pr.labels ?? [], body: pr.body });
  if (byBody) return refused(byBody);
  if (sh("git", ["fetch", "--no-tags", "--quiet", "origin", `+refs/heads/${pr.baseRefName}:refs/land-reads/base`, `+refs/pull/${row.pr_number}/head:refs/land-reads/pr`]) === null) return unread("its head could not be fetched");
  if (sh("git", ["rev-parse", "refs/land-reads/pr"])?.trim() !== head) return unread("its head moved while it was read");
  const base = sh("git", ["merge-base", "refs/land-reads/base", head])?.trim();
  const names = base ? sh("git", ["diff", "--no-renames", "--name-status", "-z", base, head]) : null;
  const diff = base ? sh("git", ["diff", "--no-renames", "--no-ext-diff", "--no-textconv", base, head]) : null;
  const files = names === null ? null : changedFiles(names);
  if (!files || diff === null) return unread("its diff could not be read");
  const verdict = judge({ repo, title: pr.title, body: pr.body, files, diff });
  if (!verdict.ok) return verdict.code === "LAND_CLASS_UNCHECKED" ? unread(verdict.why) : refused(verdict);
  // The reads ride inside one double-quoted shell argument, and they are a model's words about a diff.
  return { state: "reads", head, reads: verdict.reads.replace(/["`$\\!]/g, "") };
}

/** Ask gh about a PR's checks, record the answer, and — on green — claim and run LAND now. */
async function watchChecks(row, log, waitMinutes) {
  const deadline = Date.now() + waitMinutes * 60_000;
  let since = Number.isFinite(Number(row.built_at)) && Number(row.built_at) > 0 ? Number(row.built_at) : null;
  let prWorkflows;
  for (;;) {
    let verdict = checksFor(row.repo, row.pr_number);
    if (verdict.state === "none") {
      since ??= prCreatedAt(row.repo, row.pr_number) ?? Date.now();
      if (prWorkflows === undefined) prWorkflows = prChecksExpected(row);
      verdict = noChecksVerdict({ prWorkflows, since, proof: row.proof });
    }
    say(`checks on ${row.pr_url}: ${verdict.state} — ${verdict.detail}`);
    if (verdict.state === "green") {
      const review = shipReviewFor(row);
      say(`ship-ready review: ${review.state}${review.why ? ` (${review.why})` : ""}`);
      if (review.state === "unavailable") {
        await api(`/${row.id}/checks`, { state: "pending", detail: `checks green; the ship-ready review could not run yet: ${review.why}` });
        return;
      }
      if (review.state === "fail") verdict = { state: "red", detail: `The checks are green, but the ship-ready review FAILED: a fresh reviewer looked at the real output and would not ship it. Fix every finding at source:\n${review.lines.join("\n")}` };
    }
    if (verdict.state === "green") {
      const r = await api(`/${row.id}/checks`, { state: "green", detail: verdict.detail });
      if (!r.ok) { say(`NAMED STOP [GREEN_NOT_RECORDED] ${r.status} ${r.error ?? ""}`); return; }
      if (r.data?.phase !== "land") { say(`green recorded on ${row.id}; ${r.data?.phase === "previewing" ? "waiting on her second word" : r.data?.phase}.`); return; }
      const claim = await api(`/${row.id}/claim`, { device_id: DEVICE });
      if (!claim.ok) { say(`land not claimed now: ${claim.error ?? claim.status}`); return; }
      await runPhase(claim.data);
      return;
    }
    if (verdict.state === "red") {
      /*
       * RED CHECKS ARE DANIELLE'S REWORK (owner, 2 Nov 2026: "I'd rather Danielle have not asked me
       * anything and just fixed it all"). Any change — hers or a repair — goes back to BUILD on its own
       * PR with the failing output as the brief, up to MAX_REWORKS. Past it: a repair is recorded on
       * the change (Systems page), never emailed; her own request gets today's stop email.
       */
      const plan = redChecksPlan(row);
      if (plan.action === "rework") {
        const output = failedCheckOutput(row.repo, row.pr_number);
        const r = await api(`/${row.id}/checks`, { state: "red", rework: true, detail: `${verdict.detail}${output ? `\nFailing output:\n${output}` : ""}` });
        if (r.ok) {
          // The next build starts fresh on the same branch and PR: the previous build's outputs are not the fix.
          for (const f of ["build.json", "build.json.reported", "continuations-build.json"]) spawnSync("rm", ["-f", join(WORK_ROOT, row.id, f)]);
          say(`REWORK ${r.data?.rework_count ?? "?"}/${MAX_REWORKS} for ${row.id}: checks red on ${row.pr_url} — back to build with the failing output as the brief.`);
          return;
        }
        say(`red-checks rework not recorded (${r.status} ${r.error ?? ""}); ${isRepair(row) ? "recording the stop" : "stopping to the owner instead"}.`);
      }
      if (isRepair(row)) { await fail(row, "CHECKS_RED", `the checks on ${row.pr_url} went red after ${Number(row.rework_count ?? 0)} rework(s): ${String(verdict.detail ?? "").slice(0, 300)}`, log); return; }
      const stop = {
        reason: stopWords("CHECKS_RED"),
        happened: `The checks on the ${row.repo} change went red, so I did not make it live.`,
        did: `I left the change open for a fix (${row.pr_url}) and kept a record of ${failedChecksWords(verdict.detail)}.`,
      };
      const r = await api(`/${row.id}/checks`, { state: "red", detail: verdict.detail, stop });
      if (!r.ok) say(`NAMED STOP [RED_NOT_RECORDED] ${r.status} ${r.error ?? ""}`);
      return;
    }
    if (verdict.state === "none") {
      if (isRepair(row)) { await fail(row, "NO_CHECKS", `no checks ran on ${row.pr_url}: ${verdict.detail}`, log); return; }
      const stop = {
        reason: stopWords("NO_CHECKS"),
        happened: `No checks ran on the ${row.repo} change, so there was nothing green to make it live on.`,
        did: `I held it before going live and left the pull request open (${row.pr_url}). Trying again with "add checks to the repo" fixes it.`,
      };
      await api(`/${row.id}/failed`, { failure: `NAMED STOP [NO_CHECKS] ${verdict.detail}`, run_log: log, stop });
      return;
    }
    await api(`/${row.id}/checks`, { state: "pending", detail: verdict.detail });
    if (Date.now() > deadline) { say(`checks still ${verdict.state}; the next tick will look again.`); return; }
    await new Promise((r) => setTimeout(r, 60_000));
  }
}

// ─── main ─────────────────────────────────────────────────────────────────────

/** The queue path, naming the finished builds this Mac has not reported: they take no repair build slot. */
export function withUnreported(queuePath, root = WORK_ROOT) {
  let names = [];
  try { names = readdirSync(root); } catch { return queuePath; }
  const ids = names.filter((id) => /^rc_[a-z0-9]+$/i.test(id)
    && existsSync(join(root, id, "build.json")) && !existsSync(join(root, id, "build.json.reported")));
  return ids.length ? `${queuePath}${queuePath.includes("?") ? "&" : "?"}unreported=${ids.join(",")}` : queuePath;
}

async function tick(basePath, overnight) {
  const queuePath = withUnreported(basePath);
  const list = await api(queuePath);
  if (!list.ok) stop(6, "QUEUE_UNREADABLE", `${list.status} reading ${queuePath}`);
  if (overnight && list.data.scope !== "live-outcome-repairs") {
    stop(6, "QUEUE_SCOPE_UNAVAILABLE", "the server has not confirmed the live repair filter");
  }
  const { claimable, waiting } = list.data;
  for (const w of waiting.filter((x) => x.phase === "landing" || x.phase === "previewing")) {
    const full = await api(`/${w.id}`);
    if (full.ok && full.data?.pr_number) await watchChecks(full.data, null, 0);
  }
  const again = await api(queuePath);
  const todo = again.ok && (!overnight || again.data.scope === "live-outcome-repairs") ? again.data.claimable : claimable;
  if (todo.length) say(`${todo.length} claimable: ${todo.map((t) => `${t.id}:${t.phase}`).join(", ")}`);
  for (const item of todo) count.owe(`${item.id}:${item.phase}`);
  if (todo.length) countLine(); // before the work, so a run cut off in the middle reads short
  for (const item of todo) {
    const claim = await api(`/${item.id}/claim`, { device_id: DEVICE });
    if (!claim.ok) { say(`not claimed ${item.id}: ${claim.error ?? claim.status}`); continue; }
    const before = setAside;
    const key = `${item.id}:${item.phase}`;
    count.start(key);
    await runPhase(claim.data);
    if (setAside === before) count.finish(key);
    countLine();
  }
  return { todo, waiting };
}

export async function supersedeChange(id, reason, request = api) {
  if (!/^rc_[a-z0-9]+$/.test(id ?? "") || !reason?.trim() || reason.length > 600) {
    throw new Error('Use --supersede <change id> --reason "<what completed the work>" (up to 600 characters).');
  }
  const path = `/${id}`;
  const before = await request(path);
  if (!before.ok || before.data?.id !== id || typeof before.data.phase !== "string") {
    throw new Error(`Could not read ${id} (${before.status ?? "unreadable response"}).`);
  }
  if (before.data.phase === "done") {
    return `OUTPUT superseded ${id}: done (${before.data.superseded_reason || "already recorded as done"})`;
  }
  const result = await request(`${path}/supersede`, { reason: reason.trim() });
  if (!result.ok) throw new Error(`Boss OS refused to supersede ${id} (${result.status}): ${result.error ?? "no reason returned"}`);
  const after = await request(path);
  if (!after.ok || after.data?.id !== id || after.data.phase !== "done" || after.data.superseded_reason !== reason.trim()) {
    throw new Error(`Could not verify that Boss OS closed ${id} with the supplied reason.`);
  }
  return `OUTPUT superseded ${id}: done`;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--supersede")) {
    try {
      const id = args[args.indexOf("--supersede") + 1];
      const reasonIndex = args.indexOf("--reason");
      const reason = reasonIndex === -1 ? undefined : args[reasonIndex + 1];
      const output = await supersedeChange(id, reason, async (path, body) => {
        if (!cookie) await unlock();
        return api(path, body);
      });
      console.log(output);
      return;
    } catch (error) {
      stop(1, "SUPERSEDE_FAILED", error?.message ?? String(error));
    }
  }
  DEVICE = resolveDeviceId();
  if (!DEVICE) stop(3, "NO_DEVICE_ID", missingDeviceIdMessage());
  if (!existsSync(PROMPT_FILE)) stop(5, "NO_PROMPT_FILE", PROMPT_FILE);
  await unlock();

  const overnight = process.argv.includes("--live-outcome-repairs");
  const queuePath = overnight ? "/claimable?scope=live-outcome-repairs" : "/claimable";
  let ran = false;
  while (true) {
    const { todo, waiting } = await tick(queuePath, overnight);
    if (todo.length) ran = true;
    if (overnight && (todo.length || waiting.some((row) => row.phase === "landing"))) {
      // The wrapper bounds this run to the heavy window. Wait for CI or the
      // next phase without opening a model or polling unrelated change rows.
      await new Promise((resolve) => setTimeout(resolve, 60_000));
      continue;
    }
    if (ran) return;
    for (const w of waiting) say(`waiting: ${w.id} (${w.repo ?? "package"}) ${w.phase} — ${w.why}`);
    countLine();
    console.error("NAMED STOP [NOTHING_CLAIMABLE] no repo change is waiting for this Mac.");
    process.exit(NOTHING_CLAIMABLE);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(`REPO CHANGE LANE FAILED: ${err?.stack ?? err}`); process.exit(1); });
}
