import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import { handlePosting, POSTING_PREFIX } from "../../src/worker/boss/switches/posting";
import { OPERATING_STOP } from "../../src/worker/boss/lib/operatingStop";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { POSTER_CHECKS } from "../../src/shared/boss/switches/posting.mjs";
import socialMap from "../../src/shared/boss/socialMap/manifest.json";
import { readSwitches } from "../../src/worker/boss/switches/read";
import { switchView } from "../../src/worker/boss/routes/switches";

/**
 * THE SENDERS OUTSIDE BOSS OS ASK BEFORE THEY RELEASE ANYTHING (24 Dec 2026). No sign-in, yes or no only,
 * and anything Boss OS cannot read is an error the sender holds on, never a "post".
 */
const ask = (name: string) => handlePosting(env.DB, POSTING_PREFIX + name);

beforeEach(async () => {
  await env.DB.prepare(`DELETE FROM settings WHERE key IN (?, 'posting_held')`).bind(OPERATING_STOP).run();
  await env.DB.prepare(`DELETE FROM switch_reads`).run();
});

describe("the public yes or no", () => {
  it("answers the outer Worker with no session, and keeps the held days after she resumes", async () => {
    const outer = { WP_OS_DB: env.DB, WP_OS_ENV: "local" } as unknown as Env;
    const get = () => handleRequest(new Request("https://boss.sequoiataylor.com/api/public/posting/approvalprep-pins"), outer);
    expect(await (await get()).json()).toEqual({ v: 1, post: true, held: [] });
    await setSetting(env.DB, OPERATING_STOP, "stopped");
    const held = await get();
    expect(held.headers.get("cache-control")).toBe("no-store");
    const said = (await held.json()) as { post: boolean; held: [string, string | null][] };
    expect(said).toMatchObject({ post: false, held: [[expect.any(String), null]] });
    await setSetting(env.DB, OPERATING_STOP, "running");
    const back = (await (await get()).json()) as typeof said;
    expect(back).toMatchObject({ post: true, held: [[said.held[0]![0], expect.any(String)]] });
  });

  it("refuses a name it does not know, and answers an error when it cannot read the switch", async () => {
    expect((await ask("somebody-elses-studio")).status).toBe(404);
    expect((await ask("toString")).status).toBe(404);
    const broken = { prepare: () => { throw new Error("D1 is down"); } } as unknown as D1Database;
    const res = await handlePosting(broken, `${POSTING_PREFIX}clips-studio`);
    expect(res.status).toBe(500);
    expect(await res.json()).not.toHaveProperty("post");
    await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('posting_held', 'garbled', ?)`).bind(Date.now()).run();
    expect((await ask("clips-studio")).status).toBe(500);
  });
});

const item = async (id: string) => (await switchView(env as any)).items.find((i: any) => i.id === id) as any;
const stored = async (key: string) => (await env.DB.prepare(`SELECT value FROM switch_reads WHERE key = ?`).bind(key).first<{ value: string }>())?.value;

describe("reading back what a sender says", () => {
  const site = (header: string | null, status = 200) => async (url: string) => {
    if (url.endsWith("/api/posting-switch")) return new Response("{}", { status, headers: header ? { "x-posting-switch": header } : {} });
    return new Response(`<rss><item><pubDate>${new Date().toUTCString()}</pubDate></item></rss>`, { headers: header ? { "x-posting-switch": header } : {} });
  };
  const feed = socialMap.rows.flatMap((r) => (r.posts.check?.kind === "feed" ? (r.posts.check.feeds ?? []) : []))[0]!;

  it("stores each site's own answer and each feed's, and shows it", async () => {
    const out = await readSwitches({ ...env } as any, Date.now(), site("held"));
    expect(out.errors.posters).toBeUndefined();
    for (const poster of POSTER_CHECKS) expect(await item(`poster:${poster.name}`), poster.name).toMatchObject({ state: "off" });
    expect(await item(`pin:${feed}`)).toMatchObject({ state: "off" });
  });

  it("keeps the old answer and says it could not read, when a site fails or says nothing", async () => {
    const now = Date.now();
    await readSwitches({ ...env } as any, now - 3_600_000, site("held"));
    const before = await stored(`poster:${POSTER_CHECKS[0]!.name}`);
    for (const [n, [header, status]] of ([[null, 200], ["held", 503], ["maybe", 200]] as const).entries()) {
      const out = await readSwitches({ ...env } as any, now + n * 3_600_000, site(header, status));
      expect(out.errors.posters, `${header} ${status}`).toMatch(/Could not read/);
      expect(await stored(`poster:${POSTER_CHECKS[0]!.name}`)).toBe(before);
    }
  });
});
