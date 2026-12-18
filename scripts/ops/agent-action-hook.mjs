#!/usr/bin/env node
/**
 * THE ACTION LOG'S HOOK (goal 1.5, 18 Dec 2026): `node agent-action-hook.mjs <simone|noelle> <run id>`, wired in each agent's
 * permissions file as PreToolUse, PostToolUse and PostToolUseFailure for every tool. Docs read 18 Dec 2026:
 * https://code.claude.com/docs/en/hooks (stdin carries tool_name, tool_input, tool_use_id, hook_event_name; exit 2 on
 * PreToolUse blocks the call and shows stderr to the agent; ANY OTHER failure, and a hook that times out, lets the call RUN).
 * So this hook never waits on the network (it appends one line to a local spool, see lib/agent-actions.mjs) and catches
 * every error itself and exits 2: an outward call (write, send, exec, agent, control, unknown) whose log line cannot be
 * written is refused ACTION_LOG_DOWN; a read or local call goes on and says so on stderr ("unlogged").
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { OUTWARD, decideBuiltin, idOrNull, kindOf, makeRow, outcomeOf, permissionNames } from "../../src/shared/boss/agents/actionCheck.mjs";
import { SPOOL_LIMIT_BYTES, appendRow, backlogBytes } from "./lib/agent-actions.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const stop = (code, why) => `NAMED STOP [${code}] ${why}\n`;

/** Noelle's own hard stops, asked dry (mutate:false): the same judge her guard hook runs, never a second rulebook. */
async function noelleGuard(event) {
  try {
    const { judge } = await import("./noelle-guard.mjs");
    const v = judge(event, { mutate: false });
    return v ? { stop: v.stop } : null;
  } catch { return { stop: "GUARD_UNREAD" }; }
}

/** Returns { code, err }: the exit code and what goes to stderr. Never throws. */
export async function runHook(agent, run, raw, { env = process.env, now = Date.now(), guardOf = noelleGuard, permissions } = {}) {
  let event;
  try { event = JSON.parse(raw); } catch { return { code: 2, err: stop("GUARD_UNREAD", "the hook input was not JSON; the call is refused (fail closed)") }; }
  try {
    const phase = event?.hook_event_name;
    const runId = idOrNull(run) ?? "unknown-run";
    const callId = idOrNull(event?.tool_use_id);
    if (phase === "PreToolUse") {
      const rules = permissionNames(permissions ?? JSON.parse(readFileSync(join(HERE, `${agent}-permissions.json`), "utf8")));
      const guard = agent === "noelle" ? await guardOf(event) : null;
      const v = decideBuiltin(agent, event, { rules, guard });
      const outward = v.kind === "unknown" || OUTWARD.has(v.kind);
      let problem = null;
      if (!callId) problem = "the event carried no call id";
      else {
        try {
          if (outward && backlogBytes(agent, env) > SPOOL_LIMIT_BYTES) throw new Error("the spool has not been sent for a long while");
          appendRow(agent, makeRow({ agent, run_id: runId, call_id: callId, phase: "decision", tool: v.tool, kind: v.kind, target: v.target,
            decision: v.decision, reason: v.reason, outcome: v.decision === "refused" ? "refused" : "unknown" }, now), env);
        } catch (e) { problem = String(e?.message ?? e).slice(0, 120); }
      }
      if (v.decision === "refused") return { code: 2, err: stop(v.reason, `${v.tool} is refused for ${agent} (logged${problem ? ", but the log line could not be written" : ""})`) };
      if (problem && outward) return { code: 2, err: stop("ACTION_LOG_DOWN", `${v.tool} is refused: its action-log line cannot be written (${problem})`) };
      if (problem) return { code: 0, err: `unlogged: ${v.tool} ran without a log line (${problem})\n` };
      return { code: 0, err: "" };
    }
    if (phase === "PostToolUse" || phase === "PostToolUseFailure") {
      const tool = typeof event?.tool_name === "string" ? event.tool_name : "unknown";
      if (!callId) return { code: 0, err: "unlogged: a finished call carried no call id\n" };
      const name = idOrNull(tool) ?? "unknown";
      const row = makeRow({ agent, run_id: runId, call_id: callId, phase: "result", tool: name, kind: kindOf(agent, name), decision: "allowed", reason: null, outcome: outcomeOf(event) }, now);
      try { appendRow(agent, row, env); } catch (e) { return { code: 0, err: `unlogged: the result of ${row.tool} could not be written (${String(e?.message ?? e).slice(0, 120)})\n` }; }
      return { code: 0, err: "" };
    }
    return { code: 2, err: stop("GUARD_UNREAD", `the hook event "${String(phase).slice(0, 30)}" is not one this hook knows`) };
  } catch (e) {
    return { code: 2, err: stop("GUARD_UNREAD", `the action log's check failed (${String(e?.message ?? e).slice(0, 120)}); the call is refused (fail closed)`) };
  }
}

async function main() {
  const [agent, run] = process.argv.slice(2);
  let raw = "";
  try { raw = readFileSync(0, "utf8"); } catch { /* an unreadable stdin is refused below as not JSON */ }
  const { code, err } = agent === "simone" || agent === "noelle"
    ? await runHook(agent, run, raw)
    : { code: 2, err: stop("AGENT_UNKNOWN", "the hook was started without a known agent") };
  if (err) process.stderr.write(err);
  process.exit(code);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
