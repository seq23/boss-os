import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
// @ts-expect-error plain .mjs, no types
import { playbookVersions, writeIssued, versionOf } from "../scripts/ops/lib/noelle-plan.mjs";
import { sessionPlaybooks, playbookText, homeBrains } from "../src/shared/boss/growth/sessionPlaybooks.mjs";
// @ts-expect-error plain .mjs, no types
import { checkReceipt } from "../scripts/ops/noelle-broker.mjs";

// The daily path, switched off 5 Dec 2026 (a flag, kept): its tests run it with the daily mode on.
const DAILY_MODE = { weekly: false, dailySessions: true, receipts: true };
const checkReceiptDaily = (r: any, i: any) => checkReceipt(r, i, DAILY_MODE);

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

const PASS = () => null;
const built = (r = reads, screen: (t: string) => string | null = PASS) => sessionPlaybooks(r, MAP, screen);
const issue = (r = reads) => playbookVersions({ playbooks: built(r).playbooks, playbookStops: built(r).stops });

describe("playbook versions at wake (step 3)", () => {
  it("issues pb:<key>:<12 hex of sha256(the text her session reads)>, private spans cut, held businesses marked held", () => {
    const { playbooks } = issue();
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
    expect(homeBrains(MAP)).toEqual(["test-brain", "gone-brain"]);
  });
  it("a changed playbook is a new version; the same text the same version", () => {
    const a = issue().playbooks["test-app"].version;
    expect(issue().playbooks["test-app"].version).toBe(a);
    const edited = { ...reads, "test-brain": { md: BRAIN.replace("10 TEST sign-ups", "12 TEST sign-ups") } };
    expect(issue(edited).playbooks["test-app"].version).not.toBe(a);
  });
  it("an unread brain, a missing entry or a doubled entry is NAMED STOP [PLAYBOOK_BROKEN] for that business only, never issued", () => {
    const { playbooks, stops } = issue();
    expect(Object.keys(playbooks).sort()).toEqual(["test-app", "test-held"]);
    expect(stops).toEqual(expect.arrayContaining([
      expect.stringMatching(/^NAMED STOP \[PLAYBOOK_BROKEN\] test-gone: not read: ENOENT/),
      expect.stringMatching(/^NAMED STOP \[PLAYBOOK_BROKEN\] test-none: no playbook entry/),
      expect.stringMatching(/^NAMED STOP \[PLAYBOOK_BROKEN\] test-twice: .*two playbook entries/),
    ]));
    expect(stops).toHaveLength(3);
  });
  it("the privacy screen holds a playbook with a private word; no screen at all holds every one (fail closed)", () => {
    const leak = built(reads, (t) => (t.includes("Win TEST") ? "PRIVATE_IN_PROMPT 1 private word(s)" : null));
    expect(Object.keys(leak.playbooks)).toEqual(["test-held"]);
    expect(leak.stops).toContain("NAMED STOP [PRIVATE_IN_PROMPT] test-app: 1 private word(s)");
    expect(Object.keys(sessionPlaybooks(reads, MAP).playbooks)).toEqual([]);
  });
  it("a context with no playbooks issues nothing and says so", () => {
    for (const c of [{}, { playbooks: [] }, null]) {
      const v = playbookVersions(c);
      expect(v.playbooks).toEqual({});
      expect(v.stops[0]).toMatch(/PLAYBOOKS_UNREAD/);
    }
  });
  it("the guard copy holds versions and held only, and the broker accepts exactly what it issued", () => {
    const g = mkdtempSync(join(tmpdir(), "guard-"));
    const { playbooks } = issue();
    writeIssued(g, "run-1", playbooks, 1);
    const issued = JSON.parse(readFileSync(join(g, "playbooks.json"), "utf8"));
    expect(issued.playbooks["test-app"]).toEqual({ version: playbooks["test-app"].version, held: false });
    expect(JSON.stringify(issued)).not.toContain("Win TEST searches");
    const v = playbooks["test-app"].version;
    expect(checkReceiptDaily({ argv: ["notice", "test-app", "w", "x", "https://a.b", "--playbook", v] }, issued)).toEqual({ argv: ["notice", "test-app", "w", "x", "https://a.b"], version: v });
    expect(checkReceiptDaily({ argv: ["notice", "test-held", "w", "x", "https://a.b", "--playbook", playbooks["test-held"].version] }, issued).refusal).toMatch(/PLAYBOOK_HELD/);
  });
});
