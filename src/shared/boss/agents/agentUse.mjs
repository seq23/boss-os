// Which of a full agent's powers were really used (parity gap G9, 27 Dec 2026). The list of agents and
// powers is full-agents.json; a use is a successful row in the action log, or, for scheduled runs, a
// finished job record. A power with no log of its own says "no record kept", never "used". Pure.
import REGISTRY from "../full-agents.json" with { type: "json" };
import MAP from "../business-map.json" with { type: "json" };

export const POWERS_TITLE = "Simone’s weekly powers check";
export const POWERS_DAYS = 28;

/** The action-log tool names that are a real use of each power. A power missing here keeps no record. */
export const POWER_TOOLS = Object.freeze({
  web_search: ["WebSearch", "research_last30days"],
  browser: ["browse"],
  email: ["gmail", "read_personal_mail", "search_workspace_mail", "read_workspace_mail", "send_as_simone", "mail_tail"],
  github: ["github"],
  shell: ["Bash"],
  memory: ["read_brain", "edit_brain", "record_constraint"],
  helpers: ["helper", "Agent", "Task"],
  tail_powers: ["open_card", "assign_card", "reopen_card", "replan_card", "close_card", "stop_run", "restart_run", "overrule_card", "file_repair"],
  send_publish: ["send_outreach", "publish_post"],
  calendar: ["calendar", "calendar_free_busy", "calendar_busy", "calendar_agenda", "block_calendar", "edit_calendar_block", "cancel_calendar_block", "create_invite"],
  live_data_write: ["add_record"],
  // Booking its own later work counts beside the job records.
  schedule: ["schedule_work"],
  // Written on the Mac when a land it started reads as landed (scripts/ops/simone/land.mjs), never on a start or a yes.
  land_deploy: ["land_deploy"],
});

/** Powers whose log row only some agents write: the others say "no record kept", never "unused". */
const RECORDED_ONLY_FOR = Object.freeze({ land_deploy: ["simone"] });

const NAMES = {
  web_search: "web search", browser: "browser", signed_in_browser: "signed-in browser", email: "email", github: "GitHub", shell: "shell",
  schedule: "scheduled runs", memory: "memory and brains", helpers: "helpers", second_model: "second model", land_deploy: "shipping code",
  tail_powers: "work card powers", two_lanes: "running off your Mac", send_publish: "sending and publishing", calendar: "calendar",
  live_data_write: "adding to live data",
};
const nameOf = (id) => NAMES[id] ?? String(id).replace(/_/g, " ");

/** "Sat 19 Dec" from a YYYY-MM-DD day. Built from the day itself, so no time zone can move it. */
export function shortDay(day) {
  const d = new Date(`${day}T12:00:00Z`);
  const part = (options) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(d);
  return `${part({ weekday: "short" })} ${part({ day: "numeric" })} ${part({ month: "short" })}`;
}
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The Monday of the week a YYYY-MM-DD day falls in: one powers check a week, even if Monday's run was missed. */
export const weekOf = (day) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));

/**
 * `log`: rows { agent, tool, last } (latest day of a successful call) and `firsts`: rows { agent, first }; either
 * null when the log could not be read. `scheduled`: rows { agent, last } from the job records, or null.
 * Returns { rows, lines }. Lines are what she reads; a check that could not run says so, never "used".
 */
export function agentUse({ today, log, firsts, scheduled, registry = REGISTRY, map = MAP }) {
  const rows = [];
  const lines = [];
  const unread = [];
  const unrecorded = new Set();
  for (const [agent, states] of Object.entries(registry.agents)) {
    const key = agent.toLowerCase();
    const off = (map.agents ?? []).find((a) => a.name === agent)?.status !== "live";
    const first = firsts?.find((r) => r.agent === key)?.first ?? null;
    const since = first && first > addDays(today, -POWERS_DAYS) ? first : addDays(today, -POWERS_DAYS);
    const unused = [];
    for (const { id } of registry.capabilities) {
      const row = { agent, power: id, name: nameOf(id), state: "off", lastDay: null };
      rows.push(row);
      if (off) continue;
      if (states[id]?.state !== "have") { row.state = "not_held"; continue; }
      const tools = !RECORDED_ONLY_FOR[id] || RECORDED_ONLY_FOR[id].includes(key) ? POWER_TOOLS[id] : undefined;
      const logged = () => log?.filter((r) => r.agent === key && tools.includes(r.tool)).map((r) => r.last).sort().at(-1) ?? null;
      let last;
      if (id === "schedule") {
        const job = scheduled?.find((r) => r.agent === key)?.last ?? null;
        last = [job, logged()].filter(Boolean).sort().at(-1) ?? null;
        // Two records can show this one. With either unread, only a use that was seen counts; nothing reads as unused.
        if ((!scheduled || !log) && !(last && last >= since)) {
          row.state = "unread";
          if (!scheduled) unread.push(`when ${agent}'s jobs last ran, because the job records could not be read`);
          continue;
        }
      } else {
        if (!tools) { row.state = "no_record"; unrecorded.add(row.name); continue; }
        // No log rows at all for a live agent is no evidence either way, so nothing is called unused.
        if (!log || !first) { row.state = "unread"; continue; }
        last = logged();
      }
      row.lastDay = last;
      row.state = last && last >= since ? "used" : "unused";
      if (row.state === "unused") unused.push(last ? `${row.name} (last ${shortDay(last)})` : row.name);
    }
    if (off) { lines.push(`${agent} is off, so ${agent}'s powers are not counted.`); continue; }
    if (!log || !firsts) unread.push(`which powers ${agent} used, because the action log could not be read`);
    else if (!first) unread.push(`which powers ${agent} used, because the action log has nothing from ${agent} yet`);
    if (unused.length) lines.unshift(`${agent} has not used these since ${shortDay(since)}: ${unused.join(", ")}.`);
    else if (!rows.some((r) => r.agent === agent && r.state === "unread")) lines.unshift(`${agent} used every power that keeps a record since ${shortDay(since)}.`);
  }
  if (unrecorded.size) lines.push(`No record is kept for these, so they were not checked: ${[...unrecorded].join(", ")}.`);
  return { rows, lines: [...unread.map((line) => `COULDN'T CHECK: ${line}.`), ...lines] };
}
