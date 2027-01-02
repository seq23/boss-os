import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * EVERYTHING THE HOURLY TICK IS SUPPOSED TO DO IS ACTUALLY CALLED FROM IT.
 *
 * "Exists but nothing invokes it" is the defect class this repository names most often, and a
 * function on a cron is its favourite home: `reapSilentRuns` would compile, test green and never
 * run if the `waitUntil` in `scheduled()` were dropped in a refactor. Read off the source, because
 * nothing in the test suites drives the Worker's `scheduled()` export itself.
 */
describe("the Worker's scheduled() handler", () => {
  const src = readFileSync("src/worker/index.ts", "utf8");
  const handler = src.slice(src.indexOf("async scheduled("), src.indexOf("} satisfies ExportedHandler"));

  // The five-minute branch (`if (event?.cron === MAIL_ALARM_CRON) { … return; }`) and the hourly rest.
  const fiveStart = handler.indexOf("if (event?.cron === MAIL_ALARM_CRON)");
  const fiveEnd = handler.indexOf("return;", fiveStart);
  const five = handler.slice(fiveStart, fiveEnd);
  const hourly = handler.slice(fiveEnd);

  it("runs every Boss lane, each in its own waitUntil", () => {
    const lanes = [
      "runBossDuties(",
      "runBossOutreach(",
      "runBossEightraise(",
      "runBossModelUsage(",
      "runBossCloudflareRead(",
      "runBossOpenLoops(",
      "runBossDecided(",
      "runBossKendra(",
      "runBossNightly(",
      "runBossSwitchRead(",
      "runBossAgentBridge(",
    ];
    for (const call of lanes) {
      expect(hourly, `the hourly tick no longer calls ${call}`).toContain(call);
    }
    expect((hourly.match(/hourly\.waitUntil\(/g) ?? []).length).toBe(lanes.length);
    expect(hourly, "the hourly tick no longer records how its lanes went").toContain("hourly.end(");
    // A failed bridge pass is named in the hourly run record, never only dropped.
    expect(hourly).toMatch(/runBossAgentBridge\([^\n]*\.catch\(hourly\.failed\("agent bridge"\)\)/);
    // The */5 tick: the mail alarm, the cloud clock, Simone’s and Noelle’s cloud failover, and the work mover (duty clock
    // then drain), and the read back after a stop: one waitUntil each.
    expect(fiveStart).toBeGreaterThan(-1);
    expect(five).toContain("routeSimoneWhenMacIsDown(");
    // The reaper rides the tick that moves work (2 Dec 2026): a run nobody claimed is judged in the
    // claimer's five-minute polls, so never on the hourly tick, where its deadline is read an hour late.
    expect(five).toContain("runBossReaper(");
    expect(hourly).not.toContain("runBossReaper(");
    expect(five).toContain("runBossStopRead(");
    expect(five).toContain("routeNoelleWhenMacIsDown(");
    // The follow-ups Simone booked for themselves are filed when they come due (27 Dec 2026).
    expect(five).toContain("fileDueSimoneSchedule(");
    expect((five.match(/ctx\.waitUntil\(/g) ?? []).length).toBe(9);
    // A container turn that died without a word gives its ask back on this tick (1 Jan 2027), one pass per agent.
    expect(five).toContain("reapCloud(");
    // The day's briefing guarantee rides the reaper (11 Dec 2026): after the reaper, whether or not the reaper threw.
    const reaper = readFileSync(new URL("../src/worker/boss/backends/reap.ts", import.meta.url), "utf8");
    const entry = /export async function reapSilentRuns\([\s\S]*?\n\}/.exec(reaper)?.[0] ?? "";
    expect(entry).toMatch(/\} catch \(err\) \{[\s\S]*\n  await ensureTodaysBriefing\(env, now\)/);
  });

  /*
   * The owner's stop switch ("stop everything") on the reworked tick (#586 merged into #582, 27 Nov 2026).
   * Only the "no Got it yet" alarm runs while she has stopped operations, so she still hears that mail
   * went unanswered, and the read back after a stop only reads; nothing that moves work (cloud clock, the two failovers, duty clock, drain) and no
   * hourly lane starts before the stop is read.
   */
  it("reads the owner's stop before anything that moves work, on both ticks", () => {
    const guard = "if (!(await operatingStopped(env.WP_OS_DB))) {";
    const fiveStop = five.indexOf(guard);
    expect(fiveStop, "the five-minute tick no longer reads the owner's stop").toBeGreaterThan(-1);
    expect(five.indexOf("runMailAlarm(")).toBeLessThan(fiveStop);
    // The read back after "stop everything" (23 Dec 2026) only reads: behind the stop it would never run.
    expect(five.indexOf("runBossStopRead("), "the read back after a stop runs only when nothing is stopped").toBeGreaterThan(-1);
    expect(five.indexOf("runBossStopRead(")).toBeLessThan(fiveStop);
    // The block the guard opens, brace-matched, so a call moved after its closing brace is caught.
    let depth = 0;
    let close = -1;
    for (let i = fiveStop + guard.length - 1; i < five.length; i++) {
      if (five[i] === "{") depth++;
      if (five[i] === "}" && --depth === 0) { close = i; break; }
    }
    const held = five.slice(fiveStop, close);
    expect(close, "the owner's stop block never closes").toBeGreaterThan(fiveStop);
    for (const call of ["runBossCloudClock(", "fileDueSimoneSchedule(", "routeSimoneWhenMacIsDown(", "routeNoelleWhenMacIsDown(", "runBossDutyClock(", "drainBossTasks(", "runBossReaper("]) {
      expect(held, `${call} runs outside the owner's stop`).toContain(call);
    }
    // Giving back a dead container turn's ask is not work moving (2 Jan 2027, "stop everything" ends running turns):
    // a turn her stop could not destroy must not keep its ask until she resumes, so the give-back runs under the stop.
    expect(five.indexOf("reapCloud("), "a dead container turn is not given back while she is stopped").toBeGreaterThan(-1);
    expect(five.indexOf("reapCloud(")).toBeLessThan(fiveStop);
    expect(five.slice(close), "work runs after the owner's stop block").not.toMatch(/ctx\.waitUntil\(/);
    const hourlyStop = hourly.indexOf("if (await operatingStopped(env.WP_OS_DB)) return");
    expect(hourlyStop, "the hourly tick no longer reads the owner's stop").toBeGreaterThan(-1);
    expect(hourly.indexOf("hourly.waitUntil(")).toBeGreaterThan(hourlyStop);
    // The drain that a request triggers checks the stop itself (bossMount drainBossTasks).
    const mount = readFileSync("src/worker/bossMount.ts", "utf8");
    const drain = mount.slice(mount.indexOf("export async function drainBossTasks("));
    expect(drain.slice(0, drain.indexOf("\n}\n"))).toMatch(/if \(await operatingStopped\(db\)\) return \{ ran: 0, failed: 0, dead: 0 \};/);
  });

  /*
   * 27 Nov 2026: Camille's briefing was late for the morning email. The duty clock and the queue drain rode the
   * HOURLY tick while the five-minute tick returned before them, so a duty due at 04:00 was a task that no seat had
   * been handed when her Mac's 04:05 slot asked, and a duty due off the hour waited up to 59 minutes to exist.
   */
  it("moves work on the five-minute tick: the duty clock, then the drain, in that order", () => {
    const clock = five.indexOf("runBossDutyClock(");
    const drain = five.indexOf("drainBossTasks(");
    expect(clock, "the five-minute tick does not run the duty clock").toBeGreaterThan(-1);
    expect(drain, "the five-minute tick does not drain the queue").toBeGreaterThan(-1);
    expect(clock).toBeLessThan(drain);
    // Chained, so a duty that comes due on this tick is drained on this tick (two waitUntils would race).
    expect(five.slice(clock, drain)).toMatch(/\.then\(\(\) => $/m);
  });

  it("and only there: the hourly tick neither materialises duties nor drains, so two ticks at :00 never race a duty's clock", () => {
    expect(hourly).not.toContain("runBossDutyClock(");
    expect(hourly).not.toContain("drainBossTasks(");
    const boss = readFileSync("src/worker/boss/index.ts", "utf8");
    const runDuties = boss.slice(boss.indexOf("export async function runDuties("), boss.indexOf("export async function runDutyClock("));
    expect(runDuties).not.toContain("materialiseDueDuties(");
  });

  it("no longer runs the copied West Peek fund jobs (chassis retirement, 22 Nov 2026)", () => {
    // West Peek OS runs diagnostics_sweep, deck_reading and network_sync itself; the pause
    // migration in #531 switched the rows off here. The tick must not reach the chassis scheduler.
    expect(handler).not.toMatch(/runDueJobs\s*\(/);
    // Nor may the Worker entry import it: the imports sit at the top of the file, not in the handler.
    const jobsImport = /import\s*\{([^}]*)\}\s*from\s*"\.\/services\/jobs"/.exec(src)?.[1] ?? "";
    expect(jobsImport).not.toMatch(/\brunDueJobs\b/);
  });

  it("the reaper is the Boss module's, re-exported through the mount like the duties are", () => {
    const mount = readFileSync("src/worker/bossMount.ts", "utf8");
    expect(mount).toMatch(/runReaper as runBossReaper/);
    expect(mount).toMatch(/export \{[^}]*runBossReaper[^}]*\}/);
  });
});
