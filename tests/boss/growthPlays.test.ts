import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, apiJson } from "./helpers";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { handleRequest } from "../../src/worker/index";
import { BRAINS, seedFor } from "../../src/shared/boss/brains/brain.mjs";
import type { Env } from "../../src/worker/env";

/**
 * NOELLE'S PLAYS EDIT on the real route: her strategy edit (POST /api/boss/growth/noelle/strategy) carries the plays, the one
 * route that edits them (engfix #721, 5 Dec 2026: the separate /noelle/plays route is gone). Against a TEST playbook in the
 * local test database's a-player-mode brain. The machine token only; every edit is one brain revision by Noelle whose note
 * names the fields and her reason; a refused edit writes nothing; the Growth page's "last changed" line reads that log.
 */
const TOKEN = `olt_${"d4".repeat(32)}`;
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;
const send = (path: string, body: unknown, auth: string | null = `Bearer ${TOKEN}`) => handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/growth/noelle/${path}`, {
  method: "POST", headers: { ...(auth ? { authorization: auth } : {}), "content-type": "application/json" }, body: JSON.stringify(body),
}), outer);
/** A plays edit through the strategy route: { business, plays, why, seed, ...other strategy fields }. */
const post = ({ business, seed, ...edit }: any, auth?: string | null) => send("strategy", { business, seed, edit }, auth);

const ENTRY = ["## Growth", "", "### A Player Mode", "- key: a-player-mode", "- strategy: TEST strategy", "- channels: tiktok [reel]",
  "- plays:", "  - TikTok | TEST old clips | 1 a week | by hand | follows | live", "- current bet: TEST bet", "- sequoia's notes: none yet", "- paused: no", ""].join("\n");
const PLAY = { channel: "TikTok, Reels", series: "TEST coach clips", cadence: "3 a week", madeBy: "Flow + Tavus, posted by hand", judgedOn: "follows, installs", status: "testing" };
const brain = async () => (await env.DB.prepare(`SELECT body_md FROM brains WHERE slug = 'a-player-mode'`).first<{ body_md: string }>())!.body_md;
const revs = async () => (await env.DB.prepare(`SELECT changed_by, note FROM brain_revisions WHERE slug = 'a-player-mode' ORDER BY changed_at`).all<any>()).results;

beforeEach(async () => {
  await env.DB.exec("DELETE FROM brain_revisions;");
  const b = BRAINS.find((x) => x.slug === "a-player-mode")!;
  await env.DB.prepare(`UPDATE brains SET body_md = ?, updated_at = ?, updated_by = 'seed' WHERE slug = 'a-player-mode'`).bind(`${seedFor(b.slug, b.title).trim()}\n\n${ENTRY}`, Date.now()).run();
  await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
});

describe("Noelle's plays edit, through her strategy edit", () => {
  it("saves the plays as one revision by Noelle, logged with her reason; the Growth page shows them and the edit", async () => {
    const before = await apiJson<any>("/api/growth/playbooks");
    expect(before.body.data.lastPlaysEdit).toBeNull();
    const r = await post({ business: "APM", plays: [PLAY], why: "TEST: 3 clips a week doubled follows", seed: "test-1" });
    expect(r.status).toBe(200);
    const out = (await r.json() as any).data;
    expect(out).toMatchObject({ card: { key: "a-player-mode" }, changed: ["plays"] });
    expect(await brain()).toContain("- plays:\n  - TikTok, Reels | TEST coach clips | 3 a week | Flow + Tavus, posted by hand | follows, installs | testing\n- current bet: TEST bet");
    expect(await revs()).toEqual([{ changed_by: "Noelle", note: "Noelle's weekly strategy edit on A Player Mode: plays (TEST: 3 clips a week doubled follows)" }]);
    const page = await apiJson<any>("/api/growth/playbooks");
    const card = page.body.data.cards.find((c: any) => c.key === "a-player-mode");
    expect(card.plays).toEqual([{ ...PLAY, statusNote: null }]);
    expect(page.body.data.lastPlaysEdit).toMatchObject({ business: "A Player Mode", why: "TEST: 3 clips a week doubled follows" });
    // The same plays again: no second revision.
    expect((await (await post({ business: "a-player-mode", plays: [PLAY], why: "TEST again", seed: "test-2" })).json() as any).data.changed).toEqual([]);
    expect(await revs()).toHaveLength(1);
  });

  it("plays and the current bet in one edit: one brain save, one revision naming both", async () => {
    const r = await post({ business: "a-player-mode", plays: [PLAY], current_bet: "TEST new bet", why: "TEST: one weekly edit", seed: "test-3" });
    expect(r.status).toBe(200);
    expect((await r.json() as any).data.changed).toEqual(["current bet", "plays"]);
    const md = await brain();
    expect(md).toContain("- current bet: TEST new bet");
    expect(md).toContain("  - TikTok, Reels | TEST coach clips | 3 a week");
    expect(await revs()).toEqual([{ changed_by: "Noelle", note: "Noelle's weekly strategy edit on A Player Mode: current bet, plays (TEST: one weekly edit)" }]);
    expect((await apiJson<any>("/api/growth/playbooks")).body.data.lastPlaysEdit).toMatchObject({ business: "A Player Mode", why: "TEST: one weekly edit" });
  });

  it("a strategy edit that leaves the plays alone is not a plays edit, even when its reason says plays", async () => {
    expect((await post({ business: "a-player-mode", current_bet: "TEST other bet", why: "TEST: the plays can wait", seed: "test-4" })).status).toBe(200);
    expect(await revs()).toHaveLength(1);
    expect((await apiJson<any>("/api/growth/playbooks")).body.data.lastPlaysEdit).toBeNull();
  });

  it("the old plays route is gone: 404 to her session, locked to the machine token (no longer a machine path); nothing written", async () => {
    const md = await brain();
    const body = { business: "a-player-mode", plays: [PLAY], why: "TEST", seed: "s" };
    expect((await api("/api/growth/noelle/plays", { method: "POST", body })).status).toBe(404);
    expect((await send("plays", body)).status).toBe(401);
    expect(await brain()).toBe(md);
    expect(await revs()).toEqual([]);
  });

  it("refuses without the machine token, without a reason, with an empty list or a bad play; nothing is written", async () => {
    const md = await brain();
    expect((await post({ business: "a-player-mode", plays: [PLAY], why: "TEST", seed: "s" }, null)).status).toBe(401);
    expect((await post({ business: "a-player-mode", plays: [PLAY], why: "TEST", seed: "s" }, `Bearer olt_${"00".repeat(32)}`)).status).toBe(401);
    expect((await post({ business: "a-player-mode", plays: [PLAY], why: "  ", seed: "s" })).status).toBe(400);
    expect((await post({ business: "a-player-mode", plays: [PLAY], seed: "s" })).status).toBe(400);
    expect((await post({ business: "a-player-mode", plays: [], why: "TEST", seed: "s" })).status).toBe(400);
    expect((await post({ business: "a-player-mode", plays: [{ ...PLAY, status: "someday" }], why: "TEST", seed: "s" })).status).toBe(400);
    // A bad play beside a good strategy change: the whole edit is refused, the bet is not saved either.
    expect((await post({ business: "a-player-mode", plays: [{ ...PLAY, cadence: "" }], current_bet: "TEST half", why: "TEST", seed: "s" })).status).toBe(400);
    expect((await post({ business: "nobody-test", plays: [PLAY], why: "TEST", seed: "s" })).status).toBe(404);
    expect(await brain()).toBe(md);
    expect(await revs()).toEqual([]);
  });

  it("an unread brain: 503, nothing saved", async () => {
    await env.DB.prepare(`UPDATE brains SET slug = 'a-player-mode-hidden' WHERE slug = 'a-player-mode'`).run();
    try {
      const r = await post({ business: "a-player-mode", plays: [PLAY], why: "TEST", seed: "s" });
      expect(r.status).toBe(503);
      expect(await revs()).toEqual([]);
    } finally {
      await env.DB.prepare(`UPDATE brains SET slug = 'a-player-mode' WHERE slug = 'a-player-mode-hidden'`).run();
    }
  });
});
