import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error -- .mjs runner has no .d.mts declaration file
import { MAX_REPAIR_BUILDS_PER_DAY, REPAIR_BUILD_DAYS, repairCadenceBlock } from "../scripts/ops/repo-change.mjs";

describe("maintenance-cadence (decided 13 Dec 2026)", () => {
  it("locks the written rule in rules.json and rendered WORKING_RULES.md", () => {
    const reg = JSON.parse(readFileSync("src/shared/boss/rules.json", "utf8"));
    const rule = reg.rules.find((r: any) => r.id === "maintenance-cadence");
    expect(rule).toBeTruthy();
    expect(rule.rule).toContain("13 Dec 2026");
    expect(rule.rule).toContain("Mon & Thu");
    expect(rule.rule).toContain("Wednesday night");
    expect(rule.rule).toContain("Saturday");
  });

  it("caps search-readiness-fix.sh to 1 round and serial by default", () => {
    const sr = readFileSync("scripts/ops/search-readiness-fix.sh", "utf8");
    expect(sr).toMatch(/MAX_ROUNDS="\$\{SR_MAX_ROUNDS:-1\}"/);
    expect(sr).toMatch(/PARALLEL="\$\{SR_PARALLEL:-1\}"/);
  });

  it("gates auto-opened repo-change repair builds to Mon & Thu Central, max 3/day", () => {
    expect(REPAIR_BUILD_DAYS).toEqual([1, 4]);
    expect(MAX_REPAIR_BUILDS_PER_DAY).toBe(3);
    const dir = mkdtempSync(join(tmpdir(), "rc-cadence-"));
    // Sunday 13 Dec 2026 18:00 UTC = noon Central (Sunday) -> blocked
    const sun = new Date("2026-12-13T18:00:00Z");
    expect(repairCadenceBlock(sun, dir)).toContain("REPAIR_CADENCE_WAIT");
    // Monday 14 Dec 2026 18:00 UTC = noon Central (Monday) -> allowed until 3 builds recorded
    const mon = new Date("2026-12-14T18:00:00Z");
    expect(repairCadenceBlock(mon, dir)).toBeNull();
    writeFileSync(join(dir, ".repair-builds-2026-12-14.json"), JSON.stringify(["rc_1", "rc_2", "rc_3"]));
    expect(repairCadenceBlock(mon, dir)).toContain("daily cap of 3");
  });
});
