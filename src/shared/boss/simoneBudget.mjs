/**
 * SIMONE'S RUN BUDGET, ONE HOME (28 Nov 2026: "Simone's daily work" failed SIMONE_STEP_CAP).
 * The Worker charges one tool step per call (simoneTools.ts) and the Mac caps the child agent's
 * turns (scripts/ops/simone.mjs); both read these numbers, so they can never drift apart again.
 *
 * - SIMONE_TOOL_STEPS: tool calls one run may make.
 * - SIMONE_RUN_ATTEMPTS: runs one task may spend at the cap before it is failed for good
 *   (releaseSimone): the cap stops the run, the attempts budget stops the job. 3 x 100 calls at most.
 * - SIMONE_RUN_TURNS: the child agent's --max-turns. Above SIMONE_TOOL_STEPS, so a run that spends
 *   every call still has turns left to write its reply.
 * - OPERATIONS_PAGE_ROWS: rows a page when she walks the full operating inventory. Page 0 is the
 *   summary (the faults with their ids and the counts) in one call.
 *
 * WHAT ONE RUN IS HANDED (4 Dec 2026: the 3 Dec "GitHub workflows" unit failed RUN_EXIT_1 twice with an
 * empty session log; the memory block read every task sheet with no total, so it grew every day):
 * - SIMONE_SHEET_CHARS: one memory file (a task sheet, the handoff, a note) is clipped to this.
 * - SIMONE_MEMORY_CHARS: the whole memory block. Task sheets fill it newest first; the rest are named.
 * - SIMONE_INPUT_CHARS: the whole child input (memory + prompt + context), handed to ai-run as one
 *   argument. Well under macOS's 1 MiB argument limit (shared with the environment) and the context
 *   window; above it the run stops before the spawn with SIMONE_INPUT_TOO_LARGE and the measured size.
 */
export const SIMONE_TOOL_STEPS = 100;
export const SIMONE_RUN_ATTEMPTS = 3;
export const SIMONE_RUN_TURNS = 140;
export const OPERATIONS_PAGE_ROWS = 100;
export const OPERATIONS_ATTENTION_ROWS = 120;
export const OPERATIONS_SUMMARY_ISSUES = 60;
export const SIMONE_SHEET_CHARS = 8_000;
export const SIMONE_MEMORY_CHARS = 60_000;
export const SIMONE_INPUT_CHARS = 400_000;
