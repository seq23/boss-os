import { SIMONE_HAND_OUT_TOOLS } from "./agentBridge.mjs";

/**
 * HER HANDS TURNS: the stopped-work turn (27 Dec 2026), and a follow-up Simone booked herself (simoneSchedule.ts).
 * Their own sources, so they have the helper and the browser without giving the daily run either. Neither holds a mail,
 * calendar, drive or sending tool: the Worker refuses any name not listed here, so a tool added later is refused until it
 * is named. The Mac runner switches its own lane’s web search off (simone.mjs, `walled`), and the browser on these turns
 * is signed out of her accounts (simone-tools.mjs), so no mail page reaches a turn that has a helper or a browser. Their
 * input is ids, codes and her own words, never words somebody else wrote.
 */
export const STUCK_SOURCE = "simone_stuck";
export const BOOKED_SOURCE = "simone_booked";
export const HANDS_SOURCES = Object.freeze([STUCK_SOURCE, BOOKED_SOURCE]);

/** Tries before the owner hears, and the wait between two of them. */
export const STUCK_TRIES = 3;
export const STUCK_AGAIN_MS = 3 * 60 * 60_000;

export const HANDS_TOOLS = Object.freeze(new Set([
  // Records.
  "team", "team_task", "duties", "operations", "scorecard", "read_brain", "google_accounts", "model_routing",
  "kdp", "kdp_publish_attempts",
  // Her hands.
  "github", "helper", "browse",
  // Her own next look (simoneSchedule.ts).
  "schedule_work",
  // Acting on stopped work.
  "pause_failed_duty", "resume_recovered_duty", "retry_team_task", "assign_card", "reopen_card", "replan_card", "close_card",
  "stop_run", "restart_run", "file_repair", "mark_cleared", "cannot_clear",
  // Handing work out on the Agent Bridge: each answers with an id and a state only.
  ...SIMONE_HAND_OUT_TOOLS,
]));

/** An alert turn reads records and files or settles a card: never a helper, browser, send or card mover (panel S2). */
export const ALERTS_UNIT = "alerts";
export const ALERT_TOOLS = Object.freeze(new Set(["team", "team_task", "duties", "operations", "scorecard", "read_brain", "file_repair", "mark_cleared", "cannot_clear"]));


/** What a turn is told about running a stopped repo change again (repoChange/agentRestart.ts). */
export const REPO_RESTART_WORDS = "A stopped repo change runs again with reopen_card or retry_team_task once you have fixed its cause; "
  + "it is her own retry and approves nothing. A RESTART_ code says why one is refused: her hold, a parked repo, a waiting secret, "
  + "a stop that is not the lane's own fault, or two restarts already. replan_card never takes it. Its receipt means queued, not built.";
