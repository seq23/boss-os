import type { WorkerReadingCredentials } from "./router/freeModel";

export interface Env extends WorkerReadingCredentials {
  /** Read-only Cloudflare analytics, for the month's charges (boss/router/cloudflareRead.ts). */
  CLOUDFLARE_ANALYTICS_READ_TOKEN?: string;
  DB: D1Database;
  VAULT: R2Bucket;
  SESSIONS: KVNamespace;
  /** Dot's Agent Bridge sign-in; without it every sign-in route refuses (agentBridge/oauth.ts). */
  OAUTH_KV?: KVNamespace;
  TASKS: Queue<TaskMessage>;
  ASSETS: Fetcher;

  /** Counts refused Agent Bridge tokens (routes/agentBridge.ts), so a flood never writes to D1. */
  BRIDGE_BAD_TOKEN?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  BOSS_OS_VERSION: string;
  DEFAULT_PROVIDER: string;

  /** "cloud" (default) or "private". A cloud runtime never snapshots LOCAL_ONLY tables. */
  BOSS_DOMAIN?: string;
  BOSS_PASSCODE: string;
  /** What scheduled jobs sign in with (auth.ts). Unset: they sign in with the passcode. */
  BOSS_JOB_KEY?: string;
  /** She sets this once, by hand, to save the first Agent Bridge passkey (agentBridge/passkey.ts). Never in a vault. */
  BRIDGE_PASSKEY_SETUP_CODE?: string;
  SESSION_SECRET: string;
  /** WHO MAY INSTRUCT BOSS OS: the owner's addresses, comma list. Absent = nobody (settings/ownerAddresses.mjs). */
  BOSS_EXTRA_OWNER_SENDERS?: string;
  FIREWORKS_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  /**
   * The second frontier provider, for coaching. Optional for the same reason every other key here
   * is: a required binding makes the local harness fail to CONSTRUCT rather than fail honestly at
   * the point of use, and "the key is not set" is a better error than "the Worker would not start".
   */
  OPENAI_API_KEY?: string;
  /** The OpenRouter backend's key (bk_openrouter), passed through by bossMount.toBossEnv. */
  OPENROUTER_API_KEY?: string;
  /** Google Gemini direct, free tier (bk_gemini, 4 Nov 2026). A Worker secret; not set by any migration. */
  GEMINI_API_KEY?: string;
  /** SAM.gov public API key for the gov digest (vault). Absent = NAMED STOP SAM_KEY_MISSING, other feeds run. */
  SAM_GOV_API_KEY?: string;
  /** Brave Search, the second meeting-research route (5 Nov 2026). A Worker secret from the vault; 20 searches a day. */
  BRAVE_SEARCH_API_KEY?: string;
  /** Boss OS's own clock (cron/dispatch.ts): fires the boss-os GitHub jobs by repository_dispatch. Absent → NAMED STOP [CLOUD_CLOCK_NO_TOKEN]. */
  GITHUB_SEQ23_PAT?: string;
  /** One Buffer key per account, read only, by the On and off reader (switches/read.ts). Absent → that queue reads "Not checked". */
  /** JSON {"tt-buffer-01": key, ...}: the TikTok-only Buffer accounts on the account map. */
  BUFFER_TIKTOK_KEYS?: string;
  BUFFER_ACCESS_TOKEN?: string;
  BUFFER_APPROVALPREP_ACCESS_TOKEN?: string;
  BUFFER_BRANDS_ACCESS_TOKEN?: string;
  BUFFER_PEACEBESTILL_ACCESS_TOKEN?: string;
  BUFFER_API_KEY_CAMILLE_ROSE?: string;
  BUFFER_API_KEY_MARCUS_VALE?: string;
  BUFFER_API_KEY_MAYA_REYES?: string;
  BUFFER_API_KEY_NIA_BROOKS?: string;
  /** Service binding to boss-jobs-runner (workers/jobs-runner), the private container runner. Absent = container jobs cannot start (named, alarmed). */
  JOBS_RUNNER?: { fetch: (req: Request) => Promise<Response> };
  /** The boss-os-clock GitHub App (4 Dec 2026, cron/githubApp.ts): its own quota for the clock. */
  BOSS_CLOCK_GITHUB_APP_ID?: string;
  BOSS_CLOCK_GITHUB_APP_PRIVATE_KEY?: string;
  BOSS_CLOCK_GITHUB_INSTALLATION_ID?: string;
  /**
   * The gsc-bot service account, as the vault holds it, so the Worker can create a Gmail DRAFT in
   * her own mailbox on the green button (`wealth/gmailDraft.ts`). One scope, `gmail.compose`, and
   * one endpoint, `drafts.create`; the validators refuse a send scope or a send endpoint on that
   * path. Optional for the reason every other key here is: its absence is a NAMED STOP on the card
   * ("the Worker holds no Google key"), never a Worker that will not start.
   */
  GSC_SERVICE_ACCOUNT_JSON?: string;
  /** R3: AES-256 key (base64, 32 bytes) for keys she emails as `SECRET NAME=value`. Absent → the door fails closed. */
  BOSS_OS_SECRET_HANDOFF_KEY?: string;
  /** The model ledger's machine door (routes/modelLedger.ts): a shared token West Peek Network OS sends as Bearer. Absent → that door refuses. */
  BOSS_LEDGER_TOKEN?: string;
  /** West Peek OS's own machine-door token: pins its ledger calls to the west-peek pool scope (10 Dec 2026). */
  BOSS_LEDGER_TOKEN_WESTPEEK?: string;
  /** One key per product to the two referral doors (outreach/referrals.ts): the Dream Wedding site and A Player Mode. Unset: shut. */
  DW_REFERRAL_TOKEN?: string;
  APM_REFERRAL_TOKEN?: string;
  BOSS_SIMONE_GOOGLE_CLIENT_ID?: string;
  BOSS_SIMONE_GOOGLE_CLIENT_SECRET?: string;
  BOSS_SIMONE_PERSONAL_GOOGLE_ACCOUNT?: string;

  /**
   * Workers AI. A BINDING, not an HTTP client — which is why it needs no key, no hostname, and no
   * entry on the egress allowlist: nothing here calls fetch, so there is no credential that could
   * leak and no host to allow.
   *
   * IT WAS DECLARED IN wrangler.toml AND UNREACHABLE FROM CODE. `[ai] binding = "AI"` has been in
   * both profiles since the port, but this interface never named it and `bossMount.ts` never passed
   * it through — so `credentialState(env, "binding:AI")` reported the binding absent and the
   * Workers AI backend could never be enabled.
   *
   * That is load-bearing rather than cosmetic. Workers AI's included daily allowance is the ONLY
   * genuinely free cloud tier this system has, and the owner's standing instruction is to keep
   * everything as close to $0 as possible. With the binding unreachable, the default FREE_ONLY
   * position had exactly one eligible route — Claude Code on her own Mac — and no free cloud route
   * at all. Found independently by two agents, neither of which owned this file.
   *
   * Optional, because the local test harness and the private runtime both stand up an Env without
   * it, and a required binding would make them fail to construct rather than fail honestly at the
   * point of use. Absent means the backend refuses and says the binding is missing.
   */
  AI?: { run(model: string, inputs: Record<string, unknown>): Promise<unknown> };
  /** Cloudflare Browser Rendering, passed through by bossMount (meeting-prep research reads guests' pages). */
  BROWSER?: Fetcher;
}

export interface TaskMessage {
  taskId: string;
  lane: string;
  attempt?: number;
  /** Drained inside a request's 30-second tail: long work (grounded research) waits for the hourly tick. */
  fromRequest?: boolean;
}

export type Vars = { session: { id: string; issuedAt: number; by?: "passcode" | "job_key" }; tapped?: boolean };
