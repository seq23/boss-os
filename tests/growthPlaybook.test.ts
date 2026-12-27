/**
 * THE GROWTH PLAYBOOK: one source (src/shared/boss/growth/playbook.mjs), one generated copy (the
 * growth-director skill), and the Sunday cohesion check regenerates a copy that drifted.
 */
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLAYBOOK, playbookBody } from "../src/shared/boss/growth/playbook.mjs";
import { compare, writeSkill } from "../scripts/ops/growth-playbook.mjs";
import { softMin } from "../scripts/lib/soft-limit.mjs";

describe("the growth playbook", () => {
  it("is a skill file (front matter with its name) and the Director reads it without the front matter", () => {
    expect(PLAYBOOK).toMatch(/^---\nname: growth-director\ndescription: .+\n---\n/);
    expect(playbookBody()).not.toMatch(/^---/);
    expect(playbookBody().trim()).not.toBe(""); // the body is there
    softMin("growth playbook body characters", playbookBody().length, 1000); // its length is our own text: a warning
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
    const { runChecks } = await import("../scripts/ops/cohesion-check.mjs");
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
    const { runChecks } = await import("../scripts/ops/cohesion-check.mjs");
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

describe("the craft and the charter (Noelle phase 1, 4 Dec 2026)", () => {
  it("the skill is seven channel cards; her per-business notes and the money-first rule are gone from it", () => {
    const cards = [...PLAYBOOK.matchAll(/^### \d\. (.+)$/gm)].map((m) => m[1]);
    expect(cards).toEqual(["Search and AI answers (SEO, AEO, GEO)", "Pinterest", "YouTube and Shorts", "Email", "App Store and store listings (ASO)", "Partnerships and marketplaces", "Outreach and community replies"]);
    for (const c of PLAYBOOK.split(/^### \d\. /m).slice(1)) for (const part of ["**The expert**", "**Good**"]) expect(c).toContain(part);
    expect(PLAYBOOK).not.toMatch(/Her suggestions are inputs|Money first/);
    expect(PLAYBOOK).toMatch(/do not judge money until after 1H of 2027/);
  });
  it("the charter is her one prompt file (the persona is gone), not empty, and points at the map and the playbooks, never holding a business's facts", () => {
    expect(existsSync(join(process.cwd(), "scripts/ops/noelle/persona.md"))).toBe(false);
    const charter = readFileSync(join(process.cwd(), "scripts/ops/noelle/charter.md"), "utf8");
    const words = charter.split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThan(0); // not empty
    softMin("Noelle charter words", words, 400); // its length is our own text: a warning, never a failure
    expect(charter).not.toMatch(/portrait|casting sheet|twenty years/i);
    expect(charter).toContain("business-map.json");
    for (const f of ["strategy", "customer", "channels", "current bet", "kill rule", "Learned", "Sequoia's notes"]) expect(charter).toContain(f);
    expect(charter).toMatch(/OUTPUT: <n> done/);
    // Her 5 Dec 2026 lock: the calendar and tool routes. Her 27 Dec 2026 ruling brought back a daily work turn; the old triage rhythm stays gone.
    expect(charter).toMatch(/\| Every day, your slot \(10:00 to 20:58\) \| Your work turn/);
    expect(charter).toContain("## Your calendar and your tools (locked 5 Dec 2026");
    expect(charter).toMatch(/\| Still pictures \| free only .*never Google Flow \|/);
    expect(charter).toMatch(/\| Voice \| Cora \(Workers AI\) → Chatterbox; never her own cloned voice \|/);
    expect(charter).not.toMatch(/triage\.json|Your rhythm|\(daily\)/);
  });
});
