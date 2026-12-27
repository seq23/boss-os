/**
 * THE STUCK-WORK RUN (27 Dec 2026). Its own source, so it has the helper without giving the daily run one. It holds no
 * mail, calendar, drive, browsing or sending tool: the Worker refuses any name not listed here, so a tool added later is
 * refused until it is named. The Mac runner also switches its own lane’s web search off (simone.mjs, `walled`); only
 * the helper reaches the web. Its job lines carry ids and codes, never words somebody else wrote.
 */
export const STUCK_SOURCE = "simone_stuck";

/** Tries before the owner hears, and the wait between two of them. */
export const STUCK_TRIES = 3;
export const STUCK_AGAIN_MS = 3 * 60 * 60_000;

export const STUCK_TOOLS = Object.freeze(new Set([
  // Records.
  "team", "team_task", "duties", "operations", "scorecard", "read_brain", "google_accounts", "model_routing",
  "kdp", "kdp_publish_attempts",
  // Her hands.
  "github", "helper",
  // Her own next look (simoneSchedule.ts).
  "schedule_work",
  // Acting on stopped work.
  "pause_failed_duty", "resume_recovered_duty", "retry_team_task", "assign_card", "reopen_card", "replan_card", "close_card",
  "stop_run", "restart_run", "file_repair", "mark_cleared", "cannot_clear",
]));
