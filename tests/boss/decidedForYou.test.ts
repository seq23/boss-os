import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../../src/worker/boss/index";
import { apiJson } from "./helpers";
import { runDecidedDaily } from "../../src/worker/boss/routes/decisions";
import { sectionBody } from "../../src/shared/boss/brains/brain.mjs";
// @ts-expect-error — plain ESM script with no declaration file
import { run as runCli } from "../../scripts/ops/decided.mjs";

/**
 * DECIDED FOR YOU (owner, 28 Nov 2026: "an central place to look for all decisions you made for me (that
 * are consequential in any way)"). The real risks, each proven on the real route:
 *   - idempotency: the same source_ref twice is ONE row;
 *   - auth: no session, no list and no write;
 *   - her Change writes a dated line into the RIGHT brain's Settled decisions (blank lines kept), marks it
 *     changed and opens ONE Open Loops row; a brain that cannot be written leaves it unanswered;
 *   - private data: a West Peek Ventures decision is refused by name, never stored;
 *   - outage: a store that cannot be read writes "couldn't read decisions", never "nothing";
 *   - Rule 0: the command exits non-zero when the API refuses, and 0 only with the stored row.
 */
const NOW = Date.parse("2026-11-28T14:00:00Z"); // 08:00 Central, a Saturday
const base = (over: Record<string, unknown> = {}) => ({
  by: "coordinator", what: "Moved the Porch & Party reels to 7 PM", why: "Their views peak at 7 PM", undo: "Set the Buffer slot back to noon",
  kind: "her-taste", source: "cli", source_ref: "test:reels-7pm", business: "porch-and-party", alternatives: "Keep noon", link: "https://github.com/seq23/p-n-p/pull/1", ...over,
});
const post = (b: unknown) => apiJson("/api/decisions", { method: "POST", body: b });
const rows = async (sql: string, ...b: unknown[]) => ((await env.DB.prepare(sql).bind(...b).all<any>()).results ?? []);
const raw = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test${path}`, {
    method: init.method ?? "GET", headers: { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res.status;
};

beforeEach(async () => {
  await env.DB.exec(`DELETE FROM decision; DELETE FROM owner_open_loops; DELETE FROM morning_sections WHERE section = 'decided';`);
  await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = 'porch-and-party'`)
    .bind("# Porch & Party — brain\n\n## Company\nValerie's business.\n\n## Settled decisions\n### Prices\n- 2026-11-01 — Old ruling — why\n\n### Growth rulings\n- 2026-11-02 — Second ruling — why\n\n## Open questions\n[MISSING]\n").run();
});

describe("Decided for you: the store", () => {
  it("the same source_ref twice is ONE row; the second answer is the stored row, not a new one", async () => {
    const a = await post(base());
    expect(a.status).toBe(201);
    expect(a.body.data.created).toBe(true);
    const b = await post(base({ what: "A retry with different words" }));
    expect(b.status).toBe(200);
    expect(b.body.data.created).toBe(false);
    expect(b.body.data.decision.id).toBe(a.body.data.decision.id);
    expect(await rows(`SELECT what FROM decision`)).toEqual([{ what: "Moved the Porch & Party reels to 7 PM" }]);
    const list = (await apiJson("/api/decisions")).body.data.decisions;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ by: "coordinator", kind: "her-taste", status: "standing", her_answer: null, link: "https://github.com/seq23/p-n-p/pull/1" });
  });

  it("no session: no list, no write, no answer", async () => {
    expect(await raw("/api/decisions")).toBe(401);
    expect(await raw("/api/decisions", { method: "POST", body: base() })).toBe(401);
    expect(await raw("/api/decisions/dcn_x/answer", { method: "POST", body: { answer: "undo" } })).toBe(401);
    expect(await rows(`SELECT id FROM decision`)).toEqual([]);
  });

  it("a West Peek Ventures decision is refused by name and never stored; a bad kind or an http link is named", async () => {
    const r = await post(base({ business: "west-peek-ventures", source_ref: "test:fund" }));
    expect(r.status).toBe(400);
    expect(r.body.hint).toContain("FUND_DECISION_REFUSED");
    const bad = await post(base({ kind: "vibes", link: "http://x.test", source_ref: "test:bad" }));
    expect(bad.status).toBe(400);
    expect(bad.body.hint).toMatch(/kind is one of/);
    expect(bad.body.hint).toMatch(/link is an https/);
    expect(await rows(`SELECT id FROM decision`)).toEqual([]);
  });
});

describe("Decided for you: her answer", () => {
  it("Change writes ONE dated line into that business's Settled decisions (blank lines kept), marks it changed, opens ONE Open Loops row", async () => {
    const id = (await post(base())).body.data.decision.id as string;
    const r = await apiJson(`/api/decisions/${id}/answer`, { method: "POST", body: { answer: "change", text: "Post them at 6 PM instead" } });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ brain: "porch-and-party", loop_opened: true });
    expect(r.body.data.decision).toMatchObject({ status: "changed", her_answer: "change: Post them at 6 PM instead" });
    const md = (await rows(`SELECT body_md FROM brains WHERE slug = 'porch-and-party'`))[0].body_md as string;
    const settled = sectionBody(md, "Settled decisions")!;
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    expect(settled).toContain(`- ${today} — Changed: Post them at 6 PM instead — her answer on Decided for you; coordinator decided "Moved the Porch & Party reels to 7 PM"`);
    expect(settled).toContain(`[${id}]`);
    expect(settled).toContain("- 2026-11-01 — Old ruling — why\n\n### Growth rulings"); // the blank line survives
    expect(sectionBody(md, "Open questions")).toBe("[MISSING]"); // the right section only
    expect(await rows(`SELECT note FROM brain_revisions WHERE slug = 'porch-and-party' AND note LIKE 'Decided for you:%'`)).toHaveLength(1);
    const loops = await rows(`SELECT owner, business, status, title FROM owner_open_loops`);
    expect(loops).toEqual([{ owner: "claude", business: "porch-and-party", status: "open", title: `Decided for you: change "Moved the Porch & Party reels to 7 PM" [${id}]` }]);
    // Answered once: a second answer is refused and writes nothing more.
    expect((await apiJson(`/api/decisions/${id}/answer`, { method: "POST", body: { answer: "undo" } })).status).toBe(409);
    expect((await rows(`SELECT body_md FROM brains WHERE slug = 'porch-and-party'`))[0].body_md).toBe(md);
  });

  it("Keep only records it (no brain line, no loop) and leaves it standing, so Undo still works; an \"all\" decision goes into the personal brain", async () => {
    const id = (await post(base({ business: "all", source_ref: "test:all" }))).body.data.decision.id as string;
    const before = (await rows(`SELECT body_md FROM brains WHERE slug = 'personal'`))[0].body_md;
    const k = await apiJson(`/api/decisions/${id}/answer`, { method: "POST", body: { answer: "keep" } });
    expect(k.body.data.decision).toMatchObject({ status: "standing", her_answer: "keep" });
    expect((await rows(`SELECT body_md FROM brains WHERE slug = 'personal'`))[0].body_md).toBe(before);
    expect(await rows(`SELECT id FROM owner_open_loops`)).toEqual([]);
    const u = await apiJson(`/api/decisions/${id}/answer`, { method: "POST", body: { answer: "undo" } });
    expect(u.body.data.decision).toMatchObject({ status: "undone", her_answer: "undo" });
    expect(sectionBody((await rows(`SELECT body_md FROM brains WHERE slug = 'personal'`))[0].body_md, "Settled decisions")).toContain(`— Undo: Moved the Porch & Party reels to 7 PM — her answer on Decided for you; coordinator decided`);
  });

  it("a brain that cannot be written leaves the decision unanswered, opens no loop, and says why", async () => {
    const id = (await post(base())).body.data.decision.id as string;
    await env.DB.prepare(`DELETE FROM brains WHERE slug = 'porch-and-party'`).run();
    const r = await apiJson(`/api/decisions/${id}/answer`, { method: "POST", body: { answer: "change", text: "6 PM" } });
    expect(r.status).toBe(502);
    expect(r.body.error).toBe("Your answer was not saved: the porch-and-party brain could not be written");
    expect(await rows(`SELECT status, her_answer, answered_at FROM decision WHERE id = ?`, id)).toEqual([{ status: "standing", her_answer: null, answered_at: null }]);
    expect(await rows(`SELECT id FROM owner_open_loops`)).toEqual([]);
  });
});

describe("Decided for you: the morning section", () => {
  const section = async () => JSON.parse((await rows(`SELECT body FROM morning_sections WHERE section = 'decided'`))[0]?.body ?? "null");

  it("an empty window says so; a full one counts and lists the newest; once a day", async () => {
    expect((await runDecidedDaily(env as any, NOW)).ran).toBe(true);
    expect(await section()).toMatchObject({ title: "Decided for you since yesterday", lines: [{ text: "Nothing decided for you yesterday." }] });
    expect((await runDecidedDaily(env as any, NOW + 60_000)).reason).toBe("already written today");
    await post(base({ at: NOW + 3_600_000 }));
    expect((await runDecidedDaily(env as any, NOW + 86_400_000)).count).toBe(1);
    const s = await section();
    expect(s.title).toBe("Decided for you since yesterday (1)");
    expect(s.note).toMatch(/^Already done; nothing is needed unless you disagree/);
    expect(s.lines[0].text).toBe("Moved the Porch & Party reels to 7 PM. (Claude)");
    expect(s.link.url).toMatch(/\/\?tab=decided$/);
  });

  it("a store that cannot be read writes \"couldn't read decisions\", never \"nothing decided\"", async () => {
    const down = new Proxy(env.DB, {
      get(t, k) {
        if (k === "prepare") return (sql: string) => { if (/FROM decision\b/.test(sql)) throw new Error("D1_ERROR: database unavailable"); return t.prepare(sql); };
        const v = (t as any)[k]; return typeof v === "function" ? v.bind(t) : v;
      },
    });
    const r = await runDecidedDaily({ ...(env as any), DB: down }, NOW);
    expect(r).toMatchObject({ ran: true, failed: true });
    const s = await section();
    expect(s.title).toBe("Decided for you: couldn't read decisions");
    expect(JSON.stringify(s)).not.toMatch(/Nothing decided/);
  });
});

describe("npm run decided", () => {
  const args = ["--by", "coordinator", "--what", "Moved the reels", "--why", "Views peak at 7", "--undo", "Set it back", "--kind", "her-taste"];
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const fake = (answer: (body: any) => Response) => (async (url: string, init?: RequestInit) =>
    String(url).endsWith("/auth/unlock") ? reply(200, { ok: true, data: { unlocked: true } }, { "set-cookie": "boss_session=abc; Path=/" }) : answer(JSON.parse(String(init?.body)))) as unknown as typeof fetch;
  const quiet = { out: () => {}, err: () => {} };

  it("exits non-zero with a named stop when the API refuses, cannot be reached, or answers without the row", async () => {
    const errs: string[] = [];
    expect(await runCli(args, { env: { BOSS_PASSCODE: "p" }, fetchImpl: fake(() => reply(400, { ok: false, error: "That decision was not stored", hint: "kind is one of …" })), out: () => {}, err: (s: string) => errs.push(s) })).toBe(3);
    expect(errs[0]).toMatch(/^NAMED STOP \[DECISION_REFUSED\]/);
    expect(await runCli(args, { env: { BOSS_PASSCODE: "p" }, fetchImpl: (async () => { throw new Error("ECONNREFUSED"); }) as any, ...quiet })).toBe(6);
    expect(await runCli(args, { env: { BOSS_PASSCODE: "p" }, fetchImpl: fake(() => reply(200, { ok: true, data: {} })), ...quiet })).toBe(6);
    expect(await runCli(args, { env: {}, fetchImpl: fake(() => reply(201, {})), ...quiet })).toBe(4);
    expect(await runCli(args.slice(0, 4), { env: { BOSS_PASSCODE: "p" }, fetchImpl: fake(() => reply(201, {})), ...quiet })).toBe(2);
  });

  it("exits 0 only with the stored row, which the real route stores once", async () => {
    // The real Worker behind the fake network, so the command's body is what the API stores.
    let stored: any = null;
    const through = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/auth/unlock")) return reply(200, { ok: true, data: { unlocked: true } }, { "set-cookie": "boss_session=abc; Path=/" });
      const r = await post(JSON.parse(String(init?.body)));
      stored = r.body.data?.decision;
      return reply(r.status, r.body);
    }) as unknown as typeof fetch;
    const out: string[] = [];
    expect(await runCli(args, { env: { BOSS_PASSCODE: "p" }, fetchImpl: through, out: (s: string) => out.push(s), err: () => {} })).toBe(0);
    expect(out[0]).toMatch(/^LOGGED dcn_/);
    expect(await runCli(args, { env: { BOSS_PASSCODE: "p" }, fetchImpl: through, out: (s: string) => out.push(s), err: () => {} })).toBe(0);
    expect(out[1]).toMatch(/^ALREADY LOGGED /);
    expect(stored).toMatchObject({ by: "coordinator", source: "cli", business: "all" });
    expect(await rows(`SELECT id FROM decision`)).toHaveLength(1);
  });
});
