/**
 * SIMONE WORKSPACE TOOL SCOPES + SEQ23-BOT HELPER (29 Nov 2026 CoS plan, Step 8).
 *
 * Her browser is not here: it is the broker's `browse` tool, lib/simone-browser.mjs (5 Dec 2026). The Playwright
 * MCP wiring that stood here was never attached to any run and was removed.
 * - Workspace tool scopes:
 *     * Calendar: Google Calendar API in Worker code (accept only on her Go? tap)
 *     * Drive / Docs / Sheets: Drive API in Worker code or Workspace MCP WITHOUT Gmail scope
 *       (preserves scripts/validate/gmail-metadata-only.mjs)
 *     * Analytics: GA4 Data API read-only (free, for Step 6 traffic reads)
 * - seq23-bot: prefers vault `GITHUB_BOT_TOKEN` once Sequoia creates the fine-grained token;
 *   never silently spends money or widens permissions.
 */

export const GITHUB_BOT_TOKEN_NAME = "GITHUB_BOT_TOKEN";

/** Free/open-source scopes allowed for Simone's workspace tools (strictly NO Gmail write scope). */
export const WORKSPACE_TOOL_SCOPES = Object.freeze({
  calendar: Object.freeze({ runtime: "worker", access: "read_and_tap_gated_write", note: "Accepts only on her Go? tap." }),
  driveDocsSheets: Object.freeze({ runtime: "worker_or_mac_mcp", access: "drive_docs_sheets_only", gmailScopeAllowed: false }),
  analyticsGa4: Object.freeze({ runtime: "worker", access: "read_only", scope: "https://www.googleapis.com/auth/analytics.readonly" }),
});

/** Resolve GitHub token for Simone/agent broker: prefers seq23-bot `GITHUB_BOT_TOKEN` once provisioned. */
export function resolveGitHubBotToken(env = process.env) {
  const bot = String(env?.[GITHUB_BOT_TOKEN_NAME] ?? "").trim();
  if (bot) return { token: bot, actor: "seq23-bot", source: GITHUB_BOT_TOKEN_NAME };
  return {
    token: null,
    actor: null,
    source: null,
    note: "Waiting on Sequoia to invite seq23-bot and save fine-grained token as vault GITHUB_BOT_TOKEN.",
  };
}
