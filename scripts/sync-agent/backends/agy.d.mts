/** Types for the Antigravity adapter. Same reason as runner.d.mts: .mjs on the private machine. */
import type { ExecutorInput, ExecutorResult } from "../runner.d.mts";

export interface AgyStep {
  lane: string;
  model: string;
  group: string;
}

export const PROMPT_MAX_CHARS: number;
export const PROMPT_SUFFIX: string;
export function agySteps(chains?: unknown): AgyStep[];
export function seatSettings(dir: string): {
  useG1Credits: boolean;
  toolPermission: string;
  allowNonWorkspaceAccess: boolean;
  enableTerminalSandbox: boolean;
  permissions: { allow: string[]; deny: string[] };
};
export function buildArgs(input: { prompt: string; model: string; dir: string; seconds: number }): string[];
export function parseAgyStream(stdout: unknown): { permissionMode: string | null; searches: number; result: { status?: string; response?: string; error?: string } | null };
export function parseReport(response: unknown): { report: Record<string, unknown> | null; why: string | null };
export function agyExecutor(
  input: Pick<ExecutorInput, "envelope" | "prompt" | "cwd">,
  deps?: {
    spawnImpl?: unknown;
    binary?: string;
    usageImpl?: () => Promise<Record<string, number> | null>;
    fetchImpl?: unknown;
    realpathImpl?: (path: string) => Promise<string>;
    now?: () => number;
  },
): Promise<ExecutorResult & {
  delivers: Record<string, unknown> | null;
  session_id?: string | null;
  seat_exhausted: { notice: string; retry_after_seconds: number | null } | null;
  search_refused: boolean;
}>;
export function describeAuth(source?: Record<string, string | undefined>): { mode: string; ok: boolean; detail: string };
