#!/usr/bin/env node
/**
 * A SEARCH READINESS RUN THAT STOPPED WITH WORK LEFT REACHES DANIELLE FIRST (25 Oct 2026).
 *
 * On 25 Oct 2026 the run ended "fixed=0 left=316" and exited 0: a network outage had stopped every
 * pass, and nothing told anyone. scripts/ops/search-readiness-fix.sh names every stop
 * with workable briefs left. Waits that the next nightly run retries become Open Loops notes;
 * other stops open the existing repair path:
 * a "failed_task" repair on Danielle's desk (emp_repo), which she builds and lands herself
 * (repairs never wait on the owner), and which reaches the owner only through Danielle's own
 * report or her spent rework budget. Never a new email from here.
 *
 *   npm run --silent vault:run -- node scripts/ops/sr-run-stopped.mjs <CODE> <sentence>
 *
 * Exits 0 only when Boss OS recorded the repair or waiting note; anything else is a NAMED STOP the runner logs and
 * retries on its next pass (the runner reports each stop once, after it is recorded).
 */
import { bossApi } from "./lib/duty-kit.mjs";

export const SR_RUN_TITLE = 'Find why "Search Readiness fix run" failed';

export const WAITING_STOPS = ["AI_USAGE_EXHAUSTED", "NETWORK_UNREACHABLE"];

export function waitingNote(code, sentence, cleared = false) {
  if (!WAITING_STOPS.includes(code)) throw new Error(`Not a waiting stop: ${code}`);
  return {
    repo: "seq23/boss-os", stop: code, owner: "codex", business: "personal",
    title: "Search Readiness is waiting to resume",
    finish_line: "the Search Readiness fix queue reaches zero",
    next_step: code === "AI_USAGE_EXHAUSTED"
      ? "Wait for the AI usage reset; the next Wednesday night run tries the queue again."
      : "Wait for the network to return; the next Wednesday night run tries the queue again.",
    ...(cleared ? { cleared: true } : {}),
  };
}

/**
 * THE FIXES ARE MERGED; THE LIVE SITE WAS NOT REPUBLISHED (7 Nov 2026). heygetonmylevel.com is
 * published by hand on Lovable (Share -> Publish, signed in as her; no API, CLI or token exists), so a
 * round whose every brief is fixed by a merged pull request cannot clear until she publishes. That is
 * her Open Loops row (owner "sequoia": overdueRoute makes it a reminder on Updates, never an email),
 * never a Danielle repair that would reopen every week. Not a WAITING_STOP: the 15-minute resume tick
 * cannot publish, so the run still ends and clears its mark.
 */
export const OWNER_STOPS = ["SR_AWAITING_HOST_PUBLISH"];

export function ownerNote(code, sentence, cleared = false) {
  if (!OWNER_STOPS.includes(code)) throw new Error(`Not an owner stop: ${code}`);
  return {
    repo: "seq23/boss-os", stop: code, owner: "sequoia", business: "spry",
    title: "A merged site fix is waiting to be published",
    finish_line: "heygetonmylevel.com serves the merged build",
    next_step: `Open lovable.dev for heygetonmylevel and Share → Publish from main.${sentence ? ` (${String(sentence).slice(0, 300)})` : ""}`,
    ...(cleared ? { cleared: true } : {}),
  };
}

export async function reportStop(api, code, sentence, cleared = false) {
  if (OWNER_STOPS.includes(code)) {
    await api.post("/open-loops/intake", ownerNote(code, sentence, cleared));
    return "NOTE";
  }
  if (WAITING_STOPS.includes(code)) {
    await api.post("/open-loops/intake", waitingNote(code, sentence, cleared));
    return "NOTE";
  }
  if (cleared) throw new Error(`Cannot clear a repair: ${code}`);
  await api.post("/tasks", repairTask(code, sentence));
  return "REPAIR";
}

export function repairTask(code, sentence) {
  if (WAITING_STOPS.includes(code) || OWNER_STOPS.includes(code)) throw new Error(`Waiting stop must be a note: ${code}`);
  return {
    title: SR_RUN_TITLE,
    lane: "ops",
    employee_id: "emp_repo",
    input: {
      origin: "repair",
      repair_kind: "failed_task",
      prompt:
        `seq23/boss-os — the Search Readiness fix run (scripts/ops/search-readiness-fix.sh) stopped with work left: ` +
        `NAMED STOP [${code}] ${String(sentence).slice(0, 600)} Read ~/Library/Logs/boss-sr-fix/ (newest log) and ` +
        `~/.boss-os/search-readiness/run-unfinished.json. If the cause is in code, fix it at source with a test that ` +
        `runs the real script; if it was outside (the network), confirm the run resumed by itself and close this with the reason.`,
    },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const cleared = args[0] === "--cleared";
  if (cleared) args.shift();
  const [code, ...rest] = args;
  if (!code) { console.error("NAMED STOP [NO_STOP_CODE] usage: sr-run-stopped.mjs <CODE> <sentence>"); process.exit(2); }
  try {
    const api = await bossApi();
    const kind = await reportStop(api, code, rest.join(" "), cleared);
    console.log(`SR-STOP-${kind}: ${code}${cleared ? " — outcome reached" : ""}`);
  } catch (e) {
    console.error(`NAMED STOP [SR_STOP_NOT_REPORTED] ${e?.message ?? e}`);
    process.exit(3);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
