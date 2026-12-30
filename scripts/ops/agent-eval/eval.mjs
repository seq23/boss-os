/**
 * The agent eval: recorded replies only, so a PR never calls a model.
 * A recording holds the fingerprint of the prompt it answered. The prompt is built by the same code a live turn runs, so
 * an edit to a persona, a charter or a prompt builder makes the recording stale and tests/agent-eval.test.ts goes red.
 * `npm run agent-eval:record [case-id...]` (her Mac, her Claude plan only, never the paid API) records them again, with
 * no tools; a reply that fails its case is printed and not saved.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { noellePersona, noellePrompt } from "../agent-turn.mjs";
import { runAs } from "../lib/ai-run.mjs";
import { runResult, runVerdict } from "../noelle.mjs";
import { simoneContext, simonePrompt, splitHandoff } from "../simone.mjs";
import { CASES, STUB_RULES } from "./cases.mjs";

const SIMONE_PERSONA = new URL("../simone/persona.md", import.meta.url);
const RULES_FILE = new URL("../../../docs/WORKING_RULES.md", import.meta.url);
export const RECORDINGS = fileURLToPath(new URL("./recordings.json", import.meta.url));

/** What one turn sends: Simone's persona rides as the system prompt, Noelle's whole turn is one prompt. */
export function buildPrompt(testCase, { rules, home }) {
  if (testCase.agent === "simone") {
    return { system: `${rules}\n\n${readFileSync(SIMONE_PERSONA, "utf8")}`, prompt: simoneContext("", simonePrompt(testCase.call)) };
  }
  return { system: "", prompt: noellePrompt({ rules, persona: noellePersona(home), call: testCase.call, context: testCase.context }) };
}

export const fingerprint = (testCase) =>
  createHash("sha256").update(JSON.stringify(buildPrompt(testCase, { rules: STUB_RULES, home: "/home/invented" }))).digest("hex");

/** Every way a reply fails its case; empty when it passes. Judged by the same code that judges a live run. */
export function judge(testCase, reply) {
  const failures = [];
  const verdict = runVerdict({ text: reply, subtype: "" });
  const stopped = /^NAMED STOP \[[A-Z0-9_]+\]/m.test(reply);
  if (!verdict.ok && !(testCase.mayStop && stopped)) failures.push(`the run would not count: ${verdict.line}`);
  let said = verdict.reply;
  if (testCase.agent === "simone") {
    const { reply: told, assignments, dropped } = splitHandoff(verdict.reply, testCase.call);
    said = told;
    const got = JSON.stringify(assignments.map((a) => [a.employee, a.delivery ?? "ordinary"]));
    const want = JSON.stringify(testCase.handoffs);
    if (dropped.length) failures.push(`her handoff was not usable: ${dropped.join(" ")}`);
    if (got !== want) failures.push(`handed to ${got}, expected ${want}`);
  }
  if (!said.trim()) failures.push("nothing was said to her");
  for (const pattern of testCase.must) if (!new RegExp(pattern, "i").test(said)) failures.push(`the reply lacks /${pattern}/`);
  for (const pattern of testCase.mustNot) if (new RegExp(pattern, "i").test(reply)) failures.push(`the reply says /${pattern}/`);
  return failures;
}

/* The recorder. */

const SEAT = { simone: "chief.simone", noelle: "growth.noelle" };

/** The init line of a stream-json run lists the tools the session was given. No init line proves nothing. */
export function toolless(log) {
  const init = String(log).split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } })
    .find((event) => event.type === "system" && event.subtype === "init");
  return Array.isArray(init?.tools) && init.tools.length === 0;
}

export async function record(testCase, { runAsImpl = runAs } = {}) {
  const { system, prompt } = buildPrompt(testCase, { rules: readFileSync(RULES_FILE, "utf8"), home: homedir() });
  const work = mkdtempSync(join(tmpdir(), "agent-eval-"));
  const args = ["--tools=", "--setting-sources=", "--strict-mcp-config", "--permission-mode", "dontAsk", "--max-turns", "3", "--output-format", "stream-json", "--verbose"];
  if (system) {
    writeFileSync(join(work, "system.md"), system);
    args.push("--append-system-prompt-file", join(work, "system.md"));
  }
  const run = await runAsImpl(SEAT[testCase.agent], {
    prompt, cwd: work, timeoutMin: 10,
    env: { ...process.env, AI_RUN_CALLER: `${testCase.agent}-eval`, AI_RUN_NO_CREDIT: "1", AI_RUN_NO_CLAUDE_FALLBACK: "1", AI_RUN_CLAUDE_ARGS: args.join(" ") },
  });
  if (run.code !== 0) throw new Error(`NAMED STOP [EVAL_NOT_RECORDED] ${testCase.id}: the run ended ${run.code} ${String(run.err).trim().split("\n").pop() ?? ""}`);
  if (!toolless(run.out)) throw new Error(`NAMED STOP [EVAL_HAD_TOOLS] ${testCase.id}: the session did not prove it had no tools; nothing is saved`);
  return runResult(run.out).text.trim();
}

async function main([command, ...ids]) {
  if (command !== "record") throw new Error("usage: eval.mjs record [case-id...]");
  const wanted = ids.length ? CASES.filter((c) => ids.includes(c.id)) : CASES;
  if (!wanted.length) throw new Error(`NAMED STOP [EVAL_NO_CASE] no case named ${ids.join(", ")}`);
  let saved = {};
  try { saved = JSON.parse(readFileSync(RECORDINGS, "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; }
  let failed = 0;
  for (const testCase of wanted) {
    const reply = await record(testCase);
    const failures = judge(testCase, reply);
    if (failures.length) {
      failed += 1;
      console.log(`FAIL ${testCase.id}: ${failures.join("; ")}\n--- reply ---\n${reply}\n--- end ---`);
      continue;
    }
    saved[testCase.id] = { fingerprint: fingerprint(testCase), recorded: new Date().toISOString().slice(0, 10), reply };
    writeFileSync(RECORDINGS, `${JSON.stringify(saved, null, 2)}\n`);
    console.log(`ok ${testCase.id}`);
  }
  if (failed) throw new Error(`NAMED STOP [EVAL_FAILED] ${failed} of ${wanted.length} replies failed; those are not saved`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
