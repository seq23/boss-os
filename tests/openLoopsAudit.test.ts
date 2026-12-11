import { describe, expect, it } from "vitest";
import { prRefs, prPositive, checkLabels, countLabels, renderReport } from "../scripts/ops/open-loops-audit.mjs";

/** The Open Loops audit's own checks (her ask 11 Dec 2026). It is read-only; these hold what it may claim. */
describe("open-loops-audit", () => {
  it("finds the PRs a row names, in any of its fields, once each", () => {
    expect(prRefs({ proof_pr: "seq23/boss-os#12", title: "see seq23/boss-os#12", next_step: "https://github.com/seq23/p-n-p/pull/7" }).sort())
      .toEqual(["seq23/boss-os#12", "seq23/p-n-p#7"]);
    expect(prRefs({ title: "PR #12" })).toEqual([]);
  });

  it("a merge proves a plain row; a row waiting on proof needs its live check PASS; unmerged proves nothing", () => {
    expect(prPositive({ section: "not_finished" }, { merged: true, verdict: "none" })).toBe(true);
    expect(prPositive({ section: "proving" }, { merged: true, verdict: "none" })).toBe(false);
    expect(prPositive({ section: "proving" }, { merged: true, verdict: "FAIL" })).toBe(false);
    expect(prPositive({ section: "proving" }, { merged: true, verdict: "PASS" })).toBe(true);
    expect(prPositive({ section: "not_finished" }, { merged: false, verdict: null })).toBe(false);
  });

  const ev = {
    a: [{ key: "E1", what: "PR seq23/x#1", found: "merged 2026-12-01", positive: true }],
    b: [{ key: "E1", what: "PR seq23/x#2", found: "open", positive: false }],
  };
  const open = new Set(["a", "b", "c", "d", "e"]);

  it("DONE stands only on a positive live proof of that row; otherwise it is KEEP and says why", () => {
    const got = checkLabels({ rows: [
      { id: "a", label: "DONE", proof: "E1", duplicate_of: null, reason: "merged" },
      { id: "b", label: "DONE", proof: "E1", duplicate_of: null, reason: "looks done" },
      { id: "c", label: "DONE", proof: null, duplicate_of: null, reason: "probably" },
    ] }, ["a", "b", "c"], ev, open);
    expect(got.get("a")).toMatchObject({ label: "DONE", proof: "PR seq23/x#1: merged 2026-12-01" });
    expect(got.get("b")).toMatchObject({ label: "KEEP" });
    expect(got.get("b")!.reason).toMatch(/no live proof/);
    expect(got.get("c")!.label).toBe("KEEP");
  });

  it("a duplicate names another open row; a row outside the batch or a second label is ignored", () => {
    const got = checkLabels({ rows: [
      { id: "a", label: "DUPLICATE", duplicate_of: "d", proof: null, reason: "same" },
      { id: "b", label: "DUPLICATE", duplicate_of: "b", proof: null, reason: "self" },
      { id: "c", label: "RULING", duplicate_of: null, proof: null, reason: "habit" },
      { id: "c", label: "KEEP", duplicate_of: null, proof: null, reason: "second" },
      { id: "zz", label: "KEEP", duplicate_of: null, proof: null, reason: "not asked" },
      { id: "e", label: "MAYBE", duplicate_of: null, proof: null, reason: "?" },
    ] }, ["a", "b", "c", "e"], ev, open);
    expect(got.get("a")!.label).toBe("DUPLICATE-OF d");
    expect(got.get("b")!.label).toBe("KEEP");
    expect(got.get("c")!.label).toBe("RULING");
    expect(got.has("zz")).toBe(false);
    expect(got.has("e")).toBe(false);
  });

  it("counts every label, unread included, and the report has one row per loop", () => {
    const rows = [
      { id: "a", label: "DONE", title: "A | b", business: "spry", owner: "claude", proof: "p", reason: "r" },
      { id: "b", label: "DUPLICATE-OF a", title: "B", business: "spry", owner: "claude", reason: "" },
      { id: "c", label: "UNREAD", title: "C", business: "spry", owner: "claude", reason: "" },
    ];
    const counts = countLabels(rows);
    expect(counts).toMatchObject({ DONE: 1, DUPLICATE: 1, UNREAD: 1, KEEP: 0 });
    const md = renderReport("2026-12-11", rows, counts);
    expect(md.split("\n").filter((l: string) => /^\| [abc] \|/.test(l))).toHaveLength(3);
    expect(md).toContain("A / b");
  });
});
