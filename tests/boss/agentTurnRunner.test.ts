/**
 * The agent turn in the private runner (plan step 3).
 * HOW IT BREAKS, each proven here:
 *   - a secret the turn does not need reaches its container, or a token reaches a log;
 *   - two containers for one agent, or a turn past its 60 minutes;
 *   - the lease is not ours or cannot be reached: nothing runs, or the work stops before the lease runs out;
 *   - SIGTERM: the work stops first, then the lease is freed.
 */
import { env as testEnv } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { CONTAINER_KEY, NO_FETCH_KEY, reapCloud, startContainerTurn } from "../../src/worker/boss/agents/cloud/turns";
import { sessionFingerprint } from "../../src/worker/boss/auth";
import { leaseRow } from "../../src/worker/boss/agents/cloud/lease";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { putCloudflareMonth } from "../../src/worker/boss/router/modelLedger";
import { getSetting, setSetting } from "../../src/worker/boss/lib/settings";
import { macKey } from "../../src/worker/boss/agents/wakeTimes";
import type { Env } from "../../src/worker/boss/env";
import { agentTurnSpec, beginTurn, stopTurn, turnAlarm, TURN_MINUTES } from "../../src/shared/boss/schedule/agentRunner.mjs";
import { RENEW_MS, runLeased } from "../../scripts/ops/lib/agent-turn-lease.mjs";
import jobsRunner from "../../workers/jobs-runner/src/index";
import worker from "../../src/worker/index";
import { handleBossInboundMail } from "../../src/worker/boss/intake/inboundMail";
import { MAIL_ALARM_CRON } from "../../src/worker/boss/intake/mailAlarm";
import { STILL_STOPPING } from "../../src/worker/boss/lib/operatingStop";
import { api, row, uid } from "./helpers";

const env = testEnv as unknown as Env;

const HELD = {
  BOSS_OPEN_LOOPS_TOKEN: "fixture-machine", CLAUDE_CODE_OAUTH_TOKEN: "fixture-claude",
  CLOUDFLARE_API_TOKEN: "fixture-other", GITHUB_SEQ23_PAT: "fixture-pat", RESEND_API_KEY: "fixture-mail",
};
const TURN = { agent: "simone", turn_id: "turn-1", id: "task-1", lease: 1 };

function fakeCtx() {
  const kept = new Map<string, any>();
  const order: string[] = [];
  const container = {
    running: false,
    start: vi.fn((_o: any) => { order.push("start"); container.running = true; }),
    destroy: vi.fn(async (_why?: string) => { order.push("destroy"); container.running = false; }),
    setInactivityTimeout: vi.fn(async (_ms: number) => {}),
    monitor: () => new Promise<void>(() => {}),
  };
  const storage = {
    put: vi.fn(async (k: string, v: unknown) => { kept.set(k, v); }),
    get: vi.fn(async (k: string) => kept.get(k)),
    setAlarm: vi.fn(async (t: number) => { order.push("alarm"); kept.set("alarm", t); }),
  };
  return { ctx: { container, storage, waitUntil: () => {} }, container, kept, order };
}

describe("the container of one agent turn", () => {
  it("is given what the start sends, its own two secrets and nothing else", async () => {
    await setSetting(env.DB, CONTAINER_KEY, "on");
    await putCloudflareMonth(env.DB, { usedCents: 0, projectedCents: 0, unread: [] });
    // Her Mac is away, so the ask is due: the container takes only what her Mac and GitHub did not.
    await setSetting(env.DB, macKey("simone"), String(Date.now() - 3_600_000));
    await fileSimoneMessage(env, { source: "boss_page", subject: "Fixture", body: "Check the team's work." });
    const f = fakeCtx();
    const JOBS_RUNNER = {
      fetch: async (req: Request) => new Response("{}", { status: (await beginTurn(f.ctx, HELD, await req.json())).status }),
    };
    expect(await startContainerTurn({ ...env, JOBS_RUNNER } as unknown as Env, "simone")).toBe("started");
    const given = f.container.start.mock.calls[0]![0].env;
    expect(Object.keys(given).sort()).toEqual([
      "AGENT_NAME", "AGENT_PLACE", "AGENT_TURN_ID", "AGENT_TURN_LEASE", "AGENT_TURN_TOKEN", "BOSS_OPEN_LOOPS_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN",
    ]);
    expect(given.AGENT_NAME).toBe("simone");
    expect(f.container.setInactivityTimeout).toHaveBeenCalledWith(TURN_MINUTES * 60_000);
    expect(f.order).toEqual(["alarm", "start"]);
  });

  it("is not started without both secrets, or for something that is not an agent turn", async () => {
    for (const [turn, held] of [
      [TURN, { CLAUDE_CODE_OAUTH_TOKEN: "x" }], [TURN, { BOSS_OPEN_LOOPS_TOKEN: "x" }],
      [{ ...TURN, agent: "wren" }, HELD], [{ ...TURN, lease: "1" }, HELD], [{ ...TURN, id: "" }, HELD],
      [{ ...TURN, turn_id: "a b" }, HELD], [null, HELD],
    ] as const) {
      const f = fakeCtx();
      expect((await beginTurn(f.ctx, held, turn)).status).toBe(422);
      expect(f.container.start).not.toHaveBeenCalled();
    }
    expect(agentTurnSpec(TURN, { BOSS_OPEN_LOOPS_TOKEN: "m", ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "c" }).env?.CLAUDE_CODE_OAUTH_TOKEN).toBe("c");
  });

  it("is one per turn: the same turn twice starts once, a newer turn destroys the old one first", async () => {
    const f = fakeCtx();
    await beginTurn(f.ctx, HELD, TURN);
    await beginTurn(f.ctx, HELD, TURN);
    expect(f.container.start).toHaveBeenCalledTimes(1);
    await beginTurn(f.ctx, HELD, { ...TURN, turn_id: "turn-2" });
    expect(f.order.filter((o) => o !== "alarm")).toEqual(["start", "destroy", "start"]);
  });

  it("is destroyed at 60 minutes, and never by the last turn's alarm", async () => {
    const f = fakeCtx();
    await beginTurn(f.ctx, HELD, TURN, 1_000);
    await turnAlarm(f.ctx, 2_000);
    expect(f.container.destroy).not.toHaveBeenCalled();
    expect(f.kept.get("alarm")).toBe(1_000 + TURN_MINUTES * 60_000);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await turnAlarm(f.ctx, 1_000 + TURN_MINUTES * 60_000);
    expect(f.container.destroy).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("is reached by the runner's /agent-turn, one object per agent and none for anyone else", async () => {
    const asked: string[] = [];
    const AGENT = { idFromName: (n: string) => n, get: (n: string) => ({ begin: async () => { asked.push(n); return { status: 202, detail: "started" }; } }) };
    const call = (agent: string) => jobsRunner.fetch(
      new Request("https://boss-jobs-runner/agent-turn", { method: "POST", body: JSON.stringify({ ...TURN, agent }) }), { AGENT } as any);
    expect((await call("noelle")).status).toBe(202);
    expect((await call("someone-else")).status).toBe(400);
    expect(asked).toEqual(["noelle"]);
  });
});

/** One leased run with a hand-turned clock: `tick()` is the two-minute renewal. */
function leased(answers: () => boolean) {
  const seen = { log: [] as string[], order: [] as string[], signal: null as AbortSignal | null };
  let at = 0;
  let onTick: () => Promise<void> = async () => {};
  let halt: (why: string) => void = () => {};
  let finish: (code: number) => void = () => {};
  const done = runLeased({
    renew: async () => answers(),
    end: async () => { seen.order.push("end"); },
    work: (signal: AbortSignal) => new Promise<number>((resolve) => {
      seen.order.push("work");
      seen.signal = signal;
      finish = (code) => { seen.order.push("stopped"); resolve(code); };
    }),
    log: (line: string) => seen.log.push(line),
    onStopSignal: (h: (why: string) => void) => { halt = h; },
    now: () => at,
    every: (fn: () => Promise<void>) => { onTick = fn; return () => {}; },
  });
  const started = () => vi.waitFor(() => expect(seen.signal).not.toBeNull());
  const tick = async () => { at += RENEW_MS; await onTick(); };
  return { seen, done, started, tick, finish: (code = 0) => finish(code), halt: (why: string) => halt(why) };
}
const refuse = () => { throw new Error("401 Bearer fixture-machine"); };

describe("no lease, no run", () => {
  it("runs nothing when the lease is another's or cannot be asked for", async () => {
    for (const answers of [() => false, refuse]) {
      const r = leased(answers);
      expect(await r.done).toBe(3);
      expect(r.seen.order).toEqual([]);
      expect(r.seen.log.join(" ")).not.toContain("fixture-machine");
    }
  });

  it("stops the work when the lease is lost, then ends the turn", async () => {
    let held = true;
    const r = leased(() => held);
    await r.started();
    await r.tick();
    expect(r.seen.signal!.aborted).toBe(false);
    held = false;
    await r.tick();
    expect(r.seen.signal!.aborted).toBe(true);
    r.finish(0);
    expect(await r.done).toBe(1);
    expect(r.seen.log.join(" ")).toContain("LEASE_LOST");
  });

  it("rides out a short outage and stops before a lease it cannot renew runs out", async () => {
    let up = true;
    const r = leased(() => (up ? true : refuse()));
    await r.started();
    for (let i = 0; i < 6; i++) await r.tick(); // the 8 minutes count from the last renewal, not the start
    up = false;
    for (let i = 0; i < 3; i++) await r.tick();
    expect(r.seen.signal!.aborted).toBe(false);
    await r.tick(); // 8 minutes without an answer; the lease lasts 10
    expect(r.seen.signal!.aborted).toBe(true);
    r.finish(143);
    expect(await r.done).toBe(1);
    expect(r.seen.log.join(" ")).not.toContain("fixture-machine");
  });

  it("on SIGTERM stops the work first and frees the lease after", async () => {
    const r = leased(() => true);
    await r.started();
    r.halt("SIGTERM");
    expect(r.seen.signal!.aborted).toBe(true);
    await Promise.resolve();
    expect(r.seen.order).toEqual(["work"]);
    r.finish(143);
    await r.done;
    expect(r.seen.order).toEqual(["work", "stopped", "end"]);
  });

  it("ends the turn when the work itself throws", async () => {
    const ended = vi.fn(async () => {});
    const code = await runLeased({
      renew: async () => true, end: ended, work: async () => { throw new Error("fixture-machine"); },
      log: () => {}, every: () => () => {},
    });
    expect(code).toBe(1);
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe("off means stopped", () => {
  const token = `olt_${"c3".repeat(32)}`;
  const bound = testEnv as unknown as { JOBS_RUNNER?: unknown };

  /** The switch on, one ask claimed by a running container, and the private runner's own routes in front of it. */
  async function running(stopAnswers = true) {
    await setSetting(env.DB, CONTAINER_KEY, "on");
    await putCloudflareMonth(env.DB, { usedCents: 0, projectedCents: 0, unread: [] });
    await setSetting(env.DB, macKey("simone"), String(Date.now() - 3_600_000));
    await setSetting(env.DB, TOKEN_KEY, await sha256(token));
    const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Fixture", body: "Check the team's work." });
    const of = { simone: fakeCtx(), noelle: fakeCtx() };
    let turn = "";
    const AGENT = {
      idFromName: (n: "simone" | "noelle") => n,
      get: (n: "simone" | "noelle") => ({
        begin: async (t: { turn_id: string }) => { turn = t.turn_id; return beginTurn(of[n].ctx, HELD, t); },
        stop: async () => (stopAnswers ? stopTurn(of[n].ctx) : { status: 500, detail: "no answer" }),
      }),
    };
    const JOBS_RUNNER = { fetch: (req: Request) => jobsRunner.fetch(req, { AGENT } as any) };
    const turned = { ...env, JOBS_RUNNER } as unknown as Env;
    expect(await startContainerTurn(turned, "simone")).toBe("started");
    return { id, turn, of, env: turned, JOBS_RUNNER };
  }
  /** What was handed back: still to be done, and no try spent on it. */
  const held = async (id: string) => (await row<{ status: string; tries: number }>(
    `SELECT status, attempts - COALESCE(json_extract(input, '$.agent_unrun'), 0) AS tries FROM tasks WHERE id = ?`, id))!;
  const press = async (JOBS_RUNNER: unknown) => {
    bound.JOBS_RUNNER = JOBS_RUNNER;
    try {
      const res = await api(`/api/system/settings/${CONTAINER_KEY}`, { method: "PUT", body: { value: "off" } });
      return { status: res.status, data: ((await res.json()) as any).data };
    } finally {
      delete bound.JOBS_RUNNER;
    }
  };
  const machine = async (path: string, body: unknown) => {
    const res = await api(`/api/agents-cloud${path}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body });
    return ((await res.json()) as any).data;
  };

  it("turning it off destroys the running container and hands its ask back, not done and no try spent", async () => {
    const r = await running();
    const off = await press(r.JOBS_RUNNER);
    expect(off.status).toBe(200);
    expect(off.data.turns).toEqual({ simone: "stopped", noelle: "nothing_running" });
    expect(r.of.simone.container.destroy).toHaveBeenCalledWith("switched off");
    expect(r.of.simone.container.running).toBe(false);
    expect(r.of.noelle.container.destroy).not.toHaveBeenCalled();
    expect(await held(r.id)).toEqual({ status: "queued", tries: 0 });
    expect((await leaseRow(env.DB, "simone"))?.state).not.toBe("claimed");
    expect(await row(`SELECT 1 AS n FROM task_events WHERE id = ?`, `tev_run_${r.turn}`)).toBeTruthy();
  });

  it("when the destroy is not confirmed, the ask stays with that turn until it stops itself at its next check", async () => {
    const r = await running(false);
    const off = await press(r.JOBS_RUNNER);
    expect(off.status).toBe(200);
    expect(off.data.turns.simone).toBe("not_confirmed");
    expect(await held(r.id)).toEqual({ status: "running", tries: 1 });
    expect((await leaseRow(env.DB, "simone"))?.holder).toBe(r.turn);
    const turn = { agent: "simone", turn_id: r.turn };
    expect(await machine("/lease/renew", turn)).toEqual({ held: false });
    expect(await machine("/end", { ...turn, ok: false })).toEqual({ ended: true });
    expect(await held(r.id)).toEqual({ status: "queued", tries: 0 });
  });

  it("a turn that never says another word after off is reaped with no try spent", async () => {
    const r = await running(false);
    await press(r.JOBS_RUNNER);
    expect(await reapCloud(r.env, "simone", Date.now() + 11 * 60_000)).toBe(true);
    expect(await held(r.id)).toEqual({ status: "queued", tries: 0 });
  });

  /** "Stop everything" from her Simone page. */
  const pageStop = async (JOBS_RUNNER: unknown, stopped: boolean) => {
    bound.JOBS_RUNNER = JOBS_RUNNER;
    try {
      const res = await api("/api/simone/stop", { method: "POST", body: { stopped } });
      return ((await res.json()) as any).data as { stopped: boolean; note?: string };
    } finally {
      delete bound.JOBS_RUNNER;
    }
  };
  /** The same page, loaded again. */
  const reload = async () => ((await (await api("/api/simone/stop")).json()) as any).data;
  /** The same words in her own email. */
  const emailStop = (turned: Env) => {
    const owner = "owner@example.test";
    const raw = "Subject: Re: Boss OS\r\n\r\nyes, stop everything";
    const headers = new Headers({ from: owner, subject: "Re: Boss OS", "authentication-results": "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=example.test" });
    return handleBossInboundMail({ from: owner, to: "simone@example.test", raw: new Response(raw).body!, rawSize: raw.length, headers },
      { ...turned, BOSS_EXTRA_OWNER_SENDERS: owner, AI: undefined } as unknown as Env);
  };

  it("stop everything on her page destroys the running container at once, and resuming starts and stops nothing", async () => {
    const r = await running();
    const runner = vi.fn(r.JOBS_RUNNER.fetch);
    expect(await pageStop({ fetch: runner }, true)).toEqual({ stopped: true });
    expect(r.of.simone.container.destroy).toHaveBeenCalledWith("switched off");
    expect(await held(r.id)).toEqual({ status: "queued", tries: 0 });
    expect((await leaseRow(env.DB, "simone"))?.state).not.toBe("claimed");
    runner.mockClear();
    expect(await pageStop({ fetch: runner }, false)).toEqual({ stopped: false });
    expect(runner).not.toHaveBeenCalled();
    expect(r.of.simone.container.start).toHaveBeenCalledTimes(1);
    expect(await held(r.id)).toEqual({ status: "queued", tries: 0 });
  });

  it("stop everything by her own email destroys the running container the same way", async () => {
    const r = await running();
    const mail = await emailStop(r.env);
    expect(mail).toMatchObject({ outcome: "OWNER_OPERATING_STOP", reply: "Boss OS operations are paused." });
    expect(r.of.simone.container.destroy).toHaveBeenCalledWith("switched off");
    expect(await held(r.id)).toEqual({ status: "queued", tries: 0 });
  });

  it("a stop that cannot be confirmed says so on both paths, and the turn ends at its next renewal", async () => {
    const r = await running(false);
    expect(await pageStop(r.JOBS_RUNNER, true)).toEqual({ stopped: true, note: STILL_STOPPING });
    expect((await emailStop(r.env)).reply).toBe(`Boss OS operations are paused. ${STILL_STOPPING}`);
    expect(await reload()).toEqual({ stopped: true, note: STILL_STOPPING });
    expect(await held(r.id)).toEqual({ status: "running", tries: 1 });
    const turn = { agent: "simone", turn_id: r.turn };
    expect(await machine("/lease/renew", turn)).toEqual({ held: false });
    expect(await machine("/end", { ...turn, ok: false })).toEqual({ ended: true });
    expect(await held(r.id)).toEqual({ status: "queued", tries: 0 });
    expect(await reload()).toEqual({ stopped: true });
  });

  it("the five-minute tick gives back a turn that never answered, while she is still stopped", async () => {
    const r = await running(false);
    await pageStop(r.JOBS_RUNNER, true);
    await env.DB.prepare(`UPDATE duty_claims SET expires_at = 0 WHERE state = 'claimed'`).run();
    const waits: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); }, passThroughOnException: () => {} } as unknown as ExecutionContext;
    const chassis = { ...(testEnv as any), WP_OS_DB: env.DB, WP_OS_DOCUMENTS: (testEnv as any).VAULT, WP_OS_KV: (testEnv as any).SESSIONS };
    await worker.scheduled!({ cron: MAIL_ALARM_CRON, scheduledTime: Date.now(), noRetry: () => {} } as unknown as ScheduledController, chassis as any, ctx);
    await Promise.all(waits);
    expect(await held(r.id)).toEqual({ status: "queued", tries: 0 });
  });
});

describe("TEST turn 2: the code fetch blocked for one marked turn", () => {
  const path = `/api/system/settings/${NO_FETCH_KEY}`;
  const ask = (body: string) => fileSimoneMessage(env, { source: "boss_page", subject: "Fixture", body });

  /** One turn started for the only waiting ask; what the private runner was sent. */
  async function sentFor(id: () => Promise<string>, name: (id: string) => Promise<void>) {
    await setSetting(env.DB, CONTAINER_KEY, "on");
    await putCloudflareMonth(env.DB, { usedCents: 0, projectedCents: 0, unread: [] });
    await setSetting(env.DB, macKey("simone"), String(Date.now() - 3_600_000));
    const asked = await id();
    await name(asked);
    let sent: Record<string, unknown> = {};
    const JOBS_RUNNER = { fetch: async (req: Request) => { sent = await req.json(); return new Response("{}", { status: 202 }); } };
    expect(await startContainerTurn({ ...env, JOBS_RUNNER } as unknown as Env, "simone")).toBe("started");
    expect(sent.id).toBe(asked);
    return sent;
  }

  it("is named only by her own sign-in, and only for an ask marked TEST", async () => {
    const marked = await ask("TEST fetch blocked. Change nothing.");
    const real = await ask("Check the team's work.");
    const token = uid("ses");
    await testEnv.SESSIONS.put(`session:${token}`, JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(testEnv as any), by: "job_key" }));
    expect((await api(path, { method: "PUT", body: { value: marked }, headers: { cookie: `boss_session=${token}` } })).status).toBe(403);
    expect((await api(path, { method: "PUT", body: { value: real } })).status).toBe(400);
    expect((await api(path, { method: "PUT", body: { value: "no-such-ask" } })).status).toBe(400);
    expect((await getSetting(env.DB, NO_FETCH_KEY)) ?? "").toBe("");
    expect((await api(path, { method: "PUT", body: { value: marked } })).status).toBe(200);
    expect(await getSetting(env.DB, NO_FETCH_KEY)).toBe(marked);
  });

  it("is sent with that ask's turn once and cleared as it is used", async () => {
    const sent = await sentFor(() => ask("TEST fetch blocked."), (id) => setSetting(env.DB, NO_FETCH_KEY, id));
    expect(sent.no_fetch).toBe(true);
    expect((await getSetting(env.DB, NO_FETCH_KEY)) ?? "").toBe("");
  });

  it("is not sent with another ask's turn", async () => {
    const sent = await sentFor(() => ask("Check the team's work."), () => setSetting(env.DB, NO_FETCH_KEY, "task-named-elsewhere"));
    expect(sent.no_fetch).toBeUndefined();
    expect(await getSetting(env.DB, NO_FETCH_KEY)).toBe("task-named-elsewhere");
  });

  it("does nothing once it is an hour old", async () => {
    const sent = await sentFor(() => ask("TEST fetch blocked."), async (id) => {
      await setSetting(env.DB, NO_FETCH_KEY, id);
      await env.DB.prepare("UPDATE settings SET updated_at = ? WHERE key = ?").bind(Date.now() - 61 * 60_000, NO_FETCH_KEY).run();
    });
    expect(sent.no_fetch).toBeUndefined();
  });

  it("reaches the container as one variable, and only when it was sent", () => {
    const given = (turn: object) => (agentTurnSpec(turn, HELD) as { env: Record<string, string> }).env.AGENT_TEST_NO_FETCH;
    expect(given({ ...TURN, no_fetch: true })).toBe("1");
    expect(given(TURN)).toBeUndefined();
    expect(given({ ...TURN, no_fetch: "yes" })).toBeUndefined();
  });
});
