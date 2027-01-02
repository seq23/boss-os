import type { WorkerReadingCredentials } from "./boss/router/freeModel";

/** Worker environment bindings. Names must match wrangler.toml. */
export interface Env extends WorkerReadingCredentials {
  /** Read-only Cloudflare analytics, for the month's charges (boss/router/cloudflareRead.ts). */
  CLOUDFLARE_ANALYTICS_READ_TOKEN?: string;
  /** D1 — relational operational truth. */
  WP_OS_DB: D1Database;
  /** R2 — governed binary documents/artifacts only. Optional at runtime; absence degrades cleanly. */
  WP_OS_DOCUMENTS?: R2Bucket;
  /** KV — ephemeral/config/cache only. Never institutional truth. */
  WP_OS_KV?: KVNamespace;
  /** Dot's Agent Bridge sign-in (boss/agentBridge/oauth.ts). */
  OAUTH_KV?: KVNamespace;
  /** Static React client assets (SPA). */
  ASSETS: Fetcher;
  /** local | preview | production */
  WP_OS_ENV: string;
  /**
   * Provider credentials (P16). Names only — values live in the encrypted vault and are
   * injected as Worker secrets by the operator. Absent in every current environment, which is
   * why every external provider path is UNPROVEN — CREDENTIAL GATE. Never log or echo these.
   */
  OPENROUTER_API_KEY?: string;
  GEMINI_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  /** SAM.gov public API key for the gov digest. Passed through by bossMount.toBossEnv; absent = NAMED STOP SAM_KEY_MISSING. */
  SAM_GOV_API_KEY?: string;
  /** "cloud" (default) or "private": a cloud runtime never snapshots LOCAL_ONLY tables. Passed through by bossMount.toBossEnv. */
  BOSS_DOMAIN?: string;
  /** Boss OS's own clock (boss/cron/dispatch.ts): repository_dispatch on seq23/boss-os. Optional: absent is a named stop, never a Worker that will not start. */
  GITHUB_SEQ23_PAT?: string;
  // One per Buffer account; the On and off page only reads their queues.
  BUFFER_TIKTOK_KEYS?: string;
  BUFFER_ACCESS_TOKEN?: string;
  BUFFER_APPROVALPREP_ACCESS_TOKEN?: string;
  BUFFER_BRANDS_ACCESS_TOKEN?: string;
  BUFFER_PEACEBESTILL_ACCESS_TOKEN?: string;
  BUFFER_API_KEY_CAMILLE_ROSE?: string;
  BUFFER_API_KEY_MARCUS_VALE?: string;
  BUFFER_API_KEY_MAYA_REYES?: string;
  BUFFER_API_KEY_NIA_BROOKS?: string;
  /** Service binding to boss-jobs-runner (workers/jobs-runner), the private container runner. Passed through by bossMount.toBossEnv. */
  JOBS_RUNNER?: { fetch: (req: Request) => Promise<Response> };
  /** The boss-os-clock GitHub App (4 Dec 2026, cron/githubApp.ts): its own quota for the clock. */
  BOSS_CLOCK_GITHUB_APP_ID?: string;
  BOSS_CLOCK_GITHUB_APP_PRIVATE_KEY?: string;
  BOSS_CLOCK_GITHUB_INSTALLATION_ID?: string;
  /** Boss OS's frontier coaching backends (passed through by bossMount.toBossEnv). */
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  FIREWORKS_API_KEY?: string;

  /**
   * Cloudflare Workers AI. A platform binding, not a credential. Absent means the cheap tier is unavailable, not that anything is broken.
   */
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  /**
   * The Access service token this firm's own browser authenticates with. Present means a request
   * Access has already vouched for can be mapped onto the read-only browser identity; absent means
   * that capability simply does not exist. Read only by effects/browserClient.ts, for this firm's own host.
   */
  CF_ACCESS_CLIENT_ID?: string;
  /**
   * The other half of the service token. Used ONLY by the browser client, and only when the host it
   * is opening is this firm's own — see isOwnHost(). The Worker's own auth never reads it: Access
   * has already verified both halves before a request reaches us.
   */
  CF_ACCESS_CLIENT_SECRET?: string;

  /**
   * Boss OS only: the gsc-bot service account, so the Worker can create a Gmail draft in the
   * owner's own mailbox on her press (src/worker/boss/wealth/gmailDraft.ts). Passed through by
   * bossMount.ts; nothing in the chassis reads it. Synced by `npm run vault:sync:cloudflare`.
   */
  GSC_SERVICE_ACCOUNT_JSON?: string;

  // ── Browser Rendering (P44) ──
  // Cloudflare's own headless browser, as a binding rather than an HTTP client — so browser tasks
  // need no egress exemption and no third-party credential.
  BROWSER?: Fetcher;
  /** The rate-limit binding for refused Agent Bridge tokens (wrangler.toml). */
  BRIDGE_BAD_TOKEN?: { limit(options: { key: string }): Promise<{ success: boolean }> };

  // ── Boss OS (ported subsystems, mounted at /api/boss) ──
  // Boss OS is single-user and unlocks with a passcode rather than Cloudflare Access, because it
  // has to be reachable from a home-screen install with no identity provider in front of it.
  // Both are Worker secrets; absent means Boss OS stays locked rather than open.
  BOSS_PASSCODE?: string;
  /** What scheduled jobs sign in to Boss OS with, in place of the passcode (32+ random bytes). */
  BOSS_JOB_KEY?: string;
  /** Her own one-time secret for the Agent Bridge passkey. Passed through by bossMount.toBossEnv. */
  BRIDGE_PASSKEY_SETUP_CODE?: string;
  BOSS_SESSION_SECRET?: string;
  /** WHO MAY INSTRUCT BOSS OS: the owner's addresses, comma list. Absent = nobody (settings/ownerAddresses.mjs). */
  BOSS_EXTRA_OWNER_SENDERS?: string;
  /** Her addresses by role, Worker secrets read only through settings/ownerAddresses.mjs. Absent = a NAMED STOP. */
  BOSS_NOTIFY_TO?: string;
  BROKERAGE_MAILBOX?: string;
  BOSS_SIDE_INBOX?: string;
  /** R3 (docs/SERVICE_RULES.md): the Worker secret that encrypts a key she emails. Set from the vault. */
  BOSS_OS_SECRET_HANDOFF_KEY?: string;
  /** The model ledger's machine door (routes/modelLedger.ts): a shared token West Peek Network OS sends as Bearer. Absent → that door refuses. */
  BOSS_LEDGER_TOKEN?: string;
  BOSS_LEDGER_TOKEN_WESTPEEK?: string;
  DW_REFERRAL_TOKEN?: string;
  APM_REFERRAL_TOKEN?: string;
  BOSS_SIMONE_GOOGLE_CLIENT_ID?: string;
  BOSS_SIMONE_GOOGLE_CLIENT_SECRET?: string;
  BOSS_SIMONE_PERSONAL_GOOGLE_ACCOUNT?: string;
  BOSS_OS_VERSION?: string;
  BOSS_DEFAULT_PROVIDER?: string;
}
