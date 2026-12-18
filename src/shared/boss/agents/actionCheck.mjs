/**
 * THE ACTION LOG'S ONE CHECK (goal 1.5, 18 Dec 2026): every tool call Simone and Noelle make is judged here before it
 * runs and written down after, with what it cost. Pure: the Mac hook (scripts/ops/agent-action-hook.mjs) and the Worker
 * (agents/actionLog.ts) both call it, so the two can never disagree on what a row may hold.
 *
 * THE RULES ARE STRUCTURE, NEVER MEANING: a tool name against the agent's own deny list (its permissions file) and, for
 * Noelle, her guard's named stops. No word list reads what a call "meant". A call whose name or shape cannot be read is
 * refused (never "allowed"), and a Simone named tool that agentTools.json does not list is refused TOOL_UNKNOWN.
 *
 * A ROW HOLDS NO TEXT: ids, a tool name, a kind, a decision with a reason CODE, an outcome and a cost. The same limits are
 * CHECK constraints in migration 0426; `rowProblem` is the Worker's door before them (a lying sender is refused whole).
 */
import REGISTRY from "./agentTools.json" with { type: "json" };
import { dayOf } from "../schedule/clock.mjs";

export const AGENTS = ["simone", "noelle"];
export const KINDS = Object.keys(REGISTRY.kinds);
export const PHASES = ["decision", "result"];
export const DECISIONS = ["allowed", "refused"];
export const OUTCOMES = ["ok", "failed", "refused", "not_run", "unknown"];
export const COST_SOURCES = ["usage_ledger", "none", "unread"];
/** Everything but a read keeps going only while its log line can be written (fail closed). `local` is the run's own scratch. */
export const OUTWARD = new Set(KINDS.filter((k) => k !== "read" && k !== "local"));
export const SIMONE_NAMED = Object.keys(REGISTRY.named.simone);

const ID = /^[A-Za-z0-9._:-]{1,80}$/;
const TOOL = /^[A-Za-z0-9._:-]{1,60}$/;
const REASON = /^[A-Z0-9_]{2,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The kind of a tool: its registry kind, or "unknown" (which is outward). */
export function kindOf(agent, tool, { named = false } = {}) {
  const table = named ? REGISTRY.named[agent] : REGISTRY.builtin[agent];
  return (table && Object.hasOwn(table, tool) ? table[tool] : null) ?? "unknown";
}

/**
 * `{ allow, deny }`: the WHOLE-tool entries in an agent's permissions file. "Edit(~/.claude/**)" denies one path, not the
 * Edit tool, so an entry with a "(" is Claude Code's own to judge and is never read here as a tool-wide refusal.
 */
export function permissionNames(settings) {
  const names = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x === "string" && !x.includes("("));
  return { allow: names(settings?.permissions?.allow), deny: names(settings?.permissions?.deny) };
}

/** A short id token for the `target` column: letters, digits and `._:-`, at most 80, else null (never a sentence). */
export const idOrNull = (v) => (typeof v === "string" && ID.test(v) ? v : null);

/**
 * The verdict on one call, BEFORE it runs: { decision, reason, kind, tool, target }. `guard` is the agent's own hard
 * stop for this event (Noelle's `judge`, dry), already run by the caller: null or { stop }. An unreadable event is refused.
 * A tool the permissions file DENIES is refused here too, so the log carries what the platform would also have refused.
 * A tool that is merely not in the allow list is left to Claude Code's own permission layer (it is not a rule of ours).
 */
export function decideBuiltin(agent, event, { rules = { deny: [] }, guard = null } = {}) {
  const tool = typeof event?.tool_name === "string" ? event.tool_name : "";
  if (!AGENTS.includes(agent)) return { decision: "refused", reason: "AGENT_UNKNOWN", kind: "unknown", tool: "unknown", target: null };
  if (!TOOL.test(tool)) return { decision: "refused", reason: "GUARD_UNREAD", kind: "unknown", tool: "unknown", target: null };
  const kind = kindOf(agent, tool);
  const sub = tool === "Agent" || tool === "Task" ? idOrNull(event?.tool_input?.subagent_type) : null;
  const base = { kind, tool, target: sub };
  if (rules.deny.includes(tool) || rules.deny.some((d) => tool.startsWith(`${d}__`))) return { ...base, decision: "refused", reason: "TOOL_DENIED" };
  if (guard?.stop) return { ...base, decision: "refused", reason: REASON.test(guard.stop) ? guard.stop : "GUARD_STOP" };
  return { ...base, decision: "allowed", reason: null };
}

/** The verdict on one Simone named tool (the Worker's door): a tool the registry does not list is refused. */
export function decideNamed(agent, tool) {
  if (agent !== "simone") return { decision: "refused", reason: "AGENT_UNKNOWN", kind: "unknown", tool: "unknown", target: null };
  if (typeof tool !== "string" || !TOOL.test(tool)) return { decision: "refused", reason: "TOOL_UNKNOWN", kind: "unknown", tool: "unknown", target: null };
  const kind = kindOf(agent, tool, { named: true });
  return kind === "unknown"
    ? { decision: "refused", reason: "TOOL_UNKNOWN", kind, tool, target: null }
    : { decision: "allowed", reason: null, kind, tool, target: null };
}

/** The outcome a Claude Code PostToolUse/PostToolUseFailure event reports. Never "ok" from a missing field. */
export const outcomeOf = (event) => (event?.hook_event_name === "PostToolUse" ? "ok" : event?.hook_event_name === "PostToolUseFailure" ? "failed" : "unknown");

/** What is wrong with one row, or null. The Worker refuses the WHOLE batch on one bad row; nothing here reads meaning. */
export function rowProblem(r, now = Date.now()) {
  if (!r || typeof r !== "object") return "row is not an object";
  if (!AGENTS.includes(r.agent)) return "unknown agent";
  if (typeof r.run_id !== "string" || !ID.test(r.run_id)) return "run_id is not an id";
  if (typeof r.call_id !== "string" || !ID.test(r.call_id)) return "call_id is not an id";
  if (!PHASES.includes(r.phase)) return "unknown phase";
  if (typeof r.tool !== "string" || !TOOL.test(r.tool)) return "tool is not a tool name";
  if (!KINDS.includes(r.kind)) return "unknown kind";
  if (r.agent === "simone" && r.source === "named" && r.decision === "allowed" && kindOf("simone", r.tool, { named: true }) === "unknown") return "a Simone tool that is not listed";
  if (r.target != null && (typeof r.target !== "string" || !ID.test(r.target))) return "target is not an id";
  if (!DECISIONS.includes(r.decision)) return "unknown decision";
  if (r.decision === "refused" ? typeof r.reason !== "string" || !REASON.test(r.reason) : r.reason != null && !REASON.test(String(r.reason))) return "reason is not a code";
  if (!OUTCOMES.includes(r.outcome)) return "unknown outcome";
  if (r.phase === "decision" && r.outcome !== (r.decision === "refused" ? "refused" : "unknown")) return "a decision row's outcome is its verdict";
  if (r.cost_micros != null && !(Number.isSafeInteger(r.cost_micros) && r.cost_micros >= 0 && r.cost_micros < 1e12)) return "cost is not a non-negative amount";
  if (!COST_SOURCES.includes(r.cost_source)) return "unknown cost source";
  if (typeof r.at !== "number" || !Number.isSafeInteger(r.at) || r.at > now + 5 * 60_000 || r.at < now - 40 * 86_400_000) return "time is out of range";
  if (typeof r.day !== "string" || !DAY.test(r.day) || r.day !== dayOf(r.at)) return "day is not the Central day of the time";
  return null;
}

/** One row as the hook and the Worker both build it. `at` is epoch ms; the Central day comes from it, never from the caller. */
export function makeRow(v, at = Date.now()) {
  return {
    agent: v.agent, run_id: v.run_id, call_id: v.call_id, phase: v.phase, tool: v.tool, kind: v.kind, target: v.target ?? null,
    decision: v.decision, reason: v.reason ?? null, outcome: v.outcome, cost_micros: v.cost_micros ?? null,
    cost_source: v.cost_source ?? "none", at, day: dayOf(at),
  };
}
