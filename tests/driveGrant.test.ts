/**
 * SIMONE'S PERSONAL DRIVE PERMISSION, IN ONE SIGN-IN (16 Dec 2026, moving Simone off the Mac).
 *
 * `npm run drive:grant` (scripts/ops/drive-grant.mjs) runs the same loopback flow as `npm run gmail:grant`
 * against a REAL 127.0.0.1 server and a mocked Google. These tests hold: exactly drive.metadata.readonly is asked
 * for and accepted; only PERSONAL_DRIVE_REFRESH_TOKEN is saved, once, after its own refresh worked; another account,
 * a wider scope, the Drive API off or an outage all end in a named stop with nothing saved; no token or address is
 * printed; and her read-only Gmail grant must come first and still renew afterwards.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GrantStop, READONLY } from "../scripts/ops/gmail-grant.mjs";
import { DRIVE_METADATA, driveToken, runDriveGrant } from "../scripts/ops/drive-grant.mjs";

const OWNER = "owner.fixture@gmail.example";
const V = {
  clientId: "1234-fixture.apps.googleusercontent.com",
  clientSecret: "GOCSPX-fixture-client-secret",
  gmailRefresh: "1//fixture-gmail-refresh-token",
  driveRefresh: "1//fixture-drive-refresh-token",
  access: "ya29.fixture-access-token-value",
  code: "4/fixture-authorization-code",
};
const ENV = {
  TONI_GMAIL_CLIENT_ID: V.clientId,
  TONI_GMAIL_CLIENT_SECRET: V.clientSecret,
  TONI_GMAIL_REFRESH_TOKEN: V.gmailRefresh,
  BOSS_NOTIFY_TO: `You <${OWNER.toUpperCase()}>`,
};
const TOKEN_SHAPED = /ya29\.|1\/\/|GOCSPX-|4\/fixture|fixture-(?:gmail|drive|access|client-secret|authorization)/;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type GoogleOpts = {
  scope?: string; driveRefreshScope?: string; gmailRefreshScope?: string; address?: string;
  about?: number; exchange?: number; driveRefresh?: number; down?: boolean;
};

/** A mocked Google: the token endpoint (code and both refresh grants) and Drive's about. */
function google(o: GoogleOpts = {}) {
  const { scope = DRIVE_METADATA, driveRefreshScope = DRIVE_METADATA, gmailRefreshScope = READONLY, address = OWNER, about = 200, exchange = 200, driveRefresh = 200, down = false } = o;
  const calls: { url: string; body: string }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const body = String(init?.body ?? "");
    calls.push({ url: String(url), body });
    if (down) throw new TypeError("fetch failed");
    if (String(url) === "https://oauth2.googleapis.com/token") {
      const p = new URLSearchParams(body);
      if (p.get("grant_type") === "authorization_code") {
        return exchange === 200
          ? json({ access_token: V.access, refresh_token: V.driveRefresh, scope, token_type: "Bearer", expires_in: 3599 })
          : json({ error: "invalid_grant" }, exchange);
      }
      if (p.get("refresh_token") === V.driveRefresh) {
        return driveRefresh === 200 ? json({ access_token: V.access, scope: driveRefreshScope, expires_in: 3599 }) : json({ error: "invalid_grant" }, driveRefresh);
      }
      if (p.get("refresh_token") === V.gmailRefresh) return json({ access_token: V.access, scope: gmailRefreshScope, expires_in: 3599 });
      return json({ error: "invalid_grant" }, 400);
    }
    if (String(url).startsWith("https://www.googleapis.com/drive/v3/about")) {
      if (about === 403) return json({ error: { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } }, 403);
      return about === 200 ? json({ user: { emailAddress: address } }) : json({}, about);
    }
    throw new Error(`unexpected request to ${url}`);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

/** Plays Google's redirect back to the loopback server, as her browser would. */
function browser() {
  const seen: { url?: URL; page?: string; done?: Promise<void> } = {};
  const open = (url: string) => (seen.done = (async () => {
    seen.url = new URL(url);
    const redirect = seen.url.searchParams.get("redirect_uri")!;
    const q = new URLSearchParams({ state: seen.url.searchParams.get("state")!, code: V.code, scope: DRIVE_METADATA });
    seen.page = await (await fetch(`${redirect}/?${q}`)).text();
  })());
  return { open, seen };
}

async function grant({ env = ENV, googleOpts = {} as GoogleOpts } = {}) {
  const g = google(googleOpts);
  const lines: string[] = [];
  const save = vi.fn(async () => {});
  const nav = browser();
  let error: unknown = null;
  try {
    await runDriveGrant({ env, fetchImpl: g.fetchImpl, openBrowser: nav.open, save, say: (l) => lines.push(l), timeoutMs: 5_000 });
  } catch (e) { error = e; }
  await nav.seen.done?.catch(() => {});
  const output = [...lines, error instanceof Error ? error.message : "", nav.seen.page ?? ""].join("\n");
  return { save, error, output, seen: nav.seen, calls: g.calls };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("npm run drive:grant (scripts/ops/drive-grant.mjs)", () => {
  it("asks Google for drive.metadata.readonly alone, with PKCE, and saves only the Drive key, once, printing no token or address", async () => {
    const { save, error, output, seen } = await grant();
    expect(error).toBeNull();
    const url = seen.url!;
    expect(url.searchParams.get("scope")).toBe(DRIVE_METADATA);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ PERSONAL_DRIVE_REFRESH_TOKEN: V.driveRefresh });
    expect(output).toMatch(/can't open, change, share or delete/);
    expect(output).not.toMatch(TOKEN_SHAPED);
    expect(output.toLowerCase()).not.toContain(OWNER);
  });

  it("the new key's own refresh runs before the save, and her Gmail grant is re-checked after it", async () => {
    const g = google();
    const nav = browser();
    const order: string[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const p = new URLSearchParams(String(init?.body ?? ""));
      order.push(p.get("refresh_token") === V.driveRefresh ? "drive-refresh" : p.get("refresh_token") === V.gmailRefresh ? "gmail-refresh" : String(url));
      return g.fetchImpl(url, init);
    }) as unknown as typeof fetch;
    await runDriveGrant({ env: ENV, fetchImpl, openBrowser: nav.open, save: async () => { order.push("save"); }, say: () => {}, timeoutMs: 5_000 });
    expect(order.filter((s) => s === "save")).toHaveLength(1);
    expect(order.indexOf("drive-refresh")).toBeGreaterThan(-1);
    expect(order.indexOf("save")).toBeGreaterThan(order.indexOf("drive-refresh"));
    expect(order.indexOf("gmail-refresh")).toBeGreaterThan(order.indexOf("save"));
  });

  it("without her read-only Gmail grant it stops before the browser opens", async () => {
    const opened = vi.fn();
    const save = vi.fn();
    const { TONI_GMAIL_REFRESH_TOKEN: _gone, ...env } = ENV;
    await expect(runDriveGrant({ env, fetchImpl: google().fetchImpl, openBrowser: opened, save, say: () => {}, timeoutMs: 1_000 }))
      .rejects.toMatchObject({ code: "READ_GRANT_FIRST" });
    expect(opened).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("another Google account is refused and nothing is saved", async () => {
    const { save, error, output } = await grant({ googleOpts: { address: "someone@business.example" } });
    expect((error as GrantStop).code).toBe("WRONG_ACCOUNT");
    expect(save).not.toHaveBeenCalled();
    expect(output).not.toContain("business.example");
  });

  it("any scope but exactly drive.metadata.readonly is refused and nothing is saved", async () => {
    for (const scope of [`${DRIVE_METADATA} https://www.googleapis.com/auth/drive`, "https://www.googleapis.com/auth/drive.readonly", `${DRIVE_METADATA} ${READONLY}`, ""]) {
      const { save, error } = await grant({ googleOpts: { scope } });
      expect((error as GrantStop).code, scope).toBe("NOT_EXACT_SCOPE");
      expect(save).not.toHaveBeenCalled();
    }
  });

  it("a refresh that comes back wider or refused is stopped before the save", async () => {
    for (const googleOpts of [{ driveRefreshScope: "https://www.googleapis.com/auth/drive" }, { driveRefresh: 400 }]) {
      const { save, error } = await grant({ googleOpts });
      expect((error as GrantStop).code).toBe("GRANT_DID_NOT_REFRESH");
      expect(save).not.toHaveBeenCalled();
    }
  });

  it("outage: Google down, a refused code, Drive's profile failing or the Drive API off all stop with nothing saved", async () => {
    for (const [googleOpts, code] of [
      [{ down: true }, "GOOGLE_UNREACHABLE"], [{ exchange: 400 }, "SIGN_IN_REFUSED"],
      [{ about: 500 }, "PROFILE_UNREADABLE"], [{ about: 403 }, "DRIVE_API_OFF"],
    ] as const) {
      const { save, error, output } = await grant({ googleOpts });
      expect((error as GrantStop).code, code).toBe(code);
      expect(save).not.toHaveBeenCalled();
      expect(output).not.toMatch(TOKEN_SHAPED);
    }
  });

  it("names it when her Gmail grant stops renewing as read-only after the save", async () => {
    const { save, error } = await grant({ googleOpts: { gmailRefreshScope: "https://www.googleapis.com/auth/gmail.modify" } });
    expect(save).toHaveBeenCalledTimes(1);
    expect((error as GrantStop).code).toBe("READ_GRANT_CHANGED");
  });
});

describe("driveToken (what a job off the Mac uses)", () => {
  const env = { TONI_GMAIL_CLIENT_ID: V.clientId, TONI_GMAIL_CLIENT_SECRET: V.clientSecret, PERSONAL_DRIVE_REFRESH_TOKEN: V.driveRefresh };

  it("returns an access token only for exactly drive.metadata.readonly", async () => {
    await expect(driveToken({ env, fetchImpl: google().fetchImpl })).resolves.toBe(V.access);
    await expect(driveToken({ env, fetchImpl: google({ driveRefreshScope: "https://www.googleapis.com/auth/drive" }).fetchImpl }))
      .rejects.toMatchObject({ code: "DRIVE_GRANT_WRONG_SCOPE" });
  });

  it("names a missing, refused or unreachable grant", async () => {
    await expect(driveToken({ env: { ...env, PERSONAL_DRIVE_REFRESH_TOKEN: "" }, fetchImpl: google().fetchImpl })).rejects.toMatchObject({ code: "NO_DRIVE_GRANT" });
    await expect(driveToken({ env, fetchImpl: google({ driveRefresh: 401 }).fetchImpl })).rejects.toMatchObject({ code: "DRIVE_GRANT_EXPIRED" });
    await expect(driveToken({ env, fetchImpl: google({ down: true }).fetchImpl })).rejects.toMatchObject({ code: "GOOGLE_UNREACHABLE" });
  });
});
