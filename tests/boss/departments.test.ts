import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { DEPARTMENTS, departmentForKind, departmentOfSeat } from "../../src/shared/boss/departments.mjs";
import { INTAKE_KINDS } from "../../src/shared/boss/governance";
import { handoffFor, seatInDepartment } from "../../src/shared/boss/intake/handoff.mjs";
import { suggestOwner } from "../../src/worker/boss/tasks/admit";

/** THE DEPARTMENT MAP (her words, 1 Jan 2027): every live seat in one department, each with one owner and one result. */
const liveSeats = async () =>
  (await env.DB.prepare(
    "SELECT id, name, role, lane, department FROM employees WHERE status = 'active' AND lifecycle IN ('active','provisional')",
  ).all<{ id: string; name: string; role: string; lane: string; department: string | null }>()).results;

describe("the department map", () => {
  it("puts every live seat in exactly one department, under the name she reads", async () => {
    const seats = (await liveSeats()).filter((s) => !s.id.startsWith("emp_biz_"));
    expect(seats.length).toBeGreaterThanOrEqual(10);
    for (const s of seats) {
      expect(DEPARTMENTS.filter((d) => d.seats.includes(s.id)).map((d) => d.name), s.name).toEqual([s.department]);
    }
  });

  it("gives each department one owner who sits in it, and one result", () => {
    expect(DEPARTMENTS).toHaveLength(9);
    for (const d of DEPARTMENTS) {
      expect(d.seats, d.name).toContain(d.owner);
      expect(d.result.length, d.name).toBeGreaterThan(10);
    }
    expect(new Set(DEPARTMENTS.map((d) => d.owner)).size).toBe(9);
  });

  it("gives every kind of work to exactly one department", () => {
    for (const k of INTAKE_KINDS) expect(DEPARTMENTS.filter((d) => d.kinds.includes(k)), k).toHaveLength(1);
  });
});

describe("unassigned work reaches the seat that answers for it", () => {
  it.each([
    ["repository", "emp_repo"], ["research", "emp_research"], ["relationship", "emp_relationship"],
    ["coaching", "emp_practice"], ["memory_promotion", "emp_knowledge"], ["model_benchmark", "emp_continuity"],
    ["one_off", "emp_chief"], ["drafting", "emp_chief"],
  ])("%s goes to %s", async (kind, seat) => {
    expect((await suggestOwner(env as never, kind, "ops"))?.id).toBe(seat);
  });

  it("falls back to a live seat in the lane when the owner is not there", async () => {
    await env.DB.prepare("UPDATE employees SET status = 'paused' WHERE id = 'emp_research'").run();
    const got = await suggestOwner(env as never, "research", "ops");
    await env.DB.prepare("UPDATE employees SET status = 'active' WHERE id = 'emp_research'").run();
    expect(got?.id).toBeTruthy();
    expect(got?.id).not.toBe("emp_research");
  });

  it("keeps trading work in the trading lane", async () => {
    expect((await suggestOwner(env as never, "trading", "trading"))?.id).toBe("emp_risk");
    expect((await suggestOwner(env as never, "trading", "ops"))?.id).not.toBe("emp_risk");
  });
});

describe("mail handoffs follow the map, never the label text", () => {
  const text = "please find a seller for 5m of Databricks shares";
  it("moves a trade off Simone's desk to Monique's, and off no other desk", async () => {
    const seats = (await liveSeats()).map((s) => ({ ...s, department: "a label nobody matched" }));
    const moved = handoffFor({ text, subject: "", fromDepartment: departmentOfSeat("emp_chief")!.id, outcome: "DEFAULTED" } as never);
    expect(moved?.department).toBe("relationships");
    expect(seatInDepartment(seats as never, moved!.department)?.id).toBe("emp_relationship");
    expect(handoffFor({ text, subject: "", fromDepartment: departmentOfSeat("emp_repo")!.id, outcome: "DEFAULTED" } as never)).toBeNull();
  });
  it("leaves the mail where it was when nobody holds the desk", () => {
    expect(seatInDepartment([], "relationships")).toBeNull();
  });
  it("names no department for an unknown kind or seat", () => {
    expect(departmentForKind("nonsense")).toBeNull();
    expect(departmentOfSeat("emp_gone")).toBeNull();
  });
});
