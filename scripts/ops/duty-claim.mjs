#!/usr/bin/env node
/**
 * "May I run this errand, or is the other runner on it?" — asked by duty-run.sh --claim <mac|cloud>.
 *
 * Her decision on Simone's cloud runner (16 Dec 2026): "cloud first, with the Mac job kept as backup ... a
 * per-errand claim, so the Mac and the cloud never both run the same errand." A duty with two runners asks
 * POST /api/boss/duties/claim after its brief says it is due and before it runs (src/worker/boss/duties/claim.ts):
 *   - claimed                 → exit 0; the claim's key is written to $CLAIM_OUT for duty-ran.mjs to settle;
 *   - the other runner has it → exit 10, one named line: `NAMED SKIP [CLAIMED_BY_<RUNNER>] SKIPPED ...`
 *                               (duty-run.sh takes its skip path; container-job.sh reads SKIPPED as a named skip);
 *   - could not ask           → exit 6, NAMED STOP [CLAIM_UNKNOWN]. An unreachable claim is a failure, never a
 *                               licence to run: running blind is exactly how both sides would do the same errand.
 *
 * CLAIM_ACTION=release gives a claim back (the job said NAMED WAIT, so the period is still open): exit 0 or 6.
 *
 * The passcode comes from the environment (vault:run), never from the command line.
 *
 *   LOCAL_JOB=legal-watch.mjs CLAIM_RUNNER=cloud CLAIM_OUT=/tmp/k npm run vault:run -- node scripts/ops/duty-claim.mjs
 */
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
const RUNNERS = new Set(["mac", "cloud"]);

const at = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "an unknown time");

/** Pure: a claim answer (or a failure) → { code, line, key }. Exported for the test. */
export function plan(result, { localJob, runner }) {
  if (!result.ok) return { code: 6, line: `NAMED STOP [CLAIM_UNKNOWN] ${result.why}. ${localJob} not run: without a claim the ${runner === "mac" ? "cloud" : "Mac"} could be running it too.`, key: null };
  const d = result.data ?? {};
  if (d.claimed === true && typeof d.key === "string" && d.key) {
    return { code: 0, line: `CLAIMED ${localJob} for ${runner} (${d.key}, held until ${at(Number(d.expires_at))}).`, key: d.key };
  }
  if (d.claimed === false && RUNNERS.has(d.held_by)) {
    const what = d.state === "done" ? "already did this period" : `holds this period since ${at(Number(d.since))}`;
    return { code: 10, line: `NAMED SKIP [CLAIMED_BY_${String(d.held_by).toUpperCase()}] SKIPPED ${localJob}: the ${d.held_by === "mac" ? "Mac" : "cloud"} runner ${what}.`, key: null };
  }
  return { code: 6, line: `NAMED STOP [CLAIM_UNKNOWN] Boss OS answered the claim with something unreadable. ${localJob} not run.`, key: null };
}

async function post(body) {
  if (!process.env.BOSS_PASSCODE) return { ok: false, why: "no passcode in this run (it goes through the vault)" };
  try {
    const unlock = await fetch(`${ORIGIN}/api/boss/auth/unlock`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }),
    });
    if (!unlock.ok) return { ok: false, why: `Boss OS refused the passcode (${unlock.status})` };
    const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0];
    const res = await fetch(`${ORIGIN}/api/boss/duties/claim`, {
      method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body),
    });
    if (!res.ok) return { ok: false, why: `the claim was refused (${res.status}: ${(await res.text()).slice(0, 300)})` };
    const { data } = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, why: `Boss OS could not be reached (${err instanceof Error ? err.message : String(err)})` };
  }
}

async function main() {
  const localJob = process.env.LOCAL_JOB ?? "";
  const runner = process.env.CLAIM_RUNNER ?? "";
  if (!localJob || !RUNNERS.has(runner)) {
    console.error(`NAMED STOP [CLAIM_USAGE] duty-claim needs LOCAL_JOB and CLAIM_RUNNER (mac or cloud); got "${localJob}" and "${runner}".`);
    process.exit(2);
  }
  if (process.env.CLAIM_ACTION === "release") {
    const key = process.env.CLAIM_KEY ?? "";
    const r = key ? await post({ local_job: localJob, runner, action: "release", key }) : { ok: false, why: "no claim key to release" };
    if (!r.ok) { console.error(`NAMED STOP [CLAIM_NOT_RELEASED] ${r.why}. The other runner can take ${localJob} once the claim expires.`); process.exit(6); }
    console.log(`RELEASED ${key} (${r.data?.released ? "given back" : "no longer held by " + runner}).`);
    process.exit(0);
  }
  const p = plan(await post({ local_job: localJob, runner }), { localJob, runner });
  (p.code === 6 ? console.error : console.log)(p.line);
  if (p.key && process.env.CLAIM_OUT) writeFileSync(process.env.CLAIM_OUT, p.key);
  process.exit(p.code);
}

// Real paths on both sides, as duty-brief.mjs: through a symlinked checkout a string compare never matches and the
// script would exit 0 having claimed nothing, which duty-run.sh would read as a claim.
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && isMain()) void main();
