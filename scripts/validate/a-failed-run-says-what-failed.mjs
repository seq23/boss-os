#!/usr/bin/env node
/**
 * A FAILED RUN SAYS WHAT FAILED (5 Dec 2026).
 *
 * Camille's 04:00 Executive Intelligence Report (tsk_m92tveasb0fckgtn) recorded its whole failure as
 * "exit 1", and the repair opened for it asked to "find the cause" with the cause deleted. Both seat
 * adapters chose ONE of stderr / a parse failure / the exit number, so a CLI that exited 1 and said why
 * in its own JSON (Claude Code's `subtype`, its `result`; Codex's last line) was reduced to the number.
 * The 29 Nov 2026 guard (a-refusal-carries-its-reason.mjs) covered the Google read seam only.
 *
 * This guard runs the SHIPPED adapters (claudeCode.mjs, codex.mjs) with an injected spawn — nothing is
 * started, no model is called, nothing is spent — over every failure class, and asserts:
 *   1. no recorded reason is empty, a bare "exit N", or a bare status;
 *   2. each reason carries the CLI's own words or its own error name (and the exit code, last);
 *   3. the kill, the failed start and the unreadable stdout each say which they are;
 *   4. a complete delivery still records no error at all (the 9 Sep 2026 rule);
 *   5. no reason carries a key-shaped token, and the benign Codex stderr line never appears in one;
 *   6. both adapters compose through scripts/lib/seat-failure-reason.mjs, with no second copy of the
 *      old precedence chain beside it.
 * RULE 0: fewer than every class exercised is a hard failure, never a pass.
 *
 *   node scripts/validate/a-failed-run-says-what-failed.mjs
 *   node scripts/validate/a-failed-run-says-what-failed.mjs --self-test
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const KEY = "sk-ant-api03-PLANTEDTESTKEYplantedtestkey0000";

/** Enough of a ChildProcess for the adapters' real bodies. `hang` never closes (the kill class); `fail` emits a start error. */
function fakeSpawn({ stdout = "", stderr = "", code = 0, hang = false, fail = null }) {
  return () => {
    const handlers = {};
    const stream = (text) => ({ on(ev, cb) { if (ev === "data" && text) queueMicrotask(() => cb(text)); return this; } });
    return {
      stdout: stream(stdout),
      stderr: stream(stderr),
      stdin: { end() { return true; } },
      kill() { return true; },
      on(ev, cb) {
        (handlers[ev] ??= []).push(cb);
        if (fail && ev === "error") setTimeout(() => cb(new Error(fail)), 1);
        if (!fail && !hang && ev === "close") setTimeout(() => cb(code), 1);
        return this;
      },
    };
  };
}

const RESULT = (o) => JSON.stringify({ type: "result", total_cost_usd: 0, ...o });

/**
 * Every failure class, per seat. `must` is what the reason has to carry; `old` is what the shipped code
 * recorded before 5 Dec 2026 (used only by --self-test, to prove these checks catch it).
 */
export const CLASSES = [
  // Today's exact shape: exit 1, valid JSON naming its own error, no `result`, empty stderr.
  { seat: "claude", name: "exit 1 with the CLI's own error name only", spawn: { stdout: RESULT({ subtype: "error_during_execution", is_error: true }), code: 1 }, must: ["error_during_execution", "exit 1"], old: "exit 1" },
  { seat: "claude", name: "is_error with the CLI's own words", spawn: { stdout: RESULT({ subtype: "success", is_error: true, result: "API Error: 529 Overloaded" }), code: 1 }, must: ["API Error: 529 Overloaded"], old: "exit 1" },
  { seat: "claude", name: "max turns", spawn: { stdout: RESULT({ subtype: "error_max_turns", is_error: true, num_turns: 40 }), code: 0 }, must: ["error_max_turns", "40 turns"], old: "exit 0" },
  { seat: "claude", name: "stderr only", spawn: { stderr: "Invalid API key · Please run /login", code: 1 }, must: ["Please run /login"], old: "Invalid API key · Please run /login" },
  { seat: "claude", name: "unreadable stdout", spawn: { stdout: "Segmentation fault", stderr: "panic in renderer", code: 1 }, must: ["could not be read", "stdout was not JSON", "panic in renderer"], old: "panic in renderer" },
  { seat: "claude", name: "killed on its time limit", spawn: { hang: true }, must: ["killed after 1s"], old: "stdout was not JSON" },
  { seat: "claude", name: "failed to start", spawn: { fail: "spawn claude ENOENT" }, must: ["could not be started", "ENOENT"], old: "stdout was not JSON" },
  { seat: "claude", name: "a key on stderr", spawn: { stderr: `auth failed for ${KEY}`, code: 1 }, must: ["auth failed"], old: `auth failed for ${KEY}` },
  { seat: "claude", name: "complete delivery", spawn: { stdout: "not json", code: 1 }, delivers: { status: "complete", sections: [] }, must: null, old: null },
  // Codex: the same shape — exit 1, the CLI said why on stdout, nothing on stderr.
  { seat: "codex", name: "exit 1 with the CLI's own last line", spawn: { stdout: "thinking…\nERROR: stream disconnected before completion", code: 1 }, must: ["stream disconnected before completion", "exit 1"], old: "exit 1" },
  { seat: "codex", name: "benign stderr and nothing on stdout", spawn: { stderr: "ERROR: failed to refresh available models: unknown variant `max`", code: 1 }, must: ["stdout was empty"], forbid: ["refresh available models"], old: "stdout was empty" },
  { seat: "codex", name: "stderr only", spawn: { stderr: "Error: Not logged in. Run codex login.", code: 1 }, must: ["Not logged in"], old: "Error: Not logged in. Run codex login." },
  { seat: "codex", name: "killed on its time limit", spawn: { hang: true }, must: ["killed after 1s"], old: "stdout was empty" },
  { seat: "codex", name: "failed to start", spawn: { fail: "spawn codex ENOENT" }, must: ["could not be started", "ENOENT"], old: "stdout was empty" },
  { seat: "codex", name: "a key in its words", spawn: { stdout: `token rejected: ${KEY}`, code: 1 }, must: ["token rejected"], old: "exit 1" },
  { seat: "codex", name: "complete delivery", spawn: { stdout: "", code: 1 }, delivers: { status: "complete", sections: [] }, must: null, old: null },
];

const ENVELOPE = { run_id: "run_guard", task_id: "task_guard", backend_id: "bk_guard", kind: "research", instruction: "x", max_seconds: 1, allowed_paths: ["**"] };

/** A bare status: the reason is nothing but a number, a code or a word. */
const BARE = /^(?:exit\s*-?\d+|-?\d+|failed|error|\s*)$/i;

/** Run every class through the given executors; returns the problems (empty = pass). */
export async function check(executors) {
  const problems = [];
  let exercised = 0;
  for (const c of CLASSES) {
    const run = executors[c.seat];
    const out = await run(
      { envelope: { ...ENVELOPE }, prompt: "p", sentinel: "s", forbidden: [], cwd: "/guard" },
      { spawnImpl: fakeSpawn(c.spawn), readDelivers: async () => (c.delivers ? JSON.stringify(c.delivers) : null) },
      c, // the shipped adapters ignore this; --self-test's planted faults read it
    );
    exercised++;
    const why = out?.error;
    const label = `${c.seat}: ${c.name}`;
    if (c.must === null) {
      if (why !== null) problems.push(`${label}: a complete delivery recorded an error (${why})`);
      continue;
    }
    if (typeof why !== "string" || BARE.test(why.trim())) { problems.push(`${label}: the reason is bare (${JSON.stringify(why)})`); continue; }
    for (const m of c.must) if (!why.includes(m)) problems.push(`${label}: the reason does not carry "${m}": ${why}`);
    for (const f of c.forbid ?? []) if (why.includes(f)) problems.push(`${label}: the reason carries "${f}", which must never be a reason: ${why}`);
    if (why.includes(KEY) || /sk-ant-api03-[A-Za-z0-9]{8,}/.test(why)) problems.push(`${label}: the reason carries a key`);
    if (!/\((?:exit -?\d+|no exit code)\)$/.test(why)) problems.push(`${label}: the exit code is not stated last: ${why}`);
  }
  const want = CLASSES.length;
  const seats = new Set(CLASSES.map((c) => c.seat));
  if (exercised < want || want < 16 || seats.size < 2) problems.push(`RULE 0: only ${exercised} of ${want} failure classes exercised across ${seats.size} seats`);
  return problems;
}

/** Both adapters compose through the one seam; no hand-spelled chain beside it. */
export function wiring(files) {
  const problems = [];
  for (const [path, seat] of [["scripts/sync-agent/backends/claudeCode.mjs", "Claude Code"], ["scripts/sync-agent/backends/codex.mjs", "Codex"]]) {
    const src = files[path];
    if (!/from "\.\.\/\.\.\/lib\/seat-failure-reason\.mjs"/.test(src) || !/seatFailureReason\(/.test(src)) problems.push(`${path}: the ${seat} adapter does not compose its failure through scripts/lib/seat-failure-reason.mjs`);
    if (/`exit \$\{outcome\.exit_code\}`/.test(src)) problems.push(`${path}: a second copy of the old precedence chain (\`exit \${outcome.exit_code}\`) sits beside the seam`);
  }
  return problems;
}

const FILES = ["scripts/sync-agent/backends/claudeCode.mjs", "scripts/sync-agent/backends/codex.mjs"];

async function main() {
  const { claudeCodeExecutor } = await import("../sync-agent/backends/claudeCode.mjs");
  const { codexExecutor } = await import("../sync-agent/backends/codex.mjs");
  const shipped = { claude: claudeCodeExecutor, codex: codexExecutor };
  const files = Object.fromEntries(FILES.map((f) => [f, read(f)]));

  if (process.argv.includes("--self-test")) {
    // Each planted fault runs the shipped adapter, then rewrites what it recorded.
    const planted = (mutate) => {
      const run = async (input, deps, c) => mutate(await shipped[c.seat](input, deps), c);
      return { claude: run, codex: run };
    };
    // The composition as shipped before 5 Dec 2026: one fact chosen, the number alone when the rest was empty.
    const oldProblems = await check(planted((out, c) => ({ ...out, error: c.old })));
    // Leaking: the reason with the key in it.
    const leakyProblems = await check(planted((out) => (out.error === null ? out : { ...out, error: `${KEY} ${out.error}` })));
    // Re-breaking the 9 Sep rule: an error on a complete delivery.
    const naggingProblems = await check(planted((out) => ({ ...out, error: out.error ?? "Claude Code failed. It wrote no deliverable. (exit 1)" })));
    // An adapter that went back to its own chain.
    const unwired = wiring({ ...files, [FILES[1]]: files[FILES[1]].replace('from "../../lib/seat-failure-reason.mjs"', 'from "./x.mjs"') + "\n// `exit ${outcome.exit_code}`" });
    const caught =
      oldProblems.some((p) => /is bare/.test(p)) && oldProblems.length >= 8 &&
      leakyProblems.some((p) => /carries a key/.test(p)) &&
      naggingProblems.some((p) => /complete delivery recorded an error/.test(p)) &&
      unwired.length >= 2;
    if (!caught) { console.error("✗ self-test: the guard did not catch a planted fault", { oldProblems, leakyProblems, naggingProblems, unwired }); process.exit(1); }
    console.log(`✓ self-test: the old one-fact composition (${oldProblems.length} faults), a leaking reason, an error on a complete delivery and an unwired adapter are all caught`);
    return;
  }

  const problems = [...(await check(shipped)), ...wiring(files)];
  if (problems.length) { for (const p of problems) console.error(`✗ ${p}`); process.exit(1); }
  console.log(`✓ a failed run says what failed: ${CLASSES.length} failure classes run through both shipped seat adapters; both compose through the one seam`);
}

main().catch((e) => { console.error(`✗ ${e?.stack ?? e}`); process.exit(1); });
