import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson } from "./helpers";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { handleRequest } from "../../src/worker/index";
import { BRAINS, seedFor } from "../../src/shared/boss/brains/brain.mjs";
import type { Env } from "../../src/worker/env";

/**
 * NOELLE'S PLAYS EDIT on the real route (POST /api/boss/growth/noelle/plays, 5 Dec 2026), against a TEST playbook in
 * the local test database's a-player-mode brain. The machine token only; every edit is one brain revision by Noelle
 * whose note carries her reason; a refused edit writes nothing; the Growth page's "last changed" line reads that log.
 */
const TOKEN = `olt_${"d4".repeat(32)}`;
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;
const post = (body: unknown, auth: string | null = `Bearer ${TOKEN}`) => handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/growth/noelle/plays", {
  method: "POST", headers: { ...(auth ? { authorization: auth } : {}), "content-type": "application/json" }, body: JSON.stringify(body),
}), outer);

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

describe("Noelle's plays edit", () => {
  it("saves the plays as one revision by Noelle, logged with her reason; the Growth page shows them and the edit", async () => {
    const before = await apiJson<any>("/api/growth/playbooks");
    expect(before.body.data.lastPlaysEdit).toBeNull();
    const r = await post({ business: "APM", plays: [PLAY], why: "TEST: 3 clips a week doubled follows", seed: "test-1" });
    expect(r.status).toBe(200);
    const out = (await r.json() as any).data;
    expect(out).toMatchObject({ card: { key: "a-player-mode" }, changed: true, plays: 1 });
    expect(await brain()).toContain("- plays:\n  - TikTok, Reels | TEST coach clips | 3 a week | Flow + Tavus, posted by hand | follows, installs | testing\n- current bet: TEST bet");
    expect(await revs()).toEqual([{ changed_by: "Noelle", note: "Noelle's plays edit on A Player Mode: TEST: 3 clips a week doubled follows" }]);
    const page = await apiJson<any>("/api/growth/playbooks");
    const card = page.body.data.cards.find((c: any) => c.key === "a-player-mode");
    expect(card.plays).toEqual([{ ...PLAY, statusNote: null }]);
    expect(page.body.data.lastPlaysEdit).toMatchObject({ business: "A Player Mode", why: "TEST: 3 clips a week doubled follows" });
    // The same plays again: no second revision.
    expect((await (await post({ business: "a-player-mode", plays: [PLAY], why: "TEST again", seed: "test-2" })).json() as any).data.changed).toBe(false);
    expect(await revs()).toHaveLength(1);
  });

  it("refuses without the machine token, without a reason, with an empty list or a bad play; nothing is written", async () => {
    const md = await brain();
    expect((await post({ business: "a-player-mode", plays: [PLAY], why: "TEST", seed: "s" }, null)).status).toBe(401);
    expect((await post({ business: "a-player-mode", plays: [PLAY], why: "TEST", seed: "s" }, `Bearer olt_${"00".repeat(32)}`)).status).toBe(401);
    expect((await post({ business: "a-player-mode", plays: [PLAY], why: "  ", seed: "s" })).status).toBe(400);
    expect((await post({ business: "a-player-mode", plays: [PLAY], seed: "s" })).status).toBe(400);
    expect((await post({ business: "a-player-mode", plays: [], why: "TEST", seed: "s" })).status).toBe(400);
    expect((await post({ business: "a-player-mode", plays: [{ ...PLAY, status: "someday" }], why: "TEST", seed: "s" })).status).toBe(400);
    expect((await post({ business: "nobody-test", plays: [PLAY], why: "TEST", seed: "s" })).status).toBe(404);
    expect(await brain()).toBe(md);
    expect(await revs()).toEqual([]);
  });
});
