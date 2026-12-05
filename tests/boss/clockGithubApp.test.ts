import { env } from "cloudflare:test";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { runCloudClock } from "../../src/worker/boss/cron/dispatch";
import { appToken, pkcs8FromPem, resetAppTokenCache } from "../../src/worker/boss/cron/githubApp";

vi.setConfig({ testTimeout: 60_000 });

/**
 * BOSS OS'S OWN GITHUB QUOTA (4 Dec 2026). The clock starts the boss-os jobs with the boss-os-clock
 * GitHub App's installation token, so her Mac's gh calls cannot spend the quota the clock needs; when
 * the app cannot mint, it falls back to her PAT, so this change can never stop the clock.
 */
const E = env as any;
const DAY = Date.parse("2026-11-23T12:40:30Z"); // a Monday, 06:40 Central

const pem = (label: string, der: Uint8Array) =>
  `-----BEGIN ${label}-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, "$1\n")}\n-----END ${label}-----\n`;

async function rsaKey() {
  const k = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey("pkcs8", k.privateKey)) as ArrayBuffer);
  // A 2048-bit PKCS#8 key is a 26-byte header around the PKCS#1 key GitHub hands out.
  const pkcs1 = pkcs8.slice(26);
  return { pub: k.publicKey, pkcs8, pkcs1 };
}

type Call = { url: string; auth: string };
function github(mint: number, calls: Call[]) {
  return async (url: string, init?: RequestInit) => {
    calls.push({ url, auth: String((init?.headers as any)?.authorization) });
    if (url.includes("/access_tokens")) {
      return mint === 201
        ? Response.json({ token: "app-token", expires_at: new Date(DAY + 3_600_000).toISOString() }, { status: 201 })
        : new Response('{"message":"Bad credentials"}', { status: mint });
    }
    return new Response(null, { status: 204 });
  };
}

beforeEach(() => resetAppTokenCache());

describe("the clock's own GitHub quota", () => {
  it("turns GitHub's PKCS#1 key into the PKCS#8 WebCrypto imports, byte for byte", async () => {
    const { pkcs8, pkcs1 } = await rsaKey();
    expect(pkcs8FromPem(pem("RSA PRIVATE KEY", pkcs1))).toEqual(pkcs8);
    expect(pkcs8FromPem(pem("PRIVATE KEY", pkcs8))).toEqual(pkcs8);
  });

  it("signs a JWT GitHub can verify, for this app, valid under ten minutes", async () => {
    const { pub, pkcs1 } = await rsaKey();
    const calls: Call[] = [];
    const t = await appToken({ ...E, BOSS_CLOCK_GITHUB_APP_ID: "123", BOSS_CLOCK_GITHUB_APP_PRIVATE_KEY: pem("RSA PRIVATE KEY", pkcs1), BOSS_CLOCK_GITHUB_INSTALLATION_ID: "456" }, DAY, github(201, calls));
    expect(t.token).toBe("app-token");
    expect(calls[0]!.url).toBe("https://api.github.com/app/installations/456/access_tokens");
    const jwt = calls[0]!.auth.replace(/^Bearer /, "");
    const [h = "", p = "", s = ""] = jwt.split(".");
    const dec = (x: string) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pub, dec(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
    const claims = JSON.parse(new TextDecoder().decode(dec(p)));
    expect(claims.iss).toBe("123");
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
  });

  it("starts the jobs with the app's token, and mints once for many dispatches", async () => {
    const { pkcs1 } = await rsaKey();
    const calls: Call[] = [];
    const r = await runCloudClock({ ...E, GITHUB_SEQ23_PAT: "her-pat", BOSS_CLOCK_GITHUB_APP_ID: "123", BOSS_CLOCK_GITHUB_APP_PRIVATE_KEY: pem("RSA PRIVATE KEY", pkcs1), BOSS_CLOCK_GITHUB_INSTALLATION_ID: "456" }, DAY, github(201, calls));
    const starts = calls.filter((c) => c.url.endsWith("/dispatches"));
    expect(r.dispatched.length).toBeGreaterThan(0);
    expect(starts.length).toBe(r.dispatched.length);
    expect(starts.every((c) => c.auth === "Bearer app-token")).toBe(true);
    expect(calls.filter((c) => c.url.includes("/access_tokens")).length).toBe(1);
  });

  it("falls back to her PAT when GitHub refuses the app, so the clock never stops", async () => {
    const { pkcs1 } = await rsaKey();
    const calls: Call[] = [];
    const r = await runCloudClock({ ...E, GITHUB_SEQ23_PAT: "her-pat", BOSS_CLOCK_GITHUB_APP_ID: "123", BOSS_CLOCK_GITHUB_APP_PRIVATE_KEY: pem("RSA PRIVATE KEY", pkcs1), BOSS_CLOCK_GITHUB_INSTALLATION_ID: "456" }, DAY + 86_400_000, github(401, calls));
    const starts = calls.filter((c) => c.url.endsWith("/dispatches"));
    expect(r.dispatched.length).toBeGreaterThan(0);
    expect(starts.every((c) => c.auth === "Bearer her-pat")).toBe(true);
  });

  it("a minted app token that GitHub refuses on the dispatch falls back to her PAT (engineering check #660)", async () => {
    const { pkcs1 } = await rsaKey();
    const calls: Call[] = [];
    const refusesApp = async (url: string, init?: RequestInit) => {
      const auth = String((init?.headers as any)?.authorization);
      calls.push({ url, auth });
      if (url.includes("/access_tokens")) return Response.json({ token: "app-token", expires_at: new Date(DAY + 3_600_000).toISOString() }, { status: 201 });
      return auth === "Bearer app-token" ? new Response('{"message":"Resource not accessible by integration"}', { status: 403 }) : new Response(null, { status: 204 });
    };
    const r = await runCloudClock({ ...E, GITHUB_SEQ23_PAT: "her-pat", BOSS_CLOCK_GITHUB_APP_ID: "123", BOSS_CLOCK_GITHUB_APP_PRIVATE_KEY: pem("RSA PRIVATE KEY", pkcs1), BOSS_CLOCK_GITHUB_INSTALLATION_ID: "456" }, DAY + 3 * 86_400_000, refusesApp);
    expect(r.dispatched.length).toBeGreaterThan(0);
    expect(r.failed).toEqual([]);
    expect(calls.some((c) => c.url.endsWith("/dispatches") && c.auth === "Bearer her-pat")).toBe(true);
  });

  it("without the app's keys it uses her PAT and never calls the app endpoint", async () => {
    const calls: Call[] = [];
    await runCloudClock({ ...E, GITHUB_SEQ23_PAT: "her-pat" }, DAY + 2 * 86_400_000, github(201, calls));
    expect(calls.some((c) => c.url.includes("/access_tokens"))).toBe(false);
    expect(calls.filter((c) => c.url.endsWith("/dispatches")).every((c) => c.auth === "Bearer her-pat")).toBe(true);
  });
});
