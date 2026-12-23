/**
 * a10, the PageSpeed check: a score only when Google gave all three, signed in as the service account.
 * A refused login, a used-up quota or a missing score is "not checked" with the reason, never a pass.
 */
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pageSpeed, serviceToken, PSI_SCOPE } from "../src/shared/boss/searchReadiness/pagespeed.mjs";
import { CHECKS } from "../src/shared/boss/searchReadiness/audit.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const KEY = JSON.stringify({ client_email: "bot@example.test", private_key: privateKey });
const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
const LOGIN = { ok: true as const, token: "test-token" };
const lighthouse = (performance: number | null, seo = 1, accessibility = 0.97) => ({ lighthouseResult: { categories: { performance: { score: performance }, seo: { score: seo }, accessibility: { score: accessibility } } } });
const MINIMA = { performance: 90, seo: 90, accessibility: 95 };
const check = (psi: unknown) => (CHECKS as any).lighthouse_mobile({ psi }, MINIMA);

describe("a10: PageSpeed signed in as the service account", () => {
  it("asks for an openid token and sends it", async () => {
    let asked: any;
    const token = await serviceToken(KEY, PSI_SCOPE, "Search Console", (async (_url: string, init: any) => {
      asked = JSON.parse(Buffer.from(new URLSearchParams(init.body).get("assertion")!.split(".")[1], "base64url").toString());
      return new Response(JSON.stringify({ access_token: "test-token" }), { status: 200 });
    }) as typeof fetch);
    expect(asked.scope).toBe("openid");
    expect(token).toEqual(LOGIN);
    let sent = "", url = "";
    const got = await pageSpeed("example.test", token, (async (u: string, init: any) => { url = u; sent = init.headers.authorization; return new Response(JSON.stringify(lighthouse(0.93)), { status: 200 }); }) as typeof fetch);
    expect(sent).toBe("Bearer test-token");
    expect(url).toContain("strategy=mobile");
    expect(got).toEqual({ ok: true, scores: { performance: 93, seo: 100, accessibility: 97 } });
    expect(check(got).status).toBe("pass");
    expect(check(await pageSpeed("example.test", LOGIN, answer(200, lighthouse(0.5)))).status).toBe("fail");
  });

  it("says not checked, with the reason, when the login is refused, the quota is out or a score is missing", async () => {
    const refused = await serviceToken(KEY, PSI_SCOPE, "Search Console", answer(400, { error: "invalid_grant" }));
    expect(refused).toEqual({ ok: false, why: "Search Console token refused (400)" });
    const cases: [unknown, RegExp][] = [
      [await pageSpeed("example.test", refused, answer(200, lighthouse(1))), /token refused \(400\)/],
      [await pageSpeed("example.test", await serviceToken(undefined, PSI_SCOPE, "Search Console"), answer(200, lighthouse(1))), /no Search Console key/],
      [await pageSpeed("example.test", LOGIN, answer(429, { error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for project 123456789012" } })), /answered 429 \(RESOURCE_EXHAUSTED Quota exceeded for project \(number\)\)/],
      [await pageSpeed("example.test", LOGIN, answer(403, { error: { status: "PERMISSION_DENIED", message: "API not enabled" } })), /answered 403 \(PERMISSION_DENIED/],
      [await pageSpeed("example.test", LOGIN, (async () => { throw new Error("offline"); }) as typeof fetch), /did not answer/],
      [await pageSpeed("example.test", LOGIN, answer(200, lighthouse(null))), /without a performance score/],
      [await pageSpeed("example.test", LOGIN, answer(200, { lighthouseResult: { runtimeError: { code: "NO_FCP" }, ...lighthouse(0).lighthouseResult } })), /could not measure the page \(NO_FCP\)/],
    ];
    for (const [got, why] of cases) {
      const row = check(got);
      expect(row.status).toBe("not_checked");
      expect(row.detail).toMatch(why);
    }
  });
});
