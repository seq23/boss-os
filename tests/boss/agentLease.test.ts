/**
 * The shared lease and the cloud turn around it (plan step 3).
 * HOW IT BREAKS, each proven here:
 *   - two turns at once: her Mac and the cloud start together, one works;
 *   - silent death: the item is given back and the lease freed once it stops renewing;
 *   - lease store unreachable: stop, never run unleased;
 *   - off switch: with no setting nothing starts in the cloud;
 *   - meter unreadable or at the cap: background turns go to the Mac, her own asks still run.
 */
import { env as testEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { LEASE_MS, leaseRow, renewLease, takeLease } from "../../src/worker/boss/agents/cloud/lease";
import { CAP_DOLLARS, DOLLARS_PER_SECOND } from "../../src/worker/boss/agents/cloud/meter";
import { cloudHas, endTurn, macClaim, wake } from "../../src/worker/boss/agents/cloud/turns";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { OPERATING_STOP } from "../../src/worker/boss/lib/operatingStop";
import { setSetting } from "../../src/worker/boss/lib/settings";
import type { Env } from "../../src/worker/boss/env";
import { api, insertTask, row, uid } from "./helpers";

const env = testEnv as unknown as Env;
const ask = { source: "boss_page", subject: "Fixture", body: "Check the team's work." } as const;
const daily = { source: "simone_daily", subject: "Fixture daily", body: "The daily pass." } as const;

/** A runner that records what it was asked to start. */
function runner(status = 202) {
  const calls: any[] = [];
  const JOBS_RUNNER = { fetch: async (req: Request) => { calls.push(await req.json()); return new Response("{}", { status }); } };
  return { calls, env: { ...env, JOBS_RUNNER } as unknown as Env };
}
const place = (where: "cloud" | "mac") => setSetting(env.DB, "agents_first_place", where);
const status = async (id: string) => (await row<{ status: string }>(`SELECT status FROM tasks WHERE id = ?`, id))?.status;
const macRoute = (e: Env) => macClaim(e, "simone", () => claimSimone(e));

describe("one agent, one worker", () => {
  it("cloud and Mac start together: one works, the other does nothing", async () => {
    await place("cloud");
    const r = runner();
    await fileSimoneMessage(env, ask);
    await fileSimoneMessage(env, { ...ask, subject: "Second fixture" });
    const [woke, mac] = await Promise.all([wake(r.env, "simone"), macRoute(r.env)]);
    const cloudWorked = woke === "started";
    expect([cloudWorked, mac !== null].filter(Boolean)).toHaveLength(1);
    expect(r.calls).toHaveLength(cloudWorked ? 1 : 0);
    const running = await row<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE status = 'running'`);
    expect(running?.n).toBe(1);
  });

  it("a live cloud turn keeps the Mac out, through the Mac's real claim door", async () => {
    await place("cloud");
    const r = runner();
    const token = `olt_${"a1".repeat(32)}`;
    await setSetting(env.DB, TOKEN_KEY, await sha256(token));
    await fileSimoneMessage(env, ask);
    await fileSimoneMessage(env, { ...ask, subject: "Second fixture" });
    expect(await wake(r.env, "simone")).toBe("started");
    const res = await api("/api/simone/claim", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: {} });
    expect(((await res.json()) as any).data.call).toBeNull();
    // Held back after the switch goes back to the Mac too, while that turn is still live.
    await place("mac");
    expect(await macRoute(r.env)).toBeNull();
  });

  it("a Mac turn already running keeps the cloud out", async () => {
    await place("cloud");
    const r = runner();
    await fileSimoneMessage(env, ask);
    await fileSimoneMessage(env, { ...ask, subject: "Second fixture" });
    expect(await macRoute(r.env)).not.toBeNull();
    expect(await wake(r.env, "simone")).toBe("busy");
    expect(r.calls).toHaveLength(0);
  });

  it("with no setting nothing starts in the cloud and the Mac claims as before", async () => {
    const r = runner();
    const id = await fileSimoneMessage(r.env, ask);
    expect(await wake(r.env, "simone")).toBe("off");
    expect(await cloudHas(r.env, "simone", Date.now())).toBe(false);
    expect(r.calls).toHaveLength(0);
    expect((await macRoute(r.env))?.id).toBe(id);
  });

  it("an unreachable lease store stops the turn: nothing is claimed and nothing starts", async () => {
    await place("cloud");
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    const DB = new Proxy(env.DB, {
      get(db, key) {
        if (key === "prepare") return (sql: string) => { if (sql.includes("duty_claims")) throw new Error("lease store down"); return db.prepare(sql); };
        const v = Reflect.get(db, key);
        return typeof v === "function" ? v.bind(db) : v;
      },
    });
    const down = { ...r.env, DB } as unknown as Env;
    await expect(wake(down, "simone")).rejects.toThrow("lease store down");
    await expect(macRoute(down)).rejects.toThrow("lease store down");
    expect(await cloudHas(down, "simone", Date.now())).toBe(false);
    expect(r.calls).toHaveLength(0);
    expect(await status(id)).toBe("queued");
  });

  it("only its holder renews, and not after it ran out", async () => {
    const now = Date.now();
    expect(await takeLease(env, "simone", "turn-a", "cloud", now)).toBe(true);
    expect(await takeLease(env, "simone", "turn-b", "cloud", now + 1)).toBe(false);
    expect(await renewLease(env.DB, "simone", "turn-b", now + 1)).toBe(false);
    expect(await renewLease(env.DB, "simone", "turn-a", now + 60_000)).toBe(true);
    expect(await renewLease(env.DB, "simone", "turn-a", now + 60_000 + LEASE_MS + 1)).toBe(false);
  });
});

describe("a cloud turn that ends", () => {
  it("a silent death frees the item once the lease runs out", async () => {
    await place("cloud");
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    const now = Date.now();
    expect(await wake(r.env, "simone", now)).toBe("started");
    expect(await wake(r.env, "simone", now + LEASE_MS - 1)).toBe("busy");
    expect(await status(id)).toBe("running");
    await place("mac");
    await macClaim(r.env, "simone", async () => null, now + LEASE_MS + 1);
    expect(await status(id)).toBe("queued");
    expect((await leaseRow(env.DB, "simone"))?.state).not.toBe("claimed");
  });

  it("only the turn that holds the lease can end it, and what it did not answer goes back", async () => {
    await place("cloud");
    const r = runner();
    const id = await fileSimoneMessage(env, ask);
    await wake(r.env, "simone");
    expect(await endTurn(r.env, "simone", uid("turn"))).toBe(false);
    expect(await status(id)).toBe("running");
    expect(await endTurn(r.env, "simone", r.calls[0].turn_id)).toBe(true);
    expect(await status(id)).toBe("queued");
    expect(await endTurn(r.env, "simone", r.calls[0].turn_id)).toBe(false);
  });

  it("a runner that does not start leaves the item queued and the lease free", async () => {
    await place("cloud");
    const r = runner(503);
    const id = await fileSimoneMessage(env, ask);
    expect(await wake(r.env, "simone")).toBe("not_started");
    expect(await status(id)).toBe("queued");
    expect((await macRoute(r.env))?.id).toBe(id);
  });

  it("nothing to claim starts no container", async () => {
    await place("cloud");
    const r = runner();
    expect(await wake(r.env, "simone")).toBe("nothing");
    expect(r.calls).toHaveLength(0);
  });

  it("a new ask wakes the runner in the same request", async () => {
    await place("cloud");
    const r = runner();
    const id = await fileSimoneMessage(r.env, ask);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]).toMatchObject({ agent: "simone", id });
  });
});

describe("the month's cap", () => {
  /** A finished turn that cost `dollars` this month. */
  async function spend(dollars: number) {
    const task = await insertTask({ status: "done" });
    const turn = uid("turn");
    const put = `INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, ?, ?)`;
    await env.DB.prepare(put).bind(`tev_turn_${turn}`, task, Date.now(), "container_turn", "{}").run();
    await env.DB.prepare(put).bind(`tev_run_${turn}`, task, Date.now(), "container_run", JSON.stringify({ seconds: dollars / DOLLARS_PER_SECOND })).run();
  }

  it("at the cap a background turn goes to the Mac and her own ask still runs", async () => {
    await place("cloud");
    const r = runner();
    await spend(CAP_DOLLARS);
    const id = await fileSimoneMessage(env, daily);
    expect(await wake(r.env, "simone")).toBe("held_for_mac");
    expect(await status(id)).toBe("queued");
    expect(r.calls).toHaveLength(0);
    const own = await fileSimoneMessage(env, ask);
    expect(await wake(r.env, "simone")).toBe("started");
    expect(r.calls[0].id).toBe(own);
  });

  it("an unreadable meter reads as not known: a background turn goes to the Mac", async () => {
    await place("cloud");
    const r = runner();
    const id = await fileSimoneMessage(env, daily);
    const DB = new Proxy(env.DB, {
      get(db, key) {
        if (key === "prepare") return (sql: string) => { if (sql.includes("SUM(secs)")) throw new Error("meter down"); return db.prepare(sql); };
        const v = Reflect.get(db, key);
        return typeof v === "function" ? v.bind(db) : v;
      },
    });
    expect(await wake({ ...r.env, DB } as unknown as Env, "simone")).toBe("held_for_mac");
    expect(await status(id)).toBe("queued");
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
    await takeLease(env, "simone", "turn-a", "cloud", Date.now());
    const turn = { agent: "simone", turn_id: "turn-a" };
    expect((await door("/api/agents-cloud/lease/renew", turn, "Bearer nope")).status).toBe(401);
    expect((await door("/api/agents-cloud/end", turn, "Bearer nope")).status).toBe(401);
    expect((await door("/api/agents-cloud/lease/renew", turn)).data).toEqual({ held: true });
    expect((await door("/api/agents-cloud/lease/renew", { ...turn, turn_id: "turn-b" })).data).toEqual({ held: false });
    await setSetting(env.DB, OPERATING_STOP, "stopped");
    expect((await door("/api/agents-cloud/lease/renew", turn)).data).toEqual({ held: false });
    expect((await door("/api/agents-cloud/end", turn)).data).toEqual({ ended: true });
  });

  it("tells the Mac Noelle is busy while a cloud turn has her", async () => {
    expect((await door("/api/growth/noelle/call/claim", {})).data).toEqual({ call: null, busy: false });
    await takeLease(env, "noelle", "turn-n", "cloud", Date.now());
    expect((await door("/api/growth/noelle/call/claim", {})).data).toEqual({ call: null, busy: true });
  });
});

describe("Noelle", () => {
  const call = () => insertTask({
    status: "queued", employee_id: "emp_growth", lane: "ops", title: "Fixture call", intake_kind: "one_off",
    input: JSON.stringify({ source: "boss_page", subject: "Fixture call", body: "Check the numbers." }),
  });
  const control = (state: string) => setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state }));

  it("never starts while her switch is not run, and a call goes back when its turn ends", async () => {
    await place("cloud");
    const r = runner();
    const id = await call();
    await control("stopped");
    expect(await wake(r.env, "noelle")).toBe("off");
    expect(r.calls).toHaveLength(0);
    await control("run");
    expect(await wake(r.env, "noelle")).toBe("started");
    expect(await status(id)).toBe("running");
    expect(await endTurn(r.env, "noelle", r.calls[0].turn_id)).toBe(true);
    expect(await status(id)).toBe("queued");
  });
});
