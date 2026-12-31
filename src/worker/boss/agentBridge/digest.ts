// What Simone's and Noelle's daily turns see of the Agent Bridge (design 10). Code writes it from fixed fields only: agent name,
// business, state, due time, counts, the flag name and our own task id. No title, brief, message, reason, output or link
// is ever selected here, so no agent's words reach a run that is not a bridge run.
import { AGENTS, ENDED, FLAGS, NOELLE_STOP_CODES, STATES } from "../../../shared/boss/agentBridge.mjs";
import { BUSINESS_MAP, findEntry } from "../../../shared/boss/businessMap.mjs";
import type { Env } from "../env";
import { agentOn, bridgeOn } from "./core";
import { noelleRunTrouble, TRIES, type RunTrouble } from "./noelleRun";

const SHOWN = 20;

const only = (list: readonly string[], value: string | null) => (value && list.includes(value) ? value : "unknown");
const business = (value: string) => (findEntry(value, BUSINESS_MAP) as { key: string } | null)?.key ?? "unknown";
const when = (ms: number) => (Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC` : "unknown");

/** "" while the bridge or that agent's switch is off, so its daily turn is then exactly what it was. */
export const simoneDigest = (env: Env, now = Date.now()): Promise<string> => digest(env, "simone", now);
export const noelleDigest = (env: Env, now = Date.now()): Promise<string> => digest(env, "noelle", now);

function runLines({ givenUp, stopped, idle }: RunTrouble): string[] {
  const named = givenUp.slice(0, SHOWN).map((i) => `${i.kind} ${i.id}`).join(", ");
  const more = givenUp.length > SHOWN ? ` and ${givenUp.length - SHOWN} more` : "";
  return [
    ...(givenUp.length ? [`Not answered after ${TRIES} tries, no longer handed to Noelle: ${named}${more}.`] : []),
    ...(stopped ? [`Noelle's last bridge run stopped: ${only(NOELLE_STOP_CODES, stopped.code)} at ${when(stopped.at)}.`] : []),
    ...(idle ? [`Noelle has had no bridge run in a day while ${idle} ${idle === 1 ? "item waits" : "items wait"}.`] : []),
  ];
}

async function digest(env: Env, reader: "simone" | "noelle", now: number): Promise<string> {
  if (!(await bridgeOn(env.DB)) || !(await agentOn(env, reader))) return "";
  const open = `status NOT IN (${ENDED.map(() => "?").join(",")})`;
  try {
    const [counts, tasks, alerts] = await env.DB.batch<Record<string, string | number | null>>([
      env.DB.prepare(`SELECT status, COUNT(*) AS n FROM agent_bridge_tasks WHERE ${open} GROUP BY status ORDER BY status`).bind(...ENDED),
      env.DB.prepare(`SELECT id, sender, assignee, delegator, business, status, due_at FROM agent_bridge_tasks WHERE ${open} ORDER BY due_at, id LIMIT ${SHOWN}`).bind(...ENDED),
      env.DB.prepare("SELECT flag, task_id, subject, COUNT(*) OVER () AS total FROM agent_bridge_alerts WHERE state = 'open' ORDER BY raised_at, id LIMIT ?").bind(SHOWN),
    ]);
    const total = counts!.results.reduce((sum, r) => sum + Number(r.n), 0);
    const flagged = Number(alerts!.results[0]?.total ?? 0);
    const lines = [
      "AGENT BRIDGE today (written by code: names, states and ids only, never an agent's words).",
      `Open tasks: ${total}${total ? ` (${counts!.results.map((r) => `${only(STATES, String(r.status))} ${Number(r.n)}`).join(", ")})` : ""}.`,
      ...tasks!.results.map((t) => `- ${t.id}: for ${only(AGENTS, String(t.assignee))} from ${only(AGENTS, String(t.sender))}, led by ${only(AGENTS, String(t.delegator))}, ${business(String(t.business))}, ${only(STATES, String(t.status))}, due ${when(Number(t.due_at))}`),
      ...(total > tasks!.results.length ? [`- and ${total - tasks!.results.length} more`] : []),
      `Open flags: ${flagged}.`,
      ...alerts!.results.map((a) => `- ${only(FLAGS, String(a.flag))}${a.task_id ? ` on ${a.task_id}` : ""}${a.subject ? ` about ${only(AGENTS, String(a.subject))}` : ""}`),
      ...(flagged > alerts!.results.length ? [`- and ${flagged - alerts!.results.length} more`] : []),
      ...runLines(await noelleRunTrouble(env, now)),
    ];
    return lines.join("\n");
  } catch (e) {
    console.error("agent_bridge_digest_not_read", e instanceof Error ? e.name : typeof e);
    return "AGENT BRIDGE today: not read, the bridge tables did not answer. Count it as unknown, not as nothing open.";
  }
}
