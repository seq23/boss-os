import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { jobCounts } from "../scripts/ops/job-counts.mjs";

// The job counts in OPERATING_FACTS.md are read from code (her 18 Dec 2026 review: "generate the counts from
// the manifest, never type them"). The page names a number; this test fails when the code moves and the page does not.
const doc = readFileSync(new URL("../docs/boss/OPERATING_FACTS.md", import.meta.url), "utf8");
const num = (re: RegExp): number => {
  const m = doc.match(re);
  if (!m) throw new Error(`OPERATING_FACTS.md no longer says ${re}`);
  return Number(m[1]);
};

describe("OPERATING_FACTS job counts match the manifest", () => {
  const c = jobCounts();
  it("reads real rows (never passes on an empty manifest)", () => {
    expect(c.macRows).toBeGreaterThan(50);
    expect(c.macRunning).toBe(c.macRows - c.macPaused);
  });
  it("Mac rows, paused, running", () => {
    expect(num(/(\d+) Schedule rows run on the Mac/)).toBe(c.macRows);
    expect(num(/(\d+) of them are paused/)).toBe(c.macPaused);
    expect(num(/\*\*(\d+) Mac jobs run\*\*/)).toBe(c.macRunning);
  });
  it("ruled to stay, listed and on neither list", () => {
    expect(num(/(\d+) of the \d+ are ruled to stay/)).toBe(c.ruledToStay);
    expect(num(/the (\d+) ids in `launchd\/stays-on-mac.txt`/)).toBe(c.staysListed);
    expect(num(/The other (\d+) are on neither list/)).toBe(c.onNeitherList);
  });
  it("moved to the cloud", () => {
    expect(num(/retires (\d+) Mac labels/)).toBe(c.retiredLabels);
    expect(num(/covering (\d+) Schedule ids/)).toBe(c.retiredScheduleIds);
  });
});
