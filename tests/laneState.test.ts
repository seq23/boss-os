/**
 * Dead sign-ins and plan limits, shared by her Mac and GitHub (plan step p0-deadskip, 1 Jan 2027). The table's
 * rules (shared/boss/laneState.mjs), the turn's view of it (ops/lib/lane-store.mjs), the runner that skips, and the
 * probe that marks and clears. The door in front of the table is tests/boss/agentLanes.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_STOPS, FRESH_MS, LIMIT_MS, checkRow, checkTurn, rowForRateEvent, rowForReading, rowsForProbes, rowsForStop, skipOf } from "../src/shared/boss/laneState.mjs";
import { laneStore } from "../scripts/ops/lib/lane-store.mjs";
import { RECHECK_MS, recheck } from "../scripts/ops/lane-recheck.mjs";
import { macTurn, planReading, runSimone } from "../scripts/ops/simone.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const T0 = 1_800_000_000_000;

/** The door, in memory: the newest reading of a (place, family) wins. */
function table(now: () => number) {
  const rows = new Map<string, any>();
  const turns: any[] = [];
  const api = async (method: string, path: string, body?: any) => {
    if (method === "GET") return { rows: [...rows.values()] };
    if (path === "/turn") { turns.push(body); return { recorded: true }; }
    for (const sent of body.rows) {
      const { row, refused } = checkRow(sent, now());
      if (refused) throw new Error(refused);
      const was = rows.get(`${row!.place}:${row!.family}`);
      if (!was || row!.read_at >= was.read_at) rows.set(`${row!.place}:${row!.family}`, row);
    }
    return { applied: body.rows.length };
  };
  return { api, rows, turns };
}

let t = T0;
const now = () => t;
beforeEach(() => { t = T0; vi.spyOn(console, "error").mockImplementation(() => {}); });

const STOPS: Record<string, string> = { claude_seat: "SEAT_TOKEN_REFUSED", agy_claude: "AGY_SIGNIN_NEEDED", agy_gemini: "AGY_SIGNIN_NEEDED", codex_seat: "CODEX_NOT_SIGNED_IN", claude_api: "CLAUDE_API_401" };
const LANES = Object.keys(STOPS);
const answered = { log: JSON.stringify({ type: "result", subtype: "success", result: "Done.\nOUTPUT: 1 done" }), successful: true, receipts: ["x"] };
const walk = (ran: string[], out: Record<string, string>, lanes = LANES) => lanes.map((lane) => ({
  lane, run: async () => { ran.push(lane); return out[lane] ? { log: "", successful: false, stop: out[lane] } : answered; },
}));
const claim = async (_m: string, path: string) => path === "/claim" ? { call: { id: "tsk_l", lease: 1, roster: [], message: { body: "TEST", context: "" } } } : path === "/reply" ? { replied: true } : { released: true };

/** One runner turn on a fresh store, as each real turn makes one. */
async function turn(db: ReturnType<typeof table>, place: "mac" | "cloud", out: Record<string, string>, lanes = LANES) {
  const ran: string[] = [];
  const store = laneStore({ api: db.api, place, now });
  const result = await runSimone({ api: claim, lanes: walk(ran, out, lanes), limits: store } as never);
  return { ran, result, skipped: store.skipped() };
}

describe("a forced refusal on each lane", () => {
  it.each(LANES.slice(0, -1))("%s refused: the turn still finishes on a later lane, and the next turn never launches it", async (lane) => {
    const db = table(now);
    // Both Antigravity lanes use one sign-in, so a refusal there is a refusal of both.
    const out = Object.fromEntries(lane.startsWith("agy_") ? [["agy_claude", STOPS[lane]], ["agy_gemini", STOPS[lane]]] : [[lane, STOPS[lane]]]) as Record<string, string>;
    const order = [lane, ...LANES.filter((l) => l !== lane)];
    const first = await turn(db, "mac", out, order);
    expect(first.result).toMatchObject({ state: "done" });
    expect(first.ran[0]).toBe(lane);
    expect(first.ran.length).toBeGreaterThan(1);
    expect(db.rows.get(`mac:${lane.startsWith("agy_") ? "agy" : lane.replace("_seat", "")}`)).toMatchObject({ state: "dead", reason: STOPS[lane] });
    const second = await turn(db, "mac", out, order);
    expect(second.result).toMatchObject({ state: "done" });
    expect(second.ran).not.toContain(lane);
    expect(second.skipped.length).toBeGreaterThan(0);
  });

  it("one refused Antigravity lane takes the other out of the same turn: they share a sign-in", async () => {
    const db = table(now);
    const { ran, skipped } = await turn(db, "mac", { agy_claude: "AGY_SIGNIN_NEEDED" }, ["agy_claude", "agy_gemini", "codex_seat"]);
    expect(ran).toEqual(["agy_claude", "codex_seat"]);
    expect(skipped).toEqual(["agy"]);
  });
});

describe("what never marks a sign-in dead", () => {
  it.each(["CLAUDE_LIMIT", "CODEX_LIMIT", "AGY_LIMIT", "RUN_TIMEOUT", "RUN_FAILED", "NETWORK", "GATES_UNREADABLE", "NO_OUTPUT_LINE", undefined])("%s", (stop) => {
    for (const lane of LANES) {
      for (const row of rowsForStop("mac", lane, stop as string, T0)) expect(row.state).not.toBe("dead");
    }
  });

  it("a forced limit stop at 05:00 writes a plan limit that ends, and no dead sign-in anywhere", async () => {
    t = Date.UTC(2027, 0, 2, 11, 0); // 05:00 Central
    const db = table(now);
    await turn(db, "mac", { claude_seat: "CLAUDE_LIMIT" });
    expect([...db.rows.values()].filter((r) => r.state === "dead")).toEqual([]);
    expect(db.rows.get("plan:claude")).toMatchObject({ state: "limit", until: t + LIMIT_MS });
    // A plan is one allowance wherever the turn runs.
    expect((await turn(db, "cloud", { claude_seat: "CLAUDE_LIMIT" })).ran).not.toContain("claude_seat");
    t += LIMIT_MS + 1;
    expect((await turn(db, "mac", {})).ran).toEqual(["claude_seat"]);
  });
});

describe("a limited run says when it ends", () => {
  it("the run's own reset time replaces the two-hour guess", async () => {
    const db = table(now);
    const resets = T0 + 5 * 3_600_000;
    const log = JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: resets / 1000 } });
    const lanes = [
      { lane: "claude_seat", run: async () => ({ log, successful: false, stop: "CLAUDE_LIMIT" }) },
      { lane: "codex_seat", run: async () => answered },
    ];
    await runSimone({ api: claim, lanes, limits: laneStore({ api: db.api, place: "mac", now }) } as never);
    expect(db.rows.get("plan:claude")).toMatchObject({ state: "limit", until: resets });
  });
});

describe("dead is per place", () => {
  it("a sign-in dead in the cloud container is still used on her Mac", async () => {
    const db = table(now);
    await turn(db, "cloud", { claude_seat: "SEAT_TOKEN_REFUSED" });
    expect((await turn(db, "cloud", { claude_seat: "SEAT_TOKEN_REFUSED" })).ran).not.toContain("claude_seat");
    expect((await turn(db, "mac", {})).ran).toEqual(["claude_seat"]);
  });
});

describe("nothing is skipped on a guess", () => {
  const dead = { place: "mac", family: "claude", state: "dead", reason: "SEAT_TOKEN_REFUSED", until: null, used_pct: null, read_at: T0 };

  it("a reading older than two hours skips nothing", () => {
    expect(skipOf([dead], "mac", "claude_seat", T0 + FRESH_MS - 1)).toBe("SEAT_TOKEN_REFUSED");
    expect(skipOf([dead], "mac", "claude_seat", T0 + FRESH_MS + 1)).toBeNull();
    const limit = { place: "plan", family: "claude", state: "limit", reason: "CLAUDE_LIMIT", until: T0 + 10 * FRESH_MS, read_at: T0 };
    expect(skipOf([limit], "mac", "claude_seat", T0 + FRESH_MS + 1)).toBeNull();
  });

  it.each([
    ["the door refuses", async () => { throw new Error("BOSS_REFUSED"); }],
    ["the network fails", async () => { throw new TypeError("fetch failed"); }],
    ["the answer is not rows", async () => ({ nonsense: true })],
    ["the answer is nothing", async () => null],
  ])("%s: every lane runs, and a lost write costs nothing", async (_name, api) => {
    const ran: string[] = [];
    const store = laneStore({ api: api as never, place: "mac", now });
    const result = await runSimone({ api: claim, lanes: walk(ran, { claude_seat: "SEAT_TOKEN_REFUSED", agy_claude: "AGY_SIGNIN_NEEDED" }), limits: store } as never);
    expect(ran).toEqual(["claude_seat", "agy_claude", "agy_gemini"]);
    expect(result).toMatchObject({ state: "done" });
    expect(await store.turn("simone", "done")).toBe(_name === "the door refuses" || _name === "the network fails" ? false : true);
  });

  it("a door that never answers is given up on", async () => {
    const store = laneStore({ api: () => new Promise(() => {}), place: "mac", now, ms: 20 });
    expect(await store.stopOf("claude_seat")).toBeNull();
    expect(await store.dead()).toBeNull();
  });

  it("the last lane is always tried, and a recorded wait stays a wait", async () => {
    const db = table(now);
    await turn(db, "mac", { claude_seat: "CLAUDE_LIMIT", codex_seat: "CODEX_LIMIT" }, ["claude_seat", "codex_seat"]);
    const again = await turn(db, "mac", { claude_seat: "CLAUDE_LIMIT", codex_seat: "CODEX_LIMIT" }, ["claude_seat", "codex_seat"]);
    expect(again.ran).toEqual(["codex_seat"]);
    expect(again.result).toMatchObject({ state: "retry", code: "CLAUDE_LIMIT" });
  });
});

describe("her plan's own reading", () => {
  const reading = (used: number, saved = T0) => ({ saved_at: saved / 1000, rate_limits: { five_hour: { used_percentage: used, resets_at: (saved + 3_600_000) / 1000 }, seven_day: { used_percentage: 20, resets_at: (saved + 86_400_000) / 1000 } } });

  it("a full window is a limit until it resets; room left is not", () => {
    expect(rowForReading(reading(100))).toMatchObject({ place: "plan", family: "claude", state: "limit", until: T0 + 3_600_000 });
    expect(rowForReading(reading(99))).toMatchObject({ state: "ok", reason: "READING", used_pct: 99 });
    expect(rowForReading(null)).toBeNull();
    expect(rowForReading({ saved_at: "x" })).toBeNull();
  });

  it("a run's rejected rate_limit_event carries the real reset time", () => {
    const line = (status: string, resets: number) => JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status, resetsAt: resets / 1000 } });
    expect(rowForRateEvent(`x\n${line("rejected", T0 + 5 * 3_600_000)}\n`, T0)).toMatchObject({ until: T0 + 5 * 3_600_000 });
    expect(rowForRateEvent(line("allowed", T0 + 3_600_000), T0)).toBeNull();
    expect(rowForRateEvent(line("rejected", T0 - 1000), T0)).toBeNull();
    expect(rowForRateEvent("not json rate_limit_event", T0)).toBeNull();
  });

  it("reads only a file tagged as her own account: another account's full week skips nothing", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "plan-reading-")), "limits.json");
    const carried = async (saved: Record<string, unknown>) => {
      writeFileSync(file, JSON.stringify(saved));
      const db = table(now);
      await laneStore({ api: db.api, place: "mac", now }).reading(planReading(file));
      return [...db.rows.keys()];
    };
    expect(await carried(reading(100))).toEqual([]);
    expect(await carried({ ...reading(100), account: "wp" })).toEqual([]);
    expect(await carried({ ...reading(100), account: "seq" })).toEqual(["plan:claude"]);
  });

  it("is carried to the table by a turn, and stops the next one", async () => {
    const db = table(now);
    await laneStore({ api: db.api, place: "mac", now }).reading(reading(100));
    expect((await turn(db, "cloud", {})).ran).not.toContain("claude_seat");
  });
});

describe("a run that finishes a step and then stops", () => {
  const stopped = (stop: string) => [{ lane: "claude_seat", run: async () => ({ log: "", successful: false, receipts: ["x"], stop }) }];
  const run = async (stop: string) => {
    const db = table(now);
    await runSimone({ api: claim, lanes: stopped(stop), limits: laneStore({ api: db.api, place: "mac", now }) } as never);
    return [...db.rows].map(([key, row]) => [key, row.state]);
  };

  it("is recorded by how it ended: a limit is a limit, a refused sign-in is dead", async () => {
    expect(await run("CLAUDE_LIMIT")).toEqual([["plan:claude", "limit"]]);
    expect(await run("SEAT_TOKEN_REFUSED")).toEqual([["mac:claude", "dead"]]);
    expect(await run("RUN_TIMED_OUT")).toEqual([["mac:claude", "ok"], ["plan:claude", "ok"]]);
  });
});

describe("the line a Mac turn leaves", () => {
  it("names the lane that ran, and no credential", async () => {
    const db = table(now);
    const ran: string[] = [];
    await macTurn({ api: claim, lanes: walk(ran, { claude_seat: "SEAT_TOKEN_REFUSED" }, ["claude_seat", "codex_seat"]), store: laneStore({ api: db.api, place: "mac", now }) });
    expect(ran).toEqual(["claude_seat", "codex_seat"]);
    expect(db.turns).toEqual([expect.objectContaining({ agent: "simone", line: expect.stringMatching(/ lane=codex_seat cred=unknown$/) })]);
    expect(checkTurn(db.turns[0]).refused).toBeUndefined();
  });

  it("says the line was kept only when Boss OS took it", async () => {
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    const run = async (refused: boolean) => {
      said.mockClear();
      const db = table(now);
      const api = async (method: string, path: string, body?: any) => {
        if (refused && path === "/turn") throw new Error("503");
        return db.api(method, path, body);
      };
      await macTurn({ api: claim, lanes: walk([], {}, ["claude_seat"]), store: laneStore({ api, place: "mac", now }) });
      return said.mock.calls.flat().filter((line) => line === "simone: status line kept in Boss OS").length;
    };
    expect(await run(true)).toBe(0);
    expect(await run(false)).toBe(1);
    said.mockRestore();
  });
});

describe("the daily probe writes, the hourly re-check clears", () => {
  it("a refusal marks her Mac's sign-in, a live answer clears it, and an unknown writes nothing", () => {
    expect(rowsForProbes([{ id: "cred_claude_seat", state: "dead", refused: true }], T0)).toEqual([{ place: "mac", family: "claude", state: "dead", reason: "SEAT_TOKEN_REFUSED", read_at: T0 }]);
    // No plan token at all is "dead" to the credential check, and no refusal.
    expect(rowsForProbes([{ id: "cred_claude_seat", state: "dead", refused: false }], T0)).toEqual([]);
    expect(rowsForProbes([{ id: "cred_lane_codex", state: "dead" }], T0)[0]).toMatchObject({ family: "codex", reason: "CODEX_NOT_SIGNED_IN" });
    expect(rowsForProbes([{ id: "cred_lane_agy_simone", state: "live" }], T0)[0]).toMatchObject({ family: "agy", state: "ok" });
    expect(rowsForProbes([{ id: "cred_lane_codex", state: "unknown" }, { id: "cred_openai", state: "dead" }], T0)).toEqual([]);
    for (const row of rowsForProbes([{ id: "cred_lane_codex", state: "dead" }], T0)) expect(AUTH_STOPS).toContain(row.reason);
  });

  const setUp = async () => {
    const db = table(now);
    await turn(db, "mac", { claude_seat: "SEAT_TOKEN_REFUSED" });
    const stamps: Record<string, number> = {};
    let works = false;
    const probe = vi.fn(async () => (works ? { id: "cred_claude_seat", state: "live" } : { id: "cred_claude_seat", state: "dead", refused: true }));
    const run = (vaultAt: number) => recheck({ store: laneStore({ api: db.api, place: "mac", now }), vaultAt, stamps, now: t, checks: { claude: probe } });
    return { db, probe, run, fix: () => { works = true; } };
  };

  it("asks a dead sign-in again after an hour, not before", async () => {
    const { probe, run } = await setUp();
    t += 60_000;
    await run(0);
    const first = probe.mock.calls.length;
    t += 5 * 60_000;
    await run(0);
    expect(probe.mock.calls.length).toBe(first);
    t += RECHECK_MS;
    await run(0);
    expect(probe.mock.calls.length).toBe(first + 1);
  });

  it("asks at once when the vault changed, and the first pass clears it", async () => {
    const { db, probe, run, fix } = await setUp();
    t += 60_000;
    await run(0);
    fix();
    t += 5 * 60_000; // replaced in the vault five minutes later
    const before = probe.mock.calls.length;
    await run(t - 1000);
    expect(probe.mock.calls.length).toBe(before + 1);
    expect(db.rows.get("mac:claude")).toMatchObject({ state: "ok" });
    expect((await turn(db, "mac", {})).ran).toEqual(["claude_seat"]);
  });

  it("says it could not read the state, never that nothing is dead", async () => {
    const store = laneStore({ api: async () => { throw new Error("down"); }, place: "mac", now });
    expect(await recheck({ store, vaultAt: 0, stamps: {}, now: t, checks: {} })).toBeNull();
  });
});

describe("nothing but fixed words is ever stored", () => {
  const row = { place: "mac", family: "claude", state: "dead", reason: "SEAT_TOKEN_REFUSED", read_at: T0 };

  it("takes a good row", () => { expect(checkRow(row, T0).row).toMatchObject({ state: "dead" }); });

  it.each([
    ["an account name", { ...row, account: "someone@example.test" }],
    ["message text", { ...row, message: "Please reply to this" }],
    ["a token", { ...row, token: "sk-test-123" }],
    ["free text as the reason", { ...row, reason: "Invalid bearer token for someone@example.test" }],
    ["free text as the family", { ...row, family: "someone@example.test" }],
    ["a timeout marking dead", { ...row, reason: "RUN_TIMEOUT" }],
    ["a limit marking dead", { ...row, reason: "CLAUDE_LIMIT" }],
    ["a plan marked dead", { ...row, place: "plan" }],
    ["a time from the future", { ...row, read_at: T0 + 3_600_000 }],
    ["not a row", "dead"],
  ])("refuses %s", (_name, bad) => {
    expect(checkRow(bad, T0).row).toBeUndefined();
  });

  it("takes only the redacted status line", () => {
    const good = { place: "cloud", agent: "simone", line: "retry CLAUDE_LIMIT lane=claude_seat cred=oauth output=none", skipped: ["claude"], run_id: "123" };
    expect(checkTurn(good).turn).toMatchObject({ line: good.line, skipped: "claude" });
    expect(checkTurn({ ...good, line: "done reply to someone@example.test" }).turn).toBeUndefined();
    expect(checkTurn({ ...good, skipped: ["someone@example.test"] }).turn).toBeUndefined();
    expect(checkTurn({ ...good, body: "text" }).turn).toBeUndefined();
    expect(checkTurn({ ...good, agent: "someone" }).turn).toBeUndefined();
    expect(checkTurn({ ...good, run_id: "abc" }).turn).toBeUndefined();
  });
});
