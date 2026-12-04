#!/usr/bin/env node
/**
 * A STOPPED RUN CARRIES ITS REASON (4 Dec 2026).
 *
 * Every Claude start on her Mac exited 1 within two seconds from 00:16 to 06:20 Central. Simone's three
 * daily units failed as "RUN_EXIT_1" and the repair opened on that code alone: Claude had said why, and
 * ai-run's --out had put its words in the session log, which #652's two-place stop decision (launcherStop
 * reading the launcher's empty stdout/stderr; endVerdict holding the log's text and dropping it) never kept.
 *
 * This guard runs the SHIPPED seams and asserts:
 *   1. a launcher exit with no session result carries the engine's own words from the session log;
 *   2. a NAMED STOP in the session log, stderr or stdout is still read as that stop;
 *   3. a session result still rules over a bare launcher exit;
 *   4. Simone's runner sends the reason with /release, and drops a reason holding a credential;
 *   5. the Worker's /release takes `why` and releaseSimone writes it as a 'stopped' event, credential-checked,
 *      and the repair instruction reads it (wiring); the replaced path (launcherStop, endVerdict) is gone.
 * RULE 0: fewer than the six seam cases exercised is a hard failure, never a pass.
 *
 *   node scripts/validate/a-stop-carries-its-reason.mjs
 *   node scripts/validate/a-stop-carries-its-reason.mjs --self-test
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const SAID = "API Error: 401 authentication_error - Please run /login";
const SECRET = "sk-ant-api03-" + "Q".repeat(40);

const CASES = [
  { name: "exit 1, words only in the session log", launch: { code: 1, out: "", err: "", log: `{"type":"system","subtype":"init"}\n${SAID}\n` }, code: "RUN_EXIT_1", why: SAID },
  { name: "exit 1, words only on stderr", launch: { code: 1, out: "", err: `${SAID}\n`, log: "" }, code: "RUN_EXIT_1", why: SAID },
  { name: "named stop in the session log", launch: { code: 1, log: "NAMED STOP [TIME_CAP] reached the wall clock" }, code: "TIME_CAP", why: "reached the wall clock" },
  { name: "named stop on stderr", launch: { code: 75, err: "NAMED STOP [PAUSED] seat paused" }, code: "PAUSED", why: "seat paused" },
  { name: "named stop on stdout", launch: { code: 1, out: "NAMED STOP [TIME_CAP] reached" }, code: "TIME_CAP", why: "reached" },
  { name: "a session result rules", launch: { code: 1, log: JSON.stringify({ type: "result", subtype: "success", result: "Checked.\nOUTPUT: 1 done", num_turns: 2 }) }, ok: true },
];

/** The seam over every case; returns problems (empty = pass). */
export function checkSeam(runOutcome) {
  const problems = [];
  let exercised = 0;
  for (const c of CASES) {
    const v = runOutcome(c.launch);
    exercised++;
    if (c.ok) { if (!v?.ok) problems.push(`${c.name}: the session result did not rule (${v?.code})`); continue; }
    if (v?.code !== c.code) problems.push(`${c.name}: read as ${v?.code}, not ${c.code}`);
    if (v?.why !== c.why) problems.push(`${c.name}: the reason is ${JSON.stringify(v?.why)}, not the engine's own words`);
    if (!String(v?.line ?? "").includes(c.why)) problems.push(`${c.name}: the stop line does not carry the reason`);
  }
  if (exercised < 6 || CASES.length < 6) problems.push(`RULE 0: only ${exercised} of 6 seam cases exercised`);
  return problems;
}

/** Simone's runner over a fake Boss OS: the release body carries the reason, and never a credential. */
export async function checkRelease(runSimone) {
  const problems = [];
  const releases = [];
  const api = async (_m, path, body) => {
    if (path === "/release") releases.push(body);
    return path === "/claim" ? { call: { id: "tsk_guard", lease: 1, roster: [], message: { body: "Daily unit.", context: "" } } } : { released: true };
  };
  const run = (log) => async () => ({ log, successful: false, receipts: [], launch: { code: 1, out: "", err: "" } });
  await runSimone({ api, run: run(`${SAID}\n`) });
  if (releases[0]?.code !== "RUN_EXIT_1" || releases[0]?.why !== SAID) problems.push(`the release does not carry the engine's words: ${JSON.stringify(releases[0])}`);
  await runSimone({ api, run: run(`${SAID} ${SECRET}\n`), hasCredential: (t) => t.includes(SECRET) });
  if (!releases[1]) problems.push("the credential case released nothing");
  else if (JSON.stringify(releases[1]).includes(SECRET)) problems.push("a reason holding a credential was sent");
  return problems;
}

/** The Worker carries it to the record, the repair reads it, and the replaced path is gone. */
export function wiring(files) {
  const problems = [];
  const route = files["src/worker/boss/routes/simone.ts"];
  if (!/b\.why/.test(route) || !/why: b\.why/.test(route)) problems.push("routes/simone.ts /release does not take and pass `why`");
  const agent = files["src/worker/boss/agents/simone.ts"];
  if (!/'stopped'/.test(agent) || !/tev_\$\{id\}_stop_\$\{lease\}/.test(agent)) problems.push("releaseSimone does not write the 'stopped' event");
  if (!/containsCredential\(why, env\)/.test(agent)) problems.push("releaseSimone does not credential-check the reason");
  if (!/stop_why/.test(files["src/worker/boss/routes/tasks.ts"])) problems.push("the task feed does not carry stop_why");
  if (!/failedBecause\(t\)/.test(files["scripts/ops/your-day.mjs"])) problems.push("the failed-task repair instruction does not read the reason");
  if (/launcherStop/.test(files["scripts/ops/simone.mjs"])) problems.push("simone.mjs keeps launcherStop beside the seam");
  if (/export function endVerdict/.test(files["scripts/ops/noelle.mjs"])) problems.push("noelle.mjs keeps endVerdict beside the seam");
  return problems;
}

const FILES = ["src/worker/boss/routes/simone.ts", "src/worker/boss/agents/simone.ts", "src/worker/boss/routes/tasks.ts", "scripts/ops/your-day.mjs", "scripts/ops/simone.mjs", "scripts/ops/noelle.mjs"];

async function main() {
  const { runOutcome } = await import("../ops/noelle.mjs");
  const { runSimone } = await import("../ops/simone.mjs");
  const files = Object.fromEntries(FILES.map((f) => [f, read(f)]));
  if (process.argv.includes("--self-test")) {
    // The #652 shape: a bare RUN_EXIT_<n> from the launcher's own streams, the log's words dropped.
    const bare = ({ code, out = "", err = "" }) => {
      const named = `${err}\n${out}`.match(/^\s*NAMED STOP \[([A-Z0-9_]+)\]/m)?.[1];
      const c = named ?? `RUN_EXIT_${code}`;
      return { ok: false, code: c, why: null, line: `NAMED STOP [${c}] the launcher returned no session result` };
    };
    const seamProblems = checkSeam(bare);
    // A runner that releases the bare code, and one that sends the raw words, credential and all.
    const silent = async ({ api }) => { await api("POST", "/claim"); await api("POST", "/release", { id: "tsk_guard", lease: 1, code: "RUN_EXIT_1" }); };
    const leaky = async ({ api, run }) => { await api("POST", "/claim"); const a = await run(); await api("POST", "/release", { id: "tsk_guard", lease: 1, code: "RUN_EXIT_1", why: a.log.trim() }); };
    const silentProblems = await checkRelease(silent);
    const leakyProblems = await checkRelease(leaky);
    const wiringProblems = wiring({ ...files, "scripts/ops/simone.mjs": `${files["scripts/ops/simone.mjs"]}\nexport function launcherStop() {}` });
    const caught = seamProblems.length >= 4 && silentProblems.some((p) => /engine's words/.test(p)) && leakyProblems.some((p) => /credential was sent/.test(p)) && wiringProblems.length > 0;
    if (!caught) { console.error("✗ self-test: the guard did not catch a planted fault", { seamProblems, silentProblems, leakyProblems, wiringProblems }); process.exit(1); }
    console.log(`✓ self-test: the #652 seam (${seamProblems.length} faults), a silent release, a leaking release and a kept launcherStop are all caught`);
    return;
  }
  const problems = [...checkSeam(runOutcome), ...(await checkRelease(runSimone)), ...wiring(files)];
  if (problems.length) { for (const p of problems) console.error(`✗ ${p}`); process.exit(1); }
  console.log(`✓ a stopped run carries its reason: ${CASES.length} seam cases through runOutcome, Simone's release carries it (never a credential), the Worker records it and the repair reads it`);
}

main().catch((e) => { console.error(`✗ ${e?.stack ?? e}`); process.exit(1); });
