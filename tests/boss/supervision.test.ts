/**
 * Simone's check that the work owed was done (23 Dec 2026). Invented runs only.
 * Through the real route (`/api/duties/ran`) and the real log reader (duty-ran.mjs's `workLines`).
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import schedule from "../../src/shared/boss/schedule/manifest.json";
import { causeLines, maxQuietMs, outcomeOf, pastOneWorkingDay, workLines } from "../../src/shared/boss/supervision/owed.mjs";
import { judgeJobs, superviseJobs, watchSimone } from "../../src/worker/boss/agents/supervision";
import { storeOperatingReport } from "../../src/worker/boss/agents/simoneOperations";
import { clearAlarm, ORPHAN_FLOOR_ALARMS, raiseAlarm } from "../../src/worker/boss/alarms/kendra";
import { dayIdInZone } from "../../src/shared/boss/timezone";
import { apiJson, row } from "./helpers";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { sha256Hex } from "../../src/worker/boss/lib/id";

type Listed = { id: string; name: string; system?: string; business?: string; brand?: string; trigger?: { duty?: string; repo?: string }; paused?: unknown; retired?: unknown };
const rows = schedule.rows as unknown as Listed[];

/** A live Boss OS duty row that the seeded database also has. */
async function aDuty() {
  const { results } = await env.DB.prepare("SELECT id FROM standing_duties WHERE suspended = 0 AND removed_at IS NULL").all<{ id: string }>();
  const ids = new Set(results.map((r) => r.id));
  // Not a job the Worker counts itself: this one reports work owed only when a run of it does.
  const found = judged([]).find((item) => item.state !== "off" && item.group === "jobs" && !item.reports
    && ids.has(rows.find((r) => r.id === item.id)?.trigger?.duty ?? ""));
  if (!found) throw new Error("no live duty row to test with");
  return { id: rows.find((r) => r.id === found.id)!.trigger!.duty!, row: found.id };
}
const judged = (duties: Parameters<typeof judgeJobs>[0]) => judgeJobs(duties, [], Date.now());

/** The route finds the duty from the script's name, so the fixture script is put on the duty first. */
const ran = async (dutyId: string, log: string, more: Record<string, unknown> = {}) => {
  await env.DB.prepare("UPDATE standing_duties SET task_input = json_set(COALESCE(task_input, '{}'), '$.local_job', 'fixture.mjs') WHERE id = ?")
    .bind(dutyId).run();
  const res = await apiJson("/api/duties/ran", { method: "POST", body: {
    local_job: "fixture.mjs", outcome: "ok", output_count: 0, output_metric: "items", ...workLines(log), ...more,
  } });
  expect(res.status).toBe(201);
};

const alarms = async () => (await env.DB.prepare(
  "SELECT alarm_key, owner, hers, status, text, subject_id, task_id FROM system_alarms WHERE alarm_key LIKE 'output:owed:%' ORDER BY alarm_key",
).all<{ alarm_key: string; owner: string; hers: number; status: string; text: string; subject_id: string; task_id: string | null }>()).results;

describe("the outcome rule", () => {
  beforeEach(async () => { await env.DB.prepare("DELETE FROM duty_runs").run(); });

  it("a job that exits 0 with work waiting is hers until it is proven, and reaches the owner after one working day", async () => {
    const duty = await aDuty();
    await ran(duty.id, "OUTPUT 0 repairs\nOWED 49 repairs", { exit_code: 0 });
    // Every check below is given its time, and every run is moved to it, so the wall clock decides nothing.
    const monday = Date.UTC(2027, 0, 4, 14);
    const hour = 3_600_000;
    const moveLastRun = (at: number) => env.DB.prepare("UPDATE duty_runs SET finished_at = ? WHERE rowid = (SELECT max(rowid) FROM duty_runs)").bind(at).run();
    await env.DB.prepare("UPDATE duty_runs SET finished_at = ?").bind(monday).run();
    const first = await superviseJobs(env, [], monday);
    expect(first.items.find((i) => i.id === duty.row)).toMatchObject({ state: "stopped", code: "WORK_LEFT" });
    expect(first.lines).toHaveLength(1);
    expect(first.note).toEqual([]); // not in her morning email on the first day
    expect(first.lines[0]).toMatch(/^NOT WORKING: .*0 of 49 done, 49 left, and nothing named restarts it\. Kendra has it\.$/);
    expect(await alarms()).toMatchObject([{ owner: "emp_continuity", hers: 0, status: "open", subject_id: duty.row }]);
    expect((await alarms())[0]!.task_id).toEqual(expect.any(String));
    const task = (await alarms())[0]!.task_id;

    // The same day: nothing is sent again, and it is not hers yet.
    await superviseJobs(env, [], monday + 3_600_000);
    expect(await alarms()).toMatchObject([{ hers: 0, task_id: task }]);

    await env.DB.prepare("UPDATE duty_runs SET finished_at = ?").bind(monday + 25 * 3_600_000).run();
    const second = await superviseJobs(env, [], monday + 25 * 3_600_000);
    expect(second.note).toEqual(second.lines); // told once, with what, proof and who
    expect(await alarms()).toMatchObject([{ hers: 1, status: "open", task_id: task }]);
    const third = await superviseJobs(env, [], monday + 26 * 3_600_000);
    expect(third.note).toEqual(["1 more open problem is on Today, with who has each."]); // never the same line again

    // A later run that does not say what was owed is not proof. This job has said it before, so it is now
    // "could not check": it moves to that line, stays hers, and is not called fixed.
    const open = async () => (await alarms()).filter((a) => a.status === "open");
    await ran(duty.id, "OUTPUT 0 repairs");
    await moveLastRun(monday + 27 * hour);
    const silent = await superviseJobs(env, [], monday + 27 * hour);
    expect(silent.note.join(" ")).not.toContain("FIXED");
    expect(await open()).toMatchObject([{ alarm_key: "output:owed:jobs:UNREAD", subject_id: duty.row, hers: 1, text: expect.stringMatching(/^COULDN'T CHECK: /) }]);

    await env.DB.prepare("DELETE FROM duty_runs").run();
    await ran(duty.id, "OUTPUT 49 repairs\nOWED 49 repairs", { output_count: 49 });
    await moveLastRun(monday + 28 * hour);
    const fixed = await superviseJobs(env, [], monday + 28 * hour);
    expect(fixed.note).toEqual([expect.stringMatching(/^FIXED: .+\.$/)]);
    expect((await superviseJobs(env, [], monday + 29 * hour)).note).toEqual([]);
    expect(await open()).toEqual([]);
  });

  it("a job that is truly idle reads a count of zero and is not nagged about", async () => {
    const duty = await aDuty();
    await ran(duty.id, "OWED 0 repairs");
    const out = await superviseJobs(env, []);
    expect(out.items.find((i) => i.id === duty.row)).toMatchObject({ state: "nothing_owed" });
    expect(await alarms()).toEqual([]);
  });

  it("a job she paused is off, whatever its last run said", async () => {
    const duty = await aDuty();
    await ran(duty.id, "OWED 49 repairs");
    await env.DB.prepare("UPDATE standing_duties SET suspended = 1 WHERE id = ?").bind(duty.id).run();
    const out = await superviseJobs(env, []);
    await env.DB.prepare("UPDATE standing_duties SET suspended = 0 WHERE id = ?").bind(duty.id).run();
    expect(out.items.find((i) => i.id === duty.row)).toMatchObject({ state: "off" });
    expect(await alarms()).toEqual([]);
  });

  it("a count that cannot be read is could-not-check, never zero, even on the first run", async () => {
    const duty = await aDuty();
    await ran(duty.id, "OUTPUT 0 repairs\nOWED unknown repairs");
    expect(await row("SELECT owed_count FROM duty_runs")).toEqual({ owed_count: -1 });
    const out = await superviseJobs(env, []);
    expect(out.items.find((i) => i.id === duty.row)).toMatchObject({ state: "unread" });
    expect(out.lines).toEqual([expect.stringMatching(/^COULDN'T CHECK: .*could not read how much work was owed/)]);
  });

  it("a duty the Schedule does not list is judged, and one that says nothing is unproven, not fine", async () => {
    const unlisted = { id: "duty_fixture_unlisted", name: "Fixture unlisted job", suspended: 0, removed_at: null, created_at: null,
      reports: 0, finished_at: Date.now(), outcome: "ok", reason: null, output_count: 0, owed_count: null, wait_until: null, wait_for: null, down_since: null };
    expect(judged([unlisted]).find((i) => i.id === unlisted.id)).toMatchObject({ state: "unproven", name: "Fixture unlisted job" });
    expect(judged([{ ...unlisted, reports: 1, owed_count: 3, output_count: 1 }]).find((i) => i.id === unlisted.id))
      .toMatchObject({ state: "stopped", code: "WORK_LEFT" });
    const out = await superviseJobs(env, []);
    const live = out.items.filter((i) => i.state !== "off");
    expect(live.length).toBeGreaterThan(100);
    expect(out.coverage).toBe(`Work owed and done: 0 of ${live.length} jobs report it; ${live.length} are unproven and 0 are not working.`);
    expect(await alarms()).toEqual([]);
  });

  it("leaves West Peek OS rows to West Peek", () => {
    const theirs = new Set(rows.filter((r) => r.system === "west-peek-os").map((r) => r.id));
    expect(theirs.size).toBeGreaterThan(0);
    expect(judged([]).filter((i) => theirs.has(i.id))).toEqual([]);
  });

  it("files a Worker job's short count once, under one line that replaces the older one", async () => {
    const [job, spec] = Object.entries((schedule as unknown as { workerJobs: Record<string, { schedule?: string }> }).workerJobs)
      .find(([name, s]) => judged([]).some((i) => i.id === (s.schedule ?? name) && i.state !== "off"))!;
    const check = { id: `worker-check:${job}`, coverage: "listed", state: "missing", evidence: "2027-01-04: handled 1 of 5 source items.", work: { owed: 5, done: 1 } };
    const out = await superviseJobs(env, [check]);
    expect(out.items.find((i) => i.id === (spec.schedule ?? job))).toMatchObject({ state: "stopped", code: "WORK_LEFT" });
    expect(out.lines).toHaveLength(1);
    expect(out.replaces).toEqual([` — ${check.evidence}`]);
  });

  it("one shared named stop is one cause; a waiting job past its time is stopped", () => {
    const now = Date.UTC(2027, 0, 5, 14);
    const at = (over: Record<string, unknown>) => outcomeOf({ off: false, reports: true, quiet: maxQuietMs(["daily 07:00"]), since: null, now,
      run: { at: now - 1000, outcome: "ok", reason: null, done: 0, owed: 2, waitUntil: null, waitFor: null, ...over } });
    expect(at({ waitUntil: now + 1000, waitFor: "the next run" })).toMatchObject({ state: "waiting" });
    expect(at({ waitUntil: now - 1, waitFor: "the next run" })).toMatchObject({ state: "stopped", code: "WAIT_OVERDUE" });
    expect(at({ at: now - 37 * 3_600_000 })).toMatchObject({ state: "stopped", code: "NO_RUN" });
    expect(at({ outcome: "failed", reason: "NAMED STOP [NOTHING_WAITING] none" })).toMatchObject({ state: "nothing_owed" });
    expect(at({ outcome: "failed", reason: "NAMED STOP [PAUSED_BY_OWNER] held" })).toMatchObject({ state: "off" });
    const stopped = at({ outcome: "failed", reason: "NAMED STOP [NO_FREE_MODEL] none" });
    expect(causeLines([{ id: "a", name: "A", group: "jobs", ...stopped }, { id: "b", name: "B", group: "jobs", ...stopped }]))
      .toEqual([{ cause: "jobs:NO_FREE_MODEL", owner: "emp_continuity", jobs: ["a", "b"], text: "NOT WORKING: A, B. The last run stopped: NO_FREE_MODEL. Kendra has it." }]);
    expect(causeLines([{ id: "r", name: "R", group: "repos", ...at({}) }])[0]).toMatchObject({ owner: "emp_repo" });
  });

  it("counts one working day over a weekend", () => {
    const friday = Date.UTC(2027, 0, 8, 14);
    expect(pastOneWorkingDay(friday, friday + 30 * 3_600_000)).toBe(false);
    expect(pastOneWorkingDay(friday, friday + 3 * 24 * 3_600_000)).toBe(true);
  });

  it("one working day is the next working day's check, not two", () => {
    const found = Date.UTC(2027, 0, 5, 12, 5); // Tuesday 06:05 Central
    expect(pastOneWorkingDay(found, Date.UTC(2027, 0, 6, 5, 0))).toBe(false); // Tuesday 23:00 Central
    expect(pastOneWorkingDay(found, Date.UTC(2027, 0, 6, 12, 3))).toBe(true); // Wednesday's check, two minutes short of 24 hours
  });

  it("goes red without Simone when her daily run stored nothing today", async () => {
    const now = Date.now();
    const today = dayIdInZone(now);
    const store = (day: string) => env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('simone_operations', ?, ?)")
      .bind(JSON.stringify({ day, rows: [], issues: [] }), now).run();
    const red = () => row<{ status: string; hers: number }>("SELECT status, hers FROM system_alarms WHERE alarm_key = 'output:simone-daily-check'");
    await env.DB.prepare("DELETE FROM settings WHERE key = 'simone_operations'").run();
    expect(await watchSimone(env, 12, now)).toBe("early"); // never set up here
    await store("2020-01-01");
    expect(await watchSimone(env, 10, now)).toBe("early");
    expect(await watchSimone(env, 11, now)).toBe("red");
    expect(await red()).toEqual({ status: "open", hers: 1 });
    expect(await watchSimone(env, 12, now)).toBe("red");
    await store(today);
    expect(await watchSimone(env, 13, now)).toBe("ran");
    expect(await red()).toMatchObject({ status: "closed" });
  });

  /** The newest run happened then: the route stamps "now", and these stories take days. */
  const lastRunAt = (at: number) => env.DB.prepare("UPDATE duty_runs SET finished_at = ? WHERE rowid = (SELECT MAX(rowid) FROM duty_runs)").bind(at).run();
  const stop = { outcome: "failed", reason: "NAMED STOP [FIXTURE_STOP] invented" };
  const open = async () => (await alarms()).filter((a) => a.status === "open");

  it("a job that moves to another cause keeps its age, is never called fixed and is not announced twice", async () => {
    const duty = await aDuty();
    const t0 = Date.UTC(2027, 0, 4, 14);
    const hour = 3_600_000;
    await ran(duty.id, "OWED 49 repairs");
    await lastRunAt(t0);
    await superviseJobs(env, [], t0);
    const taskStatus = (id: string) => row<{ status: string }>("SELECT status FROM tasks WHERE id = ?", id);
    const firstRepair = (await open())[0]!.task_id!;
    await ran(duty.id, "", stop);
    await lastRunAt(t0 + 20 * hour);
    const moved = await superviseJobs(env, [], t0 + 25 * hour);
    expect(moved.lines).toHaveLength(1);
    expect(moved.note).toEqual(moved.lines); // a working day old, counted from the first line
    expect(await open()).toMatchObject([{ hers: 1, subject_id: duty.row, task_id: expect.any(String) }]);
    // One fault, one repair: the old line's repair had not started, so it is not left beside the new one.
    expect(await taskStatus(firstRepair)).toEqual({ status: "cancelled" });
    expect(await row("SELECT event FROM task_events WHERE task_id = ? AND event = 'cancelled'", firstRepair)).toEqual({ event: "cancelled" });
    const started = (await open())[0]!.task_id!;
    await env.DB.prepare("UPDATE tasks SET status = 'running' WHERE id = ?").bind(started).run();

    await ran(duty.id, "OWED 49 repairs");
    await lastRunAt(t0 + 26 * hour);
    const back = await superviseJobs(env, [], t0 + 26 * hour);
    expect(back.note).toEqual(["1 more open problem is on Today, with who has each."]);
    expect(await open()).toMatchObject([{ hers: 1, subject_id: duty.row }]);
    expect(await taskStatus(started)).toEqual({ status: "running" });
  });

  it("a job that has never reported work owed leaves after a later good run, and is never called fixed", async () => {
    const duty = await aDuty();
    const monday = Date.UTC(2027, 0, 4, 14);
    const hour = 3_600_000;
    await ran(duty.id, "", stop);
    await lastRunAt(monday);
    // Stopped, and never counted: it is not one of the jobs that report their work.
    expect((await superviseJobs(env, [], monday)).coverage).toContain("Work owed and done: 0 of ");
    await superviseJobs(env, [], monday + 25 * hour);
    const task = (await open())[0]!.task_id!;
    expect(await open()).toMatchObject([{ hers: 1, subject_id: duty.row }]);

    await ran(duty.id, "");
    await lastRunAt(monday + 26 * hour);
    const again = await superviseJobs(env, [], monday + 26 * hour);
    expect(again.note).toEqual([expect.stringMatching(/^RAN AGAIN, work owed not counted: .+\.$/)]);
    expect(await open()).toEqual([]);
    expect(await row("SELECT status FROM tasks WHERE id = ?", task)).toEqual({ status: "cancelled" });
    // Still not proven: it is back in the count, not called done.
    expect(again.items.find((i) => i.id === duty.row)).toMatchObject({ state: "unproven" });
  });

  it("a good run from before a job was listed does not release it", async () => {
    const duty = await aDuty();
    await ran(duty.id, "");
    await lastRunAt(Date.now() - 60_000);
    await raiseAlarm(env, { key: `output:owed:jobs:${duty.row}`, kind: "output_floor", text: "NOT WORKING: fixture.", subject_id: duty.row });
    await superviseJobs(env, []);
    expect(await open()).toMatchObject([{ subject_id: duty.row, text: expect.stringMatching(/^NOT PROVEN FIXED: /) }]);
  });

  it("a job the Worker counts stays not proven until a count proves it", async () => {
    const [job, spec] = Object.entries((schedule as unknown as { workerJobs: Record<string, { schedule?: string }> }).workerJobs)
      .find(([name, s]) => judged([]).some((i) => i.id === (s.schedule ?? name) && i.state !== "off" && i.reports))!;
    const check = { id: `worker-check:${job}`, coverage: "listed", state: "missing", evidence: "2027-01-04: handled 1 of 5 source items.", work: { owed: 5, done: 1 } };
    await superviseJobs(env, [check]);
    await superviseJobs(env, [{ id: check.id, coverage: "listed", state: "no_proof", ran: true, evidence: "it ran" }]);
    expect(await open()).toMatchObject([{ subject_id: spec.schedule ?? job,
      text: expect.stringMatching(/^NOT PROVEN FIXED: .+\. It stopped before, and nothing since says how much work was owed\. Kendra has it\.$/) }]);
  });

  it("a job with no count that ran again, read through the report route, leaves the list", async () => {
    const jobs = (schedule as unknown as { workerJobs: Record<string, { schedule?: string; source?: { count?: string }; handled?: { count?: string } }> }).workerJobs;
    const [job, spec] = Object.entries(jobs).find(([name, s]) => (s.source?.count === "unavailable" || s.handled?.count === "unavailable")
      && judged([]).some((i) => i.id === (s.schedule ?? name) && i.state !== "off" && !i.reports))!;
    const token = "olt_" + "b".repeat(64);
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
      .bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
    await env.DB.prepare("DELETE FROM settings WHERE key = 'simone_operations'").run();
    const report = (over: Record<string, unknown>) => apiJson("/api/simone/operations/report", { method: "POST",
      headers: { authorization: `Bearer ${token}` }, body: { day: dayIdInZone(Date.now()), issues: [], proposal: null,
        rows: [{ id: `worker-check:${job}`, name: "Fixture", kind: "schedule", aim: "a", coverage: "listed", evidence: "e", ...over }] } });
    expect((await report({ state: "missing" })).status).toBe(200);
    const listed = await open();
    expect(listed).toMatchObject([{ subject_id: spec.schedule ?? job }]);
    // Nothing said it ran: it stays.
    await report({ state: "no_proof" });
    expect(await open()).toHaveLength(1);
    expect((await report({ state: "no_proof", ran: true, evidence: "it ran" })).status).toBe(200);
    expect(await open()).toEqual([]);
  });

  it("out of AI plan room is a wait with no repair, until the job has had no good run for longer than its slots allow", async () => {
    const duty = await aDuty();
    const quiet = maxQuietMs((rows.find((r) => r.id === duty.row) as { slots?: string[] }).slots) ?? 36 * 3_600_000;
    const t0 = Date.UTC(2027, 0, 4, 14);
    const hour = 3_600_000;
    const full = { outcome: "failed", reason: "NAMED STOP [AI_USAGE_EXHAUSTED] invented" };
    await ran(duty.id, "", full);
    await lastRunAt(t0);
    const early = await superviseJobs(env, [], t0 + hour);
    expect(early.items.find((i) => i.id === duty.row)).toMatchObject({ state: "waiting", code: "PLAN_ROOM" });
    expect(await alarms()).toEqual([]);

    await ran(duty.id, "", full);
    await lastRunAt(t0 + quiet);
    const late = await superviseJobs(env, [], t0 + quiet + hour);
    expect(late.lines).toEqual([expect.stringMatching(/^STILL WAITING: .+\. It is waiting for AI plan room; no good run since Jan 4\. Kendra has it\.$/)]);
    expect(await open()).toMatchObject([{ task_id: null }]);
  });

  it("a stopped job that then waits for plan room stays on its line", async () => {
    const duty = await aDuty();
    await ran(duty.id, "", stop);
    await lastRunAt(Date.now() - 60_000);
    await superviseJobs(env, []);
    await ran(duty.id, "", { outcome: "failed", reason: "NAMED STOP [AI_USAGE_EXHAUSTED] invented" });
    await superviseJobs(env, []);
    expect(await open()).toMatchObject([{ subject_id: duty.row, text: expect.stringMatching(/^NOT PROVEN FIXED: /) }]);
  });

  it("a job she switches off after it reached her is not reported as fixed", async () => {
    const duty = await aDuty();
    const monday = Date.UTC(2027, 0, 4, 14);
    await ran(duty.id, "OWED 49 repairs");
    await lastRunAt(monday);
    await superviseJobs(env, [], monday);
    await lastRunAt(monday + 25 * 3_600_000);
    await superviseJobs(env, [], monday + 25 * 3_600_000);
    await env.DB.prepare("UPDATE standing_duties SET suspended = 1 WHERE id = ?").bind(duty.id).run();
    const off = await superviseJobs(env, [], monday + 26 * 3_600_000);
    expect(off.note).toEqual([]);
    expect(await open()).toEqual([]);
  });

  it("a duty another alarm already covers gets no second repair until that alarm closes", async () => {
    const duty = await aDuty();
    await raiseAlarm(env, { key: `output:${duty.id}`, kind: "output_floor", text: "NOT WORKING: fixture floor.", subject_id: duty.id });
    await ran(duty.id, "OWED 49 repairs");
    await superviseJobs(env, []);
    expect(await open()).toMatchObject([{ task_id: null }]);
    await clearAlarm(env, `output:${duty.id}`, "fixture");
    await superviseJobs(env, []);
    expect(await open()).toMatchObject([{ task_id: expect.any(String) }]);
  });

  it("an alarm that opens again names the jobs on it now", async () => {
    const raise = (subject_id: string) => raiseAlarm(env, { key: "output:owed:fixture", kind: "output_floor", text: "NOT WORKING: fixture.", subject_id });
    await raise("old");
    await clearAlarm(env, "output:owed:fixture", "fixture");
    await raise("new");
    expect(await open()).toMatchObject([{ subject_id: "new" }]);
  });

  it("the floor sweep leaves Simone's line alone", async () => {
    const duty = await aDuty();
    await env.DB.prepare("UPDATE standing_duties SET output_floor = NULL WHERE id = ?").bind(duty.id).run();
    for (const key of ["output:owed:fixture", "output:fixture-floor"]) {
      await raiseAlarm(env, { key, kind: "output_floor", text: "NOT WORKING: fixture.", subject_id: duty.id });
    }
    const { results } = await env.DB.prepare(ORPHAN_FLOOR_ALARMS).bind("fixture").all<{ alarm_key: string; subject_id: string }>();
    expect(results.filter((a) => a.subject_id === duty.id).map((a) => a.alarm_key)).toEqual(["output:fixture-floor"]);
  });

  it("says it could not check when the jobs' list cannot be read", async () => {
    const now = Date.now();
    const DB = new Proxy(env.DB, {
      get(target, property) {
        if (property === "prepare") {
          return (sql: string) => {
            if (sql.includes("FROM standing_duties d LEFT JOIN duty_runs")) throw new Error("fixture: the database did not answer");
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, property) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await storeOperatingReport({ ...env, DB }, { day: dayIdInZone(now), issues: [], proposal: null,
      rows: [{ id: "fixture", name: "Fixture", kind: "duty", aim: "a", evidence: "e", coverage: "listed", state: "verified" }] }, now);
    const saved = await row<{ body: string }>("SELECT body FROM morning_sections WHERE section = 'operations'");
    expect((JSON.parse(saved!.body) as { lines: string[] }).lines)
      .toContain("COULDN'T CHECK: whether the jobs did their work; the list could not be read.");
  });
});
