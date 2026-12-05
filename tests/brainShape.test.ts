// BRAIN SIZE AND SHAPE (4 Dec 2026): the Monday line names a brain past BRAIN_WORDS_MAX and any brain with two
// Settled decisions sections; the PUT refuses a save that adds a second one; Noelle reads an app's own brain.
import { describe, expect, it } from "vitest";
import { brainShape, shapeBit, cohesionLine, BRAIN_WORDS_MAX, brainSlugFor, SPRY_APP_BRAINS, BRAINS } from "../src/shared/boss/brains/brain.mjs";
import { rulingsFor } from "../src/shared/boss/growth/roster.mjs";

const NOW = Date.UTC(2026, 11, 4);
const brain = (slug: string, body_md: string) => ({ slug, title: slug, body_md, updated_at: NOW });
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");

describe("brainShape", () => {
  it("counts words and every Settled decisions heading, even one glued mid-line", () => {
    const md = "## Settled decisions\n- 2026-12-04 — coach ($99.99/mo coach, ## Settled decisions\n49.99/mo bundle)";
    expect(brainShape(md)).toMatchObject({ settled: 2, twoSettled: true });
    expect(brainShape("## Settled decisions\n- one").twoSettled).toBe(false);
  });
  it("hard limit is the target plus 25%: exactly the max is fine, one word over is too big", () => {
    expect(BRAIN_WORDS_MAX).toBe(10000);
    expect(brainShape(words(BRAIN_WORDS_MAX)).tooBig).toBe(false);
    expect(brainShape(words(BRAIN_WORDS_MAX + 1)).tooBig).toBe(true);
  });
});

describe("the Monday line names size and shape", () => {
  it("a brain over the max is named with its word count", () => {
    expect(shapeBit([brain("spry", words(19346))])).toBe("Spry Labs 19,346 words (over 10,000: split it)");
    expect(cohesionLine([brain("spry", words(19346))], NOW)).toContain("Spry Labs 19,346 words");
  });
  it("two Settled sections are named", () => {
    expect(cohesionLine([brain("spry", "## Settled decisions\n## Settled decisions")], NOW)).toContain("Spry Labs: two Settled decisions sections");
  });
  it("in-shape brains add nothing, and no brain read is never all fresh (Rule 0)", () => {
    expect(shapeBit([brain("spry", words(50))])).toBeNull();
    expect(cohesionLine([], NOW)).toBe("Brains: none read, so freshness, gaps, size and shape are unchecked");
  });
});

describe("the five app brains", () => {
  it("are live brains and her words for each app reach it", () => {
    for (const s of SPRY_APP_BRAINS) expect(BRAINS.some((b: { slug: string }) => b.slug === s)).toBe(true);
    expect(brainSlugFor("A Player Mode")).toBe("a-player-mode");
    expect(brainSlugFor("KMP")).toBe("keepmyproof");
    expect(brainSlugFor("peace be still")).toBe("peace-be-still");
    expect(brainSlugFor("Spry Labs")).toBe("spry");
  });
});

describe("Noelle reads an app's rulings from its own brain", () => {
  const entry = { key: "keepmyproof", label: "KeepMyProof", brain: "spry", home: "keepmyproof", channels: [] } as any;
  const SPRY = "# Spry\n\n## Settled decisions\n### Growth\n- g\n### Umbrella, scope and money\n- u\n### Brand and social\n- b\n### Search, sites and freshness\n- s\n";
  it("own rulings = the app brain's Settled, private spans cut", () => {
    const app = "# KMP\n\n## Settled decisions\n### KeepMyProof\n- 2026-11-29 — KMP-RULING\n- <!-- confidential -->SECRET<!-- /confidential -->\n";
    const r = rulingsFor(entry, SPRY, app);
    expect(r.notRead).toBeNull();
    expect(r.own.map((g: any) => g.body).join()).toContain("KMP-RULING");
    expect(r.own.map((g: any) => g.body).join()).not.toContain("SECRET");
    expect(r.shared.length).toBeGreaterThan(0);
  });
  it("the app brain unread holds the business (never decided without its rulings)", () => {
    expect(rulingsFor(entry, SPRY, null).notRead).toMatch(/KeepMyProof brain could not be read/);
  });
});
