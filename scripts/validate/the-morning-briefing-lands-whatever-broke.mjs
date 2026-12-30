import { readFileSync, readdirSync } from "node:fs";
import { BRIEFING_CAP_MINUTE, BRIEFING_WRITE_UNTIL_MINUTE, MAX_SEAT_ATTEMPTS, morningRecovery } from "../../src/shared/boss/briefing/morning.mjs";
import { LAST_TICK_MINUTE } from "../ops/daily-briefing-mail.mjs";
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
  ladder: read("src/worker/boss/duties/briefingLadder.ts"),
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

const failed = { taskStatus: "failed", seatReady: true, macClaiming: true, attemptsToday: 1, lastAttemptMinute: dueMinute };
const cases = [
  { name: "healthy seat", before: { taskStatus: "running", liveRunUntil: dueMinute + seatMin }, after: { reportStatus: "complete" }, minute: dueMinute + seatMin, action: "none" },
  { name: "unclaimed run", before: { taskStatus: "running", liveRunUntil: recoveryMinute }, after: failed, minute: recoveryMinute + 5, action: "seat_retry" },
  { name: "silent claimed run", before: { taskStatus: "running", liveRunUntil: dueMinute + 5 + REAP_FLOOR_MS / 60_000 }, after: { ...failed, hadClaimedAttempt: true }, minute: dueMinute + 10 + REAP_FLOOR_MS / 60_000, action: "nothing_lands" },
  { name: "reported failure", before: { taskStatus: "running", liveRunUntil: dueMinute + seatMin }, after: { ...failed, reportStatus: "failed", hadClaimedAttempt: true }, minute: dueMinute + seatMin, action: "nothing_lands" },
  { name: "partial report stands", before: { taskStatus: "running", liveRunUntil: dueMinute + seatMin }, after: { ...failed, reportStatus: "partial" }, minute: dueMinute + seatMin, action: "none" },
  { name: "duty never fired", before: {}, after: { seatReady: true }, minute: recoveryMinute, action: "seat_retry" },
];

function problems(source, decide = morningRecovery) {
  const out = [];
  if (!Number.isFinite(dueMinute) || !Number.isFinite(seatMin)) out.push("The briefing's scheduled due time or measured seat runtime is missing.");
  for (const scenario of cases) {
    const base = { dueMinute, recoveryMinute, seatWorstMin: seatMin };
    const writing = decide({ ...base, ...scenario.before, nowMinute: dueMinute });
    const recovery = decide({ ...base, ...scenario.after, nowMinute: scenario.minute });
    const landsAt = scenario.minute + (scenario.action === "seat_retry" ? seatMin : 0);
    if (writing.action !== "none" || recovery.action !== scenario.action || landsAt > BRIEFING_CAP_MINUTE) {
      out.push(`${scenario.name} misses the email cutoff or dispatches the wrong writer.`);
    }
  }
  const late = { ...failed, seatWorstMin: seatMin, dueMinute };
  if (decide({ ...late, nowMinute: BRIEFING_WRITE_UNTIL_MINUTE - 1 }).action !== "seat_retry" ||
      decide({ ...late, nowMinute: BRIEFING_WRITE_UNTIL_MINUTE }).action !== "nothing_lands" ||
      BRIEFING_WRITE_UNTIL_MINUTE - 1 + 2 * seatMin > LAST_TICK_MINUTE) {
    out.push("Seat retries must run until the writing window closes, with room for a last run before the last email check.");
  }
  if (decide({ ...late, seatReady: false, nowMinute: recoveryMinute }).action !== "none" ||
      decide({ ...late, attemptsToday: MAX_SEAT_ATTEMPTS, nowMinute: recoveryMinute }).action !== "nothing_lands" ||
      decide({ ...late, taskStatus: "queued", nowMinute: recoveryMinute }).action !== "none") {
    out.push("A spent seat, a queued run or a full day of attempts must not start another writer.");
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
      !/await materialiseDueDuties\(env, now, BRIEFING_DUTY\)/.test(source.recovery)) {
    out.push("Recovery must read the shared decision and ask a plan seat again, even without a prior task.");
  }
  if (/(?<!function )\bwriteBriefingOnFreeLane\(/.test(source.recovery) ||
      !/export const BRIEFING_CLOUD_FALLBACK = false;/.test(source.ladder)) {
    out.push("The briefing is written by plan seats only: no free model and no paid API.");
  }
  if (!/readBriefingMorning\(env, now\)/.test(source.today) ||
      !/readBriefingMorning\(env, now[,)]/.test(source.deliver) ||
      !/recovery_pending\s*\?\?/.test(source.email) || !/morningMinute\(now\) >= BRIEFING_CAP_MINUTE/.test(source.email)) {
    out.push("Delivery, Today and the email must use the shared morning decision and cutoff.");
  }
  if (Object.values(source).some((s) => /(?:const|function)\s+(?:BRIEFING_CAP\b|briefingRetryWindowOpen\b|retryFailedBriefing\b)/.test(s)) ||
      /materialiseDueDuties\(/.test(source.deliver)) {
    out.push("An independent cutoff or seat retry survived alongside morning recovery.");
  }
  return out;
}

const failures = problems(files);
if (process.argv.includes("--self-test")) {
  const checks = [
    ...cases.map((scenario) => () => problems(files, (input) =>
      input.nowMinute === scenario.minute ? { action: scenario.action === "nothing_lands" ? "seat_retry" : "nothing_lands" } : morningRecovery(input))
      .some((failure) => failure.startsWith(scenario.name))),
    () => problems({ ...files, tick: files.tick.replace("runBossReaper(", "skip(") }).length > 0,
    () => problems({ ...files, reaper: files.reaper.replace("await ensureTodaysBriefing(env, now)", "void 0") }).length > 0,
    () => problems({ ...files, mount: files.mount.replace("return reapSilentRuns(env, now);", "return { examined: 0, reaped: [] };") }).length > 0,
    () => problems({ ...files, wrangler: files.wrangler.replaceAll("*/5 * * * *", "0 * * * *") }).length > 0,
    () => problems({ ...files, recovery: files.recovery.replace("await materialiseDueDuties(env, now, BRIEFING_DUTY)", "await materialiseDueDuties(env, now)") }).some((failure) => failure.startsWith("Recovery must")),
    () => problems({ ...files, recovery: files.recovery + "\nawait writeBriefingOnFreeLane(env, task);" }).some((failure) => failure.startsWith("The briefing is written")),
    () => problems({ ...files, ladder: files.ladder.replace("BRIEFING_CLOUD_FALLBACK = false", "BRIEFING_CLOUD_FALLBACK = true") }).some((failure) => failure.startsWith("The briefing is written")),
    () => problems({ ...files, email: files.email.replace("recovery_pending", "ignored") }).length > 0,
    () => problems({ ...files, deliver: files.deliver + "\nconst briefingRetryWindowOpen = () => true;" }).length > 0,
    () => problems(files, (input) => input.nowMinute === BRIEFING_WRITE_UNTIL_MINUTE ? { action: "seat_retry" } : morningRecovery(input)).length > 0,
    () => problems(files, (input) => morningRecovery({ ...input, seatReady: true })).some((failure) => failure.startsWith("A spent seat")),
  ];
  const passed = checks.filter((check) => check()).length;
  if (passed !== checks.length) failures.push(`Self-test caught ${passed}/${checks.length} mutations.`);
  else console.log(`SELF-TEST PASSED: ${passed}/${checks.length} cases.`);
}
if (failures.length) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
} else console.log("Morning briefing recovery: healthy seat, unclaimed, silent, failed and missing duty firing all fit the email window.");
