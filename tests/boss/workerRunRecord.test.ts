import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import worker from "../../src/worker/index";
import { hourlyLanes, recordRun } from "../../src/worker/boss/agents/runRecord";
import { superviseJobs } from "../../src/worker/boss/agents/supervision";
import { workerEvidence } from "../../src/worker/boss/agents/workerEvidence";
import { runMailAlarm } from "../../src/worker/boss/intake/mailAlarm";
import { runHicksUpdate } from "../../src/worker/boss/clients/hicksUpdate";
import { runGovDigest, type GovDeps } from "../../src/worker/boss/gov/run";
import { OPERATING_STOP } from "../../src/worker/boss/lib/operatingStop";
import { stubFetch } from "./helpers";

/**
 * A JOB THE WORKER RUNS ITSELF SAYS WHAT WORK IT OWED AND DID (25 Dec 2026). Four of them wrote nothing, so the daily
 * check listed them as "shows no work". Each is driven through its real function (or the Worker's own `scheduled()`)
 * and read back the way the daily check reads it. All data here is invented.
 */

const NOW = Date.UTC(2026, 11, 26, 18, 0);
const HOUR = 3_600_000;

const item = async (id: string, now = NOW) => (await superviseJobs(env, [], now)).items.find((i) => i.id === id)!;
const stored = (job: string) => env.DB.prepare(`SELECT owed_count, output_count, outcome, owed_why, detail, wait_until FROM cloud_job_dispatches WHERE job = ? ORDER BY finished_at DESC`).bind(job).first<any>();

/** A database that answers only the run record itself. Like D1, every other query fails when it is run. */
const downExceptRecords = () => {
  const fail = async () => { throw new Error("invented outage"); };
  const down: any = { bind: () => down, first: fail, all: fail, run: fail };
  return { prepare: (sql: string) => (/cloud_job_dispatches/.test(sql) ? env.DB.prepare(sql) : down) } as unknown as D1Database;
};

let restore: (() => void) | null = null;
beforeEach(async () => {
  restore = stubFetch(() => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await env.DB.exec("DELETE FROM cloud_job_dispatches WHERE event = 'own-run';");
});
afterEach(() => { restore?.(); restore = null; });

describe("the record is read by the daily check as what it says", () => {
  const job = "boss-os-mail-alarm";

  it("all done is done; nothing owed says why; some left, a failed run and an unread count are never done", async () => {
    await recordRun(env.DB, job, { owed: 2, done: 2 }, NOW);
    expect((await item(job)).state).toBe("done");
    await recordRun(env.DB, job, { owed: 0, done: 0, why: "no invented item is waiting" }, NOW + 24 * HOUR);
    const idle = await item(job, NOW + 24 * HOUR);
    expect(idle.state).toBe("nothing_owed");
    expect(idle.proof).toContain("no invented item is waiting");
    await recordRun(env.DB, job, { owed: 3, done: 1 }, NOW + 48 * HOUR);
    expect(await item(job, NOW + 48 * HOUR)).toMatchObject({ state: "stopped", code: "WORK_LEFT" });
    await recordRun(env.DB, job, { owed: 1, done: 1, failed: "invented failure" }, NOW + 72 * HOUR);
    expect((await item(job, NOW + 72 * HOUR)).state).toBe("stopped");
    await recordRun(env.DB, job, { owed: null, done: 0, failed: "the rows could not be read" }, NOW + 96 * HOUR);
    expect((await stored(job)).owed_count).toBe(-1);
    expect((await item(job, NOW + 96 * HOUR)).state).not.toMatch(/^(done|nothing_owed)$/);
  });

  it("a quiet run later the same day keeps the count of the run that did the work", async () => {
    await recordRun(env.DB, job, { owed: 2, done: 2 }, NOW);
    await recordRun(env.DB, job, { owed: 0, done: 0, why: "nothing is waiting now" }, NOW + HOUR);
    expect(await stored(job)).toMatchObject({ owed_count: 2, output_count: 2, owed_why: null });
    // Work left over is not kept that way: the quiet run replaces it, and a later failure replaces a good one.
    await recordRun(env.DB, job, { owed: 2, done: 2, failed: "invented failure" }, NOW + 2 * HOUR);
    expect((await stored(job)).outcome).toBe("failed");
  });

  it("a record that cannot be written never fails the job, and nothing is recorded in its place", async () => {
    const broken = { prepare: () => { throw new Error("invented D1 outage"); } } as unknown as D1Database;
    await expect(recordRun(broken, job, { owed: 1, done: 1 }, NOW)).resolves.toBeUndefined();
    expect(await stored(job)).toBeNull();
    expect((await item(job)).state).toBe("unproven");
  });

  it("is not counted as a job GitHub was asked to start", async () => {
    const before = JSON.stringify(await workerEvidence(env.DB, NOW));
    // The evidence reads YESTERDAY, so the record is made yesterday: one made today would be outside it either way.
    await recordRun(env.DB, job, { owed: 1, done: 1 }, NOW - 24 * HOUR);
    expect(JSON.stringify(await workerEvidence(env.DB, NOW))).toBe(before);
  });
});

describe("the mail alarm", () => {
  it("records the mail it found waiting and the alarms it raised", async () => {
    await env.DB.prepare(
      `INSERT INTO boss_inbound_mail (id, received_at, to_addr, from_addr, dmarc_pass, authorised, subject, outcome, why, bytes, message_id, reply_state)
       VALUES ('ml_owed', ?, 'boss@example.test', 'owner@example.test', 1, 1, 'Invented subject', 'RECEIVED', 'x', 10, '<owed-1@x>', 'due')`,
    ).bind(NOW - HOUR).run();
    const r = await runMailAlarm(env as any, NOW);
    expect(r.raised).toBeGreaterThan(0);
    expect(await stored("boss-os-mail-alarm")).toMatchObject({ owed_count: r.checked, output_count: r.raised, outcome: "ok" });
  });

  it("an unread inbox is unread, never nothing owed", async () => {
    const real = env.DB;
    const db = new Proxy(real, { get: (t, k) => k === "prepare"
      ? (sql: string) => { if (/FROM boss_inbound_mail m/.test(sql)) throw new Error("invented read failure"); return t.prepare(sql); }
      : (Reflect.get(t, k) as any)?.bind?.(t) ?? Reflect.get(t, k) });
    await runMailAlarm({ ...(env as any), DB: db }, NOW);
    expect(await stored("boss-os-mail-alarm")).toMatchObject({ owed_count: -1, outcome: "failed" });
    expect((await item("boss-os-mail-alarm")).state).not.toMatch(/^(done|nothing_owed)$/);
  });
});

describe("the hourly tick", () => {
  const chassisEnv = () => ({ ...(env as any), WP_OS_DB: env.DB, WP_OS_DOCUMENTS: (env as any).VAULT, WP_OS_KV: (env as any).SESSIONS });
  async function tick() {
    const waits: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); }, passThroughOnException: () => {} } as unknown as ExecutionContext;
    await worker.scheduled!({ cron: "0 * * * *", scheduledTime: Date.now(), noRetry: () => {} } as unknown as ScheduledController, chassisEnv() as any, ctx);
    // The record is queued after the lanes, so the list grows while it is awaited.
    for (let n = 0; n !== waits.length;) { n = waits.length; await Promise.allSettled(waits); }
  }
  afterEach(async () => { await env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(OPERATING_STOP).run(); });

  it("a lane that fails is named and not counted as done", async () => {
    const waits: Promise<unknown>[] = [];
    const lanes = hourlyLanes({ waitUntil: (p) => { waits.push(p); } });
    lanes.waitUntil(Promise.resolve());
    lanes.waitUntil(Promise.reject(new Error("invented lane outage")).catch(lanes.failed("invented lane")));
    lanes.end(env.DB, NOW);
    await Promise.allSettled(waits);
    expect(await stored("boss-os-wrangler-toml")).toMatchObject({ owed_count: 2, output_count: 1, outcome: "failed", detail: "these hourly lanes failed: invented lane" });
  });

  it("records the lanes it started and how many did not fail", async () => {
    await tick();
    const row = await stored("boss-os-wrangler-toml");
    expect(row.owed_count).toBeGreaterThanOrEqual(5);
    const named = row.detail ? row.detail.replace("these hourly lanes failed: ", "").split(", ").length : 0;
    expect(row.output_count).toBe(row.owed_count - named);
  });

  it("held by her stop, says nothing was owed and why", async () => {
    await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, 'stopped', ?) ON CONFLICT(key) DO UPDATE SET value = 'stopped'`).bind(OPERATING_STOP, Date.now()).run();
    await tick();
    expect(await stored("boss-os-wrangler-toml")).toMatchObject({ owed_count: 0, owed_why: "your stop holds every hourly lane" });
  });
});

describe("the grants digest", () => {
  const MONDAY = Date.UTC(2026, 11, 14, 13, 30); // 07:30 Central
  const ENTITY = {
    naics: ["561720"], pastNaics: ["561720"], metros: ["memphis"], small: true, selfPerform: true,
    registrations: { sam: { activeThrough: null } },
    certs: [{ kind: "WOSB", issuer: "SBA", expires: null, proof: "https://example.test/proof", confirmedAt: "2026-12-01" }],
  };
  function deps(sam = 200): GovDeps {
    return {
      fetch: (async (input: any) => {
        const url = String(input?.url ?? input);
        if (url.startsWith("https://api.sam.gov/")) return sam === 200 ? Response.json({ totalRecords: 0, opportunitiesData: [] }) : new Response("down", { status: sam });
        if (url.startsWith("https://data.cityofnewyork.us/")) return Response.json([]);
        return new Response("unexpected", { status: 599 });
      }) as typeof fetch,
      write: async () => ({ ok: true, text: "An invented summary.", model: "gemini-test", lane: "gemini_free", costMode: "FREE_ONLY" }),
      price: async () => ({ read: true, agencyMatched: false, awards: [], why: null }),
    };
  }
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM gov_entities; DELETE FROM gov_items; DELETE FROM gov_cards; DELETE FROM gov_outbox; DELETE FROM gov_runs; DELETE FROM gov_feed_calls; DELETE FROM settings WHERE key = 'gov_lanes';");
    await env.DB.prepare(`INSERT INTO gov_entities (id, lane, name, facts_json, updated_at) VALUES ('rrh', 'sequoia', 'Redwood Test Holdings', ?, 0)`).bind(JSON.stringify(ENTITY)).run();
    (env as any).SAM_GOV_API_KEY = "test-key";
  });
  afterEach(() => { delete (env as any).SAM_GOV_API_KEY; });

  it("owes each feed it may read and Monday's digest, and records what it did", async () => {
    await runGovDigest(env as any, MONDAY, deps());
    const runs = (await env.DB.prepare(`SELECT kind, detail_json FROM gov_runs WHERE kind = 'scan'`).all<any>()).results;
    const read = JSON.parse(runs[0].detail_json).feeds.filter((f: any) => f.stop !== "NOT_READ").length;
    expect(await stored("gov-digest")).toMatchObject({ owed_count: read + 1, output_count: read + 1, outcome: "ok" });
    expect((await item("gov-digest", MONDAY)).state).toBe("done");
  });

  it("a feed that is down is work left with a restart time, never done", async () => {
    await runGovDigest(env as any, MONDAY, deps(503));
    const row = await stored("gov-digest");
    expect(row.output_count).toBeLessThan(row.owed_count);
    expect(row.wait_until).toBeGreaterThan(MONDAY);
    expect((await item("gov-digest", MONDAY)).state).toBe("waiting");
  });

  it("a tick that throws is unread", async () => {
    await expect(runGovDigest({ ...(env as any), DB: downExceptRecords() }, MONDAY, deps())).rejects.toThrow("invented outage");
    expect(await stored("gov-digest")).toMatchObject({ owed_count: -1, outcome: "failed" });
  });

  it("a day whose rows cannot be read back is unread", async () => {
    const DB = {
      batch: env.DB.batch.bind(env.DB),
      prepare: (sql: string) => /^SELECT kind, status, detail_json FROM gov_runs/.test(sql)
        ? { bind: () => ({ all: () => Promise.reject(new Error("invented outage")) }) }
        : env.DB.prepare(sql),
    };
    await runGovDigest({ ...(env as any), DB }, MONDAY, deps());
    expect(await stored("gov-digest")).toMatchObject({ owed_count: -1, outcome: "failed" });
  });
});

describe("the Hicks quarterly update", () => {
  const QUIET = Date.parse("2027-03-10T18:00:00Z"); // between February's update and May's
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM client_update_drafts WHERE quarter LIKE '2027-02%' OR quarter LIKE '2026-11%';");
    delete (env as any).GSC_SERVICE_ACCOUNT_JSON;
  });

  it("owes nothing between quarters once the last one is written", async () => {
    await env.DB.prepare(`INSERT INTO client_update_drafts (id, client, quarter, status, created_at) VALUES ('cud_owed', 'hicks', '2027-02-test', 'approved', 0)`).run();
    await runHicksUpdate(env as any, QUIET);
    expect(await stored("hicks-quarterly-update")).toMatchObject({ owed_count: 0, outcome: "ok", owed_why: "the last quarterly update is written and the next is not due yet" });
  });

  it("an unreadable draft table, or a due tick that throws, is unread and never nothing owed", async () => {
    await expect(runHicksUpdate({ ...(env as any), DB: downExceptRecords() }, QUIET)).resolves.toMatchObject({ ran: false });
    expect(await stored("hicks-quarterly-update")).toMatchObject({ owed_count: -1, outcome: "failed" });
    await env.DB.exec("DELETE FROM cloud_job_dispatches WHERE event = 'own-run';");
    const DUE = Date.parse("2027-02-01T18:00:00Z"); // the first Monday of February, noon Central
    await expect(runHicksUpdate({ ...(env as any), DB: downExceptRecords() }, DUE)).rejects.toThrow("invented outage");
    expect(await stored("hicks-quarterly-update")).toMatchObject({ owed_count: -1, outcome: "failed" });
  });

  it("a quarter that has passed with no update is one owed and none done", async () => {
    await runHicksUpdate(env as any, QUIET);
    expect(await stored("hicks-quarterly-update")).toMatchObject({ owed_count: 1, output_count: 0, outcome: "failed", detail: expect.stringContaining("HICKS_UPDATE_NOT_WRITTEN") });
    expect((await item("hicks-quarterly-update", QUIET)).state).toBe("stopped");
  });
});
