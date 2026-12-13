import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiJson, stubFetch } from "./helpers";
import { realScopeReader, setScopeReader, type ScopeRead } from "../../src/worker/boss/openLoops/scopeRead";
import { executionContract } from "../../src/worker/boss/today/pillars";

/**
 * THE OPEN LOOPS OVERHAUL (her ask 11 Dec 2026: "figuring out wtf goes in as a row"). Four behaviours:
 *   1. the add path refuses a standing rule and a same-day small task, each with where it goes instead; a real
 *      wait, decision or build still gets its row; no free reader answering saves the row as pending_read (202),
 *      counted nowhere, and the Mac's read opens or refuses it; the Worker never calls the Claude API for it;
 *   2. a brokerage / west-peek-ventures / wkys row is never sent to a free lane;
 *   3. a row moved back twice, or owned by no seat that exists, is a repair item; no owner is refused;
 *   4. Today counts the Open Loops page: never "Nothing is hanging" or "No open loops" while rows are open.
 */
const ROW = { business: "spry", finish_line: "Live and selling", owner: "claude" };
const says = (r: ScopeRead) => setScopeReader(async () => r);
const loop = (): ScopeRead => ({ status: "ok", kind: "loop", reason: "a wait on the store", reader: "test" });
const count = async () => ((await env.DB.prepare(`SELECT COUNT(*) AS n FROM owner_open_loops`).first<{ n: number }>())?.n ?? 0);

describe("Open Loops: what earns a row", () => {
  beforeEach(async () => {
    await env.DB.prepare(`DELETE FROM owner_open_loops`).run();
    await env.DB.prepare(`DELETE FROM open_loops`).run();
  });
  afterEach(() => setScopeReader(null));

  it("a standing rule is refused, pointing at the rules registry, and nothing is saved", async () => {
    says({ status: "ok", kind: "rule", reason: "a from-now-on habit", reader: "test" });
    const r = await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, title: "From now on every PR body quotes her words" } });
    expect(r.status).toBe(422);
    expect(r.body.hint).toContain("rules.json");
    expect(await count()).toBe(0);
  });

  it("a same-day small task is refused with 'just do it', and nothing is saved", async () => {
    says({ status: "ok", kind: "small_task", reason: "one config line", reader: "test" });
    const r = await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, title: "Fix the typo on the pricing page" } });
    expect(r.status).toBe(422);
    expect(r.body.hint).toMatch(/just do it/i);
    expect(await count()).toBe(0);
  });

  it("a real wait, decision or build still gets its row", async () => {
    says(loop());
    for (const [title, owner] of [["Apple review of KeepMyProof 1.2", "claude"], ["Pick the Fund I close date", "sequoia"], ["Rebuild the mail drain on the queue", "claude"]]) {
      const r = await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, title, owner, next_date: "2026-12-20" } });
      expect(r.status).toBe(201);
    }
    expect(await count()).toBe(3);
  });

  it("no free reader answering saves the row as waiting to be read (202), never open, never a 503", async () => {
    says({ status: "pending", why: "free lanes unavailable" });
    const r = await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, title: "Wait on the vendor's reply", next_date: "2026-12-20" } });
    expect(r.status).toBe(202);
    expect(r.body.data.pending).toBe(true);
    const row = await env.DB.prepare(`SELECT id, status FROM owner_open_loops`).first<{ id: string; status: string }>();
    expect(row?.status).toBe("pending_read");
    // Not an open row: the list, Today's counts and the open-row dedupe never see it as open.
    const list = await apiJson("/api/open-loops");
    expect(JSON.stringify(list.body)).not.toContain(row!.id);
    // A retry with the same title is the same waiting row, never a second one.
    const again = await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, title: "wait on the vendor's  reply" } });
    expect(again.body.data).toMatchObject({ deduped: true, pending: true });
    expect(await count()).toBe(1);
    // An edit cannot open it (a forged reopen): only the Mac's read does.
    await apiJson(`/api/open-loops/${row!.id}`, { method: "PUT", body: { reopen: true } });
    expect((await env.DB.prepare(`SELECT status FROM owner_open_loops WHERE id = ?`).bind(row!.id).first<{ status: string }>())?.status).toBe("pending_read");
  });

  it("the Mac's read: a loop opens, a rule is closed with the refusal, a late or forged verdict changes nothing", async () => {
    says({ status: "pending", why: "free lanes unavailable" });
    const a = await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, title: "Apple review of the 1.3 build", next_date: "2026-12-20" } });
    const b = await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, title: "From now on quote her words" } });
    const waiting = await apiJson("/api/open-loops/pending-reads");
    expect(waiting.body.data.pending.map((r: { id: string }) => r.id).sort()).toEqual([a.body.data.loop.id, b.body.data.loop.id].sort());
    expect((await apiJson(`/api/open-loops/${a.body.data.loop.id}/scope`, { method: "POST", body: { kind: "nonsense", reason: "x", reader: "claude-seat" } })).status).toBe(400);
    expect((await apiJson(`/api/open-loops/${a.body.data.loop.id}/scope`, { method: "POST", body: { kind: "loop", reason: "a wait on Apple" } })).status).toBe(400);
    const opened = await apiJson(`/api/open-loops/${a.body.data.loop.id}/scope`, { method: "POST", body: { kind: "loop", reason: "a wait on Apple", reader: "claude-seat" } });
    expect(opened.body.data).toMatchObject({ outcome: "opened" });
    const refused = await apiJson(`/api/open-loops/${b.body.data.loop.id}/scope`, { method: "POST", body: { kind: "rule", reason: "a standing habit", reader: "agy-claude" } });
    expect(refused.body.data).toMatchObject({ outcome: "refused" });
    const rows = (await env.DB.prepare(`SELECT id, status, closed_reason FROM owner_open_loops`).all<{ id: string; status: string; closed_reason: string | null }>()).results;
    expect(rows.find((r) => r.id === a.body.data.loop.id)?.status).toBe("open");
    const closed = rows.find((r) => r.id === b.body.data.loop.id)!;
    expect(closed.status).toBe("closed");
    expect(closed.closed_reason).toContain("rules.json");
    // A second verdict on a row already read moves nothing.
    expect((await apiJson(`/api/open-loops/${b.body.data.loop.id}/scope`, { method: "POST", body: { kind: "loop", reason: "late", reader: "x" } })).status).toBe(404);
    expect((await env.DB.prepare(`SELECT status FROM owner_open_loops WHERE id = ?`).bind(b.body.data.loop.id).first<{ status: string }>())?.status).toBe("closed");
  });

  it("the real reader: a spry row is read on a free lane; a brokerage row never reaches one; neither ever calls the Claude API", async () => {
    const hosts: string[] = [];
    const restore = stubFetch((req) => {
      hosts.push(new URL(req.url).host);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"kind":"rule","reason":"a standing habit"}' }] }, finishReason: "STOP" }] }), { status: 200, headers: { "content-type": "application/json" } });
    });
    try {
      const keyed = { ...env, GEMINI_API_KEY: "test-key", ANTHROPIC_API_KEY: "test-anthropic-key" } as any;
      const free = await realScopeReader(keyed, { ...ROW, title: "Always quote her words" });
      expect(free).toMatchObject({ status: "ok", kind: "rule" });
      expect(hosts.some((h) => h.includes("googleapis"))).toBe(true);
      hosts.length = 0;
      const priv = await realScopeReader(keyed, { ...ROW, business: "brokerage", title: "Always quote the seller's terms" });
      expect(hosts).toEqual([]);
      expect(priv.status).toBe("pending");
      // Only the API would be left (every free lane down, an Anthropic key present): pending, and no API call.
      const down = { ...env, GEMINI_API_KEY: undefined, ANTHROPIC_API_KEY: "test-anthropic-key" } as any;
      const spry = await realScopeReader(down, { ...ROW, title: "Wait on Apple's review" });
      expect(spry.status).toBe("pending");
      expect(hosts.filter((h) => h.includes("anthropic"))).toEqual([]);
    } finally { restore(); }
  });

  it("no owner is refused; a row moved back twice, or owned by a seat that does not exist, is a repair item", async () => {
    says(loop());
    expect((await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, owner: undefined, title: "Ownerless" } })).status).toBe(400);
    const made = (await apiJson("/api/open-loops", { method: "POST", body: { ...ROW, title: "Ship the export", next_date: "2026-12-14" } })).body.data.loop;
    expect((await apiJson(`/api/open-loops/${made.id}`, { method: "PUT", body: { owner: "" } })).status).toBe(400);
    const repairOf = async (id: string) => ((await apiJson("/api/open-loops")).body.data.loops.find((l: any) => l.id === id)).repair as string[];
    await apiJson(`/api/open-loops/${made.id}`, { method: "PUT", body: { next_date: "2026-12-12" } }); // earlier: not a push
    await apiJson(`/api/open-loops/${made.id}`, { method: "PUT", body: { next_date: "2026-12-16" } }); // push 1
    expect(await repairOf(made.id)).toEqual([]);
    await apiJson(`/api/open-loops/${made.id}`, { method: "PUT", body: { due_date: "2026-12-30" } }); // a deadline set, not moved
    await apiJson(`/api/open-loops/${made.id}`, { method: "PUT", body: { due_date: "2027-01-05" } }); // push 2
    expect((await repairOf(made.id)).join(" ")).toMatch(/moved back 2 times/);
    await env.DB.prepare(`INSERT INTO owner_open_loops (id, title, finish_line, owner, business, section, status, source, created_at, updated_at)
      VALUES ('olp_ghost', 'Ghost seat row', 'x', 'emp_nobody_here', 'spry', 'not_finished', 'open', 'manual', 1, 1)`).run();
    expect((await repairOf("olp_ghost")).join(" ")).toMatch(/not a seat that exists/);
  });

  it("Today counts the Open Loops page: the block is not empty and the Execution line names her oldest row", async () => {
    const empty = (await apiJson("/api/today")).body.data.blocks.find((b: any) => b.key === "open_loops");
    expect(empty.is_empty).toBe(true);
    const ins = (id: string, title: string, owner: string, next: string) => env.DB.prepare(
      `INSERT INTO owner_open_loops (id, title, finish_line, owner, next_date, business, section, status, source, created_at, updated_at)
       VALUES (?, ?, 'done when live', ?, ?, 'spry', 'not_finished', 'open', 'manual', 1, 1)`).bind(id, title, owner, next).run();
    await ins("olp_hers", "Sign the store tax form", "sequoia", "2026-12-01");
    await ins("olp_team", "Rebuild the drain", "claude", "2026-12-02");
    const block = (await apiJson("/api/today")).body.data.blocks.find((b: any) => b.key === "open_loops");
    expect(block.is_empty).toBe(false);
    expect(block.content.page).toMatchObject({ open: 2, yours: 1 });
    const c = await executionContract(env as any, 1);
    expect(c.action).toContain("Sign the store tax form");
  });
});
