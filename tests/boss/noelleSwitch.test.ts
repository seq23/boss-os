/**
 * b7 (her ruling A3) in the Worker: a missing, unreadable or malformed Noelle switch row means stopped, the reason is
 * named, and a call waiting for her stays waiting with no try spent.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { noelleRunning, noelleStop } from "../../src/worker/boss/lib/noelleRunning";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { claimCall, noelleWatch, releaseCall } from "../../src/worker/boss/growth/noelle";
import { setReplyChecker } from "../../src/worker/boss/growth/replies";
import { handleTask } from "../../src/worker/boss/queue/consumer";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import { insertTask } from "./helpers";

const E = env as any;
const TOKEN = `olt_${"b7".repeat(32)}`;
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("spa") },
} as unknown as Env;
const machine = async (path: string, body?: unknown) => {
  const r = await handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/growth${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), outer);
  expect(r.status).toBe(200);
  return ((await r.json()) as any).data;
};
const sw = (value: string | null) => (value === null
  ? env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(NOELLE_CONTROL_KEY).run()
  : setSetting(env.DB, NOELLE_CONTROL_KEY, value));
const call = (over: Record<string, unknown> = {}) => insertTask({
  status: "queued", employee_id: "emp_growth", lane: "ops", title: "Fill the porch reels", intake_kind: "one_off",
  input: JSON.stringify({ source: "boss_page", body: "Queue three porch reels." }), ...over,
});
const task = async (id: string) => env.DB.prepare("SELECT status, attempts FROM tasks WHERE id = ?").bind(id).first<{ status: string; attempts: number }>();
/** The database that answers every statement but the ones whose SQL matches. */
const dbDownOn = (match: RegExp) => new Proxy(env.DB, {
  get(db, key) {
    if (key !== "prepare") return Reflect.get(db, key).bind?.(db) ?? Reflect.get(db, key);
    return (sql: string) => {
      if (match.test(sql)) throw new Error("D1_ERROR: Network connection lost");
      return db.prepare(sql);
    };
  },
});

const OFF: [string, string | null, string][] = [
  ["no row", null, "NOELLE_SWITCH_MISSING"],
  ["a row that is not JSON", "{run", "NOELLE_SWITCH_MALFORMED"],
  ["a run row with a broken cap", JSON.stringify({ state: "run", caps: { prsPerRun: "all" } }), "NOELLE_SWITCH_MALFORMED"],
  ["paused", JSON.stringify({ state: "paused" }), "NOELLE_PAUSED"],
  ["stopped", JSON.stringify({ state: "stopped" }), "NOELLE_STOPPED"],
];

beforeEach(async () => {
  await env.DB.exec("DELETE FROM task_events WHERE task_id IN (SELECT id FROM tasks WHERE employee_id = 'emp_growth'); DELETE FROM boss_task_notices WHERE task_id IN (SELECT id FROM tasks WHERE employee_id = 'emp_growth'); DELETE FROM backend_runs WHERE task_id IN (SELECT id FROM tasks WHERE employee_id = 'emp_growth'); DELETE FROM tasks WHERE employee_id = 'emp_growth';");
  await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
});
afterEach(async () => {
  await env.DB.prepare("DELETE FROM settings WHERE key = 'owner_operating_stop'").run();
  await sw(JSON.stringify({ state: "run", redirect: "", caps: {} }));
});

describe("noelleStop names why she may not act", () => {
  it.each(OFF)("%s", async (_name, value, why) => {
    await sw(value);
    expect(await noelleStop(E)).toBe(why);
    expect(await noelleRunning(E)).toBe(false);
  });

  it("a whole run row is the only yes, and the owner's stop beats it", async () => {
    expect(await noelleStop(E)).toBe("");
    expect(await noelleRunning(E)).toBe(true);
    await setSetting(env.DB, "owner_operating_stop", "stopped");
    expect(await noelleStop(E)).toBe("BOSS_STOPPED");
  });

  it.each([["every read", /./], ["the switch read, part way through", /SELECT value FROM settings WHERE key/]])(
    "the database down on %s is a stop, never a throw", async (_name, match) => {
      const down = { ...E, DB: dbDownOn(match as RegExp) };
      expect(await noelleStop(down)).toBe("NOELLE_SWITCH_UNREAD");
      expect(await noelleRunning(down)).toBe(false);
    });
});

describe("a call waiting for her, while the switch says no", () => {
  it.each(OFF)("%s: nobody claims it and no try is spent", async (_name, value) => {
    const id = await call();
    await sw(value);
    expect(await claimCall(E, "mac")).toBeNull();
    expect((await machine("/noelle/call/claim", { device_id: "mac" })).call).toBeNull();
    expect(await task(id)).toEqual({ status: "queued", attempts: 0 });
  });

  it("the same call is claimed once she is set to run", async () => {
    const id = await call();
    await sw(null);
    expect(await claimCall(E, "mac")).toBeNull();
    await sw(JSON.stringify({ state: "run" }));
    expect(await claimCall(E, "mac")).toMatchObject({ task_id: id });
    expect(await task(id)).toEqual({ status: "running", attempts: 1 });
  });

  it("her Mac is told the reason, and gets no words for a ship while she is off", async () => {
    const id = await call({ status: "running" });
    expect(await machine("/noelle/control")).toMatchObject({ state: "run", reason: "" });
    expect((await machine("/noelle/call/words", { task_id: id })).words).toBe("Queue three porch reels.");
    await sw(null);
    expect(await machine("/noelle/control")).toMatchObject({ state: "stopped", reason: "NOELLE_SWITCH_MISSING" });
    expect((await machine("/noelle/call/words", { task_id: id })).words).toBeNull();
    await sw("{run");
    expect(await machine("/noelle/control")).toMatchObject({ state: "stopped", reason: "NOELLE_SWITCH_MALFORMED" });
    await setSetting(env.DB, "owner_operating_stop", "stopped");
    expect(await machine("/noelle/control")).toMatchObject({ state: "stopped", reason: "BOSS_STOPPED" });
  });
});


// ---------------------------------------------------------------- what still ran while she was stopped (review of #1376)

const STOPPED = JSON.stringify({ state: "stopped" });
const RUN = JSON.stringify({ state: "run", redirect: "", caps: {} });
const draftRow = (id: string, status: string, over: Record<string, unknown> = {}) => {
  const r: Record<string, unknown> = { id, platform: "threads", account: "approvalprep", business: "approvalprep", place: "threads",
    thread_url: `https://www.threads.net/@a/post/${id}`, why_seen: "a question we can answer", reply_to_id: "99", draft_text: "An honest answer.",
    status, created_at: Date.now(), updated_at: Date.now(), ...over };
  return env.DB.prepare(`INSERT INTO reply_drafts (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`).bind(...Object.values(r)).run();
};
const all = async (sql: string) => ((await env.DB.prepare(sql).all<any>()).results ?? []);
const raw = async (path: string, body: unknown) => {
  const r = await handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/growth${path}`, {
    method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body),
  }), outer);
  return { status: r.status, text: await r.text() };
};
const clear = () => env.DB.exec("DELETE FROM reply_drafts; DELETE FROM noelle_actions; DELETE FROM noelle_runs; DELETE FROM boss_task_notices WHERE from_name = 'Noelle';");

describe("the nightly watch while she is stopped", () => {
  const WED = Date.parse("2026-12-02T18:00:00Z");
  const SUN = Date.parse("2026-12-06T18:00:00Z");
  const OFF_MAP = { agents: [{ name: "Noelle", status: "off", trigger: "her word" }] };
  const noFetch = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
  let checked = 0;
  /** Three days running on one stop, and drafts waiting to be checked, booked and closed. */
  const seed = async () => {
    await clear();
    // Yesterday and the two days before: the stop is three days old, and today has no run of hers.
    for (const day of ["2026-11-29", "2026-11-30", "2026-12-01"]) await env.DB.prepare(`INSERT INTO noelle_runs (id, day, slot, kind, state, stops, calls, line, reads, created_at, updated_at)
      VALUES (?,?,'14:37','daily','stopped','["NO_PLAN"]',0,'x','[]',0,0)`).bind(`run-${day}`, day).run();
    await draftRow("unread", "drafted");
    for (const i of [1, 2, 3, 4, 5]) await draftRow(`ok${i}`, "checked", { platform: "reddit", account: i < 4 ? "founder" : "approvalprep", reply_to_id: null, thread_url: `https://www.reddit.com/r/s/comments/t${i}/q`, google_rank: i });
    await draftRow("booked", "booked", { sitting_day: "2026-12-06" });
  };
  beforeEach(() => { checked = 0; setReplyChecker(async () => { checked++; return { verdict: "pass", reasons: [] }; }); });
  afterEach(async () => { setReplyChecker(null); await clear(); });

  it.each([["Wednesday", WED], ["Sunday", SUN]])("%s: no model call, no booking, no draft moved, no notice; the off line is still written", async (_name, now) => {
    await seed();
    await sw(STOPPED);
    const before = await all("SELECT id, status, sitting_day FROM reply_drafts ORDER BY id");
    await noelleWatch(E, now, noFetch, OFF_MAP);
    expect(checked).toBe(0);
    expect(await all("SELECT id, status, sitting_day FROM reply_drafts ORDER BY id")).toEqual(before);
    expect(await all("SELECT item FROM noelle_actions")).toEqual([]);
    expect(await all("SELECT id FROM boss_task_notices WHERE from_name = 'Noelle'")).toEqual([]);
    expect(JSON.stringify(await all("SELECT body FROM morning_sections WHERE section = 'growth'"))).toMatch(/off/i);
  });

  it("the same days, set to run: the draft is checked, the sitting is weighed, the old stop is raised and Sunday closes", async () => {
    await seed();
    await sw(RUN);
    await noelleWatch(E, WED, noFetch, OFF_MAP);
    expect(checked).toBe(1);
    // Two threads clear the per-place cap, under the four it books at: the weighing itself is recorded.
    expect(await all("SELECT item FROM noelle_actions")).toHaveLength(1);
    expect(await all("SELECT id FROM boss_task_notices WHERE from_name = 'Noelle'")).toHaveLength(1);
    await noelleWatch(E, SUN, noFetch, OFF_MAP);
    expect(await all("SELECT id FROM reply_drafts WHERE id = 'booked' AND status = 'booked'")).toEqual([]);
  });
});

describe("the doors that hand out or write as Noelle, while she is stopped", () => {
  beforeEach(clear);
  afterEach(clear);

  it("no Threads reply is handed out to publish, and none is claimed", async () => {
    await draftRow("rpl_probe", "checked");
    await sw(STOPPED);
    expect(await machine("/noelle/replies/next")).toEqual({ draft: null, why: "NOELLE_STOPPED" });
    expect(await all("SELECT status FROM reply_drafts")).toEqual([{ status: "checked" }]);
    await sw(RUN);
    expect((await machine("/noelle/replies/next")).draft).toMatchObject({ id: "rpl_probe" });
  });

  it.each(["/noelle/replies", "/noelle/notice", "/noelle/backlinks", "/noelle/bet", "/noelle/brain", "/noelle/strategy", "/noelle/plan", "/noelle/call/reply"])(
    "%s refuses while stopped, and not for that reason while she runs", async (path) => {
      const id = await call({ status: "running" });
      const body = { task_id: id, text: "Done.", business: "approvalprep", edit: {}, seed: "x", slug: "spry", section: "Numbers", drafts: [] };
      await sw(STOPPED);
      const off = await raw(path, body);
      expect([off.status, off.text.includes("NOELLE_NOT_RUNNING] NOELLE_STOPPED")]).toEqual([409, true]);
      expect((await task(id))?.status).toBe("running");
      expect(await all("SELECT id FROM boss_task_notices WHERE from_name = 'Noelle'")).toEqual([]);
      await sw(RUN);
      expect((await raw(path, body)).text).not.toContain("NOELLE_NOT_RUNNING");
    });

  it("what records or hands back stays open while stopped", async () => {
    await sw(STOPPED);
    for (const path of ["/noelle/done", "/noelle/ledger", "/noelle/call/release", "/noelle/replies/release", "/noelle/replies/posted"]) {
      const r = await raw(path, {});
      expect([path, r.status === 409, r.text.includes("NOELLE_NOT_RUNNING")]).toEqual([path, false, false]);
    }
  });

  it("a call already handed back to the ladder gets no answer while stopped, and her own run claims it once she is on", async () => {
    const id = await call();
    expect(await claimCall(E, "mac")).toMatchObject({ task_id: id });
    expect(await releaseCall(E, { task_id: id, stop: "NAMED STOP [CLOUD_ANSWER] both out of usage" })).toMatchObject({ released: true, cloud: true });
    await sw(STOPPED);
    await handleTask(E, { taskId: id, lane: "ops" });
    expect(await task(id)).toMatchObject({ status: "queued" });
    expect(await all(`SELECT id FROM backend_runs WHERE task_id = '${id}'`)).toEqual([]);
    expect(await all(`SELECT event FROM task_events WHERE task_id = '${id}' AND event = 'started'`)).toEqual([]);
    await sw(RUN);
    expect(await claimCall(E, "mac")).toMatchObject({ task_id: id });
  });
});
