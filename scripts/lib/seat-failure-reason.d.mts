/** Types for scripts/lib/seat-failure-reason.mjs (the Mac scripts are plain ESM; tests import them). */
export declare const REASON_MAX_CHARS: number;
export declare function redactKeys(text: unknown): string;
export declare function seatFailureReason(facts?: {
  seat?: string;
  exit_code?: number | null;
  timed_out?: boolean;
  timeout_seconds?: number | null;
  spawn_error?: string | null;
  stderr?: string | null;
  parse_error?: string | null;
  error_name?: string | null;
  num_turns?: number | null;
  cli_words?: string | null;
  delivery?: { present: boolean; status: string | null } | null;
}): string;
/** Does the text carry a value shaped like a key? */
export declare const hasKeyShape: (text: string) => boolean;
