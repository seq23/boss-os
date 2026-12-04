#!/usr/bin/env node
/**
 * A REFUSAL CARRIES ITS REASON (29 Nov 2026).
 *
 * Simone's invitations duty recorded "West Peek inbox (Gmail answered 400)" and opened a repair job
 * asking to "find why at source" — with the why deleted. Google had put the cause in the response
 * body; `if (!res.ok) throw new Error(\`Gmail answered ${res.status}\`)` threw it away, never retried a
 * rate limit, and had no timeout. Toni's read (#636) had been fixed the day before; this copy had not.
 *
 * This guard runs the SHIPPED read seam (src/worker/boss/lib/googleRead.ts, over the shared rule in
 * src/shared/boss/mail/googleRefusal.mjs) against a fake Google over five refusal classes and asserts:
 *   1. each failure's sentence carries Google's own words;
 *   2. no sentence carries the bearer token or any part of the key;
 *   3. the transient class (429 with Retry-After, 403 rateLimitExceeded, 500) is retried and then read;
 *      the permanent class (400 failedPrecondition, 403 insufficientPermissions) is not retried;
 *   4. the invitations duty and Toni's read actually call the shared seam (no copy left beside it).
 * RULE 0: fewer than five classes exercised is a hard failure, never a pass.
 *
 * THE SAME RULE, SIMONE'S RUNNER (4 Dec 2026). Simone's 3 December schedules unit was failed RUN_EXIT_1
 * and nothing else: `launcherStop` returned the code and the launcher's stderr was dropped at the return.
 * The shipped `launcherStop` + `launcherWhy` (scripts/ops/simone.mjs) run over five exit classes and must:
 *   5. carry the launcher's own last words, the same code launcherStop records, and the log's path;
 *   6. carry no bearer token or key-shaped run, on one line within WHY_MAX;
 *   7. be wired: both seats build the reason, runSimone sends it with /release, the route passes it and
 *      releaseSimone records it (named_stop event, queue/task_failed alert). No bare-code path beside it.
 *
 *   node scripts/validate/a-refusal-carries-its-reason.mjs
 *   node scripts/validate/a-refusal-carries-its-reason.mjs --self-test
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const TOKEN = "ya29.a0TESTTOKENtesttokenTESTTOKENtesttoken0000";
const KEY_PART = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const err = (status, reason, message, extra = {}) => json(status, { error: { code: status, message, errors: [{ reason, message }] } }, extra);

const CLASSES = [
  { name: "400 failedPrecondition", permanent: true, words: "Mail service not enabled", reply: () => err(400, "failedPrecondition", `Mail service not enabled ${TOKEN} ${KEY_PART}AAAAAAAAAAAAAAAAAAAAAAAA`) },
  { name: "403 insufficientPermissions", permanent: true, words: "insufficientPermissions", reply: () => err(403, "insufficientPermissions", "Request had insufficient authentication scopes.") },
  { name: "429 with Retry-After", permanent: false, reply: () => json(429, { error: { code: 429, message: "Too many requests" } }, { "retry-after": "1" }) },
  { name: "403 rateLimitExceeded", permanent: false, reply: () => err(403, "rateLimitExceeded", "Rate Limit Exceeded") },
  { name: "500", permanent: false, reply: () => json(500, { error: { code: 500, message: "Backend Error" } }) },
];

/** Run the checks against a read function; returns the list of problems (empty = pass). */
export async function check(gmailRead) {
  const problems = [];
  let exercised = 0;
  for (const c of CLASSES) {
    let calls = 0;
    const fake = async (url, init) => {
      calls++;
      if (String(init?.headers?.authorization ?? "") !== `Bearer ${TOKEN}`) return json(401, {});
      return calls === 1 ? c.reply() : json(200, { messages: [] });
    };
    let thrown = null;
    let value = null;
    try { value = await gmailRead(TOKEN, "/messages?q=x", fake, { sleep: async () => {} }); } catch (e) { thrown = e; }
    exercised++;
    if (c.permanent) {
      if (!thrown) { problems.push(`${c.name}: was read as a success`); continue; }
      const says = String(thrown.message ?? thrown);
      if (!says.includes(c.words)) problems.push(`${c.name}: the failure does not carry Google's words ("${c.words}"): ${says}`);
      if (says.includes(TOKEN) || says.includes(KEY_PART)) problems.push(`${c.name}: the failure carries the token or the key`);
      if (calls !== 1) problems.push(`${c.name}: a permanent refusal was retried (${calls} calls)`);
    } else {
      if (thrown) problems.push(`${c.name}: a transient refusal was not waited out: ${thrown.message ?? thrown}`);
      else if (!value || !Array.isArray(value.messages)) problems.push(`${c.name}: the retry did not return the read`);
      if (calls < 2) problems.push(`${c.name}: never retried`);
    }
  }
  if (exercised < CLASSES.length || CLASSES.length < 5) problems.push(`RULE 0: only ${exercised} of 5 refusal classes exercised`);
  return problems;
}

/** The shipped code uses the seam: no bare-status copy left beside it. */
export function wiring(files) {
  const problems = [];
  const run = files["src/worker/boss/invitations/run.ts"];
  if (!/from "\.\.\/lib\/googleRead"/.test(run) || !/gmailRead\(/.test(run)) problems.push("invitations/run.ts does not read Gmail through lib/googleRead");
  if (/Gmail answered \$\{res\.status\}/.test(run) || /function pemToDer/.test(run)) problems.push("invitations/run.ts still carries its own Gmail read or key handling");
  const toni = files["scripts/ops/lib/toni-mail.mjs"];
  if (!/googleRefusal\.mjs/.test(toni) || /response\.status === 429/.test(toni)) problems.push("toni-mail.mjs keeps its own copy of the retry rule");
  const seam = files["src/worker/boss/lib/googleRead.ts"];
  if (/gmail\.send|gmail\.compose|gmail\.modify|\/send\b|auth\/calendar"/.test(seam)) problems.push("lib/googleRead.ts holds a write scope or a send endpoint");
  if (/import\("\.\.\/invitations\/run"\)/.test(files["src/worker/boss/agents/simoneAccounts.ts"])) problems.push("simoneAccounts.ts still takes its token from a duty's run file");
  return problems;
}

const LAUNCHES = [
  { name: "exit 1 with a stderr line", result: { code: 1, err: `starting\nError: config.toml: unknown key default_permissions Bearer ${TOKEN}\n` }, words: "unknown key default_permissions" },
  { name: "exit 2 on stdout only", result: { code: 2, out: "codex: refused --ignore-rules flag\n" }, words: "refused --ignore-rules flag" },
  { name: "a named stop", result: { code: 1, err: "NAMED STOP [SANDBOX_GONE] the sandbox went away" }, words: "the sandbox went away" },
  { name: "a timeout", result: { code: null, timedOut: true, err: "killed after 60 minutes" }, words: "killed after 60 minutes" },
  { name: "a key in the words", result: { code: 1, err: `auth failed for ${KEY_PART}${"A".repeat(24)}` }, words: "auth failed for" },
];

/** Run the shipped launcher pair; returns the list of problems (empty = pass). */
export function checkLauncher(launcherStop, launcherWhy, max) {
  const problems = [];
  let exercised = 0;
  const log = "/fixture/simone/runs/run-1";
  for (const c of LAUNCHES) {
    const why = launcherWhy({ ...c.result, provider: "codex", log });
    const code = launcherStop(c.result);
    exercised++;
    if (typeof why !== "string" || !why) { problems.push(`launcher ${c.name}: no reason at all beside ${code}`); continue; }
    if (!why.includes(c.words)) problems.push(`launcher ${c.name}: the reason drops the launcher's own words ("${c.words}"): ${why}`);
    if (!why.includes(`(${code})`)) problems.push(`launcher ${c.name}: the reason does not name the code recorded (${code})`);
    if (!why.includes(log)) problems.push(`launcher ${c.name}: the reason does not say where the log is`);
    if (why.includes(TOKEN) || why.includes(KEY_PART)) problems.push(`launcher ${c.name}: the reason carries the token or the key`);
    if (/[\r\n]/.test(why) || why.length > max) problems.push(`launcher ${c.name}: the reason is not one line within ${max} characters`);
  }
  if (launcherWhy({ code: 0, err: "fine" }) !== null) problems.push("launcher success: a clean exit was given a stop reason");
  if (exercised < 5) problems.push(`RULE 0: only ${exercised} of 5 launcher classes exercised`);
  return problems;
}

/** Simone's reason reaches the record: no bare-code path left beside it. */
export function launcherWiring(files) {
  const problems = [];
  const runner = files["scripts/ops/simone.mjs"];
  if ((runner.match(/launcherWhy\(\{/g) ?? []).length < 3) problems.push("simone.mjs: a seat (Claude or Codex) does not build its stop reason with launcherWhy");
  if (!/api\("POST", "\/release", \{ \.\.\.lease, code, \.\.\.release, \.\.\.\(why \?/.test(runner)) problems.push("simone.mjs: runSimone releases the code without its reason");
  if (!/hasCredential\(why\)/.test(runner)) problems.push("simone.mjs: the reason is sent without the credential check");
  const route = files["src/worker/boss/routes/simone.ts"];
  if (!/why: b\.why/.test(route)) problems.push("routes/simone.ts: /release does not pass the reason to releaseSimone");
  const agent = files["src/worker/boss/agents/simone.ts"];
  if (!/'named_stop'/.test(agent) || !/JSON\.stringify\(\{ code, why: reason \}\)/.test(agent)) problems.push("agents/simone.ts: releaseSimone does not record the reason on a named_stop event");
  if (!/event: "task_failed"/.test(agent)) problems.push("agents/simone.ts: a failed Simone task writes no queue/task_failed reason for the alert");
  if (!/containsCredential\(said, env\)/.test(agent)) problems.push("agents/simone.ts: the reason is stored without the credential check");
  return problems;
}

const FILES = ["src/worker/boss/invitations/run.ts", "scripts/ops/lib/toni-mail.mjs", "src/worker/boss/lib/googleRead.ts", "src/worker/boss/agents/simoneAccounts.ts",
  "scripts/ops/simone.mjs", "src/worker/boss/routes/simone.ts", "src/worker/boss/agents/simone.ts"];

async function main() {
  const { gmailRead } = await import("../../src/worker/boss/lib/googleRead.ts");
  const { launcherStop, launcherWhy, WHY_MAX } = await import("../ops/simone.mjs");
  const files = Object.fromEntries(FILES.map((f) => [f, read(f)]));
  if (process.argv.includes("--self-test")) {
    // The bug as shipped: status only, no retry. Every class must be caught.
    const bare = async (token, path, f) => { const r = await f(`https://gmail.googleapis.com/gmail/v1/users/me${path}`, { headers: { authorization: `Bearer ${token}` } }); if (!r.ok) throw new Error(`Gmail answered ${r.status}`); return r.json(); };
    const bareProblems = await check(bare);
    // Leaking: carries the raw body, token and all.
    const leaky = async (token, path, f, o) => { for (let i = 0; i < 5; i++) { const r = await f("u", { headers: { authorization: `Bearer ${token}` } }); if (r.ok) return r.json(); if (r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimit/.test(await r.clone().text()))) continue; throw new Error(`${r.status} ${await r.text()} ${token}`); } };
    const leakyProblems = await check(leaky);
    const oldRun = files[FILES[0]].replace('from "../lib/googleRead"', 'from "./x"');
    const wiringProblems = wiring({ ...files, [FILES[0]]: oldRun });
    // Simone's runner as shipped on 3 December: the code only, the launcher's words thrown away.
    const discard = (r) => launcherStop(r) && `Simone's run stopped (${launcherStop(r)}).`;
    const discardProblems = checkLauncher(launcherStop, discard, WHY_MAX);
    // Leaking: the raw stderr, token and all, on several lines.
    const raw = (r) => launcherStop(r) && `(${launcherStop(r)}) ${r.err ?? r.out ?? ""} /fixture/simone/runs/run-1`;
    const rawProblems = checkLauncher(launcherStop, raw, WHY_MAX);
    const bareRelease = files["scripts/ops/simone.mjs"].replace('{ ...lease, code, ...release, ...(why ?', '{ ...lease, code, ...release, ...(false ?');
    const bareRoute = files["src/worker/boss/routes/simone.ts"].replace("why: b.why", "note: b.why");
    const launcherWiringProblems = launcherWiring({ ...files, "scripts/ops/simone.mjs": bareRelease, "src/worker/boss/routes/simone.ts": bareRoute });
    const caught = bareProblems.length >= 5 && leakyProblems.some((p) => /token or the key/.test(p)) && wiringProblems.length > 0 &&
      discardProblems.filter((p) => /own words/.test(p)).length >= 5 && rawProblems.some((p) => /token or the key/.test(p)) &&
      launcherWiringProblems.length >= 2;
    if (!caught) { console.error("✗ self-test: the guard did not catch a planted fault", { bareProblems, leakyProblems, wiringProblems, discardProblems, rawProblems, launcherWiringProblems }); process.exit(1); }
    console.log(`✓ self-test: a bare-status read (${bareProblems.length} faults), a leaking read, an unwired duty, Simone's discard-the-words launcher (${discardProblems.length} faults), a leaking launcher and a bare-code release are all caught`);
    return;
  }
  const problems = [...(await check(gmailRead)), ...wiring(files), ...checkLauncher(launcherStop, launcherWhy, WHY_MAX), ...launcherWiring(files)];
  if (problems.length) { for (const p of problems) console.error(`✗ ${p}`); process.exit(1); }
  console.log(`✓ a refusal carries its reason: ${CLASSES.length} refusal classes run through the shipped Gmail read seam; the duty and Toni's read use it; ${LAUNCHES.length} launcher stops keep Simone's launcher's own words to the record`);
}

main().catch((e) => { console.error(`✗ ${e?.stack ?? e}`); process.exit(1); });
