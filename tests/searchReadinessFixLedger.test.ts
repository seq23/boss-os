/**
 * THE CAME-BACK LEDGER (owner, 23 Dec 2026): failed, passed, failed again = a repeat. The fix brief says so,
 * so the fixer looks for the cause instead of repairing the same page a third time.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { loadChecklist, loadSites, fixBriefs } from "../src/shared/boss/searchReadiness/audit.mjs";
import { emptyLedger, markCameBack, readableLedger, cameBackNote } from "../src/shared/boss/searchReadiness/fix-ledger.mjs";

const checklist = loadChecklist();
const site = loadSites().grid_repos.find((s: any) => s.domain === "theindustryguides.com");
const D = site.domain;
const run = (status: string, id = "h5", domain = D) => [{ site: { domain }, results: [{ id, status, detail: "d" }] }];
const KEY = `${D}|h5`;

/** Day by day: each entry is the status of h5 that day. Returns the ledger and the repeats after the last day. */
function days(...statuses: string[]) {
  let ledger: any = emptyLedger();
  let out: any = { ledger, cameBack: {} };
  statuses.forEach((st, i) => {
    out = markCameBack(ledger, run(st), `2026-12-${String(10 + i).padStart(2, "0")}`);
    ledger = out.ledger;
  });
  return out;
}

describe("came-back ledger: failed, passed, failed again", () => {
  it("fail, pass, fail is a repeat, with both dates and a count", () => {
    const { cameBack } = days("fail", "pass", "fail");
    expect(cameBack[KEY]).toEqual({ times: 1, passed_on: "2026-12-11", failed_again_on: "2026-12-12" });
  });
  it("a first failure, a standing failure and a failure that never passed are not repeats", () => {
    expect(days("fail").cameBack).toEqual({});
    expect(days("fail", "fail", "fail").cameBack).toEqual({});
  });
  it("a pass with no history records nothing", () => {
    const { ledger, cameBack } = days("pass", "pass");
    expect(ledger.items).toEqual({});
    expect(cameBack).toEqual({});
  });
  it("fail, pass, fail, pass, fail counts the second return", () => {
    expect(days("fail", "pass", "fail", "pass", "fail").cameBack[KEY].times).toBe(2);
  });
  it("a result that was not read never counts as a pass, so it never makes a repeat", () => {
    for (const unread of ["not_read", "skipped", "known_limit", "no_repo", "error", ""]) {
      expect(days("fail", unread, "fail").cameBack, unread).toEqual({});
    }
  });
  it("the repeat survives the same day being run again and a restart from disk", () => {
    const first = days("fail", "pass", "fail");
    const again = markCameBack(JSON.parse(JSON.stringify(first.ledger)), run("fail"), "2026-12-12");
    expect(again.cameBack[KEY]?.times).toBe(1);
    expect(again.ledger).toEqual(first.ledger);
  });
  it("the repeat clears when the item passes again, and a later fall is counted from the history", () => {
    const passed = days("fail", "pass", "fail", "pass");
    expect(passed.cameBack).toEqual({});
    expect(markCameBack(passed.ledger, run("fail"), "2026-12-20").cameBack[KEY]?.times).toBe(2);
  });
  it("the same item on another site is its own history", () => {
    let l: any = markCameBack(emptyLedger(), run("fail"), "2026-12-10").ledger;
    l = markCameBack(l, run("pass"), "2026-12-11").ledger;
    expect(markCameBack(l, run("fail", "h5", "other.example"), "2026-12-12").cameBack).toEqual({});
  });
  it("a ledger that is missing, torn, or from another version is empty, never a invented history", () => {
    for (const bad of [null, undefined, "x", 3, [], {}, { version: 99, items: {} }, { version: 1 }, { version: 1, items: "x" }]) {
      expect(readableLedger(bad), String(bad)).toEqual(emptyLedger());
    }
    expect(markCameBack({ version: 99, items: { [KEY]: { state: "passed", times: 0 } } }, run("fail"), "2026-12-12").cameBack).toEqual({});
  });
  it("garbage results move nothing and never throw", () => {
    expect(() => markCameBack(emptyLedger(), [null, {}, { site: {} }, { site: { domain: D }, results: [null, { status: "fail" }] }] as any, "2026-12-12")).not.toThrow();
    expect(markCameBack(emptyLedger(), undefined as any, "2026-12-12").cameBack).toEqual({});
  });
  it("does not change the ledger it was given", () => {
    const l: any = days("fail", "pass").ledger;
    const before = JSON.stringify(l);
    markCameBack(l, run("fail"), "2026-12-12");
    expect(JSON.stringify(l)).toBe(before);
  });
});

describe("came-back ledger: what the fixer is told", () => {
  const results = [{ id: "h5", status: "fail", detail: "slow" }, { id: "g3", status: "fail", detail: "x" }];
  it("only the item that came back carries the note", () => {
    const { cameBack } = days("fail", "pass", "fail");
    const briefs = fixBriefs(checklist, [{ site, host: D, results }], { cameBack });
    const h5 = briefs.find((b: any) => b.item_id === "h5");
    const g3 = briefs.find((b: any) => b.item_id === "g3");
    expect(h5.came_back).toEqual({ times: 1, passed_on: "2026-12-11", failed_again_on: "2026-12-12" });
    expect(h5.came_back_note).toMatch(/CAME BACK: this passed on 2026-12-11 and failed again on 2026-12-12 \(1 time\)\..*find what made it return/);
    expect(g3.came_back).toBeUndefined();
    expect(g3.came_back_note).toBeUndefined();
  });
  it("no ledger means no note on any brief", () => {
    for (const b of fixBriefs(checklist, [{ site, host: D, results }])) expect(b.came_back).toBeUndefined();
  });
  it("the note counts, and says nothing it was not told", () => {
    expect(cameBackNote({ times: 2, passed_on: null, failed_again_on: null })).toMatch(/passed and failed again \(2 times\)/);
    expect(cameBackNote(undefined)).toBeNull();
  });
  it("the audit script marks the ledger before the briefs and the fix prompt tells the fixer what came_back means", () => {
    const script = readFileSync("scripts/ops/search-readiness-audit.mjs", "utf8");
    expect(script.indexOf("markCameBack(")).toBeGreaterThan(-1);
    expect(script.indexOf("markCameBack(")).toBeLessThan(script.indexOf("fixBriefs(", script.indexOf("markCameBack(")));
    expect(script).toMatch(/if \(!only && !DRY\) writeJson\(ledgerPath, marked\.ledger\)/);
    expect(script).toMatch(/fixBriefs\(checklist, siteResults, \{ cameBack: marked\.cameBack \}\)/);
    expect(readFileSync("scripts/ops/ahrefs-audit-fix-prompt.md", "utf8")).toMatch(/came_back/);
  });
});
