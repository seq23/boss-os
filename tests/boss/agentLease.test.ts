/**
 * The shared lease and the container turn around it: third in line, after her Mac and GitHub.
 * HOW IT BREAKS, each proven here:
 *   - two places claim one ask: one lease, one winner, claimers racing;
 *   - silent death: the item is given back and the lease freed once it stops renewing;
 *   - a stop before the ask ran (no sandbox, stale code): back with no try counted and no wait;
 *   - lease store unreachable: stop, never run unleased;
 *   - off switch: with no setting nothing starts;
 *   - budget reached or not known: no container, it says why, the ask stays queued;
 *   - a form one run pressed is never pressed again by a later run.
 */
import { env as testEnv } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker from "../../src/worker/index";
import { MAIL_ALARM_CRON } from "../../src/worker/boss/intake/mailAlarm";
import { claimSimone, fileSimoneMessage, releaseSimone } from "../../src/worker/boss/agents/simone";
import { LEASE_MS, leaseRow, renewLease, takeLease } from "../../src/worker/boss/agents/cloud/lease";
import { DOLLARS_PER_SECOND } from "../../src/worker/boss/agents/cloud/meter";
import { CONTAINER_KEY, endTurn, reapCloud, startContainerTurn } from "../../src/worker/boss/agents/cloud/turns";
import { macKey } from "../../src/worker/boss/agents/wakeTimes";
import { putCloudflareMonth } from "../../src/worker/boss/router/modelLedger";
import { CLOUDFLARE_OVERAGE_CAP_CENTS } from "../../src/shared/models/ledger.mjs";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { BUSINESS_MAP, findEntry } from "../../src/shared/boss/businessMap.mjs";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { OPERATING_STOP } from "../../src/worker/boss/lib/operatingStop";
import { getSetting, setSetting } from "../../src/worker/boss/lib/settings";
import { sessionFingerprint } from "../../src/worker/boss/auth";
import type { Env } from "../../src/worker/boss/env";
import { api, insertTask, row, uid } from "./helpers";

const env = testEnv as unknown as Env;
const ask = { source: "boss_page", subject: "Fixture", body: "Check the team's work." } as const;
const second = { ...ask, subject: "Second fixture" } as const;

/** A runner that records what it was asked to start. */
function runner(status = 202) {
  const calls: any[] = [];
  const JOBS_RUNNER = { fetch: async (req: Request) => { calls.push(await req.json()); return new Response("{}", { status }); } };
  return { calls, env: { ...env, JOBS_RUNNER } as unknown as Env };
}
/** The month's Cloudflare charges, every product, as her Mac last read them (a minute ago unless said). */
const reading = (at = Date.now() - 60_000, usedCents = 0, projectedCents = usedCents) =>
  putCloudflareMonth(env.DB, { usedCents, projectedCents, unread: [] }, at);
/** The switch on, and a fresh reading. */
async function on() {
  await setSetting(env.DB, CONTAINER_KEY, "on");
  await reading();
  // Her Mac away and no GitHub to start a run with (this env has no credential): the container takes a due ask.
  for (const agent of ["simone", "noelle"] as const) await setSetting(env.DB, macKey(agent), String(Date.now() - 3_600_000));
}
const taskOf = async (id: string) => (await row<{ status: string; attempts: number }>(`SELECT status, attempts FROM tasks WHERE id = ?`, id))!;
const status = async (id: string) => (await taskOf(id)).status;
/** The tries that count: a lease number given back unused (agent_unrun, main #1329) is not one. */
const triedOf = async (id: string) => (await row<{ status: string; tries: number }>(
  `SELECT status, attempts - COALESCE(json_extract(input, '$.agent_unrun'), 0) AS tries FROM tasks WHERE id = ?`, id))!;
const runningCount = async () => (await row<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE status = 'running'`))!.n;
const githubClaim = (e: Env, now = Date.now()) => claimSimone(e, now, false, uid("ghturn"), false, true, null, true);
const runRow = async (turn: string) => JSON.parse((await row<{ detail: string }>(`SELECT detail FROM task_events WHERE id = ?`, `tev_run_${turn}`))!.detail) as { dollars: number; answered: number };
const breaking = (needle: string) => new Proxy(env.DB, {
  get(db, key) {
    if (key === "prepare") return (sql: string) => { if (sql.includes(needle)) throw new Error("store down"); return db.prepare(sql); };
    const v = Reflect.get(db, key);
    return typeof v === "function" ? v.bind(db) : v;
  },
});

describe("one ask, one place", () => {
  it("two containers start together: one gets the lease", async () => {
    await on();
    const r = runner();
    await fileSimoneMessage(env, ask);
    await fileSimoneMessage(env, second);
    const woke = await Promise.all([startContainerTurn(r.env, "simone"), startContainerTurn(r.env, "simone")]);
    expect(woke.sort()).toEqual(["busy", "started"]);
    expect(r.calls).toHaveLength(1);
    expect(await runningCount()).toBe(1);
  });

  for (const [where, claim] of [["her Mac", claimSimone], ["GitHub", githubClaim]] as const) {
    it(`the container and ${where} claim together: one works, the other does nothing`, async () => {
      await on();
      const r = runner();
      await fileSimoneMessage(env, ask);
      await fileSimoneMessage(env, second);
      const [woke, other] = await Promise.all([startContainerTurn(r.env, "simone"), claim(env)]);
      expect([woke === "started", other !== null].filter(Boolean)).toHaveLength(1);
      expect(r.calls).toHaveLength(woke === "started" ? 1 : 0);
      expect(await runningCount()).toBe(1);
    });
  }

  it("a live container turn keeps the Mac and GitHub out, and switching it off does not let them in early", async () => {
    await on();
    const r = runner();
    const token = `olt_${"a1".repeat(32)}`;
    await setSetting(env.DB, TOKEN_KEY, await sha256(token));
    await fileSimoneMessage(env, ask);
    await fileSimoneMessage(env, second);
    expect(await startContainerTurn(r.env, "simone")).toBe("started");
    const res = await api("/api/simone/claim", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: {} });
    expect(((await res.json()) as any).data.call).toBeNull();
    expect(await githubClaim(env)).toBeNull();
    await setSetting(env.DB, CONTAINER_KEY, "off");
    expect(await claimSimone(env)).toBeNull();
    expect(await runningCount()).toBe(1);
  });

  it("a Mac turn or a GitHub turn already running keeps the container out", async () => {
    for (const claim of [claimSimone, githubClaim]) {
      await on();
      const r = runner();
      const first = await fileSimoneMessage(env, ask);
      await fileSimoneMessage(env, second);
      const call = (await claim(env))!;
      expect(call.id).toBe(first);
      expect(await startContainerTurn(r.env, "simone")).toBe("busy");
      expect(r.calls).toHaveLength(0);
      await env.DB.prepare(`UPDATE tasks SET status = 'done' WHERE employee_id = 'emp_chief'`).run();
    }
  });

  it("an ask put off after a fault is not taken early", async () => {
    await on();
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.agent_after', ?) WHERE id = ?`).bind(Date.now() + 600_000, id).run();
    expect(await startContainerTurn(r.env, "simone")).toBe("nothing");
    expect(r.calls).toHaveLength(0);
    expect(await startContainerTurn(r.env, "simone", Date.now() + 700_000)).not.toBe("nothing");
  });

  it("with no setting, or any word but on, nothing starts and her Mac claims as before", async () => {
    await reading();
    const r = runner();
    const id = await fileSimoneMessage(r.env, ask);
    expect(await startContainerTurn(r.env, "simone")).toBe("off");
    for (const value of ["off", "ON", "true", "1", ""]) {
      await setSetting(env.DB, CONTAINER_KEY, value);
      expect(await startContainerTurn(r.env, "simone")).toBe("off");
    }
    expect(r.calls).toHaveLength(0);
    expect((await claimSimone(env))?.id).toBe(id);
  });

  it("an unreachable lease store stops the turn: nothing is claimed and nothing starts", async () => {
    await on();
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    const down = { ...r.env, DB: breaking("duty_claims") } as unknown as Env;
    await expect(startContainerTurn(down, "simone")).rejects.toThrow("store down");
    await expect(claimSimone(down)).rejects.toThrow("store down");
    expect(r.calls).toHaveLength(0);
    expect(await status(id)).toBe("queued");
  });

  it("only its holder renews, and not after it ran out", async () => {
    const now = Date.now();
    expect(await takeLease(env, "simone", "turn-a", now)).toBe(true);
    expect(await takeLease(env, "simone", "turn-b", now + 1)).toBe(false);
    expect(await renewLease(env.DB, "simone", "turn-b", now + 1)).toBe(false);
    expect(await renewLease(env.DB, "simone", "turn-a", now + 60_000)).toBe(true);
    expect(await renewLease(env.DB, "simone", "turn-a", now + 60_000 + LEASE_MS + 1)).toBe(false);
  });
});

describe("a container turn that ends", () => {
  it("a silent death frees the item once the lease runs out, and not before", async () => {
    await on();
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    const now = Date.now();
    expect(await startContainerTurn(r.env, "simone", now)).toBe("started");
    expect(await reapCloud(r.env, "simone", now + LEASE_MS - 1)).toBe(false);
    expect(await status(id)).toBe("running");
    expect(await reapCloud(r.env, "simone", now + LEASE_MS + 1)).toBe(true);
    expect(await status(id)).toBe("queued");
    expect((await leaseRow(env.DB, "simone"))?.state).not.toBe("claimed");
    expect((await claimSimone(env, now + LEASE_MS + 2))?.id).toBe(id);
  });

  it("the five-minute tick is what gives a dead turn's ask back", async () => {
    await on();
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    const now = Date.now();
    expect(await startContainerTurn(r.env, "simone", now)).toBe("started");
    const waits: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); }, passThroughOnException: () => {} } as unknown as ExecutionContext;
    const chassis = { ...(env as any), WP_OS_DB: env.DB, WP_OS_DOCUMENTS: (env as any).VAULT, WP_OS_KV: (env as any).SESSIONS };
    // The tick reads the clock, not scheduledTime.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(now + LEASE_MS + 1);
      await worker.scheduled!({ cron: MAIL_ALARM_CRON, scheduledTime: Date.now(), noRetry: () => {} } as unknown as ScheduledController, chassis, ctx);
      await Promise.allSettled(waits);
    } finally {
      vi.useRealTimers();
    }
    expect(await status(id)).toBe("queued");
    expect((await leaseRow(env.DB, "simone"))?.state).not.toBe("claimed");
  });

  it("only the turn that holds the lease can end it, and what it did not answer goes back", async () => {
    await on();
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    await startContainerTurn(r.env, "simone");
    expect(await endTurn(r.env, "simone", uid("turn"), true)).toBe(false);
    expect(await status(id)).toBe("running");
    expect(await endTurn(r.env, "simone", r.calls[0].turn_id, true)).toBe(true);
    expect(await status(id)).toBe("queued");
    // Said ok, but left the ask unanswered: that is not an answer.
    expect((await runRow(r.calls[0].turn_id)).answered).toBe(0);
    expect(await endTurn(r.env, "simone", r.calls[0].turn_id, true)).toBe(false);
  });

  it("a stop before the ask ran gives it back with no try counted, no wait and no cost", async () => {
    await on();
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    const now = Date.now();
    await startContainerTurn(r.env, "simone", now);
    expect((await taskOf(id)).attempts).toBe(1);
    expect(await endTurn(r.env, "simone", r.calls[0].turn_id, false, now + 60_000, false)).toBe(true);
    expect(await triedOf(id)).toEqual({ status: "queued", tries: 0 });
    // The container did run, so it cost.
    expect((await runRow(r.calls[0].turn_id)).dollars).toBeGreaterThan(0);
    expect(await startContainerTurn(r.env, "simone", now + 61_000)).toBe("started");
  });

  it("a runner that does not start leaves the item queued, the lease free and no cost", async () => {
    await on();
    const r = runner(503);
    const id = await fileSimoneMessage(env, ask);
    expect(await startContainerTurn(r.env, "simone")).toBe("not_started");
    expect(await triedOf(id)).toEqual({ status: "queued", tries: 0 });
    expect((await runRow(r.calls[0].turn_id)).dollars).toBe(0);
    expect((await claimSimone(env))?.id).toBe(id);
  });

  it("nothing to claim starts no container", async () => {
    await on();
    const r = runner();
    expect(await startContainerTurn(r.env, "simone")).toBe("nothing");
    expect(r.calls).toHaveLength(0);
    expect((await leaseRow(env.DB, "simone"))?.state).not.toBe("claimed");
  });
});

describe("the shared Cloudflare budget", () => {
  /** A finished turn that cost `dollars`, ended at `at`. */
  async function spend(dollars: number, at = Date.now()) {
    const task = await insertTask({ status: "done" });
    const turn = uid("turn");
    const put = `INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, ?, ?)`;
    await env.DB.prepare(put).bind(`tev_turn_${turn}`, task, at, "container_turn", "{}").run();
    await env.DB.prepare(put).bind(`tev_run_${turn}`, task, at, "container_run", JSON.stringify({ seconds: dollars / DOLLARS_PER_SECOND })).run();
  }
  const said = async () => (await row<{ body: string }>(`SELECT body FROM morning_sections WHERE section = 'notices'`))?.body ?? "";
  async function refused(e: Env, why: string, now = Date.now()) {
    const id = await fileSimoneMessage(env, ask);
    expect(await startContainerTurn(e, "simone", now)).toBe("no_budget");
    expect(await taskOf(id)).toEqual({ status: "queued", attempts: 0 });
    expect(await said()).toContain(why);
    expect(await said()).toContain("stays queued");
  }
  const cap = CLOUDFLARE_OVERAGE_CAP_CENTS;

  it("charges of other products alone (storage, say) at the budget: no container, and her Mac still gets the ask", async () => {
    await on();
    await reading(Date.now() - 60_000, cap);
    const r = runner();
    await refused(r.env, "at or heading past the budget: $25.00");
    expect(r.calls).toHaveLength(0);
    expect(await claimSimone(env)).not.toBeNull();
  });

  it("a month heading past the budget at this pace refuses too", async () => {
    await on();
    await reading(Date.now() - 60_000, 100, cap + 100);
    await refused(runner().env, "at or heading past the budget: $26.00");
  });

  it("cloud turns since the charges were read push it over: no container", async () => {
    await on();
    await reading(Date.now() - 60_000, cap - 100);
    await spend(1.01);
    const r = runner();
    await refused(r.env, "these cloud turns included");
    expect(r.calls).toHaveLength(0);
  });

  it("a turn the reading already holds is not counted twice, and under the limit it starts", async () => {
    await on();
    await spend(5, Date.now() - 2 * 3_600_000);
    await reading(Date.now() - 60_000, cap - 100);
    await spend(0.98);
    const r = runner();
    await fileSimoneMessage(env, ask);
    expect(await startContainerTurn(r.env, "simone")).toBe("started");
  });

  it("charges never read, or read more than two days ago, are not known: no container", async () => {
    await setSetting(env.DB, CONTAINER_KEY, "on");
    const r = runner();
    await refused(r.env, "have not all been read yet");
    // A fixed day inside one bill month, so the 49 hours never cross the 12th.
    const read = Date.UTC(2027, 0, 20, 18);
    await reading(read);
    expect(await startContainerTurn(r.env, "simone", read + 49 * 3_600_000)).toBe("no_budget");
    expect(await said()).toContain("in the last 2 days");
    expect(r.calls).toHaveLength(0);
  });

  it("an unreadable meter is not known: no container", async () => {
    await on();
    const r = runner();
    await refused({ ...r.env, DB: breaking("AS secs") } as unknown as Env, "meter could not be read");
    expect(r.calls).toHaveLength(0);
  });

  it("an unreadable Cloudflare reading is not known: no container", async () => {
    await on();
    const r = runner();
    await refused({ ...r.env, DB: breaking("FROM cloudflare_month") } as unknown as Env, "could not be read");
    expect(r.calls).toHaveLength(0);
  });
});

describe("the on switch", () => {
  it("only her own sign-in turns it on; a job may turn it off", async () => {
    const token = uid("ses");
    await testEnv.SESSIONS.put(`session:${token}`, JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(testEnv as any), by: "job_key" }));
    const job = { cookie: `boss_session=${token}` };
    const path = `/api/system/settings/${CONTAINER_KEY}`;
    expect((await api(path, { method: "PUT", body: { value: "on" }, headers: job })).status).toBe(403);
    expect(await getSetting(env.DB, CONTAINER_KEY)).not.toBe("on");
    expect((await api(path, { method: "PUT", body: { value: "on" } })).status).toBe(200);
    expect(await getSetting(env.DB, CONTAINER_KEY)).toBe("on");
    expect((await api(path, { method: "PUT", body: { value: "off" }, headers: job })).status).toBe(200);
    expect(await getSetting(env.DB, CONTAINER_KEY)).toBe("off");
  });
});

describe("a form she had Simone send", () => {
  const form = "ab".repeat(32);

  it("is pressed by one run only: a later run of the same ask reads the receipt", async () => {
    const { simoneTool } = await import("./brokerCall");
    const id = await fileSimoneMessage(env, { ...ask, body: "Book dinner for four on Thursday." });
    const press = (lease: number, sending = form) => simoneTool(env, { id, lease, tool: "browse", task: "{}", sending });
    const first = (await claimSimone(env))!;
    expect(await press(first.lease)).toEqual({ ok: true });
    expect(await press(first.lease)).toEqual({ ok: true });
    // The container died after pressing; the ask is picked up again.
    await releaseSimone(env, id, first.lease, "CLOUD_STOPPED", {});
    await env.DB.prepare(`UPDATE tasks SET status = 'queued' WHERE id = ?`).bind(id).run();
    const again = (await claimSimone(env))!;
    expect(again.lease).toBeGreaterThan(first.lease);
    expect(await press(again.lease)).toEqual({ ok: false, code: "SENT_UNCONFIRMED" });
    expect(await press(again.lease, "cd".repeat(32))).toEqual({ ok: true });
  });
});

describe("the doors", () => {
  const token = `olt_${"b2".repeat(32)}`;
  const door = async (path: string, body: unknown, auth = `Bearer ${token}`) => {
    await setSetting(env.DB, TOKEN_KEY, await sha256(token));
    const res = await api(path, { method: "POST", headers: { authorization: auth }, body });
    return { status: res.status, data: ((await res.json()) as any).data };
  };

  it("renew and end are the machine token's only, and a stop of everything ends the lease's renewals", async () => {
    await setSetting(env.DB, CONTAINER_KEY, "on");
    await takeLease(env, "simone", "turn-a", Date.now());
    const turn = { agent: "simone", turn_id: "turn-a" };
    expect((await door("/api/agents-cloud/lease/renew", turn, "Bearer nope")).status).toBe(401);
    expect((await door("/api/agents-cloud/end", turn, "Bearer nope")).status).toBe(401);
    expect((await door("/api/agents-cloud/lease/renew", turn)).data).toEqual({ held: true });
    expect((await door("/api/agents-cloud/lease/renew", { ...turn, turn_id: "turn-b" })).data).toEqual({ held: false });
    await setSetting(env.DB, OPERATING_STOP, "stopped");
    expect((await door("/api/agents-cloud/lease/renew", turn)).data).toEqual({ held: false });
    expect((await door("/api/agents-cloud/end", turn)).data).toEqual({ ended: true });
  });

  it("a container turn holds an ask for 20 minutes at most: the next check is refused and the ask goes back", async () => {
    await on();
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    await startContainerTurn(r.env, "simone");
    const turn = { agent: "simone", turn_id: r.calls[0].turn_id };
    const aged = async (min: number) => {
      await env.DB.prepare(`UPDATE duty_claims SET claimed_at = ? WHERE local_job = ?`).bind(Date.now() - min * 60_000, turn.turn_id).run();
      return (await door("/api/agents-cloud/lease/renew", turn)).data;
    };
    expect(await aged(17)).toEqual({ held: true });
    expect(await aged(19)).toEqual({ held: false });
    expect((await door("/api/agents-cloud/end", { ...turn, ok: false })).data).toEqual({ ended: true });
    expect(await status(id)).toBe("queued");
    expect((await env.DB.prepare(`SELECT attempts FROM tasks WHERE id = ?`).bind(id).first<any>()).attempts).toBe(1);
  });

  for (const [said, answered] of [[true, 1], ["true", 0], [undefined, 0]] as const) {
    it(`an end that says ok: ${JSON.stringify(said)} counts as ${answered ? "answered" : "not answered"}`, async () => {
      await on();
      const r = runner();
      const id = await fileSimoneMessage(env, ask);
      await startContainerTurn(r.env, "simone");
      await env.DB.prepare(`UPDATE tasks SET status = 'done' WHERE id = ?`).bind(id).run();
      expect((await door("/api/agents-cloud/end", { agent: "simone", turn_id: r.calls[0].turn_id, ok: said })).data).toEqual({ ended: true });
      expect((await runRow(r.calls[0].turn_id)).answered).toBe(answered);
    });
  }

  it("tells the Mac Noelle is busy while a container turn has her", async () => {
    expect((await door("/api/growth/noelle/call/claim", {})).data).toEqual({ call: null, busy: false });
    await takeLease(env, "noelle", "turn-n", Date.now());
    expect((await door("/api/growth/noelle/call/claim", {})).data).toEqual({ call: null, busy: true });
  });
});

describe("Noelle", () => {
  const call = () => insertTask({
    status: "queued", employee_id: "emp_growth", lane: "ops", title: "Fixture call", intake_kind: "one_off",
    input: JSON.stringify({ source: "boss_page", subject: "Fixture call", body: "Check the numbers." }),
  });
  const control = (state: string) => setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state }));

  // The shipped map, with her entry switched to live: what the file will say the day she is on.
  const live = () => {
    const map = structuredClone(BUSINESS_MAP);
    const raw = [...map.agents, ...(map.switches ?? [])].find((e: any) => e.name === "Noelle");
    raw.status = "live";
    expect(findEntry("Noelle", map)?.status).toBe("live");
    return map;
  };

  it("never starts while the business map has her off, whatever her switch reads", async () => {
    await on();
    const r = runner();
    const id = await call();
    expect(findEntry("Noelle")?.status).toBe("off");
    expect(await startContainerTurn(r.env, "noelle")).toBe("off");
    await control("run");
    expect(await startContainerTurn(r.env, "noelle")).toBe("off");
    expect(r.calls).toHaveLength(0);
    expect(await status(id)).toBe("queued");
  });

  it("never starts while her switch is not run, even once the map has her on", async () => {
    await on();
    const r = runner();
    const id = await call();
    for (const state of ["paused", "stopped"]) {
      await control(state);
      expect(await startContainerTurn(r.env, "noelle", Date.now(), live())).toBe("off");
    }
    expect(r.calls).toHaveLength(0);
    expect(await status(id)).toBe("queued");
  });

  it("once run, a call goes back when its turn ends", async () => {
    await on();
    const r = runner();
    const id = await call();
    await control("run");
    expect(await startContainerTurn(r.env, "noelle", Date.now(), live())).toBe("started");
    expect(await status(id)).toBe("running");
    expect(await endTurn(r.env, "noelle", r.calls[0].turn_id, false)).toBe(true);
    expect(await status(id)).toBe("queued");
  });
});
