/**
 * Simone's way into the Agent Bridge. A run whose source is `agent_bridge` holds her bridge tools and nothing else;
 * any other run holds only the four that hand work out and answer with an id and a state, never an agent's words.
 */
import type { Env } from "../env";
import { SIMONE_BRIDGE_TOOLS, SIMONE_HAND_OUT, SIMONE_SOURCE, SIMONE_TOOL_PREFIX } from "../../../shared/boss/agentBridge.mjs";
import { BridgeError } from "./core";
import { callTool } from "./tools";

export async function simoneBridgeTool(env: Env, source: string, tool: string, task: unknown, now = Date.now()) {
  const inBridgeRun = source === SIMONE_SOURCE;
  // In a bridge run a tool that is not a bridge tool has no prefix to take off, so it is on no list.
  const name = tool.startsWith(SIMONE_TOOL_PREFIX) ? tool.slice(SIMONE_TOOL_PREFIX.length) : null;
  const allowed: readonly string[] = inBridgeRun ? SIMONE_BRIDGE_TOOLS : SIMONE_HAND_OUT;
  if (name === null || !allowed.includes(name)) {
    return { ok: false, code: inBridgeRun ? "BRIDGE_RUN_CANNOT_DO_THIS" : "ONLY_IN_A_BRIDGE_RUN" } as const;
  }
  let args: unknown;
  try {
    args = typeof task === "string" ? (task.trim() ? JSON.parse(task) : {}) : (task ?? {});
  } catch {
    return { ok: false, code: "BRIDGE_BAD_INPUT", why: "task must be JSON" } as const;
  }
  try {
    return { ok: true, receipt: `bridge ${name}`, result: await callTool(env, "simone", name, args, now), note: undefined } as const;
  } catch (e) {
    if (!(e instanceof BridgeError)) throw e;
    return { ok: false, code: `BRIDGE_${e.code.toUpperCase()}`, why: e.message } as const;
  }
}
