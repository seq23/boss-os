/**
 * SIMONE MCP & OPEN-SOURCE TOOL INTEGRATIONS + SEQ23-BOT HELPER (29 Nov 2026 CoS plan, Step 8).
 *
 * - Playwright MCP on Mac (`@playwright/mcp`, Apache-2.0, free) attached to Simone's `browser.mjs`
 *   Chrome profile, with hard stops:
 *     * NEVER type passwords (no password manager)
 *     * NEVER auto-submit payment/checkout, legal/contract, or account-settings pages
 *     * Read form back before Submit
 * - Workspace tool scopes:
 *     * Calendar: Google Calendar API in Worker code (accept only on her Go? tap)
 *     * Drive / Docs / Sheets: Drive API in Worker code or Workspace MCP WITHOUT Gmail scope
 *       (preserves scripts/validate/gmail-metadata-only.mjs)
 *     * Analytics: GA4 Data API read-only (free, for Step 6 traffic reads)
 * - seq23-bot: prefers vault `GITHUB_BOT_TOKEN` once Sequoia creates the fine-grained token;
 *   never silently spends money or widens permissions.
 */

export const PLAYWRIGHT_MCP_PACKAGE = "@playwright/mcp";
export const GITHUB_BOT_TOKEN_NAME = "GITHUB_BOT_TOKEN";

export const PLAYWRIGHT_HARD_STOPS = Object.freeze({
  noPasswordTyping: true,
  readFormBackBeforeSubmit: true,
  blockedSubmitAreas: Object.freeze(["payment", "checkout", "billing", "legal", "contract", "account-settings", "security", "password"]),
});

const BLOCKED_URL_RE = /(?:checkout|billing|payment|pay\.|stripe\.com\/pay|legal|terms|sign|docusign|hellosign|account[-_]?settings|security|password|delete[-_]?account)/i;
const PASSWORD_FIELD_RE = /\b(?:password|passwd|passcode|pin|cvv|cvc|ssn|card[-_]?number)\b/i;

/**
 * Guard for Playwright MCP browser actions on Simone's Mac profile.
 * Returns `{ allowed: true }` or `{ allowed: false, code, reason }`.
 */
export function checkBrowserAction({ url = "", action = "read", fieldType = "", fieldName = "", readBackConfirmed = false } = {}) {
  const act = String(action ?? "").trim().toLowerCase();
  const fType = String(fieldType ?? "").trim().toLowerCase();
  const fName = String(fieldName ?? "").trim().toLowerCase();
  const urlStr = String(url ?? "").trim();

  if (fType === "password" || PASSWORD_FIELD_RE.test(fName)) {
    return { allowed: false, code: "PASSWORD_TYPING_FORBIDDEN", reason: "Simone never types passwords or payment card credentials." };
  }
  if (act === "submit" || act === "click_submit") {
    if (BLOCKED_URL_RE.test(urlStr)) {
      return {
        allowed: false,
        code: "BLOCKED_SUBMIT_PAGE",
        reason: "Auto-submit is blocked on payment, legal, and account-settings pages.",
      };
    }
    if (!readBackConfirmed) {
      return {
        allowed: false,
        code: "READ_BACK_REQUIRED",
        reason: "Simone must read the form values back before submitting.",
      };
    }
  }
  return { allowed: true };
}

/**
 * Build Codex `-c mcp_servers.playwright.*` CLI flags for Mac runs when enabled.
 * Uses Simone's existing Chrome user-data-dir (no passwords stored/typed).
 */
export function playwrightMcpArgs({ userDataDir, enabled = false } = {}) {
  if (!enabled || !userDataDir) return [];
  return [
    "-c", `mcp_servers.playwright.command=${JSON.stringify("npx")}`,
    "-c", `mcp_servers.playwright.args=${JSON.stringify(["-y", PLAYWRIGHT_MCP_PACKAGE, "--user-data-dir", userDataDir])}`,
    "-c", "mcp_servers.playwright.tool_timeout_sec=60",
  ];
}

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
