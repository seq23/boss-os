/**
 * PRODUCTION IS WIRED WITH WHAT THE REPO SAYS IT NEEDS (lesson of 21-25 Dec 2026, seen 20 times): a key, binding or var
 * the code reads but production does not hold is refused here and before every deploy.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { liveProblems, readRepo, repoProblems, requiredSecrets } from "../scripts/deploy/production-wiring.mjs";

const repo = readRepo();

describe("production wiring", () => {
  it("leaves nothing unwired in the repo as it is", () => {
    expect(repo.declared).toContain("WP_OS_KV");
    expect(repo.declared).toContain("GEMINI_API_KEY");
    expect(repoProblems(repo)).toEqual([]);
  });

  it("refuses a binding missing from [env.production]", () => {
    const production = { ...repo.production, bindings: new Set([...repo.production.bindings].filter((b) => b !== "WP_OS_KV")) };
    expect(repoProblems({ ...repo, production }).join("\n")).toContain("binding WP_OS_KV");
  });

  it("reads a rate-limit binding, and refuses one missing from [env.production]", () => {
    expect(repo.production.bindings).toContain("BRIDGE_BAD_TOKEN");
    const production = { ...repo.production, bindings: new Set([...repo.production.bindings].filter((b) => b !== "BRIDGE_BAD_TOKEN")) };
    expect(repoProblems({ ...repo, production }).join("\n")).toContain("binding BRIDGE_BAD_TOKEN");
  });

  it("refuses a var missing from production and an Env name wired nowhere", () => {
    const local = { ...repo.local, vars: new Set([...repo.local.vars, "NEW_VAR"]) };
    const problems = repoProblems({ ...repo, local, declared: [...repo.declared, "NEW_API_KEY"] }).join("\n");
    expect(problems).toContain("var NEW_VAR");
    expect(problems).toContain("NEW_API_KEY is declared");
  });

  it("refuses to pass when it read no names", () => {
    expect(repoProblems({ ...repo, declared: [] })).not.toEqual([]);
  });

  it("names a required secret production does not hold, and lets an optional one be absent", () => {
    const held = new Set<string>(requiredSecrets(repo.mapping));
    expect(liveProblems({ held, mapping: repo.mapping })).toEqual([]);
    held.delete("BOSS_PASSCODE");
    expect(liveProblems({ held, mapping: repo.mapping }).join("\n")).toContain("BOSS_PASSCODE");
    expect(requiredSecrets(repo.mapping)).not.toContain("BOSS_JOB_KEY");
  });

  it("runs in the deploy before any migration", () => {
    const deploy = readFileSync("scripts/deploy/production.mjs", "utf8");
    const check = deploy.indexOf('run("node scripts/deploy/production-wiring.mjs")');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(deploy.indexOf("d1 migrations apply"));
  });
});
