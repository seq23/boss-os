/**
 * What wakes Simone (agents/wake.ts, her words 1 Jan 2027: "be triggered to awake when an event happens"): events, a
 * one-minute check with no model, and a look only after 4 quiet hours. Every test is a way it breaks. Invented data,
 * the network off.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import root from "../../src/worker/index";
import wrangler from "../../wrangler.toml?raw";
import { claimSimone, claimedSimone, fileSimoneMessage, releaseSimone, replySimone, SIMONE_LEASE_MS } from "../../src/worker/boss/agents/simone";
import { routeSimoneWhenMacIsDown } from "../../src/worker/boss/agents/simoneFallback";
import { fileVoiceAsk } from "../../src/worker/boss/agents/simone";
import { giveBackUnstarted, tendLook, wakeCheck, wakeTick } from "../../src/worker/boss/agents/wake";
import { noelleRunning } from "../../src/worker/boss/lib/noelleRunning";
import { setOperatingStop } from "../../src/worker/boss/lib/operatingStop";
import { ASK_BACKOFF_MS, ASK_FAULT_TRIES, dispatchFailedKey, FAST_KEY, LOOK_AFTER_KEY, LOOK_SWITCH_KEY, macKey, STARTS_AN_HOUR, startsKey, TICK_KEY, WAKE_CRON } from "../../src/worker/boss/agents/wakeTimes";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { setSetting, getSetting } from "../../src/worker/boss/lib/settings";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { all, apiJson, insertTask, row } from "./helpers";

const E = env as any;
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2027, 0, 5, 18, 0); // Tue 5 Jan 2027, noon Central
const gh = { ...E, GITHUB_SEQ23_PAT: "test-pat", BOSS_CLOCK_GITHUB_APP_ID: undefined };

const github = (status = 204) => vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(null, { status }));
const ask = (at: number, subject = "A venue") =>
  fileSimoneMessage(E, { source: "boss_inbound_mail", subject, body: "Find the opening hours.", from: "owner@example.test" }, undefined, at);
const routine = (at: number) =>
  fileSimoneMessage(E, { source: "simone_daily", subject: "Today's list", body: "The list.", scheduled: 1 } as any, undefined, at);
const macAt = (at: number) => setSetting(E.DB, macKey("simone"), String(at));
const task = (id: string) => row<{ status: string; attempts: number }>("SELECT status, attempts FROM tasks WHERE id = ?", id);
const route = (now: number, fetchImpl: ReturnType<typeof github>) =>
  routeSimoneWhenMacIsDown(gh, now, undefined, fetchImpl as any, { text: false });
const macClaim = (now: number) => claimSimone(gh, now, false);
const looks = () => all<{ id: string; status: string; input: string }>(
  "SELECT id, status, input FROM tasks WHERE employee_id = 'emp_chief' AND json_extract(input, '$.look') = 1 AND status = 'queued'");
const finished = async (at: number) => {
  const id = await insertTask({ employee_id: "emp_chief", status: "done", input: JSON.stringify({ agent: "simone" }) });
  await E.DB.prepare("UPDATE tasks SET finished_at = ? WHERE id = ?").bind(at, id).run();
  return id;
};
const runningWake = { loaded: true, running: true };
const idleWake = { loaded: true, running: false };

beforeEach(async () => {
  await E.DB.prepare("DELETE FROM settings WHERE key IN ('owner_operating_stop', 'noelle_control') OR key LIKE 'agent\\_%' ESCAPE '\\'").run();
  await E.DB.prepare(
    `UPDATE tasks SET status = 'done', finished_at = NULL, created_at = 0,
       input = CASE WHEN json_valid(input) THEN json_remove(input, '$.look') ELSE input END
     WHERE employee_id IN ('emp_chief','emp_growth')`).run();
  await E.DB.prepare("DELETE FROM sync_device").run();
});

describe("never two turns", () => {
  it("her Mac and GitHub claiming together: exactly one wins", async () => {
    const id = await ask(NOW - 3 * MIN);
    await macAt(NOW);
    const fetchImpl = github();
    const [mac, cloud] = await Promise.all([macClaim(NOW), route(NOW, fetchImpl)]);
    expect([mac?.id === id, cloud === "dispatched"].filter(Boolean)).toHaveLength(1);
    expect(await task(id)).toMatchObject({ status: "running", attempts: 1 });
  });

  it("a GitHub run holds off her Mac, even for another ask; her Mac's running turn holds off GitHub", async () => {
    const first = await ask(NOW - 5 * MIN);
    const second = await ask(NOW - 4 * MIN);
    await macAt(NOW);
    expect(await route(NOW, github())).toBe("dispatched");
    expect(await macClaim(NOW)).toBeNull();
    expect(await task(second)).toMatchObject({ status: "queued" });

    await E.DB.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").bind(first).run();
    expect(await macClaim(NOW)).toMatchObject({ id: second });
    await ask(NOW - 3 * MIN);
    const fetchImpl = github();
    await route(NOW, fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("her Mac asleep mid-turn: the lease frees the call and GitHub takes it", async () => {
    const id = await ask(NOW);
    await macAt(NOW);
    expect(await macClaim(NOW)).toMatchObject({ id });
    const fetchImpl = github();
    const later = NOW + SIMONE_LEASE_MS + MIN;
    expect(await route(later, fetchImpl)).toBe("dispatched");
    expect(await task(id)).toMatchObject({ status: "running", attempts: 2 });
  });
});

describe("who waits how long", () => {
  it("urgent: her Mac gets 2 minutes", async () => {
    await ask(NOW);
    await macAt(NOW + MIN);
    const fetchImpl = github();
    await route(NOW + MIN, fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
    await macAt(NOW + 2 * MIN + 1000);
    expect(await route(NOW + 2 * MIN + 1000, fetchImpl)).toBe("dispatched");
  });

  it("routine: her Mac gets 10 minutes", async () => {
    await routine(NOW);
    const fetchImpl = github();
    await macAt(NOW + 9 * MIN);
    await route(NOW + 9 * MIN, fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
    await macAt(NOW + 11 * MIN);
    expect(await route(NOW + 11 * MIN, fetchImpl)).toBe("dispatched");
  });

  it("two missed check-ins: GitHub at once; the handoff switched off: her Mac is away after 10", async () => {
    await ask(NOW);
    await macAt(NOW - 3 * MIN);
    await setSetting(E.DB, FAST_KEY, "off");
    const fetchImpl = github();
    await route(NOW, fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
    await setSetting(E.DB, FAST_KEY, "on");
    expect(await route(NOW, fetchImpl)).toBe("dispatched");
  });

  it("a message filed while her Mac is gone rings GitHub at once, with ids only", async () => {
    await macAt(NOW - HOUR);
    const fetchImpl = github();
    const real = globalThis.fetch;
    globalThis.fetch = fetchImpl as any;
    try {
      await fileSimoneMessage(gh, { source: "boss_inbound_mail", subject: "PRIVATE SUBJECT", body: "private words", from: "owner@example.test" }, undefined, NOW);
    } finally {
      globalThis.fetch = real;
    }
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const sent = String(fetchImpl.mock.calls[0]![1]!.body);
    expect(sent).not.toMatch(/private/i);
    expect(Object.keys(JSON.parse(sent).inputs).sort()).toEqual(["agent", "id", "lease", "turn"]);
  });
});

describe("GitHub or D1 down", () => {
  it("a run GitHub accepts and never starts is given back after 10 minutes, and her Mac takes it", async () => {
    const id = await ask(NOW);
    await macAt(NOW - HOUR);
    expect(await route(NOW, github())).toBe("dispatched");
    expect(await giveBackUnstarted(gh, NOW + 9 * MIN)).toBe(0);
    expect(await giveBackUnstarted(gh, NOW + 11 * MIN)).toBe(1);
    expect(await task(id)).toMatchObject({ status: "queued", attempts: 1 });
    expect(await row("SELECT json_extract(input, '$.agent_unrun') AS unrun FROM tasks WHERE id = ?", id)).toEqual({ unrun: 1 });
    expect((await all("SELECT id FROM task_events WHERE task_id = ? AND detail = 'NAMED STOP [AGENT_RUN_NEVER_STARTED]'", id))).toHaveLength(1);
    await macAt(NOW + 11 * MIN);
    expect(await macClaim(NOW + 11 * MIN)).toMatchObject({ id });
  });

  it("a run that asked for its call is never given back", async () => {
    const id = await ask(NOW);
    await macAt(NOW - HOUR);
    const fetchImpl = github();
    await route(NOW, fetchImpl);
    const { turn } = JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)).inputs;
    expect(await claimedSimone(gh, id, 1, turn, NOW + MIN)).toMatchObject({ id });
    expect(await giveBackUnstarted(gh, NOW + 11 * MIN)).toBe(0);
    expect(await task(id)).toMatchObject({ status: "running" });
  });

  it("a refused dispatch puts the call back and waits 5 minutes before the next", async () => {
    const id = await ask(NOW);
    await macAt(NOW - HOUR);
    const down = github(500);
    await route(NOW, down);
    expect(await task(id)).toMatchObject({ status: "queued", attempts: 1 });
    expect(await row("SELECT json_extract(input, '$.agent_unrun') AS unrun FROM tasks WHERE id = ?", id)).toEqual({ unrun: 1 });
    expect(await getSetting(E.DB, dispatchFailedKey("simone"))).toBe(String(NOW));
    const up = github();
    await route(NOW + 4 * MIN, up);
    expect(up).not.toHaveBeenCalled();
    expect(await route(NOW + 6 * MIN, up)).toBe("dispatched");
  });

  it("a D1 read that fails is an error, never an empty list", async () => {
    const broken = { ...gh, DB: { prepare: () => { throw new Error("D1 down"); }, batch: () => { throw new Error("D1 down"); } } };
    await expect(wakeCheck(broken, { simone: idleWake }, NOW)).rejects.toThrow("D1 down");
  });

  it("a tick step that cannot read says unknown, not idle", async () => {
    const DB = { prepare: (sql: string) => { if (sql.startsWith("SELECT 1 FROM tasks WHERE employee_id = ? AND status = 'queued'")) throw new Error("D1 down"); return E.DB.prepare(sql); } };
    const done = await wakeTick({ ...gh, DB }, NOW, github() as any);
    expect(done).toMatchObject({ simone: "unknown" });
  });
});

describe("the one-minute check", () => {
  it("rings once for an unchanged item, again after an hour, and again when the item changes", async () => {
    const id = await ask(NOW);
    expect(await wakeCheck(gh, { simone: idleWake }, NOW)).toEqual({ wake: ["simone"] });
    expect(await wakeCheck(gh, { simone: idleWake }, NOW + MIN)).toEqual({ wake: [] });
    expect(await wakeCheck(gh, { simone: idleWake }, NOW + HOUR + MIN)).toEqual({ wake: ["simone"] });
    await E.DB.prepare("UPDATE tasks SET attempts = 1 WHERE id = ?").bind(id).run();
    expect(await wakeCheck(gh, { simone: idleWake }, NOW + HOUR + 2 * MIN)).toEqual({ wake: ["simone"] });
    expect(JSON.parse((await all<{ detail: string }>("SELECT detail FROM task_events WHERE task_id = ? AND event = 'agent_wake' ORDER BY ts LIMIT 1", id))[0]!.detail))
      .toEqual({ reason: "check", lane: "mac", found: 1 });
  });

  it("stamps only a loaded job, never starts a running one, and wakes nobody with an empty queue", async () => {
    expect(await wakeCheck(gh, { simone: { loaded: false } }, NOW)).toEqual({ wake: [] });
    expect(await getSetting(E.DB, macKey("simone"))).toBeNull();
    expect(await wakeCheck(gh, { simone: idleWake }, NOW)).toEqual({ wake: [] });
    expect(await getSetting(E.DB, macKey("simone"))).toBe(String(NOW));
    await ask(NOW);
    expect(await wakeCheck(gh, { simone: runningWake }, NOW)).toEqual({ wake: [] });
  });

  it("gives Noelle no wake while her switch is off, and one once it is on", async () => {
    await insertTask({ employee_id: "emp_growth", status: "queued", input: JSON.stringify({ source: "boss_inbound_mail" }) });
    for (const state of ["stopped", "paused"]) {
      await setSetting(E.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state }));
      expect(await wakeCheck(gh, { noelle: idleWake }, NOW)).toEqual({ wake: [] });
    }
    await setSetting(E.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "run" }));
    expect(await wakeCheck(gh, { noelle: idleWake }, NOW)).toEqual({ wake: ["noelle"] });
  });

  it("treats a missing or unreadable Noelle switch as off: no wake, no GitHub run, on either tick", async () => {
    const id = await insertTask({
      employee_id: "emp_growth", status: "queued", lane: "ops", intake_kind: "one_off",
      input: JSON.stringify({ source: "boss_inbound_mail", from: "owner@example.test", subject: "#noelle porch reels", tag: "#noelle", body: "Queue three porch reels." }),
    });
    // Filed an hour ago, so it is GitHub's whatever the real date makes of her Mac's last check: only the switch holds it.
    await E.DB.prepare("UPDATE tasks SET created_at = ? WHERE id = ?").bind(Date.now() - 3600_000, id).run();
    const fetchImpl = github();
    vi.stubGlobal("fetch", fetchImpl);
    const fiveMinuteTick = async () => {
      const chassis = { ...gh, WP_OS_DB: E.DB, WP_OS_DOCUMENTS: E.VAULT, WP_OS_KV: E.SESSIONS, DB: undefined };
      const ctx = createExecutionContext();
      await root.scheduled!({ cron: "*/5 * * * *", scheduledTime: Date.now(), noRetry: () => {} } as unknown as ScheduledController, chassis as any, ctx);
      await waitOnExecutionContext(ctx);
    };
    const noelleRuns = () => fetchImpl.mock.calls.filter(([, init]) => String(init?.body ?? "").includes('"noelle"')).length;
    expect(await noelleRunning({ ...gh, DB: { prepare: () => { throw new Error("D1 down"); } } } as any)).toBe(false);
    try {
      for (const raw of [null, "not json", JSON.stringify({ state: "on" })]) {
        if (raw !== null) await setSetting(E.DB, NOELLE_CONTROL_KEY, raw);
        expect(await wakeCheck(gh, { noelle: idleWake }, NOW)).toEqual({ wake: [] });
        expect((await wakeTick(gh, NOW, fetchImpl as any) as any).noelle).toBe("off");
        await fiveMinuteTick();
        expect(noelleRuns()).toBe(0);
        expect(await task(id)).toEqual({ status: "queued", attempts: 0 });
      }
      await setSetting(E.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "run" }));
      await fiveMinuteTick();
      expect(noelleRuns()).toBe(1);
      expect((await task(id))?.status).toBe("running");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("needs the machine token on its door", async () => {
    const token = `olt_${"f".repeat(64)}`;
    await setSetting(E.DB, TOKEN_KEY, await sha256Hex(token));
    expect((await apiJson("/api/simone/wake-check", { method: "POST", body: {} })).status).toBe(401);
    expect((await apiJson("/api/simone/wake-check", { method: "POST", body: {}, headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });

  it("the Worker's tick with nothing queued starts nothing and says it ran", async () => {
    await setSetting(E.DB, LOOK_SWITCH_KEY, "off");
    const fetchImpl = github();
    expect(await wakeTick(gh, NOW, fetchImpl as any)).toMatchObject({ simone: "idle", noelle: "idle" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await getSetting(E.DB, TICK_KEY)).toBe(String(NOW));
  });
});

describe("the Worker's one-minute cron", () => {
  it("is on wrangler.toml and runs through the real scheduled() on the Worker's own bindings", async () => {
    const chassis = { ...E, WP_OS_DB: E.DB, WP_OS_DOCUMENTS: E.VAULT, WP_OS_KV: E.SESSIONS, DB: undefined };
    const ctx = createExecutionContext();
    const before = Date.now();
    await root.scheduled!({ cron: WAKE_CRON, scheduledTime: before, noRetry: () => {} } as unknown as ScheduledController, chassis as any, ctx);
    await waitOnExecutionContext(ctx);
    const ticked = Number(await getSetting(E.DB, TICK_KEY));
    expect(ticked).toBeGreaterThanOrEqual(before);
    expect(ticked).toBeLessThanOrEqual(Date.now());
    expect(wrangler).toMatch(/crons = \[[^\]]*"\* \* \* \* \*"/);
  });

  it("returns before the hourly lanes: not one of them runs every minute", async () => {
    // With her stop on, reaching the hourly lanes writes their run record, so the record shows whether the tick got there.
    const chassis = { ...E, WP_OS_DB: E.DB, WP_OS_DOCUMENTS: E.VAULT, WP_OS_KV: E.SESSIONS, DB: undefined };
    const run = async (cron: string) => {
      const ctx = createExecutionContext();
      await root.scheduled!({ cron, scheduledTime: Date.now(), noRetry: () => {} } as unknown as ScheduledController, chassis as any, ctx);
      await waitOnExecutionContext(ctx);
      return (await all("SELECT job FROM cloud_job_dispatches WHERE job = 'boss-os-wrangler-toml'")).length;
    };
    await E.DB.prepare("DELETE FROM cloud_job_dispatches WHERE job = 'boss-os-wrangler-toml'").run();
    await setOperatingStop(E, true, Date.now());
    try {
      expect(await run(WAKE_CRON)).toBe(0);
      expect(await run("0 * * * *")).toBeGreaterThan(0); // the same read does see the hourly lanes
    } finally {
      await setOperatingStop(E, false, Date.now());
    }
  });
});

describe("the quiet look", () => {
  const day = (n: number) => NOW + n * 24 * HOUR;

  it("is filed after 4 hours with no finished turn, once", async () => {
    await finished(day(1) - 3 * HOUR);
    expect(await tendLook(gh, day(1))).toBe("not_due");
    expect(await tendLook(gh, day(1) + HOUR + MIN)).toBe("filed");
    expect(await tendLook(gh, day(1) + HOUR + 2 * MIN)).toBe("waiting");
    expect(await looks()).toHaveLength(1);
  });

  it("after an outage one look waits, not twelve", async () => {
    expect(await tendLook(gh, day(2))).toBe("filed");
    expect(await tendLook(gh, day(2) + 12 * HOUR)).toBe("filed");
    expect(await looks()).toHaveLength(1);
  });

  it("is not retried within an hour of one that failed", async () => {
    await tendLook(gh, day(3));
    await E.DB.prepare("UPDATE tasks SET status = 'failed' WHERE id = ?").bind((await looks())[0]!.id).run();
    expect(await tendLook(gh, day(3) + 59 * MIN)).toBe("not_due");
    expect(await tendLook(gh, day(3) + HOUR + MIN)).toBe("filed");
  });

  it("that stops on the real release path is dropped, not failed", async () => {
    await tendLook(gh, day(10));
    const call = (await macClaim(day(10)))!;
    expect(await releaseSimone(gh, call.id, call.lease, "NAMED STOP [SEAT_SPENT]", {}, day(10) + MIN)).toBe(true);
    expect(await task(call.id)).toMatchObject({ status: "cancelled" });
  });

  it("is filed at most 6 times a Central day", async () => {
    for (let i = 0; i < 6; i++) {
      await insertTask({ employee_id: "emp_chief", status: "done", input: JSON.stringify({ agent: "simone", look: 1 }) });
    }
    await E.DB.prepare("UPDATE tasks SET created_at = ? WHERE json_extract(input, '$.look') = 1 AND employee_id = 'emp_chief'").bind(day(4) - 5 * HOUR).run();
    expect(await tendLook(gh, day(4))).toBe("not_due");
  });

  it("never stands in front of a real ask, and a waiting one is replaced by it", async () => {
    await tendLook(gh, day(5));
    const id = await ask(day(5) + MIN);
    expect(await macClaim(day(5) + MIN)).toMatchObject({ id });
    await E.DB.prepare("UPDATE tasks SET status = 'queued', started_at = NULL WHERE id = ?").bind(id).run();
    expect(await tendLook(gh, day(5) + 2 * MIN)).toBe("waiting");
    expect(await looks()).toHaveLength(0);
  });

  it("waits behind her daily pass, even a daily pass filed after it", async () => {
    await tendLook(gh, day(5));
    const id = await routine(day(5) + MIN);
    expect(await macClaim(day(5) + 2 * MIN)).toMatchObject({ id });
  });

  it("is off by its switch, which also drops a waiting one, and a test can shorten the wait", async () => {
    await tendLook(gh, day(6));
    await setSetting(E.DB, LOOK_SWITCH_KEY, "off");
    expect(await tendLook(gh, day(6) + MIN)).toBe("off");
    expect(await looks()).toHaveLength(0);
    await setSetting(E.DB, LOOK_SWITCH_KEY, "on");
    await finished(day(7) - 11 * MIN);
    expect(await tendLook(gh, day(7))).toBe("not_due");
    await setSetting(E.DB, LOOK_AFTER_KEY, "10");
    expect(await tendLook(gh, day(7))).toBe("filed");
  });

  it("counts 4 real hours across the night the clocks go forward", async () => {
    const start = Date.UTC(2027, 2, 14, 7, 0); // 01:00 CST, an hour before 02:00 jumps to 03:00
    await finished(start);
    expect(await tendLook(gh, start + 4 * HOUR - MIN)).toBe("not_due");
    expect(await tendLook(gh, start + 4 * HOUR + MIN)).toBe("filed");
  });

  it("carries ids and counts only, never a title, and says so when nothing waits", async () => {
    await tendLook(gh, day(8));
    expect(JSON.parse((await looks())[0]!.input).body).toContain("Code counted nothing");
    const secret = await insertTask({ employee_id: "emp_chief", status: "failed", title: "SECRET NAME deal", input: JSON.stringify({ agent: "simone" }) });
    await E.DB.prepare("UPDATE tasks SET finished_at = ? WHERE id = ?").bind(day(9) - 2 * HOUR, secret).run();
    await tendLook(gh, day(9));
    const body = JSON.parse((await looks())[0]!.input).body as string;
    expect(body).toContain(`[[task:${secret}]] failed 2h`);
    expect(body).not.toContain("SECRET");
  });
});

describe("an ask that keeps stopping", () => {
  const detail = (id: string) => row<{ status: string; error: string; after: number }>(
    "SELECT status, error, json_extract(input, '$.agent_after') AS after FROM tasks WHERE id = ?", id);

  it("waits 1, 5, 15 and 60 minutes, then is blocked by name after 5 tries and says so", async () => {
    const id = await ask(NOW);
    let at = NOW;
    for (let n = 1; n <= ASK_FAULT_TRIES; n++) {
      const call = (await claimSimone(gh, at, false))!;
      expect(call.id).toBe(id);
      await releaseSimone(gh, id, call.lease, "RUN_FAILED", {}, at);
      if (n < ASK_FAULT_TRIES) {
        expect(await detail(id)).toMatchObject({ status: "queued", after: at + ASK_BACKOFF_MS[n - 1]! });
        at += ASK_BACKOFF_MS[n - 1]!;
      }
    }
    expect(await detail(id)).toMatchObject({ status: "failed", error: "ASK_KEEPS_STOPPING" });
    const notices = await all<{ body: string }>("SELECT body FROM boss_task_notices WHERE task_id = ?", id);
    expect(notices.map((n) => n.body).join(" ")).toContain("ASK_KEEPS_STOPPING");
  });

  it("is not taken by a wake before its wait is over", async () => {
    const id = await ask(NOW);
    const call = (await claimSimone(gh, NOW, false))!;
    await releaseSimone(gh, id, call.lease, "RUN_FAILED", {}, NOW);
    const early = await claimSimone(gh, NOW + MIN - 1, false, null, false, false, null, false, false, null, true);
    expect(early).toBeFalsy();
    expect((await claimSimone(gh, NOW + MIN, false, null, false, false, null, false, false, null, true))?.id).toBe(id);
  });

  it("a GitHub run given back before it started is not one of its tries", async () => {
    const id = await routine(NOW);
    let at = NOW;
    for (let n = 0; n < 4; n++) {
      expect((await claimSimone(gh, at, false, `turn-${n}`))?.id).toBe(id);
      expect(await giveBackUnstarted(gh, at + HOUR)).toBe(1);
      at += 2 * HOUR;
    }
    let real = 0;
    while ((await task(id))?.status === "queued" && real < 10) {
      const call = (await claimSimone(gh, at, false))!;
      await releaseSimone(gh, id, call.lease, "RUN_FAILED", {}, at);
      at += HOUR;
      real++;
    }
    expect(real).toBe(3);
  });
});

describe("the most starts in an hour", () => {
  const full = (agoMs: number) => JSON.stringify(Array.from({ length: STARTS_AN_HOUR }, () => NOW - agoMs));

  it("her Mac: no 13th start inside the hour, and the next hour starts again", async () => {
    await ask(NOW);
    await setSetting(E.DB, startsKey("simone", "mac"), full(30 * MIN));
    expect(await wakeCheck(gh, { simone: idleWake }, NOW)).toEqual({ wake: [] });
    await setSetting(E.DB, startsKey("simone", "mac"), full(HOUR));
    expect(await wakeCheck(gh, { simone: idleWake }, NOW)).toEqual({ wake: ["simone"] });
    expect(JSON.parse((await getSetting(E.DB, startsKey("simone", "mac")))!)).toEqual([NOW]);
  });

  it("GitHub: no 13th run inside the hour, and nothing is claimed for one", async () => {
    const id = await ask(NOW - 10 * MIN);
    await macAt(NOW - HOUR);
    await setSetting(E.DB, startsKey("simone", "github"), full(30 * MIN));
    const fetchImpl = github();
    await routeSimoneWhenMacIsDown(gh, NOW, undefined, fetchImpl as any, { text: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await task(id)).toEqual({ status: "queued", attempts: 0 });
    await setSetting(E.DB, startsKey("simone", "github"), full(HOUR));
    await routeSimoneWhenMacIsDown(gh, NOW, undefined, fetchImpl as any, { text: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.parse((await getSetting(E.DB, startsKey("simone", "github")))!)).toEqual([NOW]);
  });
});

describe("only the turn holding the call may report it", () => {
  it("release, reply and handoff without this run's token are refused; with it they count", async () => {
    const token = `olt_${"e".repeat(64)}`;
    await setSetting(E.DB, TOKEN_KEY, await sha256Hex(token));
    const id = await ask(NOW - 10 * MIN);
    await macAt(NOW - HOUR);
    const fetchImpl = github();
    await routeSimoneWhenMacIsDown(gh, NOW, undefined, fetchImpl as any, { text: false });
    const sent = JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)).inputs;
    const post = async (path: string, body: Record<string, unknown>) => (await apiJson<any>(`/api/simone${path}`, {
      method: "POST", body: { id, lease: Number(sent.lease), ...body }, headers: { authorization: `Bearer ${token}` },
    })).body.data;
    for (const turn of [{}, { turn: "not-this-run" }]) {
      expect(await post("/release", { code: "RUN_FAILED", ...turn })).toEqual({ released: false });
      expect(await post("/reply", { text: "Done.", work: ["looked"], ...turn })).toEqual({ replied: false });
      expect(await post("/handoff", { assignments: [], ...turn })).toEqual({ replied: false });
    }
    expect((await task(id))?.status).toBe("running");
    expect(await post("/release", { code: "RUN_FAILED", turn: sent.turn })).toEqual({ released: true });
  });
});

describe("an ask by voice", () => {
  it("rings GitHub at once when her Mac's check has stopped", async () => {
    await macAt(NOW - HOUR);
    const fetchImpl = github();
    vi.stubGlobal("fetch", fetchImpl);
    try {
      expect(await fileVoiceAsk(gh, { body: "What time does the venue open?" }, NOW)).toBe("saved");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
