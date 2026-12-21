import { describe, expect, it } from "vitest";
import { statusLine } from "../src/client/boss/pages/Weekly";

/** The line under the weekly page's title says what kind of issue it is, in words (21 Dec 2026). Invented data only. */
const issue = (o: Record<string, unknown>) => ({
  for_day: "2026-12-21", issue_no: 4, window_start: "2026-12-14", window_end: "2026-12-20", generated_at: 1, status: "complete",
  headline: null, summary: null, sections: [], gaps: [], sources: [], shortfalls: [], written_by: null,
  grade: { graded: true, failed: [], tries: 0 }, ...o,
}) as any;

describe("statusLine", () => {
  it("says an ungraded issue is not graded, never that it passed", () => {
    expect(statusLine(issue({ grade: null }))).toMatch(/^Not graded by a second reader/);
    expect(statusLine(issue({ grade: { graded: false, failed: [], tries: 0, note: "the grader did not answer" } }))).toMatch(/^Not graded: the grader did not answer/);
    expect(statusLine(issue({ grade: null }))).not.toMatch(/passed/);
  });
  it("names a failed and a partial issue as such, whatever the grade says", () => {
    expect(statusLine(issue({ status: "failed" }))).toMatch(/did not get written/);
    expect(statusLine(issue({ status: "partial" }))).toMatch(/^Partial issue/);
  });
  it("counts the checks still failing after the repairs, with the right plural", () => {
    const g = (tries: number) => issue({ grade: { graded: true, failed: [{ q: 3, fault: "x" }], tries } });
    expect(statusLine(g(1))).toBe("Graded by a second reader: 1 of the checks still failed after 1 repair.");
    expect(statusLine(g(3))).toContain("after 3 repairs");
  });
  it("says every check passed only when graded with none failing, and names the seat", () => {
    expect(statusLine(issue({ written_by: "a seat" }))).toBe("Graded by a second reader: every check passed. Written by a seat.");
  });
});
