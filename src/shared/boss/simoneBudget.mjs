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
 * - SIMONE_NO_MODEL_NOTICE: launcher outages in a row on one task (no model ran, so nothing to
 *   judge and the task waits) before ONE plain notice says no model could run her work (4 Dec 2026).
 * - OPERATIONS_PAGE_ROWS: rows a page when she walks the full operating inventory. Page 0 is the
 *   summary (the faults with their ids and the counts) in one call.
 */
export const SIMONE_TOOL_STEPS = 100;
export const SIMONE_RUN_ATTEMPTS = 3;
export const SIMONE_RUN_TURNS = 140;
export const SIMONE_NO_MODEL_NOTICE = 3;
export const OPERATIONS_PAGE_ROWS = 100;
export const OPERATIONS_ATTENTION_ROWS = 120;
export const OPERATIONS_SUMMARY_ISSUES = 60;
