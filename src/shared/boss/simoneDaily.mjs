/**
 * THE DAILY RUN'S WHOLE REACH (22 Dec 2026). The daily pass can act (a shell, a public draft, her calendar, duties),
 * and anyone can put words in her inbox. So the step that reads that mail cannot act, and the run that can act never
 * receives the words: only facts code has checked. This file is the one list both sides read: the Worker refuses any
 * tool a daily run asks for that is not named here (a tool added later is refused until it is named), and the Mac
 * seals the answers of the tools whose answers carry other people's words. Runs she starts herself are unchanged.
 * Off the list on purpose: `helper` (a shell and the files) and `browse` (a browser signed in to her Google, where
 * her mail opens as a page).
 */

/** Tools whose answers carry other people's words. A daily run gets checked facts from them, never the text. */
export const DAILY_FACT_TOOLS = Object.freeze(["gmail", "search_workspace_mail", "read_workspace_mail", "calendar"]);

/** Everything else a daily run may call. */
export const DAILY_OTHER_TOOLS = Object.freeze([
  // Records.
  "morning", "invitations", "errands", "meeting_prep", "kdp", "kdp_watch", "kdp_publish_attempts", "mail_tail",
  "duties", "commitments", "team", "scorecard", "operations", "team_task", "google_accounts", "read_brain",
  "deal_parties", "list_open_asks", "calendar_free_busy", "calendar_busy", "calendar_agenda",
  // Her documents and public pages.
  "drive", "docs", "sheets", "search_workspace_drive", "read_workspace_drive",
  "github", "research_last30days", "video_notes",
  // Acting within her authority.
  "block_calendar", "edit_calendar_block", "cancel_calendar_block", "log_ask", "set_reminder", "complete_ask",
  "draft_for_her", "route_search_alert", "noelle_control", "set_noelle_control", "note_for_noelle",
  "pause_failed_duty", "resume_recovered_duty", "change_duty", "model_routing", "retry_team_task",
]);

export const DAILY_TOOLS = Object.freeze(new Set([...DAILY_OTHER_TOOLS, ...DAILY_FACT_TOOLS]));

/** Record columns that hold other people's words (an invitation's title, a forwarded subject): blank in a daily run. */
export const DAILY_HIDDEN_COLUMNS = Object.freeze({
  invitations: Object.freeze(["title"]),
  meeting_prep: Object.freeze(["attendee", "title"]),
  mail_tail: Object.freeze(["subject"]),
});
