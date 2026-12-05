/**
 * NOELLE'S REPLIES ON THE WORKER (29 Nov 2026, the owner's approved plan step 9). Drafts in through the machine token,
 * one per thread ever, read by the model check (a fake here: production asks a free route); Wednesday books Sunday
 * 10:00 Central on her calendar with one morning line; the batch page and its buttons are her session's only; Sunday
 * night carries once, then drops; Threads posts stay under 3 a day an account. Each case fails without its fix.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { setReplyChecker, recordDrafts, bookSitting, closeSitting, nextThreadsDraft, markPosted, releaseThreadsDraft } from "../../src/worker/boss/growth/replies";
import { api } from "./helpers";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";

const TOKEN = `olt_${"a7".repeat(32)}`;
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;
const machine = (path: string, body?: unknown, auth: string | null = `Bearer ${TOKEN}`) => handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/growth${path}`, {
  method: body === undefined ? "GET" : "POST",
  headers: { ...(auth ? { authorization: auth } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}), outer);
const draft = (i: number, o: Record<string, unknown> = {}) => ({ platform: "reddit", account: "founder", business: "approvalprep", place: `r/sub${i}`,
  thread_url: `https://www.reddit.com/r/sub${i}/comments/t${i}/q`, thread_title: `Question ${i}`, thread_age_days: 10, why_seen: `Google #${i} for 'dispute letter'`,
  google_rank: i, draft_text: `An honest answer number ${i}.`, ...o });
const rows = async (sql: string, ...b: unknown[]) => ((await env.DB.prepare(sql).bind(...b).all<any>()).results ?? []);
const WED = Date.parse("2026-12-02T18:00:00Z"); // Wednesday, Central noon
const SUN_NIGHT = Date.parse("2026-12-07T04:05:00Z"); // Sunday 22:05 Central

beforeEach(async () => {
  await env.DB.exec(`DELETE FROM reply_drafts; DELETE FROM noelle_actions;`);
  await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
  setReplyChecker(async (_env, { draft: d }) => (/promise|guaranteed/i.test(d.draft_text) ? { verdict: "fail", reasons: ["promises a result (CROA)"] } : { verdict: "pass", reasons: [] }));
});
afterEach(() => setReplyChecker(null));

describe("drafts in", () => {
  it("the machine token only; one per thread ever; the check decides checked or refused; a check that cannot be read leaves it drafted", async () => {
    expect((await machine("/noelle/replies", { drafts: [draft(1)] }, null)).status).toBe(401);
    const r = await (await machine("/noelle/replies", { run: "noelle-x", drafts: [draft(1), draft(2, { draft_text: "Guaranteed 100 points." }), draft(3, { account: "spambot" })] })).json() as any;
    expect(r.data).toMatchObject({ written: 2, checked: 1 });
    expect(r.data.refused.map((x: any) => x.why).join("\n")).toMatch(/account on reddit[\s\S]*check failed it: promises a result/);
    expect((await rows(`SELECT status FROM reply_drafts ORDER BY google_rank`)).map((x) => x.status)).toEqual(["checked", "refused"]);
    const again = await recordDrafts(env as any, { drafts: [draft(1, { draft_text: "a second go" })] });
    expect(again.written).toBe(0);
    expect(again.refused[0]!.why).toMatch(/one per thread, ever/);
    setReplyChecker(async () => null);
    await recordDrafts(env as any, { drafts: [draft(9)] });
    expect((await rows(`SELECT status FROM reply_drafts WHERE google_rank = 9`))[0].status).toBe("drafted");
    await expect(recordDrafts(env as any, { drafts: Array.from({ length: 21 }, (_, i) => draft(100 + i)) })).rejects.toThrow(/REPLY_CAP/);
  });
});

describe("Wednesday books Sunday 10:00 Central", () => {
  it("fewer than 4 checked threads: skipped, nothing on her calendar, one ledger row", async () => {
    await recordDrafts(env as any, { drafts: [draft(1), draft(2), draft(3)] });
    const puts: any[] = [];
    const line = await bookSitting(env as any, WED, async (i) => { puts.push(i); return { ok: true, eventId: "x" }; });
    expect(line).toMatch(/skipped this week \(3 threads/);
    expect(puts).toEqual([]);
    expect((await rows(`SELECT item FROM noelle_actions WHERE kind = 'reply'`))[0].item).toMatch(/^skipped 2026-12-06: 3 threads/);
  });
  it("4 or more: one block on her calendar at 16:00 UTC Sunday, rows booked, a line with the batch page", async () => {
    await recordDrafts(env as any, { drafts: [draft(1), draft(2), draft(3), draft(4, { account: "approvalprep" }), draft(5, { account: "keepmyproof", business: "keepmyproof" })] });
    const puts: any[] = [];
    const line = await bookSitting(env as any, WED, async (i) => { puts.push(i); return { ok: true, eventId: i.eventId }; });
    expect(puts).toHaveLength(1);
    expect(new Date(puts[0].start).toISOString()).toBe("2026-12-06T16:00:00.000Z");
    expect(puts[0]!.eventId).toBe("rsit20261206");
    expect(puts[0]!.title).toMatch(/^Reddit sitting — 5 replies, ~\d+ min$/);
    expect(line).toMatch(/Sunday 2026-12-06 at 10:00 Central: 5 replies from 3 accounts[\s\S]*https:\/\/boss\.sequoiataylor\.com\/api\/boss\/growth\/replies\/sitting\/2026-12-06/);
    expect((await rows(`SELECT DISTINCT status, sitting_day FROM reply_drafts`))).toEqual([{ status: "booked", sitting_day: "2026-12-06" }]);
  });
  it("her calendar refusing is a named stop and nothing is marked booked", async () => {
    await recordDrafts(env as any, { drafts: [1, 2, 3, 4].map((i) => draft(i, { account: ["founder", "approvalprep", "keepmyproof", "founder"][i - 1] })) });
    await expect(bookSitting(env as any, WED, async () => ({ ok: false, why: "calendar down" }))).rejects.toThrow(/SITTING_NOT_BOOKED/);
    expect((await rows(`SELECT status FROM reply_drafts WHERE status = 'booked'`))).toEqual([]);
  });
});

describe("the batch page and her buttons", () => {
  it("her session sees every reply; Posted takes a real permalink and writes a ledger receipt; Skip marks it; the machine token cannot press them", async () => {
    await recordDrafts(env as any, { drafts: [draft(1), draft(2), draft(3), draft(4, { account: "approvalprep" })] });
    await bookSitting(env as any, WED, async (i) => ({ ok: true, eventId: i.eventId }));
    const page = await api("/api/growth/replies/sitting/2026-12-06");
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("An honest answer number 1.");
    expect(html).toContain('action="/api/boss/growth/replies/');
    const [first, second] = await rows(`SELECT id FROM reply_drafts ORDER BY google_rank`);
    expect((await handleForm(`/api/growth/replies/${first.id}/posted`, { permalink: "not a link" })).status).toBe(400);
    expect((await handleForm(`/api/growth/replies/${first.id}/posted`, { permalink: "https://www.reddit.com/r/sub1/comments/t1/q/abc123/" })).status).toBe(303);
    expect((await handleForm(`/api/growth/replies/${second.id}/skip`, {})).status).toBe(303);
    expect((await rows(`SELECT status FROM reply_drafts WHERE id IN (?, ?) ORDER BY google_rank`, first.id, second.id)).map((x) => x.status)).toEqual(["posted", "skipped"]);
    expect((await rows(`SELECT item FROM noelle_actions WHERE kind = 'reply' AND channel = 'reddit'`))[0].item).toBe("https://www.reddit.com/r/sub1/comments/t1/q/abc123/");
    expect((await machine(`/replies/${first.id}/skip`, {})).status).toBe(401);
  });
});

/** A form POST through the real Worker with her session (helpers.api sends JSON only). */
async function handleForm(path: string, data: Record<string, string>) {
  const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
  const worker = (await import("../../src/worker/boss/index")).default;
  const { sessionFingerprint } = await import("../../src/worker/boss/auth");
  const token = `ses_form${Math.random().toString(36).slice(2, 10)}`;
  await env.SESSIONS.put(`session:${token}`, JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(env as any) }));
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test${path}`, { method: "POST", headers: { cookie: `boss_session=${token}`, "content-type": "application/x-www-form-urlencoded", origin: "https://boss.test" }, body: new URLSearchParams(data).toString(), redirect: "manual" }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("Sunday night closes the sitting", () => {
  it("not posted: carried once (back to checked), the second time dropped; skipped: dropped; each with a ledger row", async () => {
    await recordDrafts(env as any, { drafts: [draft(1), draft(2), draft(3), draft(4, { account: "approvalprep" })] });
    await bookSitting(env as any, WED, async (i) => ({ ok: true, eventId: i.eventId }));
    const [a, b] = await rows(`SELECT id FROM reply_drafts ORDER BY google_rank`);
    await env.DB.prepare(`UPDATE reply_drafts SET status = 'skipped' WHERE id = ?`).bind(b.id).run();
    await env.DB.prepare(`UPDATE reply_drafts SET carried_count = 1 WHERE google_rank = 3`).run();
    const r = await closeSitting(env as any, SUN_NIGHT);
    expect(r).toEqual({ carried: 2, dropped: 2 });
    expect((await rows(`SELECT status, carried_count, reason FROM reply_drafts WHERE id = ?`, a.id))[0]).toMatchObject({ status: "checked", carried_count: 1, reason: "carried from 2026-12-06" });
    expect((await rows(`SELECT status, reason FROM reply_drafts WHERE id = ?`, b.id))[0]).toMatchObject({ status: "dropped", reason: "skipped at the sitting" });
    expect((await rows(`SELECT status FROM reply_drafts WHERE google_rank = 3`))[0].status).toBe("dropped");
    expect((await rows(`SELECT COUNT(*) AS n FROM noelle_actions WHERE kind = 'reply' AND (item LIKE 'carried:%' OR item LIKE 'dropped:%')`))[0].n).toBe(4);
  });
});

describe("Threads by the API: 3 a day an account, only checked drafts with a post id", () => {
  it("hands out the next one under the cap, and an API post is recorded only for a checked Threads draft", async () => {
    const t = (i: number) => draft(i, { platform: "threads", account: "peacebestill", business: "peace-be-still", place: "faith", thread_url: `https://www.threads.net/@x/post/p${i}`, reply_to_id: `1800000000${i}` });
    await recordDrafts(env as any, { drafts: [1, 2, 3, 4].map(t) });
    for (let i = 0; i < 3; i++) {
      const d = await nextThreadsDraft(env as any);
      expect(d).not.toBe(null);
      await markPosted(env as any, d!.id, `https://www.threads.net/@peacebestill/post/x${i}`, "api");
    }
    expect(await nextThreadsDraft(env as any)).toBe(null); // the 4th waits for tomorrow
    const reddit = await recordDrafts(env as any, { drafts: [draft(50)] });
    expect(reddit.checked).toBe(1);
    const [rd] = await rows(`SELECT id FROM reply_drafts WHERE google_rank = 50`);
    await expect(markPosted(env as any, rd.id, "https://www.reddit.com/r/x/comments/1/y", "api")).rejects.toThrow(/REPLY_STATE/); // the API never posts Reddit
  });

  it("claims a draft before it is published: two ticks never get the same reply (engineering check #631)", async () => {
    const t = (i: number) => draft(i, { platform: "threads", account: "approvalprep", business: "approvalprep", place: "faith", thread_url: `https://www.threads.net/@x/post/q${i}`, reply_to_id: `1900000000${i}` });
    await recordDrafts(env as any, { drafts: [61].map(t) });
    const [a, b] = await Promise.all([nextThreadsDraft(env as any), nextThreadsDraft(env as any)]);
    expect([a, b].filter(Boolean).length).toBe(1); // one winner, never two
    expect(await nextThreadsDraft(env as any)).toBe(null); // claimed and unposted: not handed out again
    const won = (a ?? b)!;
    expect((await releaseThreadsDraft(env as any, won.id)).released).toBe(true); // a clean refusal frees it
    expect((await nextThreadsDraft(env as any))?.id).toBe(won.id);
  });
});
