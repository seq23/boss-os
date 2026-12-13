import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { handleRequest } from "../../src/worker/index";
import { BRAINS, seedFor } from "../../src/shared/boss/brains/brain.mjs";
import { dayIdInZone } from "../../src/shared/boss/timezone";
import type { Env } from "../../src/worker/env";

/**
 * NOELLE'S BRAIN WRITE on the real route (POST /api/boss/growth/noelle/brain, Open Loops 790zyz, 5 Dec 2026), against a
 * TEST playbook in the local test database's a-player-mode brain: the machine token only; every write is one revision by
 * Noelle through the brains' one save path; every refusal is a 400 with its NAMED STOP and writes nothing; an unread brain
 * is a 503, never a write. The rules themselves are tests/noelleBrainWrite.test.ts. Invented fixtures only.
 */
const TOKEN = `olt_${"e5".repeat(32)}`;
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;
const post = (body: unknown, auth: string | null = `Bearer ${TOKEN}`) => handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/growth/noelle/brain", {
  method: "POST", headers: { ...(auth ? { authorization: auth } : {}), "content-type": "application/json" }, body: JSON.stringify(body),
}), outer);
const ENTRY = ["## Growth", "", "### A Player Mode", "- key: a-player-mode", "- strategy: TEST strategy", "- channels: tiktok [reel]",
  "- current bet: TEST bet", "- sequoia's notes: none yet", ""].join("\n");
const brain = async () => (await env.DB.prepare(`SELECT body_md FROM brains WHERE slug = 'a-player-mode'`).first<{ body_md: string }>())!.body_md;
const revs = async () => (await env.DB.prepare(`SELECT slug, changed_by, note FROM brain_revisions ORDER BY changed_at`).all<any>()).results;
let start = "";

beforeEach(async () => {
  await env.DB.exec("DELETE FROM brain_revisions;");
  const b = BRAINS.find((x) => x.slug === "a-player-mode")!;
  start = `${seedFor(b.slug, b.title).trim()}\n\n${ENTRY}`;
  await env.DB.prepare(`UPDATE brains SET body_md = ?, updated_at = ?, updated_by = 'seed' WHERE slug = 'a-player-mode'`).bind(start, Date.now()).run();
  await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
});

describe("Noelle's brain write, on the real route", () => {
  it("adds her open question as one revision by Noelle", async () => {
    const r = await post({ slug: "a-player-mode", section: "Open questions", text: "Does TEST search peak in June?" });
    expect(r.status).toBe(200);
    expect((await r.json() as any).data).toMatchObject({ slug: "a-player-mode", section: "Open questions", note: "Noelle added 1 open question" });
    expect(await brain()).toContain(`- ${dayIdInZone(Date.now())} (Noelle): Does TEST search peak in June?`);
    expect(await revs()).toEqual([{ slug: "a-player-mode", changed_by: "Noelle", note: "Noelle added 1 open question" }]);
  });

  it("writes her own Growth field and a Numbers row of hers", async () => {
    expect((await post({ slug: "a-player-mode", section: "Growth/APM/rival notes", text: "TEST rival line" })).status).toBe(200);
    expect((await post({ slug: "a-player-mode", section: "Numbers", text: "| TEST follows | follows a week | TEST app | 40 |" })).status).toBe(200);
    const md = await brain();
    expect(md).toContain("- sequoia's notes: none yet\n- rival notes: TEST rival line");
    expect(md).toContain("| TEST follows | follows a week | Noelle — TEST app | 40 |");
    expect((await revs()).map((r: any) => r.changed_by)).toEqual(["Noelle", "Noelle"]);
  });

  it("refuses Settled decisions, a playbook field, a private brain and a confidential mark, writing nothing", async () => {
    for (const [body, stop] of [
      [{ slug: "a-player-mode", section: "Settled decisions", text: "- 2026-12-05 — TEST — TEST" }, "PRIVATE_SECTION"],
      [{ slug: "a-player-mode", section: "History (superseded)", text: "TEST" }, "PRIVATE_SECTION"],
      [{ slug: "a-player-mode", section: "Growth/APM/strategy", text: "TEST new strategy" }, "HER_FIELD"],
      [{ slug: "personal", section: "Open questions", text: "TEST" }, "PRIVATE_BRAIN"],
      [{ slug: "west-peek-ventures", section: "Numbers", text: "| a | b | c | 1 |" }, "PRIVATE_BRAIN"],
      [{ slug: "a-player-mode", section: "Open questions", text: "<!-- confidential -->TEST<!-- /confidential -->" }, "CONFIDENTIAL_TEXT"],
      [{ slug: "a-player-mode", section: "Open questions", text: 7 }, "WRITE_EMPTY"],
    ] as const) {
      const r = await post(body);
      expect(r.status).toBe(400);
      expect(JSON.stringify(await r.json())).toContain(`NAMED STOP [${stop}]`);
    }
    expect(await brain()).toBe(start);
    expect(await revs()).toEqual([]);
  });

  it("is locked without the machine token", async () => {
    expect((await post({ slug: "a-player-mode", section: "Open questions", text: "TEST?" }, null)).status).toBe(401);
    expect((await post({ slug: "a-player-mode", section: "Open questions", text: "TEST?" }, "Bearer olt_wrong")).status).toBe(401);
    expect(await revs()).toEqual([]);
  });

  it("an unread brain is a 503 and no write", async () => {
    await env.DB.prepare(`DELETE FROM brains WHERE slug = 'a-player-mode'`).run();
    const r = await post({ slug: "a-player-mode", section: "Open questions", text: "TEST?" });
    expect(r.status).toBe(503);
    expect(JSON.stringify(await r.json())).toContain("NAMED STOP [BRAIN_UNREAD]");
    expect(await revs()).toEqual([]);
  });
});
