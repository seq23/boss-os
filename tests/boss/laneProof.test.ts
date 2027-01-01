/**
 * The weekly proof of the GitHub lane for a sleeping Mac (FEATURE_RULES "Simone and Noelle: a quiet, stuck or costly
 * assistant" 8). Proof is a reply from a GitHub run; a miss is Simone's to find, and nothing here emails anyone.
 */
import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { claimSimone, fileSimoneMessage, releaseSimone, replySimone, SIMONE_LEASE_MS } from "../../src/worker/boss/agents/simone";
import { checkGithubLane, PROOF_EVERY_MS, PROOF_KEY } from "../../src/worker/boss/agents/laneProof";
import { routeSimoneWhenMacIsDown } from "../../src/worker/boss/agents/simoneFallback";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { zonedTime } from "../../src/shared/boss/timezone";
import { all, insertTask, row } from "./helpers";

const HOUR = 3_600_000;
const NOON = zonedTime(2027, 2, 1, 12);
const gh = { ...env, TASKS: { send: async () => {} }, GITHUB_SEQ23_PAT: "test-pat", BOSS_CLOCK_GITHUB_APP_ID: undefined } as unknown as typeof env;
const noCredential = { ...gh, GITHUB_SEQ23_PAT: undefined } as unknown as typeof env;

const github = (status = 204) => vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(null, { status }));
const sent = (fetchImpl: ReturnType<typeof github>) => JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)).inputs as { id: string; lease: string; turn: string };

const turns = () => all<{ id: string; status: string; input: string; error: string | null }>(
  "SELECT id, status, input, error FROM tasks WHERE employee_id = 'emp_chief' ORDER BY created_at, id");
const drill = async () => (await turns()).find((t) => JSON.parse(t.input).lane_proof);
const missed = async () => (await turns()).filter((t) => JSON.parse(t.input).lane_missed);
const emails = async () => (await row<{ n: number }>("SELECT COUNT(*) AS n FROM boss_task_notices"))!.n;

/** A finished Simone turn; `by` says which lane replied. */
const finished = async (at: number, by: "github" | "mac") => {
  const input = JSON.stringify({ source: "tell_simone", ...(by === "github" ? { agent_dispatch: "a-turn" } : {}) });
  const id = await insertTask({ employee_id: "emp_chief", status: "done", input });
  await env.DB.prepare("UPDATE tasks SET finished_at = ? WHERE id = ?").bind(at, id).run();
};

describe("the weekly GitHub lane check", () => {
  it("is proven by a reply from a GitHub run in the last week, and starts nothing", async () => {
    await finished(NOON - 6 * 24 * HOUR, "github");
    const fetchImpl = github();
    expect(await checkGithubLane(gh, NOON, fetchImpl)).toBe("proven");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await drill()).toBeUndefined();
  });

  it("counts neither a Mac reply nor a GitHub reply older than a week", async () => {
    await finished(NOON - HOUR, "mac");
    await finished(NOON - PROOF_EVERY_MS - HOUR, "github");
    expect(await checkGithubLane(gh, NOON, github())).toBe("started");
  });

  it("hands the check turn to GitHub alone, and is proven by that run's reply", async () => {
    const fetchImpl = github();
    expect(await checkGithubLane(gh, NOON, fetchImpl)).toBe("started");
    const turn = (await drill())!;
    const { id, lease } = sent(fetchImpl);
    expect(id).toBe(turn.id);
    expect(await checkGithubLane(gh, NOON + HOUR, github())).toBe("waiting");

    await replySimone(gh, { id, lease: Number(lease), text: "Checked.", work: ["Read the duties."] }, NOON + HOUR);
    expect((await drill())!.status).toBe("done");
    expect(await checkGithubLane(gh, NOON + 2 * HOUR, github())).toBe("proven");
    expect(await emails()).toBe(0);
  });

  it("lets no Mac, cloud or later GitHub claim take the check turn", async () => {
    await checkGithubLane(gh, NOON, github());
    const id = (await drill())!.id;
    await releaseSimone(gh, id, 1, "GITHUB_RUN_FAILED", {}, NOON + HOUR);

    expect(await claimSimone(gh, NOON + 3 * HOUR)).toBeNull();
    expect(await claimSimone(gh, NOON + 3 * HOUR, true)).toBeNull();
    expect(await claimSimone(gh, NOON + 3 * HOUR, false, "another-run")).toBeNull();
  });

  it("names a check with no reply in one lease to Simone, once, and emails nobody", async () => {
    await checkGithubLane(gh, NOON, github());
    expect(await checkGithubLane(gh, NOON + SIMONE_LEASE_MS - 1, github())).toBe("waiting");
    expect(await checkGithubLane(gh, NOON + SIMONE_LEASE_MS, github())).toBe("named");

    expect((await drill())!).toMatchObject({ status: "cancelled", error: "NAMED STOP [LANE_PROOF_MISSED]" });
    const said = await missed();
    expect(said).toHaveLength(1);
    expect(JSON.parse(said[0]!.input)).toMatchObject({ source: "simone_daily", agent_mac_only: 1 });
    expect(await checkGithubLane(gh, NOON + SIMONE_LEASE_MS + HOUR, github())).toBe("already_named");
    expect(await missed()).toHaveLength(1);
    expect(await emails()).toBe(0);
  });

  it("names a failed check run without waiting out the lease when the turn has ended", async () => {
    await checkGithubLane(gh, NOON, github());
    await env.DB.prepare("UPDATE tasks SET status = 'failed', error = 'GITHUB_RUN_FAILED' WHERE id = ?").bind((await drill())!.id).run();
    expect(await checkGithubLane(gh, NOON + HOUR, github())).toBe("named");
  });

  it.each([
    ["GitHub refuses to start the run", gh, 500],
    ["there is no credential", noCredential, 204],
  ])("names it when %s", async (_why, worker, status) => {
    expect(await checkGithubLane(worker, NOON, github(status))).toBe("named");
    expect(await missed()).toHaveLength(1);
    expect((await drill())!.status).toBe("cancelled");
  });

  it("checks again a week after a miss", async () => {
    await checkGithubLane(noCredential, NOON, github());
    expect(await checkGithubLane(gh, NOON + PROOF_EVERY_MS - 1, github())).toBe("already_named");
    expect(await checkGithubLane(gh, NOON + PROOF_EVERY_MS, github())).toBe("started");
  });

  it("keeps the miss for the Mac across days: no text-only answer closes it", async () => {
    await checkGithubLane(noCredential, NOON, github());
    const model = vi.fn(async (_prompt: string): Promise<string> => "{}");
    expect(await routeSimoneWhenMacIsDown(noCredential, NOON + HOUR, [{ id: "claude_api:first", call: model }], github())).toBe("idle");
    expect(model).not.toHaveBeenCalled();
    expect((await claimSimone(gh, NOON + 26 * HOUR))?.id).toBe((await missed())[0]!.id);
  });

  it("drops a waiting check turn once real GitHub work proved the lane", async () => {
    await checkGithubLane(gh, NOON, github());
    await releaseSimone(gh, (await drill())!.id, 1, "GITHUB_RUN_FAILED", {}, NOON + HOUR);
    await finished(NOON + HOUR, "github");
    expect(await checkGithubLane(gh, NOON + 2 * HOUR, github())).toBe("proven");
    expect((await drill())!.status).toBe("cancelled");
    expect(await checkGithubLane(gh, NOON + 8 * 24 * HOUR, github())).toBe("started");
    expect(await missed()).toHaveLength(0);
  });

  it("waits its turn while a GitHub run already holds Simone", async () => {
    await fileSimoneMessage(gh, { source: "tell_simone", subject: "An ask", body: "Invented." }, undefined, NOON);
    await claimSimone(gh, NOON, false, "a-running-turn");
    expect(await checkGithubLane(gh, NOON + HOUR, github())).toBe("busy");
    expect(await drill()).toBeUndefined();
  });

  it("says not checked, never proven, when its record cannot be read", async () => {
    await finished(NOON - HOUR, "github");
    await setSetting(env.DB, PROOF_KEY, "not json");
    expect(await checkGithubLane(gh, NOON, github())).toBe("not_checked");
    expect(await turns()).toHaveLength(1);
  });

  it("does nothing while the owner's stop holds", async () => {
    await setSetting(env.DB, "owner_operating_stop", "stopped");
    const fetchImpl = github();
    expect(await checkGithubLane(gh, NOON, fetchImpl)).toBe("off");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
