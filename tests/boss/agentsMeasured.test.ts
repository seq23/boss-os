import { describe, expect, it } from "vitest";
import { apiJson, all, row } from "./helpers";

/**
 * AGENTS MEASURED, AGAINST REAL D1 AND THE REAL ROUTES (her words 11 Dec 2026: "a green OK with no output shows
 * amber"). A Mac run reported through /duties/ran with OUTPUT 0 must paint its seat amber on /employees/measured;
 * its STEP and MADE trace is stored and read back; a forged score is refused.
 */
const toni = async () => {
  const r = await apiJson("/api/employees/measured");
  expect(r.status).toBe(200);
  return (r.body.data.seats as any[]).find((s) => s.id === "emp_risk");
};

describe("the Agents page reads the real runs", () => {
  it("lists every seat on the roster, Noelle not measured (off on the business map), map agents elsewhere not read", async () => {
    const r = await apiJson("/api/employees/measured");
    const seats = r.body.data.seats as any[];
    const roster = await all<{ id: string }>(`SELECT id FROM employees WHERE lifecycle NOT IN ('retired','merged')`);
    for (const e of roster) expect(seats.some((s) => s.id === e.id), e.id).toBe(true);
    expect(seats.find((s) => s.id === "emp_growth")?.verdict.color).toBe("paused");
    expect(seats.find((s) => s.name === "Parker")?.verdict.color).toBe("not read");
  });

  it("a run that said OK and made 0 turns Toni amber; its trace comes back with steps and outputs", async () => {
    const ran = await apiJson("/api/duties/ran", { method: "POST", body: {
      local_job: "risk-watch.mjs", outcome: "ok", exit_code: 0, output_count: 0, output_metric: "moves",
      steps: { count: 2, names: ["read accounts", "read mail"] }, outputs: { count: 0, refs: [] },
    } });
    expect(ran.status).toBe(201);
    const t = await toni();
    expect(t.verdict.color).toBe("amber");
    const item = t.verdict.items.find((i: any) => i.duty === "duty_risk_watch");
    expect(item.ok_zero).toBeGreaterThanOrEqual(1);
    expect(item.color).toBe("amber");
    expect(t.trace.verdict).toBe("OK, made nothing");
    expect(t.trace.steps).toEqual({ count: 2, names: ["read accounts", "read mail"] });
  });

  it("a forged trace is dropped, not stored", async () => {
    await apiJson("/api/duties/ran", { method: "POST", body: {
      local_job: "credential-check.mjs", outcome: "ok", exit_code: 0, output_count: 3, output_metric: "logins",
      steps: { count: 1, names: ["a", "b", "c"] },
    } });
    const r = await row<{ steps: string | null }>(`SELECT steps FROM duty_runs WHERE local_job = 'credential-check.mjs' ORDER BY finished_at DESC LIMIT 1`);
    expect(r?.steps).toBeNull();
  });

  it("no score is 'not read'; a recorded score shows; a forged one is refused", async () => {
    expect((await toni()).test.color).toBe("not read");
    const rows = [{ name: "a", ok: true, want: "run", got: "run" }, { name: "b", ok: true, want: "refuse", got: "refuse" }];
    const bad = [
      { employee_id: "emp_risk", agent: "toni", ok: 3, total: 2, rows },
      { employee_id: "emp_nobody", agent: "x", ok: 2, total: 2, rows },
      { employee_id: "emp_risk", agent: "toni", ok: 2, total: 2, rows: [{ ...rows[0], ok: false }, rows[1]] },
      { employee_id: "emp_risk", agent: "toni", ok: 2, total: 3, rows },
    ];
    for (const s of bad) expect((await apiJson("/api/employees/scores", { method: "POST", body: { scores: [s] } })).status).toBe(400);
    expect((await toni()).test.color).toBe("not read");
    const good = await apiJson("/api/employees/scores", { method: "POST", body: { scores: [{ employee_id: "emp_risk", agent: "toni", ok: 2, total: 2, rows }] } });
    expect(good.status).toBe(201);
    // The gate's self-test, all passed: shown, but never green, because no agent ran in it.
    expect((await toni()).test).toMatchObject({ color: "paused", text: expect.stringMatching(/^2\/2 .*no agent ran/) });
  });
});
