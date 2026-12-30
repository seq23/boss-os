import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-ignore a plain script module
import { LANE_ROWS, LANE_SENTINEL, NOT_HERE, SIMONE_AGY_ROW, laneState, probeAgy, probeCodex, probeFree, probeLanes, probeSimoneAgy } from "../scripts/ops/lib/lane-probes.mjs";
import { CHAINS } from "../src/shared/models/chains.mjs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const usage = (claude: number, gemini: number) =>
  `Gemini Models\tWeekly Limit Remaining\t${gemini}%\t2027-01-02T22:32:12Z\nClaude and GPT models\tWeekly Limit Remaining\t${claude}%\t2026-12-31T18:21:55Z\n`;
const usable = () => ({ ok: true });
const ok = async () => ({ state: "live", detail: "ok" });

describe("every backup AI lane is asked once a day", () => {
  it("every lane in the chain file has a row or a stated reason not to", () => {
    for (const lane of Object.keys(CHAINS.lanes)) expect([...Object.keys(LANE_ROWS), ...NOT_HERE]).toContain(lane);
  });

  it("every row it reports is declared by the migration, or Boss OS would drop it", async () => {
    const mig = read("../migrations/0446_boss_every_backup_ai_lane_is_checked_daily.sql");
    const rows = await probeLanes({ env: {}, mac: true, probes: { codex: ok, agy: ok, simoneAgy: ok, free: ok } });
    expect(new Set(rows.map((r: { id: string }) => r.id))).toEqual(new Set([...Object.values(LANE_ROWS), SIMONE_AGY_ROW]));
    for (const r of rows) expect(mig).toContain(`'${r.id}'`);
  });

  it("the daily credential check runs it", () => {
    expect(read("../scripts/ops/credential-check.mjs")).toMatch(/const probes = \[[^\n]*await probeLanes\(\)/);
  });
});

describe("what each failure is called", () => {
  it("a refused sign-in is dead, a spent allowance is not, anything else is unknown", () => {
    expect(laneState("Not logged in").state).toBe("dead");
    expect(laneState("OAuth token revoked").state).toBe("dead");
    expect(laneState("You've hit your usage limit. Try again later.")).toMatchObject({ state: "live", detail: expect.stringMatching(/cannot take over/) });
    expect(laneState("spawn failed").state).toBe("unknown");
    expect(laneState("").state).toBe("unknown");
  });

  it("a CLI's own words never reach the report", () => {
    const run = () => ({ status: 1, stdout: "", stderr: "Not logged in: someone@example.com sk-secret-123" });
    const r = probeCodex({ env: {}, run, usable });
    expect(r.state).toBe("dead");
    expect(r.detail).not.toMatch(/@|sk-secret/);
  });

  it("Codex signed out is dead without spending a turn", () => {
    let calls = 0;
    expect(probeCodex({ env: {}, run: () => { calls++; return { status: 0 }; }, usable: () => ({ ok: false, why: "no" }) }).state).toBe("dead");
    expect(calls).toBe(0);
  });

  it("Antigravity at 0% is signed in, says so, and is not asked", () => {
    const calls: string[] = [];
    const run = (_c: string, a: string[]) => { calls.push(a[0]!); return { status: 0, stdout: usage(0, 0) }; };
    expect(probeAgy({ env: {}, run })).toMatchObject({ state: "live", detail: expect.stringMatching(/Claude models: weekly allowance used up/) });
    expect(calls).toEqual(["usage"]);
  });

  it("Antigravity: one model group failing is not hidden by the other answering", () => {
    const run = (_c: string, a: string[]) => a[0] === "usage" ? { status: 0, stdout: usage(50, 50) }
      : a.includes(CHAINS.models.agy.claude_opus) ? { status: 0, stdout: LANE_SENTINEL } : { status: 1, stdout: "", stderr: "please sign in" };
    expect(probeAgy({ env: {}, run }).state).toBe("dead");
  });

  it("Simone's own sign-in: missing is dead, unreadable is unknown", () => {
    expect(probeSimoneAgy({ run: () => ({ status: 3, stdout: "NAMED STOP [AGY_SIGNIN_NEEDED] x" }) }).state).toBe("dead");
    expect(probeSimoneAgy({ run: () => ({ status: 0, stdout: "OUTPUT 1" }) }).state).toBe("live");
    expect(probeSimoneAgy({ run: () => ({ status: 1, stdout: "" }) }).state).toBe("unknown");
  });

  it("a free lane: answered, spent, no key, refused key", async () => {
    const as = async (r: unknown) => (await probeFree("gemini_free", { env: {}, read: async () => r })).state;
    expect(await as({ status: "ok", text: LANE_SENTINEL })).toBe("live");
    expect(await as({ status: "allowance-exhausted" })).toBe("live");
    expect(await as({ status: "unavailable", why: "no key", skipped: true })).toBe("dead");
    expect(await as({ status: "unavailable", why: "openrouter 401: no" })).toBe("dead");
    expect(await as({ status: "unavailable", why: "gemini 503: busy" })).toBe("unknown");
  });

  it("one lane that throws is unknown and the rest are still asked", async () => {
    const rows = await probeLanes({ env: {}, mac: true, probes: { codex: () => { throw new Error("x"); }, agy: ok, simoneAgy: ok, free: ok } });
    expect(rows.find((r: { id: string }) => r.id === "cred_lane_codex").state).toBe("unknown");
    expect(rows.filter((r: { state: string }) => r.state === "live")).toHaveLength(rows.length - 1);
  });
});
