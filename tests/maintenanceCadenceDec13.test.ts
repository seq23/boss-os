import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error -- .mjs runner has no .d.mts declaration file
import { priorBuildAttempts } from "../scripts/ops/repo-change.mjs";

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

  it("71 waiting ticks count as 0 build attempts (rc_ma7542kdkjfac71t)", () => {
    const dir = mkdtempSync(join(tmpdir(), "rc-wait-"));
    try {
      const current = join(dir, "build-current.log");
      writeFileSync(current, "=== build on ai-run --role worker current tick");
      for (let i = 0; i < 71; i++) writeFileSync(join(dir, `build-${i}.log`), "=== worktree created\nNAMED STOP [REPAIR_CADENCE_WAIT]");
      expect(priorBuildAttempts(dir, current, true)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("counts repair model dispatches and leaves deferred preflight logs out of the attempt guard", () => {
    const dir = mkdtempSync(join(tmpdir(), "rc-cadence-"));
    try {
      const current = join(dir, "build-current.log");
      writeFileSync(current, "=== build on ai-run --role worker current tick");
      writeFileSync(join(dir, "build-deferred.log"), "=== worktree created\nNAMED STOP [REPAIR_CADENCE_WAIT]");
      expect(priorBuildAttempts(dir, current, true)).toBe(0);
      writeFileSync(join(dir, "build-first.log"), "=== build on ai-run --role worker first dispatch");
      writeFileSync(join(dir, "build-retry.log"), "=== build on ai-run --role worker retry dispatch");
      expect(priorBuildAttempts(dir, current, true)).toBe(2);
      expect(priorBuildAttempts(dir, current, false)).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
