import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { brainBlockFor } from "../../src/worker/boss/brains/store";
import { personaBrain, personaPrompt } from "../../src/worker/boss/intake/firstRead";
import { brainMd, loadRoster } from "../../src/worker/boss/growth/run";
import { BRAINS, seedFor, replaceSection } from "../../src/shared/boss/brains/brain.mjs";

/**
 * TOPIC BRAINS (18 Dec 2026): a parent brain's rulings may live in a child (spry-growth, spry-products, wkys-growth,
 * boss-system). Every reader that loads the parent must load the child, on the real read paths, and an unread child
 * must say so, never read as "no rulings". Synthetic text only.
 */
const RULING = "- 2026-12-18 — TEST ruling that lives only in the child — synthetic";
const GROWTH = ["## Growth", "", "### TEST Moved Business", "- key: test-moved", "- strategy: TEST strategy moved into a child", ""].join("\n");

async function putChild(slug: string, section: string, text: string) {
  const title = BRAINS.find((b) => b.slug === slug)!.title;
  await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = ?`).bind(replaceSection(seedFor(slug, title), section, text), slug).run();
}
async function dropChild(slug: string) {
  await env.DB.prepare(`DELETE FROM brains WHERE slug = ?`).bind(slug).run();
}
let migrated: string[] = [];
beforeAll(async () => {
  migrated = ((await env.DB.prepare("SELECT slug FROM brains").all<{ slug: string }>()).results ?? []).map((r) => r.slug);
});

beforeEach(async () => {
  await env.DB.exec("DELETE FROM brain_revisions;");
  for (const b of BRAINS) {
    await env.DB.prepare(`INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES (?, ?, ?, ?, 'seed')`).bind(b.slug, b.title, seedFor(b.slug, b.title), Date.now()).run();
  }
});

describe("a parent read includes its topic brains, on the real paths", () => {
  it("migration 0425 seeds the four topic brains, bare, in the database", () => {
    for (const s of ["spry-growth", "spry-products", "wkys-growth", "boss-system"]) expect(migrated).toContain(s);
    for (const b of BRAINS) expect(migrated).toContain(b.slug);
  });

  it("the brain block an employee reads carries a ruling that lives only in the child", async () => {
    await putChild("spry-growth", "Settled decisions", RULING);
    const block = await brainBlockFor(env as any, "emp_relationship");
    expect(block).toContain("TEST ruling that lives only in the child");
    expect(block).not.toContain("NOT READ");
  });

  it("an unreadable child is said in the block, never a quiet half-read", async () => {
    await dropChild("spry-products");
    const block = await brainBlockFor(env as any, "emp_relationship");
    expect(block).toContain("NOT READ: the spry-products brain could not be read");
  });

  it("the persona's whole brain (the first read's second pass) carries the child's ruling, and a missing child refuses", async () => {
    await putChild("wkys-growth", "Settled decisions", RULING);
    const p = await personaBrain(env as any, "wkys", "simone", []);
    expect(p.brain).toContain("TEST ruling that lives only in the child");
    expect(personaPrompt(p, "wkys", [])).toContain("TEST ruling that lives only in the child");
    await dropChild("wkys-growth");
    await expect(personaBrain(env as any, "wkys", "simone", [])).rejects.toThrow();
  });

  it("the Growth Director's brain read merges the child's Growth entry; a missing child throws and the roster names it", async () => {
    await putChild("spry-growth", "Growth", GROWTH.replace("## Growth\n\n", ""));
    const md = await brainMd(env.DB, "spry");
    expect(md).toContain("### TEST Moved Business");
    expect(await brainMd(env.DB, "personal")).not.toContain("TEST Moved Business");
    await dropChild("spry-growth");
    await expect(brainMd(env.DB, "spry")).rejects.toThrow(/spry-growth topic brain could not be read/);
    const r = await loadRoster(env.DB);
    expect(r.problems.join("\n")).toMatch(/could not be read/);
  });
});
