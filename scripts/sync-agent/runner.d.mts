/**
 * Types for the execution runner, which is plain .mjs for the same reason agent.mjs is: it runs as a
 * Node process on the private machine and never passes through the Worker build. Same pattern as
 * agent.d.mts and scripts/validate/no-cross-repo-coupling.d.mts — runnable by node with no build
 * step, and something for the tests and `tsc --noEmit` to check against.
 */
export interface Envelope {
  run_id?: string;
  task_id?: string | null;
  backend_id?: string;
  envelope_id?: string | null;
  approved?: boolean;
  approval_receipt?: string | null;
  kind?: string;
  repo_path?: string;
  allowed_paths?: string[];
  instruction?: string;
  instruction_origin?: string;
  /** The owner's standing rules; placed above the untrusted fence. */
  firm_context?: string;
  verification?: string[];
  forbidden_actions?: string[];
  allowed_kinds?: string[];
  capabilities?: string[];
  credential_ref?: string;
  required_capability?: string;
  max_seconds?: number;
  model?: string;
  [key: string]: unknown;
}

export interface RanCommand {
  cmd: string;
  exit_code: number | null;
}

export interface Violation {
  action: string;
  evidence: string;
}

export interface EvidencePacket {
  run_id: string | null;
  task_id: string | null;
  backend_id: string;
  envelope_id: string | null;
  requested: string;
  status: "succeeded" | "failed" | "refused";
  summary: string;
  files_touched: string[];
  commands: RanCommand[];
  checks_run: { run: number; passed: number; failed: number; detail: Array<{ cmd: string; exit_code: number | null; tail: string }> };
  remaining_risks: string[];
  violations: Violation[];
  rollback_ref: string | null;
  refusal_reason: string | null;
  error: string | null;
  cost_micros: number;
  /** Web searches the seat's own record shows for this run; null when not counted. Observed, never the model's claim. */
  web_searches?: number | null;
  started_at: number | null;
  finished_at: number | null;
  /** Structured output the run wrote to `delivers.json`; null for every ordinary run. */
  delivers: Record<string, unknown> | null;
  /** MARKETS.json as this process observed it before the run started; null when absent. */
  market_data: Record<string, unknown> | null;
  materials_placed: string[];
}

export interface GitState {
  head: string | null;
  branch: string | null;
  upstream: string | null;
  dirty: boolean;
  changed_files: string[];
}

export interface ExecutorInput {
  envelope: Envelope;
  prompt: string;
  sentinel: string;
  forbidden: string[];
  cwd: string;
}

export interface ExecutorResult {
  summary?: string;
  exit_code?: number;
  commands?: Array<{ cmd: string; exit_code?: number } | string>;
  files_touched?: string[];
  cost_micros?: number;
  remaining_risks?: string[];
  error?: string | null;
  refused?: boolean;
  refusal_reason?: string;
  /** Structured output the run wrote to `delivers.json`, read from its workspace by the adapter. */
  delivers?: Record<string, unknown> | null;  delivery?: { present: boolean; status: string | null };
  seat_exhausted?: unknown;
  search_refused?: boolean;
}

export interface CardFolder {
  fresh: (dir: string) => Promise<void>;
  remove: (dir: string) => Promise<void>;
}

export interface RunDeps {
  execute?: (input: ExecutorInput) => Promise<ExecutorResult>;
  runCommand?: (cmd: string, opts: { cwd: string; forbidden?: string[]; timeoutMs?: number }) => Promise<{ exit_code: number; tail?: string }>;
  gitProbe?: (cwd: string) => Promise<GitState>;
  /** Copies read-only materials into the run's own directory. Returns the base names placed. */
  placeMaterials?: (cwd: string, materials: string[]) => Promise<string[]>;
  /** Removes a delivers.json left by an earlier run. Returns true when one was there. */
  clearStaleDelivers?: (cwd: string) => Promise<boolean>;
  /** Reads a JSON material (MARKETS.json) from the workspace, or null. Observed evidence, not the run's claim. */
  readMaterialJson?: (cwd: string, name: string) => Promise<Record<string, unknown> | null>;
  /** The one-run folder of a card with no repository (shared/boss/cardRun.mjs). */
  cardFolder?: CardFolder;
  now?: () => number;
  backend?: { allowed_kinds?: string[]; capabilities?: string[]; credential_ref?: string };
}

export interface SeatReport {
  usable: string[];
  unusable: Array<{ backend_id: string; why: string; until?: number }>;
}

export interface PreflightEntry {
  backend_id: string;
  ok: boolean;
  detail?: string;
}

export interface WorkDeps extends RunDeps {
  /** Where the one line a returned card draft logs goes (the console). */
  log?: (line: string) => void;
  origin: string;
  deviceId: string;
  backendId?: string;
  /** Seats on this machine that failed preflight or are spent this cycle; derived from `seats.unusable`. */
  fallbackFrom?: string[];
  /** Bounded seat availability report sent alongside every claim. */
  seats?: SeatReport | null;
  fetchImpl?: typeof fetch;
  cookie?: string;
}

export const REQUIRED_FORBIDDEN: string[];
export const REFUSAL: Record<string, string>;
/** The only web tools an envelope may ask for. Anything else is an escalation, not a typo. */
export const ALLOWED_WEB_TOOLS: string[];
export const CHROME_SEAT: "bk_claude_code";
export const defaultCardFolder: CardFolder;
export function fenceUntrusted(text: unknown, opts?: { sentinel?: string }): { sentinel: string; fenced: string };
export function buildPrompt(envelope: Envelope, opts?: { sentinel?: string }): { sentinel: string; prompt: string };
export function scanCommand(command: unknown, forbidden?: string[]): string[];
export function matchesGlob(pattern: string, path: string): boolean;
export function validateEnvelope(
  envelope: Envelope | null | undefined,
  backend?: RunDeps["backend"],
): { ok: true; forbidden: string[] } | { ok: false; reason: string; detail: string };
export const DELIVERS_REPAIR_SECONDS: number;
export function invalidDelivers(result: ExecutorResult): string | null;
export function deliversRepairPrompt(why: string): string;
export function executeRun(envelope: Envelope, deps?: RunDeps): Promise<EvidencePacket>;
export const SEAT_PROBES: Record<string, string>;
export function buildSeatReport(opts?: { preflightResults?: PreflightEntry[]; exhaustion?: { activeUntil(id: string): number | null } | null; now?: number }): SeatReport;
export function reportSeatProbes(preflightResults: PreflightEntry[], opts: { origin: string; fetchImpl?: typeof fetch; cookie?: string }): Promise<{ posted: number; applied?: unknown[] }>;
export function reportSeatAvailability(opts: { origin: string; deviceId: string; seats: SeatReport; fetchImpl?: typeof fetch; cookie?: string }): Promise<Envelope | null>;
export function claimRun(opts: { origin: string; deviceId: string; backendId?: string | null; fallbackFrom?: string[]; seats?: SeatReport | null; fetchImpl?: typeof fetch; cookie?: string }): Promise<Envelope | null>;
export function reportRun(evidence: EvidencePacket, opts: { origin: string; deviceId: string; fetchImpl?: typeof fetch; cookie?: string }): Promise<Record<string, unknown>>;
export function workOnce(deps: WorkDeps): Promise<{ claimed: boolean; reported?: boolean; released?: boolean; next_seat?: string | null; error: string | null; evidence: EvidencePacket | null }>;
export function defaultRunCommand(cmd: string, opts?: { cwd?: string; forbidden?: string[]; timeoutMs?: number }): Promise<{ exit_code: number; tail: string }>;
export function childEnv(source?: Record<string, string | undefined>): Record<string, string>;
/** One loader per `agent_executed` seat — the same key set as AGENT_EXECUTORS, pinned by a validator. */
export const SEAT_PREFLIGHT: Record<
  string,
  () => Promise<(source?: Record<string, string | undefined>) => { mode: string; ok: boolean; detail: string }>
>;
export function defaultGitProbe(cwd: string): Promise<GitState>;
export function defaultPlaceMaterials(cwd: string, materials: string[]): Promise<string[]>;
export function defaultClearStaleDelivers(cwd: string): Promise<boolean>;
