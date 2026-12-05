import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
// @ts-expect-error plain .mjs, no types
import { playbookVersions, playbookText, readBrains, writeIssued, versionOf } from "../scripts/ops/lib/noelle-plan.mjs";
// @ts-expect-error plain .mjs, no types
import { checkReceipt } from "../scripts/ops/noelle-broker.mjs";

/**
 * Noelle phase 3, steps 3 and 5: her prompt is built from the playbooks, each issued a version at wake. Every
 * brain here is an invented TEST fixture; no real brain content is in this file (the repo is public).
 */
const MAP = {
  businesses: [
    { key: "test-co", label: "TEST Co", brain: "test-brain", status: "live", lead: "Noelle", units: [
      { key: "test-app", label: "TEST App", status: "live", lead: "Noelle" },
      { key: "test-held", label: "TEST Held", status: "paused", until: null, trigger: "until she says", lead: "Noelle" },
      { key: "test-twice", label: "TEST Twice", status: "live", lead: "Noelle" },
      { key: "test-none", label: "TEST None", status: "live", lead: "Noelle" },
    ] },
    { key: "test-gone", label: "TEST Gone", brain: "gone-brain", status: "live", lead: "Noelle" },
  ],
};
const BRAIN = [
  "# TEST", "", "## Growth", "",
  "### TEST App", "- key: test-app", "- strategy: Win TEST searches", "- channels: search", "- current bet: 10 TEST sign-ups",
  "- limits: <!-- confidential -->TEST private name<!-- /confidential --> never named",
  "- sequoia's notes: her words", "  - Tue 1 Dec 2026: TEST note", "",
  "### TEST Held", "- key: test-held", "- strategy: Wait", "",
  "### TEST Twice", "- key: test-twice", "- strategy: one", "", "### TEST Twice", "- key: test-twice", "- strategy: two", "",
  "## Settled decisions", "",
].join("\n");
const reads = { "test-brain": { md: BRAIN }, "gone-brain": { error: "ENOENT" } };

describe("playbook versions at wake (step 3)", () => {
  it("issues pb:<key>:<12 hex of sha256(the text her session reads)>, private spans cut, held businesses marked held", () => {
    const { playbooks } = playbookVersions(reads, MAP);
    const app = playbooks["test-app"];
    expect(app.text).toContain("- Strategy: Win TEST searches");
    expect(app.text).toContain("  - Tue 1 Dec 2026: TEST note");
    expect(app.text).toMatch(/Not written yet: .*Kill rule/);
    expect(app.text).not.toContain("TEST private name");
    expect(app.version).toBe(`pb:test-app:${createHash("sha256").update(app.text).digest("hex").slice(0, 12)}`);
    expect(versionOf("test-app", app.text)).toBe(app.version);
    expect(playbookText({ key: "k", label: "K", fields: [], missing: [], notes: [] })).toContain("  - none yet");
    expect(app.held).toBe(false);
    expect(playbooks["test-held"].held).toBe(true);
  });
  it("a changed playbook is a new version; the same text the same version", () => {
    const a = playbookVersions(reads, MAP).playbooks["test-app"].version;
    expect(playbookVersions(reads, MAP).playbooks["test-app"].version).toBe(a);
    const edited = { ...reads, "test-brain": { md: BRAIN.replace("10 TEST sign-ups", "12 TEST sign-ups") } };
    expect(playbookVersions(edited, MAP).playbooks["test-app"].version).not.toBe(a);
  });
  it("an unread brain, a missing entry or a doubled entry is NAMED STOP [PLAYBOOK_BROKEN] for that business only, never issued", () => {
    const { playbooks, stops } = playbookVersions(reads, MAP);
    expect(Object.keys(playbooks).sort()).toEqual(["test-app", "test-held"]);
    expect(stops).toEqual(expect.arrayContaining([
      expect.stringMatching(/^NAMED STOP \[PLAYBOOK_BROKEN\] test-gone: not read: ENOENT/),
      expect.stringMatching(/^NAMED STOP \[PLAYBOOK_BROKEN\] test-none: no playbook entry/),
      expect.stringMatching(/^NAMED STOP \[PLAYBOOK_BROKEN\] test-twice: .*two playbook entries/),
    ]));
    expect(stops).toHaveLength(3);
  });
  it("reads each brain from her ~/Brains copy; one it cannot read is an error, never skipped", () => {
    const dir = mkdtempSync(join(tmpdir(), "brains-"));
    writeFileSync(join(dir, "test-brain.md"), BRAIN);
    const r = readBrains(dir, MAP);
    expect(r["test-brain"].md).toBe(BRAIN);
    expect(r["gone-brain"].error).toBe("ENOENT");
  });
  it("the guard copy holds versions and held only, and the broker accepts exactly what it issued", () => {
    const g = mkdtempSync(join(tmpdir(), "guard-"));
    const { playbooks } = playbookVersions(reads, MAP);
    writeIssued(g, "run-1", playbooks, 1);
    const issued = JSON.parse(readFileSync(join(g, "playbooks.json"), "utf8"));
    expect(issued.playbooks["test-app"]).toEqual({ version: playbooks["test-app"].version, held: false });
    expect(JSON.stringify(issued)).not.toContain("Win TEST searches");
    const v = playbooks["test-app"].version;
    expect(checkReceipt({ argv: ["notice", "test-app", "w", "x", "https://a.b", "--playbook", v] }, issued)).toEqual({ argv: ["notice", "test-app", "w", "x", "https://a.b"], version: v });
    expect(checkReceipt({ argv: ["notice", "test-held", "w", "x", "https://a.b", "--playbook", playbooks["test-held"].version] }, issued).refusal).toMatch(/PLAYBOOK_HELD/);
  });
});
