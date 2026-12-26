export const JUDGE_TIMEOUT_MS: number;
type Call = { words?: string; heard?: string[]; tool: string; task?: unknown };
type Ask = (prompt: string, o?: { extraArgs?: readonly string[]; timeoutMs?: number }) => { text?: string; why?: string };
export function judgePrompt(call: Required<Pick<Call, "words" | "heard" | "tool">> & Call): string;
export function readVerdict(text: unknown): boolean | null;
export function askOwner(call: Call, ask?: Ask): "OWNER_ASKED" | "NOT_ASKED" | "UNKNOWN";
