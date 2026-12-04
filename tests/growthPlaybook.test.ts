/**
 * THE GROWTH PLAYBOOK: one source (src/shared/boss/growth/playbook.mjs), one generated copy (the
 * growth-director skill), and the Sunday cohesion check regenerates a copy that drifted.
 */
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLAYBOOK, playbookBody } from "../src/shared/boss/growth/playbook.mjs";
import { compare, writeSkill } from "../scripts/ops/growth-playbook.mjs";

describe("the growth playbook", () => {
  it("is a skill file (front matter with its name) and the Director reads it without the front matter", () => {
    expect(PLAYBOOK).toMatch(/^---\nname: growth-director\ndescription: .+\n---\n/);
    expect(playbookBody()).not.toMatch(/^---/);
    expect(playbookBody().length).toBeGreaterThan(1000);
  });
  it("never tells Noelle Reddit or Quora is hers to run today: she is OFF until the owner's word (4 Dec 2026)", () => {
    const lines = PLAYBOOK.split("\n").filter((l) => /reddit|quora/i.test(l));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((l) => /not now/i.test(l) && !/withdrawing/i.test(l))).toEqual([]); // the 29 Nov yes replaced every "not now"
    for (const l of lines.filter((x) => /noelle/i.test(x))) expect(l).toMatch(/once she is switched on/);
  });
  it("the copy is missing, then the same, then a hand edit is caught", () => {
    const f = join(mkdtempSync(join(tmpdir(), "pb-")), "growth-director", "SKILL.md");
    expect(compare(f)).toBe("missing");
    writeSkill(f);
    expect(compare(f)).toBe("same");
    expect(readFileSync(f, "utf8")).toBe(PLAYBOOK);
    writeFileSync(f, PLAYBOOK + "\nan edit made only in the copy\n");
    expect(compare(f)).toBe("differs");
  });
  it("the cohesion check regenerates a drifted copy (and only reports on a dry run)", async () => {
    const { runChecks } = await import("../scripts/brains/cohesion-check.mjs");
    const home = mkdtempSync(join(tmpdir(), "home-"));
    const f = join(home, ".claude", "skills", "growth-director", "SKILL.md");
    mkdirSync(join(home, ".claude", "skills", "growth-director"), { recursive: true });
    writeFileSync(f, "old words");
    const stub = { validators: () => null, social: async () => null, maps: () => ({ maps_flag: null, unchecked: [] }), restart: () => {}, wait: async () => {} };
    const dry = await runChecks({ home, dryRun: true, ...stub } as any);
    expect(dry.playbook).toBe("differs");
    expect(readFileSync(f, "utf8")).toBe("old words");
    const real = await runChecks({ home, dryRun: false, ...stub } as any);
    expect(real.playbook).toBe("differs, regenerated");
    expect(readFileSync(f, "utf8")).toBe(PLAYBOOK);
    expect(real.unchecked).not.toContain("the growth playbook skill");
  });
  it("a copy it cannot write is named in unchecked, never counted as clean (rule 0)", async () => {
    const { runChecks } = await import("../scripts/brains/cohesion-check.mjs");
    const home = mkdtempSync(join(tmpdir(), "home-"));
    // A FILE where the skills directory should be: the check cannot read or write the copy.
    mkdirSync(join(home, ".claude"), { recursive: true });
    writeFileSync(join(home, ".claude", "skills"), "not a directory");
    const stub = { validators: () => null, social: async () => null, maps: () => ({ maps_flag: null, unchecked: [] }), restart: () => {}, wait: async () => {} };
    const r = await runChecks({ home, dryRun: false, ...stub } as any);
    expect(r.playbook).toMatch(/^not checked/);
    expect(r.unchecked).toContain("the growth playbook skill");
  });
});
