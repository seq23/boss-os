import { SIMONE_HAND_OUT_TOOLS } from "./agentBridge.mjs";

/**
 * THE DAILY RUN'S WHOLE REACH (22 Dec 2026). The step that reads mail has no tool, and the daily run gets facts code
 * has checked, never the words. This file is the one list both sides read: the Worker refuses any tool a daily run
 * asks for that is not named here (a tool added later is refused until it is named), and the Mac seals the answers of
 * the mail and calendar tools. Runs she starts herself are unchanged. `helper` and `browse` are off the list on purpose.
 */

/** Tools whose answers carry other people's words. A daily run gets checked facts from them, never the text. */
export const DAILY_FACT_TOOLS = Object.freeze(["gmail", "search_workspace_mail", "read_workspace_mail", "calendar"]);

/** Everything else a daily run may call. */
export const DAILY_OTHER_TOOLS = Object.freeze([
  // Records.
  "morning", "invitations", "errands", "email_sends", "meeting_prep", "kdp", "kdp_watch", "kdp_publish_attempts", "mail_tail",
  "duties", "commitments", "team", "scorecard", "operations", "team_task", "google_accounts", "read_brain",
  "list_open_asks", "calendar_free_busy", "calendar_busy", "calendar_agenda",
  // Her documents and public pages.
  "drive", "docs", "sheets", "search_workspace_drive", "read_workspace_drive",
  "github", "research_last30days", "video_notes",
  // Acting within her authority.
  "block_calendar", "edit_calendar_block", "cancel_calendar_block", "log_ask", "set_reminder", "complete_ask", "schedule_work",
  "draft_for_her", "route_search_alert", "noelle_control", "set_noelle_control", "note_for_noelle",
  "pause_failed_duty", "resume_recovered_duty", "change_duty", "model_routing", "retry_team_task",
  "open_card", "assign_card", "reopen_card", "replan_card", "close_card", "stop_run", "restart_run", "overrule_card", "file_repair", "mark_cleared", "cannot_clear", "add_record",
  // Handing work out on the Agent Bridge: each answers with an id and a state only.
  ...SIMONE_HAND_OUT_TOOLS,
]);

export const DAILY_TOOLS = Object.freeze(new Set([...DAILY_OTHER_TOOLS, ...DAILY_FACT_TOOLS]));

/** Record columns that hold other people's words (an invitation's title, a forwarded subject, a reading of support mail): blank in a daily run. */
export const DAILY_HIDDEN_COLUMNS = Object.freeze({
  invitations: Object.freeze(["title"]),
  meeting_prep: Object.freeze(["attendee", "title"]),
  email_sends: Object.freeze(["recipient", "subject", "why"]),
  mail_tail: Object.freeze(["subject"]),
  kdp_watch: Object.freeze(["determination", "next_action"]),
});
