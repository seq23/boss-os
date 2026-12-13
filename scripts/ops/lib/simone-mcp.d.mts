export declare const GITHUB_BOT_TOKEN_NAME: "GITHUB_BOT_TOKEN";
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
