import { readFileSync, readdirSync } from "node:fs";
import { BRIEFING_CAP_MINUTE, FREE_LANE_LAST_START, FREE_LANE_WORST_MIN, morningRecovery } from "../../src/shared/boss/briefing/morning.mjs";
import { MAC_POLL_EVERY_MS } from "../../src/shared/boss/schedule/clock.mjs";
import { CLAIM_POLLS, REAP_FLOOR_MS } from "../../src/worker/boss/backends/claimDeadline.ts";
import { briefingDueMinute } from "./the-agent-polls-without-overlap.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const files = {
  tick: read("src/worker/index.ts"),
  mount: read("src/worker/boss/index.ts"),
  reaper: read("src/worker/boss/backends/reap.ts"),
  wrangler: read("wrangler.toml"),
  recovery: read("src/worker/boss/duties/briefingFreeLane.ts"),
  freeSearch: read("src/worker/boss/research/freeSearch.ts"),
  state: read("src/worker/boss/duties/briefingMorning.ts"),
  deliver: read("src/worker/boss/duties/deliverReport.ts"),
  today: read("src/worker/boss/routes/today.ts"),
  email: read("scripts/ops/your-day.mjs"),
};
const migrations = readdirSync(new URL("../../migrations/", import.meta.url)).filter((name) => name.endsWith(".sql"));
const dueMinute = briefingDueMinute(migrations.map((name) => [name, read(`migrations/${name}`)]));
const claimMin = CLAIM_POLLS * MAC_POLL_EVERY_MS / 60_000;
const recoveryMinute = dueMinute + claimMin;
const seatMin = JSON.parse(read("src/shared/boss/schedule/manifest.json")).rows
  .find((row) => row.trigger.duty === "duty_exec_intel")?.worstMin?.minutes;

const cases = [
  { name: "healthy seat", before: { taskStatus: "running", liveRunUntil: dueMinute + seatMin }, after: { reportStatus: "complete" }, minute: dueMinute + seatMin, action: "none" },
  { name: "unclaimed run", before: { taskStatus: "running", liveRunUntil: recoveryMinute }, after: { taskStatus: "failed" }, minute: recoveryMinute + 5, action: "free_lane" },
  { name: "silent claimed run", before: { taskStatus: "running", liveRunUntil: dueMinute + 5 + REAP_FLOOR_MS / 60_000 }, after: { taskStatus: "failed" }, minute: dueMinute + 10 + REAP_FLOOR_MS / 60_000, action: "free_lane" },
  { name: "reported failure", before: { taskStatus: "running", liveRunUntil: dueMinute + seatMin }, after: { taskStatus: "failed", reportStatus: "failed" }, minute: dueMinute + seatMin, action: "free_lane" },
  { name: "duty never fired", before: {}, after: {}, minute: recoveryMinute, action: "free_lane" },
];

function problems(source, decide = morningRecovery) {
  const out = [];
  if (!Number.isFinite(dueMinute) || !Number.isFinite(seatMin)) out.push("The briefing's scheduled due time or measured seat runtime is missing.");
  for (const scenario of cases) {
    const base = { dueMinute, recoveryMinute, seatWorstMin: seatMin };
    const writing = decide({ ...base, ...scenario.before, nowMinute: dueMinute });
    const recovery = decide({ ...base, ...scenario.after, nowMinute: scenario.minute });
    const landsAt = scenario.minute + (scenario.action === "free_lane" ? FREE_LANE_WORST_MIN : 0);
    if (writing.action !== "none" || recovery.action !== scenario.action || landsAt > BRIEFING_CAP_MINUTE) {
      out.push(`${scenario.name} misses the email cutoff or dispatches the wrong writer.`);
    }
  }
  const failure = { taskStatus: "failed", macClaiming: true, attemptsToday: 1, seatWorstMin: seatMin, dueMinute };
  if (decide({ ...failure, nowMinute: recoveryMinute }).action !== "seat_retry" ||
      decide({ ...failure, nowMinute: FREE_LANE_LAST_START }).action !== "free_lane" ||
      decide({ ...failure, nowMinute: FREE_LANE_LAST_START + 1 }).action !== "nothing_lands") {
    out.push("Seat retries must leave the full free-lane window, and recovery must end at its last safe start.");
  }
  const fiveMinute = source.tick.split("if (event?.cron === MAIL_ALARM_CRON) {")[1]?.split("\n      return;")[0] ?? "";
  if (!/if \(!\(await operatingStopped/.test(fiveMinute) ||
      !/ctx\.waitUntil\(\s*runBossReaper\(/.test(fiveMinute) ||
      !/export async function runReaper\([^{]*\{\s*return reapSilentRuns\(env, now\);/.test(source.mount) ||
      !/export async function reapSilentRuns\([\s\S]*?\n\}/.exec(source.reaper)?.[0].match(/\} catch \(err\) \{[\s\S]*\n  await ensureTodaysBriefing\(env, now\)/) ||
      !/^crons\s*=\s*\[[^\n]*"\*\/5 \* \* \* \*"/m.test(source.wrangler)) {
    out.push("The briefing guarantee must run on the configured five-minute tick, behind the operations stop.");
  }
  if (!/readBriefingMorning\(env, now\)/.test(source.recovery) ||
      !/morningRecovery\(/.test(source.state) ||
      !/\bif \(!taskId\) \{\s*const materialised = await materialiseDueDuties\([^\n]*"briefing_free_lane"/.test(source.recovery) ||
      !/return await writeBriefingOnFreeLane\(/.test(source.recovery)) {
    out.push("Recovery must read the shared decision and can dispatch a free write even without a prior task.");
  }
  if (!/const outcome = await walkFreeSearchRungs(?:<[^>]+>)?\([\s\S]*?if \(outcome\.state === "out"\)/.test(source.recovery) ||
      !/for \(const \[i, rung\] of FREE_SEARCH_RUNGS\.entries\(\)\)/.test(source.freeSearch) ||
      !/return \{ state: "out", capped:/.test(source.freeSearch)) {
    out.push("The briefing must exhaust the shared free search walk before recording a stop.");
  }
  const events = [...source.recovery.matchAll(/\bevent\(\{ phase: "([^"]+)"([^\n]*)/g)];
  if (!events.some(([, phase, detail]) => phase === "stopped" && /\bcode\b/.test(detail)) ||
      events.some(([, phase, detail]) => phase !== "stopped" && /\bcode\b/.test(detail)) ||
      !/const freeStop = lastFree\?\.detail\.phase === "stopped" &&/.test(source.state)) {
    out.push("Only a terminal free-lane stop may record a stop code or end morning recovery.");
  }
  if (!/readBriefingMorning\(env, now\)/.test(source.today) ||
      !/readBriefingMorning\(env, now\)/.test(source.deliver) ||
      !/recovery_pending\s*\?\?/.test(source.email) || !/morningMinute\(now\) >= BRIEFING_CAP_MINUTE/.test(source.email)) {
    out.push("Delivery, Today and the email must use the shared morning decision and cutoff.");
  }
  if (Object.values(source).some((s) => /(?:const|function)\s+(?:BRIEFING_CAP\b|FREE_LANE_WORST_MIN\b|briefingRetryWindowOpen\b|retryFailedBriefing\b)/.test(s)) ||
      /materialiseDueDuties\(/.test(source.deliver)) {
    out.push("An independent cutoff or seat retry survived alongside morning recovery.");
  }
  return out;
}

const failures = problems(files);
if (process.argv.includes("--self-test")) {
  const checks = [
    ...cases.map((scenario) => () => problems(files, (input) =>
      input.nowMinute === scenario.minute ? { action: "nothing_lands" } : morningRecovery(input))
      .some((failure) => failure.startsWith(scenario.name))),
    () => problems({ ...files, tick: files.tick.replace("runBossReaper(", "skip(") }).length > 0,
    () => problems({ ...files, reaper: files.reaper.replace("await ensureTodaysBriefing(env, now)", "void 0") }).length > 0,
    () => problems({ ...files, mount: files.mount.replace("return reapSilentRuns(env, now);", "return { examined: 0, reaped: [] };") }).length > 0,
    () => problems({ ...files, wrangler: files.wrangler.replaceAll("*/5 * * * *", "0 * * * *") }).length > 0,
    () => problems({ ...files, recovery: files.recovery.replaceAll('"briefing_free_lane"', '"seat"') }).length > 0,
    () => problems({ ...files, recovery: files.recovery.replace("await walkFreeSearchRungs<DeliveredReport>(", "await runGroundedResearch(") }).some((failure) => failure.includes("shared free search walk")),
    () => problems({ ...files, freeSearch: files.freeSearch.replace("FREE_SEARCH_RUNGS.entries()", "FREE_SEARCH_RUNGS.slice(0, 1).entries()") }).some((failure) => failure.includes("shared free search walk")),
    () => problems({ ...files, recovery: files.recovery.replace('phase: "rung", backend_id', 'phase: "rung", code: "FREE_SEARCH_CAP", backend_id') }).some((failure) => failure.includes("Only a terminal")),
    () => problems({ ...files, state: files.state.replace('lastFree?.detail.phase === "stopped" &&', 'lastFree?.detail.code &&') }).some((failure) => failure.includes("Only a terminal")),
    () => problems({ ...files, email: files.email.replace("recovery_pending", "ignored") }).length > 0,
    () => problems({ ...files, deliver: files.deliver + "\nconst briefingRetryWindowOpen = () => true;" }).length > 0,
    () => problems(files, (input) => input.nowMinute === FREE_LANE_LAST_START ? { action: "seat_retry" } : morningRecovery(input)).length > 0,
  ];
  const passed = checks.filter((check) => check()).length;
  if (passed !== checks.length) failures.push(`Self-test caught ${passed}/${checks.length} mutations.`);
  else console.log(`SELF-TEST PASSED: ${passed}/${checks.length} cases.`);
}
if (failures.length) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
} else console.log("Morning briefing recovery: healthy seat, unclaimed, silent, failed and missing duty firing all fit the email window.");
