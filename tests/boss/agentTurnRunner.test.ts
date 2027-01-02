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
import { CONTAINER_KEY, startContainerTurn } from "../../src/worker/boss/agents/cloud/turns";
import { putCloudflareMonth } from "../../src/worker/boss/router/modelLedger";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { macKey } from "../../src/worker/boss/agents/wakeTimes";
import type { Env } from "../../src/worker/boss/env";
import { agentTurnSpec, beginTurn, turnAlarm, TURN_MINUTES } from "../../src/shared/boss/schedule/agentRunner.mjs";
import { RENEW_MS, runLeased } from "../../scripts/ops/lib/agent-turn-lease.mjs";
import jobsRunner from "../../workers/jobs-runner/src/index";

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
