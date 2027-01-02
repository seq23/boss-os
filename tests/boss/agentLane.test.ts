/**
 * Simone's second lane (her words 25 Dec 2026: "simone and noelle should also work on maca nd github with failover").
 * A turn never runs twice, never vanishes, and every failover is logged with a named stop.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_TURN_URL } from "../../src/worker/boss/agents/agentTurn";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { claimSimone, claimedSimone, fileSimoneMessage, releaseSimone } from "../../src/worker/boss/agents/simone";
import { routeSimoneWhenMacIsDown } from "../../src/worker/boss/agents/simoneFallback";
import { claimCall } from "../../src/worker/boss/growth/noelle";
import { routeNoelleWhenMacIsDown } from "../../src/worker/boss/agents/noelleFallback";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { all, apiJson, insertTask, row } from "./helpers";
import { macKey } from "../../src/worker/boss/agents/wakeTimes";

const NOW = 10 * 60 * 60_000;
const MINUTE = 60_000;
const gh = { ...env, GITHUB_SEQ23_PAT: "test-pat", BOSS_CLOCK_GITHUB_APP_ID: undefined } as unknown as typeof env;

const github = (status: number) => vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(null, { status }));
const offline = () => vi.fn(async (_prompt: string): Promise<string> => { throw new Error("offline"); });
const rungs = (call: (prompt: string) => Promise<string>) => [{ id: "claude_api:first", call }];
const file = () => fileSimoneMessage(env, { source: "boss_inbound_mail", subject: "A venue", body: "Find the opening hours.", from: "owner@example.test" }, undefined, 1);
const macSeenAt = (at: number) => env.DB.prepare(
  `INSERT INTO sync_device (device_id, kind, label, last_seen_at) VALUES ('fixture-mac', 'private', 'Fixture Mac', ?)`,
).bind(at).run();
const task = (id: string) => row<{ status: string; attempts: number }>("SELECT status, attempts FROM tasks WHERE id = ?", id);
/** The tries a call has used: a lease number is never handed out twice, so a claim that never ran is taken off. */
const tries = (id: string) => row<{ status: string; tries: number }>(
  "SELECT status, attempts - COALESCE(json_extract(input, '$.agent_unrun'), 0) AS tries FROM tasks WHERE id = ?", id,
);
const filedAt = (id: string, at: number) => env.DB.prepare("UPDATE tasks SET created_at = ? WHERE id = ?").bind(at, id).run();
const macChecked = (agent: "simone" | "noelle", at: number) => setSetting(env.DB, macKey(agent), String(at));
const failovers = async (id: string) => (await all<{ detail: string }>(
  "SELECT detail FROM task_events WHERE task_id = ? AND event = 'agent_failover' ORDER BY ts", id,
)).map((e) => e.detail);
const inputs = (fetchImpl: ReturnType<typeof github>) => JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)) as {
  ref: string; inputs: { agent: string; id: string; lease: string; turn: string };
};

describe("Simone's failover from her Mac to GitHub", () => {
  it("starts nothing while her Mac is still in time for the call, and takes it once the two minutes are gone", async () => {
    const id = await file();
    await filedAt(id, NOW - MINUTE);
    await macSeenAt(NOW - 9 * MINUTE);
    const fetchImpl = github(204);
    expect(await routeSimoneWhenMacIsDown(gh, NOW, rungs(offline()), fetchImpl)).toBe("mac_online");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await task(id)).toMatchObject({ status: "queued" });
    await macChecked("simone", NOW + 2 * MINUTE);
    expect(await routeSimoneWhenMacIsDown(gh, NOW + 2 * MINUTE, rungs(offline()), fetchImpl)).toBe("dispatched");
  });

  it("dispatches one run with its lease once her Mac is eleven minutes quiet, and no second one while it runs", async () => {
    const id = await file();
    await file();
    await macSeenAt(NOW - 11 * MINUTE);
    const fetchImpl = github(204);
    const model = offline();
    expect(await routeSimoneWhenMacIsDown(gh, NOW, rungs(model), fetchImpl)).toBe("dispatched");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0]![0])).toBe(AGENT_TURN_URL);
    const sent = inputs(fetchImpl);
    expect(sent).toMatchObject({ ref: "main", inputs: { agent: "simone", id, lease: "1" } });
    expect(await failovers(id)).toEqual(["MAC_AWAY_DISPATCHED_TO_GITHUB"]);

    expect(await routeSimoneWhenMacIsDown(gh, NOW + MINUTE, rungs(model), fetchImpl)).toBe("github_busy");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(model).not.toHaveBeenCalled();

    expect(await claimedSimone(gh, id, 1, sent.inputs.turn, NOW + MINUTE)).toMatchObject({ id, lease: 1 });
    expect(await claimedSimone(gh, id, 1, "another-turn", NOW + MINUTE)).toBeNull();
    expect(await claimedSimone(gh, id, 2, sent.inputs.turn, NOW + MINUTE)).toBeNull();
  });

  it("puts the claim back and uses the text rung when the dispatch is refused, with a named stop", async () => {
    const id = await file();
    const fetchImpl = github(500);
    const model = offline();
    expect(await routeSimoneWhenMacIsDown(gh, NOW, rungs(model), fetchImpl)).toBe("MODEL_UNAVAILABLE");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(model).toHaveBeenCalled();
    expect(await failovers(id)).toEqual(["NAMED STOP [AGENT_DISPATCH_FAILED]"]);
    expect(await tries(id)).toEqual({ status: "queued", tries: 1 }); // the undone GitHub claim counted no try
  });

  it("gives a failed run's call to her Mac at once, and to GitHub again only after an hour", async () => {
    const id = await file();
    const fetchImpl = github(204);
    await routeSimoneWhenMacIsDown(gh, NOW, rungs(offline()), fetchImpl);
    await releaseSimone(gh, id, 1, "GITHUB_RUN_FAILED", {}, NOW + 5 * MINUTE);

    expect(await claimSimone(gh, NOW + 6 * MINUTE, false, "too-soon")).toBeNull();
    expect(await claimSimone(gh, NOW + 6 * MINUTE)).toMatchObject({ id, lease: 2 });
    // Her Mac took it, so the late GitHub run can no longer read it.
    expect(await claimedSimone(gh, id, 2, inputs(fetchImpl).inputs.turn, NOW + 6 * MINUTE)).toBeNull();

    await releaseSimone(gh, id, 2, "CLAUDE_LIMIT", {}, NOW + 7 * MINUTE);
    expect(await claimSimone(gh, NOW + 61 * MINUTE, false, "an-hour-on")).toMatchObject({ id });
  });

  it("leaves a call that needs her Mac for her Mac: no GitHub run and no text answer takes it", async () => {
    const id = await file();
    await routeSimoneWhenMacIsDown(gh, NOW, rungs(offline()), github(204));
    await releaseSimone(gh, id, 1, "MAC_ONLY", {}, NOW + 5 * MINUTE);

    const fetchImpl = github(204);
    const model = offline();
    expect(await routeSimoneWhenMacIsDown(gh, NOW + 3 * 60 * MINUTE, rungs(model), fetchImpl)).toBe("idle");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
    expect(await claimSimone(gh, NOW + 3 * 60 * MINUTE)).toMatchObject({ id });
  });

  it("hands a dispatched run its call only with the machine token", async () => {
    const id = await file();
    const fetchImpl = github(204);
    const now = Date.now();
    await routeSimoneWhenMacIsDown(gh, now, rungs(offline()), fetchImpl);
    const token = `olt_${"d".repeat(64)}`;
    await setSetting(env.DB, TOKEN_KEY, await sha256Hex(token));
    const body = { id, lease: 1, turn: inputs(fetchImpl).inputs.turn };
    const claimed = (headers: Record<string, string> = {}) => apiJson<any>("/api/simone/claimed", { method: "POST", body, headers });
    expect((await claimed()).status).toBe(401);
    expect((await claimed({ authorization: `Bearer olt_${"e".repeat(64)}` })).status).toBe(401);
    const res = await claimed({ authorization: `Bearer ${token}` });
    expect(res.status).toBe(200);
    expect(res.body.data.call).toMatchObject({ id, lease: 1 });
    // Another run's turn gets nothing, token or not: one claim, one run.
    const other = await apiJson<any>("/api/simone/claimed", { method: "POST", body: { ...body, turn: "some-other-run" }, headers: { authorization: `Bearer ${token}` } });
    expect(other.body.data.call).toBeNull();
  });
});

describe("Noelle's failover from her Mac to GitHub", () => {
  // Filed long before NOW, so her Mac's window on it is over unless a test says otherwise.
  const mailed = async () => {
    const id = await insertTask({
      status: "queued", employee_id: "emp_growth", lane: "ops", title: "Porch reels", intake_kind: "one_off",
      input: JSON.stringify({ source: "boss_inbound_mail", from: "owner@example.test", subject: "#noelle porch reels", tag: "#noelle", body: "Queue three porch reels." }),
    });
    await filedAt(id, 1);
    return id;
  };
  const control = (state: string) => setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state }));
  beforeEach(async () => {
    await env.DB.exec(`DELETE FROM task_events WHERE task_id IN (SELECT id FROM tasks WHERE employee_id = 'emp_growth'); DELETE FROM tasks WHERE employee_id = 'emp_growth'; DELETE FROM sync_device WHERE device_id = 'fixture-mac';`);
    await control("run");
  });

  it("starts nothing while her Mac is still in time for the call, and takes it once the two minutes are gone", async () => {
    const id = await mailed();
    await filedAt(id, NOW - MINUTE);
    await macChecked("noelle", NOW);
    const fetchImpl = github(204);
    expect(await routeNoelleWhenMacIsDown(gh, NOW, fetchImpl)).toBe("mac_online");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await task(id)).toEqual({ status: "queued", attempts: 0 });
    await macChecked("noelle", NOW + 2 * MINUTE);
    expect(await routeNoelleWhenMacIsDown(gh, NOW + 2 * MINUTE, fetchImpl)).toBe("dispatched");
  });

  it("claims and starts nothing while she is paused or stopped", async () => {
    const id = await mailed();
    const fetchImpl = github(204);
    for (const state of ["paused", "stopped"]) {
      await control(state);
      expect(await routeNoelleWhenMacIsDown(gh, NOW, fetchImpl)).toBe("refused");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await task(id)).toEqual({ status: "queued", attempts: 0 });
  });

  it("starts one GitHub run on the call's lease, logs the failover, and holds her Mac off meanwhile", async () => {
    const id = await mailed();
    const fetchImpl = github(204);
    expect(await routeNoelleWhenMacIsDown(gh, NOW, fetchImpl)).toBe("dispatched");
    expect(String(fetchImpl.mock.calls[0]![0])).toBe(AGENT_TURN_URL);
    expect(inputs(fetchImpl).inputs).toMatchObject({ agent: "noelle", id, lease: "1" });
    expect(await failovers(id)).toEqual(["MAC_AWAY_DISPATCHED_TO_GITHUB"]);

    const second = await mailed();
    expect(await routeNoelleWhenMacIsDown(gh, NOW + MINUTE, fetchImpl)).toBe("github_busy");
    expect(await claimCall(env, "mac", NOW + MINUTE)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await task(second)).toEqual({ status: "queued", attempts: 0 });
  });

  it("undoes the claim and names the stop when GitHub refuses the run", async () => {
    const id = await mailed();
    expect(await routeNoelleWhenMacIsDown(gh, NOW, github(500))).toBe("idle");
    expect(await tries(id)).toEqual({ status: "queued", tries: 0 });
    expect(await failovers(id)).toEqual(["NAMED STOP [AGENT_DISPATCH_FAILED]"]);
    // GitHub waits an hour before it is asked again; her Mac may take the call at once.
    const fetchImpl = github(204);
    expect(await routeNoelleWhenMacIsDown(gh, NOW + 5 * MINUTE, fetchImpl)).toBe("idle");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await claimCall(env, "mac", NOW + 5 * MINUTE)).toMatchObject({ task_id: id, try: 2 }); // never the run's number again
  });

  it("hands a dispatched run its call only with the machine token and its own turn, and puts it back once paused", async () => {
    const id = await mailed();
    const fetchImpl = github(204);
    await routeNoelleWhenMacIsDown(gh, Date.now(), fetchImpl);
    const token = `olt_${"d".repeat(64)}`;
    await setSetting(env.DB, TOKEN_KEY, await sha256Hex(token));
    const body = { id, lease: 1, turn: inputs(fetchImpl).inputs.turn };
    const claimed = (over: Record<string, unknown> = {}, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
      apiJson<any>("/api/growth/noelle/call/claimed", { method: "POST", body: { ...body, ...over }, headers });
    expect((await claimed({}, {})).status).toBe(401);
    expect((await claimed({ turn: "some-other-run" })).body.data.call).toBeNull();
    expect((await claimed()).body.data.call).toMatchObject({ task_id: id, try: 1 });

    await control("paused");
    expect((await claimed()).body.data.call).toBeNull();
    expect(await tries(id)).toEqual({ status: "queued", tries: 0 });
  });
});
