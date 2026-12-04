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
 * THE MAC LAUNCHER SEAM (4 Dec 2026). Simone's initiatives unit of 3 Dec failed twice as a bare
 * `RUN_EXIT_1` and opened a repair asking to "find the cause" — the same deletion, one seam over: the
 * launcher's own words were in hand and only the exit status reached `tasks.error`. The guard also runs
 * the SHIPPED `launcherStop` (scripts/ops/simone.mjs) over five launcher outcomes (a non-zero exit with a
 * CLI error line, a non-zero exit that printed nothing but left a session event, a timeout, a usage
 * limit, a NAMED STOP line) and the SHIPPED record rule `releaseSimone` stores (`stopRecord`,
 * src/shared/boss/stopReason.mjs), and asserts:
 *   5. every outcome carries a sentence, or is a code that IS its reason (timeout, usage limit);
 *   6. no sentence and no stored record carries a credential value;
 *   7. the stored record of an exit-1 stop carries the launcher's words, and `releaseSimone` stores that
 *      record (not the bare code) while the route passes `why` through.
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

const SECRET = "sk-test-LAUNCHERSECRETVALUE0123456789abcdef";
const ENV = { RESEND_API_KEY: SECRET };
/** The code is itself the reason: no further words are needed for these. */
const SELF_SAYING = new Set(["RUN_TIMED_OUT", "CLAUDE_LIMIT", "CODEX_LIMIT"]);
const LAUNCHES = [
  { name: "exit 1 with a CLI error line", result: { code: 1, out: "", err: `ai-run: lane claude starting\nclaude: error: settings file could not be read` }, code: "RUN_EXIT_1", words: "settings file could not be read" },
  { name: "exit 1 with nothing printed, a session event left", result: { code: 1, out: "", err: "", log: JSON.stringify({ type: "system", subtype: "init" }) + "\n" + JSON.stringify({ type: "error", error: { message: "sandbox could not start" } }) }, code: "RUN_EXIT_1", words: "sandbox could not start" },
  { name: "exit 1 with a credential on stderr", result: { code: 1, out: "", err: `fetch failed key=${SECRET}` }, code: "RUN_EXIT_1", words: null },
  { name: "a timeout", result: { code: null, timedOut: true, out: "", err: "" }, code: "RUN_TIMED_OUT", words: null },
  { name: "a usage limit", result: { code: 76, out: "", err: "Claude usage limit reached" }, code: "CLAUDE_LIMIT", words: null },
  { name: "a NAMED STOP line", result: { code: 2, out: "", err: "NAMED STOP [AI_RUN_MISSING] ai-run is not installed (seq-bin)." }, code: "AI_RUN_MISSING", words: "ai-run is not installed" },
];

/** Run the launcher checks against a launcherStop and a record rule; returns problems (empty = pass). */
export function checkLauncher(launcherStop, stopRecord) {
  const problems = [];
  let exercised = 0;
  for (const l of LAUNCHES) {
    let out;
    try { out = launcherStop(l.result, ENV); } catch (e) { problems.push(`${l.name}: launcherStop threw: ${e?.message ?? e}`); continue; }
    exercised++;
    const code = typeof out === "string" ? out : out?.code;
    const why = typeof out === "string" ? null : out?.why ?? null;
    if (code !== l.code) problems.push(`${l.name}: code ${code}, expected ${l.code}`);
    if (!why && !SELF_SAYING.has(code)) problems.push(`${l.name}: ${code} carries no sentence, and the code alone does not say why`);
    if (l.words && !String(why ?? "").includes(l.words)) problems.push(`${l.name}: the stop does not carry the launcher's words ("${l.words}"): ${why}`);
    const record = stopRecord(code, why);
    if (String(why ?? "").includes(SECRET) || String(record).includes(SECRET)) problems.push(`${l.name}: the sentence or the stored record carries a credential`);
    if (l.words && !String(record).includes(l.words)) problems.push(`${l.name}: the stored record drops the words: ${record}`);
    if (!String(record).startsWith(String(code))) problems.push(`${l.name}: the stored record does not start with its code: ${record}`);
  }
  if (exercised < LAUNCHES.length || LAUNCHES.length < 5) problems.push(`RULE 0: only ${exercised} of ${LAUNCHES.length} launcher outcomes exercised`);
  return problems;
}

/** The Worker stores the record and the route passes the why: no code-only path left beside them. */
export function launcherWiring(files) {
  const problems = [];
  const worker = files["src/worker/boss/agents/simone.ts"];
  if (!/stopRecord\(code, said\)/.test(worker) || !/SIMONE_TOOL_STEPS, record, Number\(zero\)/.test(worker)) problems.push("releaseSimone stores the bare code, not the record with its reason");
  const route = files["src/worker/boss/routes/simone.ts"];
  if (!/why: b\.why/.test(route)) problems.push("POST /simone/release drops the why");
  const mac = files["scripts/ops/simone.mjs"];
  if (!/\{ \.\.\.lease, code, \.\.\.\(why \? \{ why \} : \{\}\)/.test(mac)) problems.push("runSimone releases a code without its why");
  if (/catch\s*\{\s*\n\s*console\.error\("NAMED STOP/.test(mac)) problems.push("simone.mjs still swallows a check's error behind a fixed sentence");
  return problems;
}

const FILES = ["src/worker/boss/invitations/run.ts", "scripts/ops/lib/toni-mail.mjs", "src/worker/boss/lib/googleRead.ts", "src/worker/boss/agents/simoneAccounts.ts",
  "src/worker/boss/agents/simone.ts", "src/worker/boss/routes/simone.ts", "scripts/ops/simone.mjs"];

async function main() {
  const { gmailRead } = await import("../../src/worker/boss/lib/googleRead.ts");
  const { launcherStop } = await import("../ops/simone.mjs");
  const { stopRecord } = await import("../../src/shared/boss/stopReason.mjs");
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
    // The launcher as shipped before 4 Dec 2026: a bare code, the words thrown away; and a record that stores only the code.
    const bareStop = ({ code, err, out, timedOut }) => (timedOut ? "RUN_TIMED_OUT" : code === 76 ? "CLAUDE_LIMIT" : code === 0 ? null
      : (/NAMED STOP \[([A-Z0-9_]+)\]/.exec(`${err}\n${out}`)?.[1] ?? `RUN_EXIT_${code}`));
    const bareLauncher = checkLauncher(bareStop, (code) => code);
    // Leaking: keeps stderr whole, credential and all.
    const leakyLauncher = checkLauncher((r, env) => ({ ...launcherStop(r, env), why: String(r.err || "x") }), stopRecord);
    const oldWorker = files["src/worker/boss/agents/simone.ts"].replace("SIMONE_TOOL_STEPS, record, Number(zero)", "SIMONE_TOOL_STEPS, code, Number(zero)");
    const launcherWiringProblems = launcherWiring({ ...files, "src/worker/boss/agents/simone.ts": oldWorker });
    const caught = bareProblems.length >= 5 && leakyProblems.some((p) => /token or the key/.test(p)) && wiringProblems.length > 0 &&
      bareLauncher.some((p) => /carries no sentence/.test(p)) && leakyLauncher.some((p) => /carries a credential/.test(p)) && launcherWiringProblems.length > 0;
    if (!caught) { console.error("✗ self-test: the guard did not catch a planted fault", { bareProblems, leakyProblems, wiringProblems, bareLauncher, leakyLauncher, launcherWiringProblems }); process.exit(1); }
    console.log(`✓ self-test: a bare-status read (${bareProblems.length} faults), a leaking read, an unwired duty, a code-only launcher (${bareLauncher.length} faults), a leaking launcher and a code-only release are all caught`);
    return;
  }
  const problems = [...(await check(gmailRead)), ...wiring(files), ...checkLauncher(launcherStop, stopRecord), ...launcherWiring(files)];
  if (problems.length) { for (const p of problems) console.error(`✗ ${p}`); process.exit(1); }
  console.log(`✓ a refusal carries its reason: ${CLASSES.length} refusal classes run through the shipped Gmail read seam; the duty and Toni's read use it; ${LAUNCHES.length} launcher outcomes run through Simone's shipped launcherStop and the record releaseSimone stores`);
}

main().catch((e) => { console.error(`✗ ${e?.stack ?? e}`); process.exit(1); });
