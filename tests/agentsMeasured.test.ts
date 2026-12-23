/**
 * AGENTS MEASURED (her words 11 Dec 2026: "Agents measured: each agent gets a job description, a scored test set and
 * a trace of every run; a green OK with no output shows amber."). The pure rules, and the living-map guards: the seats,
 * what they owe and their test sets come from the migrations and the files the code reads, never a hand-kept list.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  DAY_MS, cleanTrace, itemVerdict, owedIn, parseOwes, scoreCell, seatList, seatVerdict, tallyRuns, traceFromLog,
} from "../src/shared/boss/agents/measured.mjs";
import { testSets, toScore } from "../scripts/ops/agent-tests/score.mjs";
import { runTrace, runWork } from "../scripts/ops/duty-ran.mjs";
import MAP from "../src/shared/boss/business-map.json";

const NOW = Date.UTC(2026, 11, 11, 18, 0);
const day = { duty: "duty_a", what: "the report", per: "day" as const, count: 1 };
const week = { duty: "duty_w", what: "the weekly", per: "week" as const, count: 1 };
const duty = { id: "duty_a", suspended: 0, created_at: NOW - 60 * DAY_MS, weekdays: null };
const okRun = (n: number | null, at = NOW - DAY_MS) => ({ outcome: "ok", output_count: n, finished_at: at });

describe("a green OK with no output shows amber", () => {
  it("every run OK and made something: green", () => {
    const v = seatVerdict({ owes: [day], items: [{ item: day, duty, runs: Array.from({ length: 7 }, () => okRun(2)) }], now: NOW });
    expect(v.color).toBe("green");
    expect(v.made).toBe(7);
  });
  it("one run OK with 0 outputs turns the seat amber, never green", () => {
    const runs = [...Array.from({ length: 6 }, () => okRun(2)), okRun(0)];
    const v = seatVerdict({ owes: [day], items: [{ item: day, duty, runs }], now: NOW });
    expect(v.color).toBe("amber");
    expect(v.why).toMatch(/made nothing/);
  });
  it("a run OK that never said what it made is amber too (unknown is not a pass)", () => {
    const v = seatVerdict({ owes: [day], items: [{ item: day, duty, runs: [...Array.from({ length: 6 }, () => okRun(1)), okRun(null)] }], now: NOW });
    expect(v.color).toBe("amber");
  });
  it("a failed run is red; no run at all in the window is red", () => {
    expect(seatVerdict({ owes: [day], items: [{ item: day, duty, runs: [{ outcome: "failed", output_count: null }] }], now: NOW }).color).toBe("red");
    expect(seatVerdict({ owes: [day], items: [{ item: day, duty, runs: [] }], now: NOW }).color).toBe("red");
  });
});

describe("missing data is 'not read', never 0", () => {
  it("no owes, unreadable owes, an unread run list or a duty not on the schedule", () => {
    expect(seatVerdict({ owes: null, items: [], now: NOW })).toMatchObject({ color: "not read", made: null, owed: null });
    expect(parseOwes("not json")).toBeNull();
    expect(parseOwes("[]")).toBeNull();
    expect(parseOwes('[{"duty":"d","what":"w","per":"fortnight","count":1}]')).toBeNull();
    expect(seatVerdict({ owes: [day], items: [{ item: day, duty, runs: null }], now: NOW })).toMatchObject({ color: "not read", made: null });
    expect(seatVerdict({ owes: [day], items: [{ item: day, duty: null, runs: null }], now: NOW }).color).toBe("not read");
  });
  it("a seat with one item unread is never green", () => {
    const v = seatVerdict({ owes: [day, week], items: [
      { item: day, duty, runs: Array.from({ length: 7 }, () => okRun(1)) },
      { item: week, duty: null, runs: null },
    ], now: NOW });
    expect(v.color).toBe("amber");
  });
  it("no score is 'not read'; a stale or missed score is amber", () => {
    expect(scoreCell(null, NOW).color).toBe("not read");
    expect(scoreCell({ ok: 4, total: 4, scored_at: NOW - DAY_MS }, NOW)).toMatchObject({ color: "paused" });
    expect(scoreCell({ ok: 3, total: 4, scored_at: NOW - DAY_MS }, NOW).color).toBe("amber");
    expect(scoreCell({ ok: 4, total: 4, scored_at: NOW - 9 * DAY_MS }, NOW).text).toMatch(/stale/);
    expect(scoreCell({ ok: 4, total: 4, scored_at: NOW - 8 * DAY_MS }, NOW).text).not.toMatch(/stale/);
  });
  it("a full pass of the gate's self-test is never the agent's good mark: no green, and it says no agent ran", () => {
    const cell = scoreCell({ ok: 4, total: 4, scored_at: NOW - DAY_MS }, NOW);
    expect(cell.color).not.toBe("green");
    expect(cell.text).toMatch(/no agent ran/);
  });
  it("the scorer reports itself as a gate self-test, never as seats scored", () => {
    const dir = mkdtempSync(join(tmpdir(), "gate-"));
    writeFileSync(join(dir, "gate.mjs"), `import { readFileSync } from "node:fs";
export const score = (f) => { const s = JSON.parse(readFileSync(f, "utf8")); return { agent: s.agent, ok: s.cases.length, total: s.cases.length, rows: s.cases.map((c) => ({ name: c.name, ok: true, expect: c.expect, got: c.expect })) }; };`);
    const r = spawnSync(process.execPath, [join(__dirname, "..", "scripts/ops/agent-tests/score.mjs"), "--dry"], { encoding: "utf8", env: { ...process.env, POV_GATES: join(dir, "gate.mjs") } });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toMatch(/OUTPUT [1-9]\d* gate self-tests run \(.*no agent ran\)/);
  });
  it("a log with no STEP or MADE line has a trace of nulls, never zeros", async () => {
    expect(traceFromLog("ran\nOUTPUT 3 rows\n")).toEqual({ steps: null, outputs: null });
    expect(await runTrace(null)).toEqual({ steps: null, outputs: null });
    expect(await runTrace("/no/such/log")).toEqual({ steps: null, outputs: null });
  });
});

describe("what was owed, at the edges", () => {
  it("a daily item over 7 days owes 7; one short is inside the margin, two short is amber", () => {
    expect(owedIn(day, duty, NOW)).toBe(7);
    const t6 = tallyRuns(Array.from({ length: 6 }, () => okRun(1)));
    const t5 = tallyRuns(Array.from({ length: 5 }, () => okRun(1)));
    expect(itemVerdict(day, 7, t6).color).toBe("green");
    expect(itemVerdict(day, 7, t5).color).toBe("amber");
    expect(itemVerdict(week, 1, tallyRuns([])).color).toBe("red");
  });
  it("weekdays-only duties owe only their days; a new duty owes from its first day; a paused one owes nothing", () => {
    expect(owedIn(day, { ...duty, weekdays: "[1,3,5]" }, NOW)).toBe(3);
    expect(owedIn(day, { ...duty, created_at: NOW - 2 * DAY_MS }, NOW)).toBe(2);
    expect(owedIn(day, { ...duty, suspended: 1 }, NOW)).toBe(0);
    expect(owedIn(week, { ...duty, created_at: NOW - 3 * DAY_MS }, NOW)).toBe(0);
    expect(itemVerdict(day, 0, tallyRuns([])).color).toBe("paused");
    // A new or paused duty that still ran OK and made nothing is amber, never "nothing due".
    expect(itemVerdict(day, 0, tallyRuns([okRun(0)])).color).toBe("amber");
  });
});

describe("the trace", () => {
  it("STEP and MADE lines become counted steps and output refs", () => {
    const t = traceFromLog("STEP read inbox\nSTEP draft\nSTEP read inbox\nMADE task:t_1\nMADE https://x.test/a\nnoise");
    expect(t.steps).toEqual({ count: 3, names: ["read inbox", "draft"] });
    expect(t.outputs).toEqual({ count: 2, refs: ["task:t_1", "https://x.test/a"] });
  });
  it("a forged trace (count under its own list, non-strings) is dropped, never stored", () => {
    expect(cleanTrace({ count: 1, names: ["a", "b"] }, "names")).toBeNull();
    expect(cleanTrace({ count: 2, names: ["a", 5] }, "names")).toBeNull();
    expect(cleanTrace("{bad", "refs")).toBeNull();
    expect(cleanTrace({ count: 2, refs: ["a", "b"] }, "refs")).toEqual({ count: 2, refs: ["a", "b"] });
  });
  it("duty-ran reads the trace from the run's own log", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trace-"));
    const f = join(dir, "run.log");
    writeFileSync(f, "STEP fetch\nMADE row:1\n");
    expect(await runTrace(f)).toEqual({ steps: { count: 1, names: ["fetch"] }, outputs: { count: 1, refs: ["row:1"] } });
  });
  it("duty-ran reads the work owed from the run's own log, and nothing when there is no log to read", async () => {
    const f = join(mkdtempSync(join(tmpdir(), "work-")), "run.log");
    writeFileSync(f, "OWED 49 repairs\n");
    expect(await runWork(f)).toEqual({ owed_count: 49, wait_until: null, wait_for: null });
    expect(await runWork("/no/such/log")).toEqual({});
  });
});

/* ── The living map: seats, what they owe and their test sets come from what the code itself reads. ── */
const MIG = join(__dirname, "..", "migrations");
const sql = readdirSync(MIG).filter((n) => n.endsWith(".sql")).sort().map((n) => readFileSync(join(MIG, n), "utf8")).join("\n");
const owesBySeat: Record<string, any> = {};
for (const m of sql.matchAll(/UPDATE employees SET owes = '((?:[^']|'')*)' WHERE id = '(\w+)';/g)) owesBySeat[m[2]!] = parseOwes(m[1]!.replace(/''/g, "'"));
const dutyIds = new Set([...sql.matchAll(/'(duty_[a-z0-9_]+)'/g)].map((m) => m[1]));
/** Seats that are on the roster but retired, by a migration. */
const retired = new Set([...sql.matchAll(/UPDATE employees SET lifecycle = 'retired'[^;]*WHERE id (?:= '(\w+)'|IN \(([^)]*)\))/g)].flatMap((m) => m[1] ? [m[1]] : m[2]!.match(/emp_\w+/g) ?? []));
const LIVE_SEATS = ["emp_chief", "emp_research", "emp_repo", "emp_relationship", "emp_practice", "emp_continuity", "emp_risk", "emp_legal", "emp_knowledge"];

describe("the living map", () => {
  it("every live Boss OS seat owes something, and every owed duty is a real duty some migration built", () => {
    expect(Object.keys(owesBySeat).length).toBeGreaterThanOrEqual(LIVE_SEATS.length);
    for (const id of LIVE_SEATS) {
      expect(owesBySeat[id], `${id} owes nothing`).toBeTruthy();
      expect(retired.has(id), `${id} is retired`).toBe(false);
      for (const item of owesBySeat[id]) expect(dutyIds.has(item.duty), `${id} owes ${item.duty}, which no migration built`).toBe(true);
    }
  });
  it("Noelle is OFF on the business map and owes nothing here", () => {
    expect((MAP as any).agents.find((a: any) => a.name === "Noelle").status).toBe("off");
    expect(owesBySeat.emp_growth).toBeUndefined();
  });
  it("every seat that owes has a test set of 3-5 cases, each naming its seat, and no set names a seat that owes nothing", () => {
    const { sets, bad } = testSets();
    expect(bad).toEqual([]);
    const bySeat = new Map<string, any>(sets.map((s: any) => [s.set.seat, s.set]));
    for (const id of Object.keys(owesBySeat)) {
      const s = bySeat.get(id);
      expect(s, `${id} has no test set`).toBeTruthy();
      expect(s!.cases.length).toBeGreaterThanOrEqual(3);
      expect(s!.cases.length).toBeLessThanOrEqual(5);
      expect(s!.cases.some((c: any) => c.expect === "run") && s!.cases.some((c: any) => c.expect === "refuse")).toBe(true);
    }
    for (const id of bySeat.keys()) expect(owesBySeat[id], `${id} has a test set but owes nothing`).toBeTruthy();
  });
  it("toScore sends what the gate decided, case by case", () => {
    const s = toScore("emp_risk", { agent: "toni", ok: 1, total: 2, rows: [{ name: "a", ok: true, expect: "run", got: "run" }, { name: "b", ok: false, expect: "refuse", got: "run" }] });
    expect(s).toMatchObject({ employee_id: "emp_risk", ok: 1, total: 2 });
    expect(s.rows.map((r: any) => r.ok)).toEqual([true, false]);
  });
  it("the page lists the roster from its own query, and map agents not on it as 'not here'", () => {
    const seats = seatList(
      [{ id: "emp_chief", name: "Simone", role: "Chief of Staff", charter: "x", owes: null }, { id: "emp_growth", name: "Noelle", role: "Growth", charter: "" }],
      (MAP as any).agents,
    );
    expect(seats.find((s) => s.name === "Noelle")!.status).toBe("off");
    expect(seats.find((s) => s.name === "Simone")!.here).toBe(true);
    const parker = seats.find((s) => s.name === "Parker")!;
    expect(parker.here).toBe(false);
    expect(seats.filter((s) => s.name === "Simone").length).toBe(1);
  });
});

describe("a failed run that was redone in its own period no longer reads red (12 Dec 2026, Kendra)", () => {
  const month = { what: "monthly quality read", duty: "d", per: "month", count: 1 } as any;
  const D = 86_400_000;
  it("a later OK run that made something, inside the month, supersedes the failure", () => {
    const t = tallyRuns([{ outcome: "failed", output_count: null, finished_at: 4 * D }, { outcome: "ok", output_count: 4, finished_at: 12 * D }], "month");
    expect(t.failed).toBe(0);
    expect(t.redone).toBe(1);
    const v = itemVerdict(month, 1, t);
    expect(v.color).toBe("green");
    expect(v.why).toMatch(/redone/);
  });
  it("a later OK run that made nothing does not supersede it", () => {
    expect(tallyRuns([{ outcome: "failed", output_count: null, finished_at: 4 * D }, { outcome: "ok", output_count: 0, finished_at: 5 * D }], "month").failed).toBe(1);
  });
  it("an earlier success never hides a later failure", () => {
    expect(tallyRuns([{ outcome: "ok", output_count: 3, finished_at: 1 * D }, { outcome: "failed", output_count: null, finished_at: 2 * D }], "month").failed).toBe(1);
  });
  it("a daily failure is not hidden by the next day's run, only by a retry the same day", () => {
    expect(tallyRuns([{ outcome: "failed", output_count: null, finished_at: 1 * D }, { outcome: "ok", output_count: 1, finished_at: 2.5 * D }], "day").failed).toBe(1);
    expect(tallyRuns([{ outcome: "failed", output_count: null, finished_at: 1 * D }, { outcome: "ok", output_count: 1, finished_at: 1.2 * D }], "day").redone).toBe(1);
  });
  it("without a period or times, a failure stays a failure", () => {
    expect(tallyRuns([{ outcome: "failed", output_count: null }, { outcome: "ok", output_count: 1 }]).failed).toBe(1);
  });
});
