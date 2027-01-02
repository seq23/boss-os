/**
 * b7 (her ruling A3) in the Worker: a missing, unreadable or malformed Noelle switch row means stopped, the reason is
 * named, and a call waiting for her stays waiting with no try spent.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { noelleRunning, noelleStop } from "../../src/worker/boss/lib/noelleRunning";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { claimCall } from "../../src/worker/boss/growth/noelle";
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

