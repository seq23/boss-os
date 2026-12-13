/**
 * A BRAIN SAVE NEVER SPLITS TEXT INTO CHARACTERS (4 Nov 2026, twice in production).
 * appendToSection spread its `lines`; one string became one character per line, and PUT saved it.
 * Synthetic data only.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson, row } from "./helpers";
import { appendToSection, sectionBody, seedFor, BRAINS } from "../../src/shared/boss/brains/brain.mjs";

const SEED = seedFor("spry", "Spry Labs — the umbrella for every side business");

describe("appendToSection takes a string or an array of strings", () => {
  it("a single string adds exactly one line", () => {
    const out = appendToSection(SEED, "Settled decisions", "- 2026-11-04 — keep one price — simpler");
    expect(sectionBody(out, "Settled decisions")).toBe("- 2026-11-04 — keep one price — simpler");
  });
  it("an array adds each string as its own line", () => {
    const out = appendToSection(SEED, "Open questions", ["- first question", "- second question"]);
    expect(sectionBody(out, "Open questions")!.split("\n")).toEqual(["- first question", "- second question"]);
  });
  it("anything else throws a TypeError", () => {
    expect(() => appendToSection(SEED, "Open questions", 42 as any)).toThrow(TypeError);
    expect(() => appendToSection(SEED, "Open questions", [1, 2] as any)).toThrow(TypeError);
  });
});

describe("PUT /api/boss/brains/:slug refuses a save written one character per line", () => {
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM brain_revisions;");
    for (const b of BRAINS) await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = ?`).bind(seedFor(b.slug, b.title), b.slug).run();
  });

  it("30 single-character lines: 400, the stored brain unchanged, no revision", async () => {
    const before = (await row<any>(`SELECT body_md FROM brains WHERE slug = 'spry'`))!.body_md;
    const text = [..."Thesecharactersaresplitapart!!"].join("\n");
    const r = await apiJson<any>("/api/brains/spry", { method: "PUT", body: { section: "Company", text } });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain("This save would write text one character per line; nothing was saved.");
    expect((await row<any>(`SELECT body_md FROM brains WHERE slug = 'spry'`))!.body_md).toBe(before);
    expect((await row<any>(`SELECT COUNT(*) AS n FROM brain_revisions WHERE slug = 'spry'`))!.n).toBe(0);
  });

  it("an ordinary save still goes through", async () => {
    const r = await apiJson<any>("/api/brains/spry", { method: "PUT", body: { section: "Company", text: "Spry Labs makes small useful products." } });
    expect(r.status).toBe(200);
  });
});

describe("PUT /api/boss/brains/:slug with the text it was made from (expected_body_md)", () => {
  const stored = async () => (await row<any>(`SELECT body_md FROM brains WHERE slug = 'spry'`))!.body_md as string;
  const revisions = async () => (await row<any>(`SELECT COUNT(*) AS n FROM brain_revisions WHERE slug = 'spry'`))!.n;
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM brain_revisions;");
    await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = 'spry'`).bind(SEED).run();
  });
  it("a brain edited since it was read: 409, the edit stays, no revision", async () => {
    const edited = appendToSection(SEED, "Settled decisions", "- 2026-12-13 — TEST edit made in between");
    await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = 'spry'`).bind(edited).run();
    const r = await apiJson<any>("/api/brains/spry", { method: "PUT", body: { body_md: `${SEED}\nTEST stale save\n`, expected_body_md: SEED } });
    expect(r.status).toBe(409);
    expect(await stored()).toBe(edited);
    expect(await revisions()).toBe(0);
  });
  it("an unchanged brain saves with a revision; expected_body_md that is not text is refused", async () => {
    const next = appendToSection(SEED, "Settled decisions", "- 2026-12-13 — TEST ruling");
    expect((await apiJson<any>("/api/brains/spry", { method: "PUT", body: { body_md: next, expected_body_md: SEED } })).status).toBe(200);
    expect(await stored()).toBe(next);
    expect(await revisions()).toBe(1);
    expect((await apiJson<any>("/api/brains/spry", { method: "PUT", body: { body_md: next, expected_body_md: 1 } })).status).toBe(400);
  });
});

describe("PUT /api/boss/brains/:slug refuses a save that adds a second Settled decisions section", () => {
  // 4 Dec 2026: a replace() with "$1" in its replacement glued "## Settled decisions" mid-line into a price.
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM brain_revisions;");
    for (const b of BRAINS) await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = ?`).bind(seedFor(b.slug, b.title), b.slug).run();
  });
  const stored = async (slug: string) => (await row<any>(`SELECT body_md FROM brains WHERE slug = ?`, slug))!.body_md as string;
  const revisions = async (slug: string) => (await row<any>(`SELECT COUNT(*) AS n FROM brain_revisions WHERE slug = ?`, slug))!.n;

  it("a whole-body save with a second heading glued mid-line: 400, stored brain unchanged, no revision", async () => {
    const before = await stored("keepmyproof");
    expect(before.match(/## Settled decisions/g)).toHaveLength(1);
    const broken = before.replace("## Company", () => "## Company\n\n- Synthetic price line ## Settled decisions\n49.99 a year");
    const r = await apiJson<any>("/api/brains/keepmyproof", { method: "PUT", body: { body_md: broken } });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain("second Settled decisions section; nothing was saved.");
    expect(await stored("keepmyproof")).toBe(before);
    expect(await revisions("keepmyproof")).toBe(0);
  });

  it("a section save whose text carries the heading: 400, stored brain unchanged", async () => {
    const before = await stored("a-player-mode");
    const r = await apiJson<any>("/api/brains/a-player-mode", { method: "PUT", body: { section: "Company", text: "Synthetic line.\n## Settled decisions\n- a ruling in the wrong place" } });
    expect(r.status).toBe(400);
    expect(await stored("a-player-mode")).toBe(before);
    expect(await revisions("a-player-mode")).toBe(0);
  });

  it("a brain already broken can still be saved, and repaired back to one section", async () => {
    const seed = await stored("spry");
    const twice = seed.replace("## Company", () => "## Company\n\nSynthetic ## Settled decisions\nleftover");
    await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = 'spry'`).bind(twice).run();
    const keep = await apiJson<any>("/api/brains/spry", { method: "PUT", body: { body_md: twice + "\n" } });
    expect(keep.status).toBe(200);
    const fixed = await apiJson<any>("/api/brains/spry", { method: "PUT", body: { body_md: seed } });
    expect(fixed.status).toBe(200);
    expect((await stored("spry")).match(/## Settled decisions/g)).toHaveLength(1);
  });

  it("an ordinary whole-body save with one Settled section goes through", async () => {
    const before = await stored("keepmyproof");
    const r = await apiJson<any>("/api/brains/keepmyproof", { method: "PUT", body: { body_md: before.replace("## Company", () => "## Company\n\nSynthetic: a small app.") } });
    expect(r.status).toBe(200);
  });
});
