/**
 * Simone books their own follow-up work (FEATURE_RULES "Simone: booking her own follow-up work"). Invented work only.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { fileDueSimoneSchedule, nextAt, scheduleWork } from "../../src/worker/boss/agents/simoneSchedule";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { OWNER_ASKED } from "../../src/shared/boss/agents/ownerAuthority.mjs";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { zonedTime } from "../../src/shared/boss/timezone";
import { all, row } from "./helpers";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const worker = () => ({ ...env, TASKS: { send: async () => {} } } as unknown as typeof env);

/** Noon Central on a fixed day, so a day's caps never straddle midnight. */
const NOON = zonedTime(2027, 2, 1, 12);

const owner = { taskId: "tsk_owner", owner: true, booked: false };
const own = { taskId: "tsk_daily", owner: false, booked: false };
const booked = { taskId: "tsk_booked", owner: false, booked: true };

const add = (over: Record<string, unknown> = {}, caller = own, now = NOON) => scheduleWork(worker(), JSON.stringify({
  op: "add", words: "Check the fixture sweep really ran", reason: "It failed once.", every: "day", at: "13:00", job_key: "fixture-sweep", ...over,
}), caller, now) as Promise<any>;
const op = (name: string, key: string, caller = own, now = NOON, reason = "No longer needed.") =>
  scheduleWork(worker(), JSON.stringify({ op: name, job_key: key, reason }), caller, now) as Promise<any>;

const turns = () => all<{ id: string; status: string; input: string }>(
  "SELECT id, status, input FROM tasks WHERE employee_id = 'emp_chief' ORDER BY created_at, id");
const job = (key: string) => row<{ status: string; status_why: string; paused_by: string | null; next_at: number; ends_at: number }>(
  "SELECT * FROM simone_schedule WHERE job_key = ?", key);
const tick = (now: number) => fileDueSimoneSchedule(worker(), now);
const finishAll = () => env.DB.prepare("UPDATE tasks SET status = 'done' WHERE employee_id = 'emp_chief' AND status IN ('queued','running')").run();

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM simone_schedule").run();
  await env.DB.prepare("UPDATE tasks SET status = 'cancelled', created_at = 1 WHERE employee_id = 'emp_chief'").run();
  await env.DB.prepare("DELETE FROM settings WHERE key = 'owner_operating_stop'").run();
});

describe("a follow-up is filed when it is due", () => {
  it("files one turn at its Central time and no sooner", async () => {
    expect(await add()).toMatchObject({ ok: true, receipt: "fixture-sweep" });
    expect(await tick(NOON + HOUR - 1)).toEqual([]);
    const [id] = await tick(NOON + HOUR);
    const turn = (await turns()).find((t) => t.id === id)!;
    expect(JSON.parse(turn.input)).toMatchObject({ source: "simone_daily", unit: "follow-up", scheduled: "fixture-sweep" });
    expect(await job("fixture-sweep")).toMatchObject({ next_at: zonedTime(2027, 2, 2, 13) });
  });

  it("is still taken the next day, unlike yesterday's daily run", async () => {
    await add();
    const [id] = await tick(NOON + HOUR);
    await fileSimoneMessage(worker(), { source: "simone_daily", subject: "Yesterday", body: "Run the day." }, undefined, NOON + HOUR);
    const call = await claimSimone(worker(), NOON + DAY);
    expect(call?.id).toBe(id);
    expect(call?.message).toMatchObject({ scheduled: "fixture-sweep" });
  });

  it("waits behind stuck work, however old it is", async () => {
    await add();
    await tick(NOON + HOUR);
    await fileSimoneMessage(worker(), { source: "simone_stuck", unit: "stuck", subject: "Stuck", body: "A card stopped." }, undefined, NOON + 2 * HOUR);
    const first = await claimSimone(worker(), NOON + 2 * HOUR, false, null, false, true);
    expect(first?.message).toMatchObject({ source: "simone_stuck" });
  });

  it("never holds back a repair from West Peek OS, and nor does stuck work", async () => {
    await add();
    await tick(NOON + HOUR);
    await fileSimoneMessage(worker(), { source: "simone_stuck", unit: "stuck", subject: "Stuck", body: "A card stopped." }, undefined, NOON + 2 * HOUR);
    await fileSimoneMessage(worker(), { source: "tech_request", subject: "Tech repair", body: "A repair request.", agent_mac_only: 1,
      tech: { id: "fixture-repair", kind: "repair", repo: "fixture-repo", component: "sweep", from: "fixture" } } as never, undefined, NOON + 3 * HOUR);
    const first = await claimSimone(worker(), NOON + 3 * HOUR, false, null, true, true);
    expect(first?.message).toMatchObject({ source: "tech_request" });
  });

  it("keeps one waiting turn per job", async () => {
    await add();
    await tick(NOON + HOUR);
    expect(await tick(NOON + DAY + HOUR)).toEqual([]);
    await finishAll();
    expect(await tick(NOON + DAY + HOUR)).toHaveLength(1);
  });

  it("files nothing while the owner's stop holds", async () => {
    await add();
    await setSetting(env.DB, "owner_operating_stop", "stopped");
    expect(await tick(NOON + HOUR)).toEqual([]);
  });
});

describe("it cannot loop", () => {
  it("lets a booked turn list and pause, never book or resume", async () => {
    await add();
    expect(await add({ job_key: "another-job", words: "Book my own successor please" }, booked)).toMatchObject({ ok: false, code: "BOOKED_TURN_CANNOT_BOOK" });
    expect(await scheduleWork(worker(), '{"op":"list"}', booked, NOON)).toMatchObject({ ok: true });
    expect(await op("pause", "fixture-sweep", booked)).toMatchObject({ ok: true });
    expect(await op("resume", "fixture-sweep", booked)).toMatchObject({ ok: false, code: "BOOKED_TURN_CANNOT_BOOK" });
  });

  it("books at most six a day and runs at most ten", async () => {
    const one = (i: number, now: number) => add({ job_key: `job-number-${i}`, words: `Check fixture number ${i}` }, own, now);
    for (let i = 0; i < 6; i += 1) expect((await one(i, NOON)).ok).toBe(true);
    expect(await one(6, NOON)).toMatchObject({ ok: false, code: "SCHEDULE_DAY_CAP" });
    for (let i = 6; i < 10; i += 1) expect((await one(i, NOON + DAY)).ok).toBe(true);
    expect(await one(10, NOON + DAY)).toMatchObject({ ok: false, code: "SCHEDULE_FULL" });
  });

  it("files at most four booked turns a day and keeps the rest for tomorrow", async () => {
    for (let i = 0; i < 6; i += 1) await add({ job_key: `job-number-${i}`, words: `Check fixture number ${i}` });
    expect(await tick(NOON + HOUR)).toHaveLength(4);
    await finishAll();
    expect(await tick(NOON + 2 * HOUR)).toEqual([]);
    // The two that waited, then two of the daily ones: still four.
    expect(await tick(NOON + DAY + HOUR)).toHaveLength(4);
  });
});

describe("it does not outlive its reason", () => {
  it("ends a repeat after thirty days and a one-off after it ran", async () => {
    await add();
    await add({ job_key: "once-only", words: "Look at the fixture once", every: "once" });
    await tick(NOON + HOUR);
    expect(await job("once-only")).toMatchObject({ status: "RETIRED" });
    await finishAll();
    expect(await tick(NOON + 31 * DAY)).toEqual([]);
    expect(await job("fixture-sweep")).toMatchObject({ status: "RETIRED" });
  });

  it("drops the waiting turn on pause", async () => {
    await add();
    const [id] = await tick(NOON + HOUR);
    await op("pause", "fixture-sweep", own, NOON + 2 * HOUR);
    expect((await turns()).find((t) => t.id === id)).toMatchObject({ status: "cancelled" });
    expect(await tick(NOON + DAY + HOUR)).toEqual([]);
  });

  it("keeps the owner's pause, under its key and under a new one", async () => {
    await add();
    await op("pause", "fixture-sweep", owner);
    await op("pause", "fixture-sweep", own);
    expect(await job("fixture-sweep")).toMatchObject({ paused_by: "owner" });
    expect(await op("resume", "fixture-sweep")).toMatchObject({ ok: false, code: "OWNER_PAUSED_IT" });
    expect(await add()).toMatchObject({ ok: false, code: "JOB_IS_PAUSED" });
    expect(await add({ job_key: "same-work-again" })).toMatchObject({ ok: false, code: "JOB_IS_PAUSED" });
    expect(await op("resume", "fixture-sweep", owner)).toMatchObject({ ok: true });
  });

  it("refuses a time too far off, a missing reason and a credential", async () => {
    expect(await add({ every: "once", on: "2027-06-01" })).toMatchObject({ ok: false, code: "SCHEDULE_TIME_OUT_OF_RANGE" });
    expect(await add({ every: "once", on: "2027-02-30" })).toMatchObject({ ok: false, code: "SCHEDULE_ON_YYYY_MM_DD" });
    expect(await add({ reason: "" })).toMatchObject({ ok: false, code: "SCHEDULE_REASON_REQUIRED" });
    expect(await add({ words: "Check the sweep with\nSECRET FIXTURE_API_KEY=invented-fixture-value" })).toMatchObject({ ok: false, code: "CREDENTIAL_NOT_KEPT" });
  });
});

describe("the Central clock", () => {
  it("keeps the wall time across the spring change and finds the month day", () => {
    expect(nextAt({ every: "day", at: "09:00" }, zonedTime(2027, 3, 13, 10))).toBe(zonedTime(2027, 3, 14, 9));
    expect(nextAt({ every: "week", at: "09:00", weekday: 1 }, zonedTime(2027, 2, 1, 9))).toBe(zonedTime(2027, 2, 8, 9));
    expect(nextAt({ every: "month", at: "09:00", day: 28 }, zonedTime(2027, 2, 28, 10))).toBe(zonedTime(2027, 3, 28, 9));
  });
});

describe("the tool is held to the same proof as her other writes", () => {
  async function turn(message: Record<string, unknown>, authority?: string) {
    await fileSimoneMessage(worker(), { subject: "A turn", body: "Read the mail.", ...message } as never);
    const run = (await claimSimone(worker()))!;
    if (message.mail_id === "proved") {
      await env.DB.prepare(`INSERT OR REPLACE INTO boss_inbound_mail (id, received_at, to_addr, from_addr, authorised, dmarc_pass, outcome, why, subject, task_id)
        VALUES ('proved', 1, 'a@example.test', 'b@example.test', 1, 1, 'SIMONE_QUEUED', 'test', 'Fixture', ?)`).bind(run.id).run();
    }
    return (task: Record<string, unknown>) =>
      simoneTool(worker(), { id: run.id, lease: run.lease, tool: "schedule_work", task: JSON.stringify(task), authority }) as Promise<any>;
  }
  const wanted = { op: "add", words: "Check the fixture sweep really ran", reason: "It failed once.", every: "day", at: "13:00" };

  it("books from the daily run", async () => {
    const use = await turn({ source: "simone_daily" });
    expect(await use(wanted)).toMatchObject({ ok: true });
  });

  it("does not book for a mail nobody proved was the owner's, whatever words it quotes", async () => {
    const use = await turn({ source: "boss_inbound_mail", mail_id: "missing" }, OWNER_ASKED);
    expect(await use(wanted)).toMatchObject({ ok: false, code: "SCHEDULE_NOT_AUTHORIZED" });
    expect(await row("SELECT 1 AS x FROM simone_schedule")).toBeFalsy();
  });

  it("books from the owner's proven mail only on the owner's own words", async () => {
    const bare = await turn({ source: "boss_inbound_mail", mail_id: "proved" });
    expect(await bare(wanted)).toMatchObject({ ok: false, code: "NOT_IN_HER_WORDS" });
    expect(await bare({ op: "list" })).toMatchObject({ ok: true });
    await finishAll();
    const asked = await turn({ source: "boss_inbound_mail", mail_id: "proved" }, OWNER_ASKED);
    expect(await asked(wanted)).toMatchObject({ ok: true });
  });

  it("does not let a booked turn book", async () => {
    const use = await turn({ source: "simone_daily", unit: "follow-up", scheduled: "fixture-sweep" });
    expect(await use(wanted)).toMatchObject({ ok: false, code: "BOOKED_TURN_CANNOT_BOOK" });
  });
});
