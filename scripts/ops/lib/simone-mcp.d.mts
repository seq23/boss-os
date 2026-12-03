export declare const PLAYWRIGHT_MCP_PACKAGE: "@playwright/mcp";
export declare const GITHUB_BOT_TOKEN_NAME: "GITHUB_BOT_TOKEN";
export declare const PLAYWRIGHT_HARD_STOPS: {
  readonly noPasswordTyping: true;
  readonly readFormBackBeforeSubmit: true;
  readonly blockedSubmitAreas: readonly string[];
};
export declare function checkBrowserAction(input?: {
  url?: string;
  action?: string;
  fieldType?: string;
  fieldName?: string;
  readBackConfirmed?: boolean;
}): { allowed: true } | { allowed: false; code: string; reason: string };
export declare function playwrightMcpArgs(options?: { userDataDir?: string; enabled?: boolean }): string[];
export declare const WORKSPACE_TOOL_SCOPES: {
  readonly calendar: { readonly runtime: "worker"; readonly access: "read_and_tap_gated_write"; readonly note: string };
  readonly driveDocsSheets: { readonly runtime: "worker_or_mac_mcp"; readonly access: "drive_docs_sheets_only"; readonly gmailScopeAllowed: false };
  readonly analyticsGa4: { readonly runtime: "worker"; readonly access: "read_only"; readonly scope: string };
};
export declare function resolveGitHubBotToken(env?: Record<string, string | undefined>): {
  token: string | null;
  actor: "seq23-bot" | null;
  source: "GITHUB_BOT_TOKEN" | null;
  note?: string;
};
