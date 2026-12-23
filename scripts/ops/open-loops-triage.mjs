#!/usr/bin/env node
/**
 * OPEN LOOPS TRIAGE, ONE RUN (owner, 4 Dec 2026, the 30-day plan: "i like all of this"): the agents' rows
 * (owner "claude") sorted in one pass, never by hand row by row, and never deleted (closing only).
 *
 *   proven     the row's proof_pr carries a passing live verdict (proofVerdict, the rule the Worker's daily
 *              run uses) → closed "<repo> #<n> live check passed <day>: <seen> — <verdict link>"
 *   duplicate  another open row names the same proof_pr or the same title → the newer is closed
 *              "duplicate of <id> (same PR|same title)"; the oldest stays
 *   still real kept; given an agent owner from the roster where one fits: every growth row goes to Noelle
 *              (that section waits on her plan), and the plan file's `owners` (my reading of each row) for
 *              the rest; a row no agent fits stays with Claude
 *   long build the plan file's `long_build` ids get long_build = 1 (her view shows them)
 *
 * The plan file is runtime data, never in this public repo (it holds row titles' meaning):
 *   { "owners": { "<loop id>": "emp_…" }, "long_build": ["<loop id>", …] }
 *
 *   npm run -s vault:run -- node scripts/ops/open-loops-triage.mjs --plan <file> [--dry-run]
 * Prints one line per action, then TRIAGE <n> claude rows: <proven> proven closed, <dup> duplicates closed,
 * <owned> handed to an agent, <long> marked long builds, <kept> kept with Claude, <unread> verdicts unread.
 * Exit 0 · 2 bad arguments or plan · 3 NAMED STOP [TRIAGE_READ_NOTHING] (no open claude row: the wrong list)
 * · 75 NAMED STOP [OPEN_LOOPS_UNREACHABLE] (the list could not be read, or a write failed: it stops there).
 * A verdict GitHub did not return is "unread": that row is kept, never closed on unknown.
 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { isProofPr, proofVerdict } from "../../src/shared/boss/openLoops/openLoops.mjs";
import { triageActions } from "./lib/open-loops-triage.mjs";

function args(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry-run") a.dry = true;
    else if (argv[i] === "--plan") a.plan = argv[++i];
  }
  return a;
}

function readVerdict(pr) {
  const [repo, n] = pr.split("#");
  try {
    const out = execFileSync("gh", ["api", "--paginate", "--slurp", `repos/${repo}/issues/${n}/comments?per_page=100`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60000 });
    return proofVerdict(JSON.parse(out).flat(), pr);
  } catch { return "unread"; }
}

async function main() {
  const a = args(process.argv.slice(2));
  let plan;
  try { plan = JSON.parse(fs.readFileSync(String(a.plan), "utf8")); } catch { console.log("usage: open-loops-triage.mjs --plan <file.json> [--dry-run] (the plan file could not be read)"); return 2; }
  const O = process.env.BOSS_ORIGIN || "https://boss.sequoiataylor.com";
  const stop = (why) => { console.log(`NAMED STOP [OPEN_LOOPS_UNREACHABLE] ${why}`); return 75; };
  let cookie, loops;
  try {
    const u = await fetch(`${O}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE ?? "", jobKey: process.env.BOSS_JOB_KEY }), signal: AbortSignal.timeout(20000) });
    cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
    if (!u.ok || !cookie) return stop(`sign-in answered HTTP ${u.status}`);
    const r = await fetch(`${O}/api/boss/open-loops`, { headers: { cookie }, signal: AbortSignal.timeout(20000) });
    loops = (await r.json().catch(() => ({})))?.data?.loops;
    if (!r.ok || !Array.isArray(loops)) return stop(`the list answered HTTP ${r.status}`);
  } catch (e) { return stop(`could not reach Open Loops (${e?.cause?.code ?? e?.name ?? "error"})`); }
  const mine = loops.filter((l) => l.status === "open" && l.owner === "claude");
  if (!mine.length) { console.log(`NAMED STOP [TRIAGE_READ_NOTHING] ${loops.length} rows read and none is an open Claude row: the wrong list, or already triaged`); return 3; }
  const verdicts = {};
  for (const pr of new Set(mine.map((l) => l.proof_pr).filter(isProofPr))) verdicts[pr] = readVerdict(pr);
  const { acts, tally } = triageActions(loops, verdicts, plan);
  let done = 0;
  for (const x of acts) {
    const line = `${x.act === "close" ? "CLOSE" : "EDIT "} ${x.id} ${JSON.stringify(x.body)}`;
    if (a.dry) { console.log(`[dry-run] ${line}`); continue; }
    const url = x.act === "close" ? `${O}/api/boss/open-loops/${encodeURIComponent(x.id)}/close` : `${O}/api/boss/open-loops/${encodeURIComponent(x.id)}`;
    let r;
    try { r = await fetch(url, { method: x.act === "close" ? "POST" : "PUT", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(x.body), signal: AbortSignal.timeout(20000) }); }
    catch (e) { return stop(`${done} of ${acts.length} written, then ${x.id} could not be written (${e?.cause?.code ?? e?.name ?? "error"})`); }
    if (!r.ok) return stop(`${done} of ${acts.length} written, then ${x.id} answered HTTP ${r.status} (${(await r.text()).slice(0, 200)})`);
    done++; console.log(line);
  }
  console.log(`TRIAGE ${tally.rows} claude rows: ${tally.proven} proven closed, ${tally.dup} duplicates closed, ${tally.owned} handed to an agent, ${tally.long} marked long builds${tally.longPending ? ` (${tally.longPending} more once the long_build column is live: run again after the deploy)` : ""}, ${tally.kept} kept with Claude, ${tally.unread} verdicts unread${a.dry ? " (dry run: nothing written)" : ""}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
