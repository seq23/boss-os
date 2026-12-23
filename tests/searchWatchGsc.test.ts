import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { dailyViews, gscToken, inspect, listSitemaps, listSites, pacificDay, pagesWithViews, submitSitemap } from "../src/shared/boss/searchWatch/gsc.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const account = JSON.stringify({ client_email: "watch@example.test", private_key: privateKey });
const answers = (body: unknown, status = 200) => ({ fetchImpl: (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch });
const down = { fetchImpl: (async () => { throw new Error("network"); }) as unknown as typeof fetch };

/** Every read, refused and unreachable: each must say so, never answer empty. */
const reads = {
  "the site list": (o: any) => listSites("t", o),
  "a property's views": (o: any) => dailyViews("t", "sc-domain:a.test", "2026-12-01", "2026-12-20", o),
  "pages with a view": (o: any) => pagesWithViews("t", "sc-domain:a.test", "2026-12-01", "2026-12-20", o),
  "a page check": (o: any) => inspect("t", "sc-domain:a.test", "https://a.test/x", o),
  "the sitemap list": (o: any) => listSitemaps("t", "sc-domain:a.test", o),
  "a sitemap resend": (o: any) => submitSitemap("t", "sc-domain:a.test", "https://a.test/sitemap.xml", o),
};

describe("the Search Console reader when Google does not answer", () => {
  it.each(Object.entries(reads))("%s refused or unreachable is not read", async (_name, read) => {
    expect(await read(answers({ error: {} }, 403))).toEqual({ ok: false, why: "HTTP 403" });
    expect(await read(answers({ error: {} }, 429))).toEqual({ ok: false, why: "HTTP 429" });
    expect(await read(down)).toEqual({ ok: false, why: "network" });
  });
  it("no token from a bad key, a refusal or a dead network", async () => {
    expect((await gscToken("", down)).ok).toBe(false);
    expect(await gscToken(account, answers({ error: "invalid_grant" }, 400))).toEqual({ ok: false, why: "token refused (HTTP 400)" });
    expect(await gscToken(account, down)).toEqual({ ok: false, why: "no token: network" });
  });
  it("an account no property is shared with is not an empty list of sites", async () => {
    expect((await listSites("t", answers({ siteEntry: [{ siteUrl: "sc-domain:a.test", permissionLevel: "siteUnverifiedUser" }] }))).ok).toBe(false);
  });
  it("answers days as Google's own", async () => {
    expect(await dailyViews("t", "sc-domain:a.test", "2026-12-01", "2026-12-02", answers({ rows: [{ keys: ["2026-12-01"], impressions: 4 }] })))
      .toEqual({ ok: true, byDate: { "2026-12-01": 4 } });
    // The clock change and the early hours: still Google's Pacific day.
    expect(pacificDay(new Date("2026-11-01T06:30:00Z"))).toBe("2026-10-31");
    expect(pacificDay(new Date("2026-11-02T07:30:00Z"))).toBe("2026-11-01");
  });
});
