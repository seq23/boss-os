import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setScopeReader } from "../../src/worker/boss/openLoops/scopeRead";

// These suites test what happens to a row once it is a loop; what earns a row is tests/boss/openLoopsScope.test.ts.
beforeAll(() => setScopeReader(async () => ({ status: "ok", kind: "loop", reason: "", reader: "test" })));
import { apiJson, row } from "./helpers";
import { STATES, STATE_SECTION, stateOf, isLink, loopProblems } from "../../src/shared/boss/openLoops/openLoops.mjs";
import { dayIdInZone } from "../../src/shared/boss/timezone";

/**
 * OPEN LOOPS, WEEKLY (owner, 5 Dec 2026: "start over … open / parked / not yet proven / needs decision").
 *   1. every stored section maps to one of four states, and a row nobody can place (no suggested day) reads
 *      "needs decision", so every row already open lands somewhere with no row changed (the migration);
 *   2. a writer may send `state`; "open" with no day gets today, so it never reads back as "needs decision";
 *   3. the two new columns (due_date: a hard deadline only when it has one; link: http(s) only) are stored,
 *      edited and refused when malformed.
 */
const post = (b: Record<string, unknown>) => apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Live and selling", owner: "claude", ...b } });
const put = (id: string, b: Record<string, unknown>) => apiJson(`/api/open-loops/${id}`, { method: "PUT", body: b });
const loops = async () => (await apiJson("/api/open-loops")).body.data.loops as any[];

describe("Open Loops states (pure)", () => {
  it("maps every section to one of the four states; an undated not_finished row needs a decision", () => {
    expect(STATES).toEqual(["open", "parked", "unproven", "decide"]);
    expect(stateOf({ section: "not_finished", next_date: "2026-12-11" })).toBe("open");
    expect(stateOf({ section: "not_finished", next_date: null })).toBe("decide");
    expect(stateOf({ section: "not_finished", next_date: "2026-13-40" })).toBe("decide");
    expect(stateOf({ section: "parked" })).toBe("parked");
    expect(stateOf({ section: "growth" })).toBe("parked");
    expect(stateOf({ section: "proving", next_date: "2026-12-06" })).toBe("unproven");
    expect(stateOf({ section: "decide" })).toBe("decide");
    expect(stateOf({ section: "something-new" } as never)).toBe("decide");
    for (const s of STATES) expect(stateOf({ section: STATE_SECTION[s], next_date: "2026-12-11" })).toBe(s === "decide" ? "decide" : s);
  });

  it("a link is http(s) only; a hard deadline is a real day", () => {
    expect(isLink("https://github.com/seq23/boss-os/pull/1")).toBe(true);
    expect(isLink("javascript:alert(1)")).toBe(false);
    expect(isLink("https://")).toBe(false);
    expect(isLink("ftp://files.example.test/a")).toBe(false);
    expect(isLink(`https://x.test/${"a".repeat(500)}`)).toBe(false);
    expect(loopProblems({ due_date: "next week" }, { partial: true })).toContain("due_date is a hard deadline, YYYY-MM-DD");
    expect(loopProblems({ state: "soon" }, { partial: true }).join()).toMatch(/state is one of/);
    expect(loopProblems({ state: "open", section: "parked" }, { partial: true })).toContain("send state or section, not both");
  });
});

describe("Open Loops states (API)", () => {
  beforeEach(async () => { await env.DB.prepare(`DELETE FROM owner_open_loops`).run(); });

  it("the migration adds due_date and link and records itself", async () => {
    expect(await row(`SELECT migration FROM schema_version WHERE migration = '0399_boss_open_loops_weekly'`)).not.toBeNull();
    const cols = (await env.DB.prepare(`PRAGMA table_info(owner_open_loops)`).all<{ name: string }>()).results.map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["due_date", "link"]));
  });

  it("an older row with no day reads 'needs decision'; growth reads 'parked'; proving reads 'not yet proven'", async () => {
    await post({ title: "Old undated row", section: "not_finished" });
    await post({ title: "Old growth row", section: "growth" });
    await post({ title: "Landed fix", section: "proving", proof_pr: "seq23/boss-os#1", next_date: "2026-12-06" });
    const by = Object.fromEntries((await loops()).map((l) => [l.title, l]));
    expect(by["Old undated row"]).toMatchObject({ section: "not_finished", next_date: null, state: "decide" });
    expect(by["Old growth row"].state).toBe("parked");
    expect(by["Landed fix"].state).toBe("unproven");
  });

  it("state 'open' with no day lands today; state 'decide' stores the section and no day", async () => {
    const today = dayIdInZone(Date.now());
    const a = await post({ title: "Quick add", state: "open" });
    expect(a.status).toBe(201);
    expect(a.body.data.loop).toMatchObject({ section: "not_finished", next_date: today });
    const d = await post({ title: "Where does this go", state: "decide", next_date: "2026-12-12" });
    expect(d.body.data.loop).toMatchObject({ section: "decide", next_date: null });
    const by = Object.fromEntries((await loops()).map((l) => [l.title, l.state]));
    expect(by).toMatchObject({ "Quick add": "open", "Where does this go": "decide" });
  });

  it("due_date and link are stored, edited and refused when malformed", async () => {
    const a = await post({ title: "Store build", state: "open", next_date: "2026-12-11", due_date: "2026-12-20", link: "https://example.test/x" });
    expect(a.body.data.loop).toMatchObject({ due_date: "2026-12-20", link: "https://example.test/x", next_date: "2026-12-11" });
    const id = a.body.data.loop.id;
    expect((await post({ title: "Bad link", state: "open", link: "javascript:alert(1)" })).status).toBe(400);
    expect((await put(id, { due_date: "tomorrow" })).status).toBe(400);
    const e = await put(id, { due_date: "2026-12-21", link: "https://example.test/y" });
    expect(e.body.data.loop).toMatchObject({ due_date: "2026-12-21", link: "https://example.test/y" });
    expect((await put(id, { due_date: null })).body.data.loop.due_date).toBeNull();
  });

  it("moving by state: parked clears the day, back to open gets today, unproven needs its PR", async () => {
    const today = dayIdInZone(Date.now());
    const id = (await post({ title: "Move me", state: "open", next_date: "2026-12-14" })).body.data.loop.id;
    expect((await put(id, { state: "parked" })).body.data.loop).toMatchObject({ section: "parked", next_date: null });
    expect((await put(id, { state: "open" })).body.data.loop).toMatchObject({ section: "not_finished", next_date: today });
    expect((await put(id, { state: "unproven" })).status).toBe(400);
    expect((await put(id, { state: "unproven", proof_pr: "seq23/seq-bin#9" })).body.data.loop).toMatchObject({ section: "proving", proof_pr: "seq23/seq-bin#9" });
  });
});
