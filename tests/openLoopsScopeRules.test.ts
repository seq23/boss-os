import { describe, expect, it } from "vitest";
import { parseScope, scopeRefusal, isPrivateLoop, scopeSource } from "../src/shared/boss/openLoops/scope.mjs";
import { pushedLater, repairReasons, todayLoopCounts, openLoopsSummary } from "../src/shared/boss/openLoops/openLoops.mjs";

/** The pure rules of the Open Loops overhaul (her ask 11 Dec 2026); the routes are tests/boss/openLoopsScope.test.ts. */
describe("Open Loops overhaul rules", () => {
  it("a reader's answer is a verdict only when it names a known kind", () => {
    expect(parseScope('{"kind":"rule","reason":"habit"}')).toEqual({ kind: "rule", reason: "habit" });
    expect(parseScope('Sure: {"kind":"loop","reason":"waits on Apple"} done')).toMatchObject({ kind: "loop" });
    expect(parseScope('{"kind":"maybe","reason":"x"}')).toBeNull();
    expect(parseScope("")).toBeNull();
    expect(parseScope("{not json")).toBeNull();
  });

  it("each refusal says where the row goes instead; a loop is never refused", () => {
    expect(scopeRefusal("rule")!.hint).toContain("rules.json");
    expect(scopeRefusal("small_task")!.hint).toMatch(/just do it/i);
    expect(scopeRefusal("loop")).toBeNull();
  });

  it("brokerage, fund and WKYS rows are private; others are not; the source carries meaning fields only", () => {
    expect(["brokerage", "west-peek-ventures", "wkys"].every((business) => isPrivateLoop({ business }))).toBe(true);
    expect(isPrivateLoop({ business: "spry" })).toBe(false);
    expect(isPrivateLoop(null)).toBe(false);
    expect(Object.keys(JSON.parse(scopeSource({ title: "t", id: "olp_1", source_key: "x#Y" })))).not.toContain("id");
  });

  it("a push is a move LATER between two real days", () => {
    expect(pushedLater("2026-12-10", "2026-12-11")).toBe(true);
    expect(pushedLater("2026-12-31", "2027-01-01")).toBe(true);
    expect(pushedLater("2026-12-11", "2026-12-11")).toBe(false);
    expect(pushedLater("2026-12-11", "2026-12-10")).toBe(false);
    expect(pushedLater(null, "2026-12-10")).toBe(false);
    expect(pushedLater("2026-12-10", null)).toBe(false);
  });

  it("repair: moved back twice (not once), or an owner that is no seat; closed rows never", () => {
    const names = { emp_growth: "Noelle" };
    expect(repairReasons({ status: "open", owner: "claude", date_pushes: 1 }, names)).toEqual([]);
    expect(repairReasons({ status: "open", owner: "claude", date_pushes: 2 }, names)[0]).toMatch(/2 times/);
    expect(repairReasons({ status: "open", owner: "emp_growth", date_pushes: 0 }, names)).toEqual([]);
    expect(repairReasons({ status: "open", owner: "emp_gone", date_pushes: 0 }, names)[0]).toMatch(/not a seat/);
    expect(repairReasons({ status: "open", owner: "", date_pushes: 0 }, names)[0]).toMatch(/no owner/);
    expect(repairReasons({ status: "closed", owner: "", date_pushes: 5 }, names)).toEqual([]);
  });

  it("Today's line says Nothing is hanging only when the day and the page are both empty", () => {
    const rows: any[] = [
      { status: "open", section: "not_finished", owner: "sequoia" },
      { status: "open", section: "decide", owner: "claude" },
      { status: "open", section: "parked", owner: "sequoia" },
      { status: "closed", section: "not_finished", owner: "sequoia" },
    ];
    expect(todayLoopCounts(rows)).toEqual({ open: 2, yours: 1 });
    expect(todayLoopCounts([])).toEqual({ open: 0, yours: 0 });
    expect(openLoopsSummary({ total: 0, page: { open: 0, yours: 0 } })).toBe("Nothing is hanging.");
    expect(openLoopsSummary({ total: 0, page: { open: 244, yours: 30 } })).not.toMatch(/Nothing/);
    expect(openLoopsSummary({ total: 0, page: { open: 244, yours: 30 } })).toContain("244");
    expect(openLoopsSummary({ total: 1, carried_forward: 0 })).toContain("1 open today");
  });
});
