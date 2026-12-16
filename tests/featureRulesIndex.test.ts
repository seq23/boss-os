/**
 * AGENTS.md is what every session loads; docs/boss/FEATURE_RULES.md is read only when a session opens it.
 * The index in AGENTS.md is how a session knows which section to open, so every section must be in it
 * (owner, 16 Dec 2026: the rules files keep commands, traps and pointers; nothing a session needs is lost).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const agents = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
const rules = readFileSync(join(ROOT, "docs/boss/FEATURE_RULES.md"), "utf8");

describe("AGENTS.md indexes every section of FEATURE_RULES.md", () => {
  const sections = [...rules.matchAll(/^## (.+)$/gm)].map((m) => (m[1] ?? "").split(":")[0]!.trim());

  it("finds the sections", () => {
    expect(sections.length).toBeGreaterThan(10);
  });

  it.each(sections)("%s is in the index", (name) => {
    expect(agents).toContain(`→ ${name}`);
  });

  it("CLAUDE.md loads AGENTS.md", () => {
    expect(readFileSync(join(ROOT, "CLAUDE.md"), "utf8")).toMatch(/^@AGENTS\.md$/m);
  });
});
