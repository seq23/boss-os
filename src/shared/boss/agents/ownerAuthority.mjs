/**
 * Which of Simone's tool calls change something outside, so that a run started by an email needs her own words for
 * them (FEATURE_RULES "Agents: outward actions need her own words"). The Mac broker and the Worker both read this one
 * list. It reads the shape of the call only, never what anybody meant: meaning is judged by a model
 * (scripts/ops/lib/owner-authority.mjs).
 */

import { SIMONE_HAND_OUT_TOOLS } from "../agentBridge.mjs";

export const OWNER_ASKED = "OWNER_ASKED";

/** Every call of these tools reaches outside, or can (the helper is full-powered), or starts Noelle's sending again. */
const ALWAYS = new Set(["send_outreach", "publish_post", "create_invite", "queue_errand", "helper", "set_noelle_control",
  // Work handed to another agent on the Agent Bridge.
  ...SIMONE_HAND_OUT_TOOLS]);

/**
 * These reach outside for some actions only; the listed actions read and change nothing. `ship` is not gated here:
 * it already refuses without her own words (scripts/ops/simone/land.mjs). An action not listed, or a task that does
 * not parse, needs her words.
 */
const UNGATED = {
  browse: new Set(["open", "read"]),
  github: new Set(["read", "land_status", "ship_status", "ship"]),
};

function actionOf(task, field = "action") {
  try {
    const parsed = typeof task === "string" ? JSON.parse(task) : task;
    return typeof parsed?.[field] === "string" ? parsed[field] : "";
  } catch {
    return "";
  }
}

export function needsHerWords(tool, task) {
  if (ALWAYS.has(tool)) return true;
  // A booking runs later without anyone asking again, so an email's run books, pauses or resumes only on her words.
  if (tool === "schedule_work") return actionOf(task, "op") !== "list";
  return Object.hasOwn(UNGATED, tool) && !UNGATED[tool].has(actionOf(task));
}
