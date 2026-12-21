import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderSection, statusLine } from "../src/client/boss/pages/Weekly";
import { renderSection as dailySection } from "../src/client/boss/pages/Today";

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

/** 21 Dec 2026 (the read of issue 004): the page drew only headline and summary, so a calendar item lost its date and an opportunity lost its two sides, risk and next step. Invented data. */
describe("the weekly page shows the fields that are an item's point, once", () => {
  const html = (sec: unknown) => renderToStaticMarkup(createElement("div", null, renderSection(sec, 0)));
  const count = (h: string, t: string) => h.split(t).length - 1;
  const calendar = { key: "calendar", heading: "Calendar", items: [{ headline: "Examplecorp joins the Sampleco index.", date: "2026-12-21", as_of: "2026-12-18", summary: "Examplecorp joins the Sampleco index. [24]" }] };
  const opportunity = { key: "best_opportunities", heading: "Best opportunities", items: [{ headline: "Examplecorp: two routes", summary: "A reported vehicle and a tender. [1]", seller_angle: "SELLER-TEXT", buyer_angle: "BUYER-TEXT", execution_risk: "RISK-TEXT", action: "verify" }] };
  it("shows a calendar item's date, and its headline once with its citation", () => {
    const h = html(calendar);
    expect(h).toContain("Date");
    expect(h).toContain("2026-12-21");
    expect(count(h, "joins the Sampleco index")).toBe(1);
    expect(h).toContain("#brief-src-24");
  });
  it("shows an opportunity's seller side, buyer side, risk and next step as labelled lines", () => {
    const h = html(opportunity);
    for (const t of ["Seller&#x27;s side", "SELLER-TEXT", "Buyer&#x27;s side", "BUYER-TEXT", "Risk", "RISK-TEXT", "Next step", "verify"]) expect(h, t).toContain(t);
  });
  it("shows a watchlist item's what-would-make-it-matter, a summary's watch-next and a tender's opens and closes", () => {
    const h = html({ key: "x", heading: "X", items: [{ headline: "H1", summary: "S1", what_would_make_it_matter: "MATTER-TEXT", watch_next: "WATCH-TEXT", open_date: "2027-01-05", close_date: "2027-01-19" }] });
    for (const t of ["MATTER-TEXT", "WATCH-TEXT", "Opens", "2027-01-05", "Closes", "2027-01-19"]) expect(h, t).toContain(t);
  });
  it("shows a transaction row once, as its summary: the fields it restates are not drawn as a second copy", () => {
    const h = html({ key: "transaction_grid", heading: "Grid", items: [{ headline: "Examplecorp funding round", company: "Examplecorp", kind: "funding round", amount: "$4 billion", price: "$9 billion", summary: "Examplecorp. Kind: funding round. Amount: $4 billion. [6]" }] });
    expect(count(h, "$4 billion")).toBe(1);
    expect(h).toContain("#brief-src-6");
  });
  it("leaves the daily Today page's drawing as it was: no field lines, the summary still shown", () => {
    const h = renderToStaticMarkup(createElement("div", null, dailySection(opportunity, 0)));
    expect(h).not.toContain("SELLER-TEXT");
    const d = renderToStaticMarkup(createElement("div", null, dailySection(calendar, 0)));
    expect(count(d, "joins the Sampleco index")).toBe(2);
  });
});
