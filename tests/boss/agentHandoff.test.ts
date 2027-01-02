/**
 * GitHub hands off to the container: her Mac, then GitHub, then the container, one runner at a time.
 * HOW IT BREAKS, each proven here:
 *   - a GitHub run that never starts holds the ask: handed on at 5 minutes, only when the container can take it;
 *   - GitHub refuses (its limit, or down): the container does not wait for a run that cannot come;
 *   - double start: two ticks, or a late GitHub run, never work the same ask;
 *   - the container is tried once per lost run, is left alone after a failed start, and is capped by the hour;
 *   - off, which is how it lands, changes nothing.
 */
import { env as testEnv } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { claimedSimone, claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { routeSimoneWhenMacIsDown } from "../../src/worker/boss/agents/simoneFallback";
import { routeNoelleWhenMacIsDown } from "../../src/worker/boss/agents/noelleFallback";
import { renewLease } from "../../src/worker/boss/agents/cloud/lease";
import { giveBackUnstarted, wakeTick } from "../../src/worker/boss/agents/wake";
import { dispatchFailedKey, DISPATCH_FAILED_WAIT_MS, macKey, startsKey, STARTS_AN_HOUR } from "../../src/worker/boss/agents/wakeTimes";
import { CONTAINER_KEY, endTurn, handOff, startContainerTurn } from "../../src/worker/boss/agents/cloud/turns";
import { putCloudflareMonth } from "../../src/worker/boss/router/modelLedger";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { BUSINESS_MAP } from "../../src/shared/boss/businessMap.mjs";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import type { Env } from "../../src/worker/boss/env";
import { insertTask, row, uid } from "./helpers";

const env = testEnv as unknown as Env;
const MIN = 60_000;
const ask = { source: "boss_page", subject: "Fixture", body: "Check the team's work." } as const;

/** The Worker with a jobs runner that records its starts; `github` true also gives it the means to start a GitHub run. */
function worker({ status = 202, github = true } = {}) {
  const calls: any[] = [];
  const JOBS_RUNNER = { fetch: async (req: Request) => { calls.push(await req.json()); return new Response("{}", { status }); } };
  return { calls, env: { ...env, JOBS_RUNNER, ...(github ? { GITHUB_SEQ23_PAT: "test-pat" } : {}) } as unknown as Env };
}
async function on(now: number) {
  await setSetting(env.DB, CONTAINER_KEY, "on");
  await putCloudflareMonth(env.DB, { usedCents: 0, projectedCents: 0, unread: [] }, now - MIN);
}
const macAt = (agent: "simone" | "noelle", at: number) => setSetting(env.DB, macKey(agent), String(at));
const macAway = (agent: "simone" | "noelle", now: number) => macAt(agent, now - 60 * MIN);
const task = async (id: string) => {
  const t = (await row<{ status: string; input: string }>(`SELECT status, input FROM tasks WHERE id = ?`, id))!;
  return { ...(JSON.parse(t.input) as Record<string, unknown>), status: t.status } as Record<string, unknown>;
};
/** A call a GitHub run claimed at `at` and never started. */
async function lostRun(at: number) {
  const id = await fileSimoneMessage(env, ask, undefined, at);
  const turn = uid("ghturn");
  const call = (await claimSimone(env, at, false, turn, false, true, null, true))!;
  expect(call.id).toBe(id);
  return { id, turn, lease: call.lease };
}

describe("a GitHub run that never starts", () => {
  it("is handed to the container at 5 minutes, not before, and the two are never both on it", async () => {
    const now = Date.now();
    await on(now);
    await macAway("simone", now);
    const w = worker();
    const run = await lostRun(now);
    expect(await giveBackUnstarted(w.env, now + 4 * MIN)).toBe(0);
    expect(await handOff(w.env, "simone", now + 4 * MIN)).toBe("idle");
    expect(w.calls).toHaveLength(0);
    expect(await giveBackUnstarted(w.env, now + 5 * MIN)).toBe(1);
    expect(await handOff(w.env, "simone", now + 5 * MIN)).toBe("started");
    expect(w.calls).toHaveLength(1);
    const held = await task(run.id);
    expect(held.status).toBe("running");
    // GitHub's own wait stays, the run is not counted as unstarted again, and the mark is spent.
    expect(held.agent_github_at).toBe(now);
    expect(held.agent_unstarted).toBeUndefined();
    expect(held.agent_handoff).toBeUndefined();
    // The GitHub run wakes up late: it gets nothing.
    expect(await claimedSimone(w.env, run.id, run.lease, run.turn, now + 6 * MIN)).toBeNull();
    expect((await row<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE status = 'running'`))!.n).toBe(1);
  });

  it("is handed on by the one-minute tick itself", async () => {
    const now = Date.now();
    await on(now);
    await macAway("simone", now);
    const w = worker();
    await lostRun(now);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await wakeTick(w.env, now + 5 * MIN, fetchImpl as any)).toMatchObject({ give_back: 1, simone_container: "started" });
    expect(w.calls).toHaveLength(1);
  });

  it("keeps GitHub its full 10 minutes while the container is off, and starts nothing", async () => {
    const now = Date.now();
    await macAway("simone", now);
    const w = worker();
    await lostRun(now);
    expect(await giveBackUnstarted(w.env, now + 9 * MIN)).toBe(0);
    expect(await giveBackUnstarted(w.env, now + 11 * MIN)).toBe(1);
    expect(await handOff(w.env, "simone", now + 11 * MIN)).toBe("off");
    expect(w.calls).toHaveLength(0);
  });

  it("hands nothing over at the month's $30, and GitHub keeps its full 10 minutes", async () => {
    const now = Date.now();
    await on(now);
    await macAway("simone", now);
    await putCloudflareMonth(env.DB, { usedCents: 3000, projectedCents: 3000, unread: [] }, now - MIN);
    const w = worker();
    await lostRun(now);
    expect(await giveBackUnstarted(w.env, now + 9 * MIN)).toBe(0);
    expect(await giveBackUnstarted(w.env, now + 11 * MIN)).toBe(1);
    expect(await handOff(w.env, "simone", now + 11 * MIN)).toBe("no_budget");
    expect(w.calls).toHaveLength(0);
  });

  it("two ticks at once start one container", async () => {
    const now = Date.now();
    await on(now);
    await macAway("simone", now);
    const w = worker();
    await lostRun(now);
    await giveBackUnstarted(w.env, now + 5 * MIN);
    const woke = await Promise.all([handOff(w.env, "simone", now + 5 * MIN), handOff(w.env, "simone", now + 5 * MIN)]);
    expect(woke.filter((x) => x === "started")).toHaveLength(1);
    expect(w.calls).toHaveLength(1);
  });

  it("stays as it was when the container does not start, and is tried again later", async () => {
    const now = Date.now();
    await on(now);
    await macAway("simone", now);
    const w = worker({ status: 500 });
    const run = await lostRun(now);
    await giveBackUnstarted(w.env, now + 5 * MIN);
    expect(await handOff(w.env, "simone", now + 5 * MIN)).toBe("not_started");
    expect(await task(run.id)).toMatchObject({ status: "queued", agent_github_at: now, agent_handoff: now + 5 * MIN });
    expect(await handOff(w.env, "simone", now + 5 * MIN + DISPATCH_FAILED_WAIT_MS)).toBe("not_started");
    expect(w.calls).toHaveLength(2);
  });

  it("is her Mac's if her Mac gets there first, and no longer marked for the container", async () => {
    const now = Date.now();
    await on(now);
    await macAway("simone", now);
    const w = worker();
    const run = await lostRun(now);
    await giveBackUnstarted(w.env, now + 5 * MIN);
    expect((await claimSimone(w.env, now + 5 * MIN))!.id).toBe(run.id);
    expect((await task(run.id)).agent_handoff).toBeUndefined();
    expect(await handOff(w.env, "simone", now + 5 * MIN)).not.toBe("started");
    expect(w.calls).toHaveLength(0);
  });

  it("gets one container try: one that ends without an answer goes back to the usual order", async () => {
    const now = Date.now();
    await on(now);
    await macAway("simone", now);
    const w = worker();
    const run = await lostRun(now);
    await giveBackUnstarted(w.env, now + 5 * MIN);
    await handOff(w.env, "simone", now + 5 * MIN);
    expect(await endTurn(w.env, "simone", w.calls[0].turn_id, false, now + 6 * MIN)).toBe(true);
    expect((await task(run.id)).status).toBe("queued");
    expect(await handOff(w.env, "simone", now + 30 * MIN)).toBe("idle");
    expect(w.calls).toHaveLength(1);
  });
});

describe("GitHub refusing", () => {
  /** Her Mac away, an ask old enough to be due. */
  async function due(now: number) {
    await on(now);
    await macAway("simone", now);
    return fileSimoneMessage(env, ask, undefined, now - 15 * MIN);
  }

  it("hands a due ask to the container at once; a working GitHub keeps it", async () => {
    const now = Date.now();
    const id = await due(now);
    const w = worker();
    expect(await handOff(w.env, "simone", now)).toBe("idle");
    await setSetting(env.DB, dispatchFailedKey("simone"), String(now - DISPATCH_FAILED_WAIT_MS));
    expect(await handOff(w.env, "simone", now)).toBe("idle");
    await setSetting(env.DB, dispatchFailedKey("simone"), String(now));
    expect(await handOff(w.env, "simone", now)).toBe("started");
    expect((await task(id)).status).toBe("running");
  });

  it("still gives her Mac its time first", async () => {
    const now = Date.now();
    await on(now);
    await macAt("simone", now);
    const id = await fileSimoneMessage(env, ask, undefined, now);
    const w = worker({ github: false });
    expect(await handOff(w.env, "simone", now)).toBe("nothing");
    expect((await task(id)).status).toBe("queued");
    expect(w.calls).toHaveLength(0);
  });

  it("leaves the container alone for a while after a failed start", async () => {
    const now = Date.now();
    await due(now);
    const w = worker({ github: false, status: 500 });
    expect(await handOff(w.env, "simone", now)).toBe("not_started");
    expect(await handOff(w.env, "simone", now + MIN)).toBe("held_off");
    expect(w.calls).toHaveLength(1);
    expect(await handOff(w.env, "simone", now + DISPATCH_FAILED_WAIT_MS)).toBe("not_started");
    expect(w.calls).toHaveLength(2);
  });

  it("leaves it alone too when the run could not run the ask", async () => {
    const now = Date.now();
    await due(now);
    const w = worker({ github: false });
    expect(await handOff(w.env, "simone", now)).toBe("started");
    expect(await endTurn(w.env, "simone", w.calls[0].turn_id, false, now + MIN, false)).toBe(true);
    expect(await handOff(w.env, "simone", now + 2 * MIN)).toBe("held_off");
    expect(w.calls).toHaveLength(1);
  });

  it(`stops at ${STARTS_AN_HOUR} container starts in an hour`, async () => {
    const now = Date.now();
    await due(now);
    await setSetting(env.DB, startsKey("simone", "cloud"), JSON.stringify(Array(STARTS_AN_HOUR).fill(now - MIN)));
    const w = worker({ github: false });
    expect(await handOff(w.env, "simone", now)).toBe("capped");
    expect(w.calls).toHaveLength(0);
    expect(await handOff(w.env, "simone", now + 60 * MIN)).not.toBe("capped");
  });

  it("holds the text-only answer back while the container can take the ask", async () => {
    const now = Date.now();
    await due(now);
    const w = worker({ github: false });
    const fetchImpl = vi.fn();
    expect(await routeSimoneWhenMacIsDown(w.env, now, [], fetchImpl as any)).toBe("waits_for_container");
    await setSetting(env.DB, CONTAINER_KEY, "off");
    expect(await routeSimoneWhenMacIsDown(w.env, now, [], fetchImpl as any)).not.toBe("waits_for_container");
  });
});

/** GitHub is what is out: switching the container on may never leave an ask with less than it gets with it off. */
describe("the text answer is not held back for a container that cannot take the ask now", () => {
  /** A text model that is out: "MODEL_UNAVAILABLE" and one call to it mean the text answer was tried. */
  const model = () => vi.fn(async (_prompt: string): Promise<string> => { throw new Error("offline"); });
  async function text(w: ReturnType<typeof worker>, now: number) {
    const call = model();
    const got = await routeSimoneWhenMacIsDown(w.env, now, [{ id: "claude_api:first", call }], vi.fn(async () => new Response(null, { status: 500 })) as any);
    return { got, asked: call.mock.calls.length > 0 };
  }
  async function due(now: number) {
    await on(now);
    await macAway("simone", now);
    return fileSimoneMessage(env, ask, undefined, now - 45 * MIN); // the text answer takes an ask 30 minutes old
  }
  const tried = { got: "MODEL_UNAVAILABLE", asked: true };
  const waits = { got: "waits_for_container", asked: false };

  it("waits for a container that can take it: GitHub out, or a run of GitHub's that never started", async () => {
    const now = Date.now();
    await due(now);
    expect(await text(worker({ github: false }), now)).toEqual(waits);
  });

  it("answers in text after a container start that failed", async () => {
    const now = Date.now();
    const id = await due(now);
    const w = worker({ github: false, status: 500 });
    expect(await handOff(w.env, "simone", now)).toBe("not_started");
    expect(await text(w, now + MIN)).toEqual(tried);
    // A new ask, never tried by the container: it is not left to a start that is waiting out a failure.
    await env.DB.prepare(`UPDATE tasks SET status = 'done' WHERE id = ?`).bind(id).run();
    await fileSimoneMessage(env, ask, undefined, now - 40 * MIN);
    expect(await text(w, now + MIN)).toEqual(tried);
  });

  it(`answers in text once the hour's ${STARTS_AN_HOUR} container starts are used`, async () => {
    const now = Date.now();
    await due(now);
    await setSetting(env.DB, startsKey("simone", "cloud"), JSON.stringify(Array(STARTS_AN_HOUR).fill(now - MIN)));
    expect(await text(worker({ github: false }), now)).toEqual(tried);
  });

  it("answers the next ask in text while her Mac or GitHub is still on another one", async () => {
    const now = Date.now();
    await due(now);
    expect(await claimSimone(env, now)).not.toBeNull(); // a turn that is running, so the container cannot start
    await fileSimoneMessage(env, ask, undefined, now - 40 * MIN);
    expect(await text(worker({ github: false }), now + MIN)).toEqual(tried);
  });

  it("keeps one runner at a time: an ask that arrives while the container works waits, and no text turn starts", async () => {
    const now = Date.now();
    await due(now);
    const w = worker({ github: false });
    expect(await handOff(w.env, "simone", now)).toBe("started");
    const next = await fileSimoneMessage(env, ask, undefined, now - 40 * MIN);
    expect(await text(w, now + MIN)).toEqual({ got: "idle", asked: false });
    expect((await task(next)).status).toBe("queued");
  });

  it("answers in text an ask the container tried and did not answer", async () => {
    const now = Date.now();
    const id = await due(now);
    const w = worker({ github: false });
    expect(await handOff(w.env, "simone", now)).toBe("started");
    expect(await endTurn(w.env, "simone", w.calls[0].turn_id, false, now + MIN)).toBe(true);
    // Nothing else holds it: the container could take a fresh ask, and this one is not left to it a second time.
    expect((await task(id)).status).toBe("queued");
    expect(await text(w, now + 2 * MIN)).toEqual(tried);
  });

  /** A container turn that renews until its 20 minutes refuse it, then gives the ask back. */
  async function runsOutOfTime(w: ReturnType<typeof worker>, now: number) {
    expect(await handOff(w.env, "simone", now)).toBe("started");
    const turn = w.calls.at(-1)!.turn_id;
    for (let m = 2; m <= 18; m += 2) expect(await renewLease(env.DB, "simone", turn, now + m * MIN)).toBe(true);
    expect(await renewLease(env.DB, "simone", turn, now + 20 * MIN)).toBe(false);
    expect(await endTurn(w.env, "simone", turn, false, now + 20 * MIN)).toBe(true);
  }

  it("gives an ask a container turn ran out of time on to the text answer before any other container turn", async () => {
    const now = Date.now();
    const id = await due(now);
    const w = worker({ github: false });
    await runsOutOfTime(w, now);
    // The next minute's tick, past the ask's backoff, leaves it alone; the text answer takes it.
    expect(await handOff(w.env, "simone", now + 22 * MIN)).toBe("waits_for_text");
    expect(await text(w, now + 22 * MIN)).toEqual(tried);
    // It has had its go: the container may try again, with the work carried over.
    expect((await task(id)).agent_capped).toBeUndefined();
    await runsOutOfTime(w, now + 40 * MIN);
    // Out of time a second time: new turns are held for the text answer again, from now, not from the first hold.
    expect(await handOff(w.env, "simone", now + 75 * MIN)).toBe("waits_for_text");
  });

  it("starts no other ask's turn until the text answer has tried the one that ran out of time", async () => {
    const now = Date.now();
    await due(now);
    const w = worker({ github: false });
    await runsOutOfTime(w, now);
    await fileSimoneMessage(env, ask, undefined, now + 10 * MIN);
    expect(await handOff(w.env, "simone", now + 22 * MIN)).toBe("waits_for_text");
    expect(w.calls).toHaveLength(1);
    expect(await text(w, now + 25 * MIN)).toEqual(tried);
    expect(await handOff(w.env, "simone", now + 26 * MIN)).toBe("started");
  });

  it("gives it its text try with a new ask arriving every 15 minutes", async () => {
    const now = Date.now();
    await due(now);
    const w = worker({ github: false });
    await runsOutOfTime(w, now);
    await fileSimoneMessage(env, ask, undefined, now + 15 * MIN);
    // The one-minute tick, then the five-minute text check. Each backup turn answers after 18 minutes.
    let turn: { id: string; from: number } | null = null;
    let triedAt = 0;
    for (let m = 21; m <= 120 && !triedAt; m++) {
      const at = now + m * MIN;
      if (m % 15 === 0) await fileSimoneMessage(env, ask, undefined, at);
      if (turn && m - turn.from >= 18) {
        await env.DB.prepare(`UPDATE tasks SET status = 'done' WHERE status = 'running'`).run();
        await endTurn(w.env, "simone", turn.id, true, at);
        turn = null;
      } else if (turn) await renewLease(env.DB, "simone", turn.id, at);
      const before = w.calls.length;
      await handOff(w.env, "simone", at);
      if (w.calls.length > before) turn = { id: w.calls[before].turn_id, from: m };
      if (m % 5 === 0 && (await text(w, at)).asked) triedAt = m;
    }
    expect(triedAt).toBe(25);
  });

  it("holds new turns 15 minutes at most for a text answer that never comes", async () => {
    const now = Date.now();
    await due(now);
    const w = worker({ github: false });
    await runsOutOfTime(w, now);
    await fileSimoneMessage(env, ask, undefined, now + 10 * MIN);
    expect(await handOff(w.env, "simone", now + 22 * MIN)).toBe("waits_for_text");
    expect(await handOff(w.env, "simone", now + 36 * MIN)).toBe("waits_for_text");
    expect(await handOff(w.env, "simone", now + 37 * MIN)).toBe("started");
  });

  it("holds nothing with her Mac here, where the text answer does not run", async () => {
    const now = Date.now();
    await due(now);
    const w = worker({ github: false });
    await runsOutOfTime(w, now);
    await fileSimoneMessage(env, ask, undefined, now + 10 * MIN);
    await macAt("simone", now + 22 * MIN);
    expect(await handOff(w.env, "simone", now + 22 * MIN)).toBe("started");
  });

  it("marks nothing when the turn's lease was lost, not run out of time", async () => {
    const now = Date.now();
    const id = await due(now);
    const w = worker({ github: false });
    expect(await handOff(w.env, "simone", now)).toBe("started");
    // It never renewed: the lease ran out long before this check.
    expect(await renewLease(env.DB, "simone", w.calls[0].turn_id, now + 20 * MIN)).toBe(false);
    expect((await task(id)).agent_capped).toBeUndefined();
  });

  it("keeps such an ask with the container when the text answer could never take it", async () => {
    const now = Date.now();
    const id = await due(now);
    const w = worker({ github: false });
    await runsOutOfTime(w, now);
    await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.source', 'simone_booked') WHERE id = ?`).bind(id).run();
    expect(await handOff(w.env, "simone", now + 22 * MIN)).toBe("started");
  });

  it("answers in text after GitHub lost the run and the container's one try could not start", async () => {
    const now = Date.now();
    await on(now);
    await macAway("simone", now);
    await lostRun(now - 45 * MIN);
    const w = worker({ status: 500 });
    expect(await giveBackUnstarted(w.env, now)).toBe(1);
    expect(await handOff(w.env, "simone", now)).toBe("not_started");
    expect(await text(w, now + MIN)).toEqual(tried);
  });

  it("answers in text at our own hourly limit of GitHub runs: GitHub is not out, so the container is not asked", async () => {
    const now = Date.now();
    await due(now);
    await setSetting(env.DB, startsKey("simone", "github"), JSON.stringify(Array(STARTS_AN_HOUR).fill(now - MIN)));
    expect(await text(worker(), now)).toEqual(tried);
  });
});

describe("Noelle's lost run", () => {
  const live = () => {
    const map = structuredClone(BUSINESS_MAP);
    [...map.agents, ...(map.switches ?? [])].find((e: any) => e.name === "Noelle")!.status = "live";
    return map;
  };
  const lostCall = (at: number) => insertTask({
    status: "running", employee_id: "emp_growth", lane: "ops", title: "Fixture call", intake_kind: "one_off",
    input: JSON.stringify({ source: "boss_page", agent_github_at: at, agent_unstarted: 1, agent_dispatch: "turn-n" }),
  });

  it("is marked for the container when GitHub refuses the start, which still takes her own written run", async () => {
    const id = await insertTask({
      status: "queued", employee_id: "emp_growth", lane: "ops", title: "Fixture call", intake_kind: "one_off",
      input: JSON.stringify({ source: "boss_page" }),
    });
    const now = Date.now(); // after the insert: the helper files it at its own now
    await on(now);
    await macAway("noelle", now);
    const w = worker();
    await setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "run" }));
    const refused = vi.fn(async () => new Response(null, { status: 500 }));
    await routeNoelleWhenMacIsDown(w.env, now, refused as any);
    expect(refused).toHaveBeenCalled();
    expect(await task(id)).toMatchObject({ status: "queued", agent_handoff: now, agent_github_at: now });
    // The mark loosens nothing: off on the map or paused by her, no container turn starts.
    expect(await handOff(w.env, "noelle", now + MIN)).toBe("off");
    await setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "paused" }));
    expect(await handOff(w.env, "noelle", now + MIN, live())).toBe("off");
    expect(w.calls).toHaveLength(0);
    await setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "run" }));
    expect(await handOff(w.env, "noelle", now + MIN, live())).toBe("started");
    expect(w.calls).toHaveLength(1);
  });

  it("is handed on early only when her switch is run and the map has her on", async () => {
    const now = Date.now();
    await on(now);
    const id = await lostCall(now);
    const w = worker();
    // Off on the map, as shipped: her switch reading run is not enough.
    await setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "run" }));
    expect(await giveBackUnstarted(w.env, now + 5 * MIN)).toBe(0);
    // On the map but paused by her: not either.
    await setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "paused" }));
    expect(await giveBackUnstarted(w.env, now + 5 * MIN, live())).toBe(0);
    await setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "run" }));
    expect(await giveBackUnstarted(w.env, now + 5 * MIN, live())).toBe(1);
    expect(await handOff(w.env, "noelle", now + 5 * MIN)).toBe("off");
    expect((await task(id)).status).toBe("queued");
    expect(w.calls).toHaveLength(0);
    expect(await startContainerTurn(w.env, "noelle", now + 5 * MIN, live())).not.toBe("off");
  });
});
