/**
 * BOSS OS'S OWN GITHUB QUOTA (4 Dec 2026). The clock (cron/dispatch.ts) used her personal token
 * (GITHUB_SEQ23_PAT), so a busy hour of gh calls on her Mac could spend the quota the clock needs.
 * The boss-os-clock GitHub App (Actions + Contents write, installed on seq23/boss-os only) has its own
 * 5,000-an-hour quota. This mints its installation token; the clock falls back to the PAT when the
 * app's keys are absent or GitHub refuses the mint, so the change can never stop the clock.
 *
 * The key GitHub gives is PKCS#1 ("BEGIN RSA PRIVATE KEY"); WebCrypto imports only PKCS#8, so the
 * DER is wrapped here (rsaEncryption AlgorithmIdentifier + OCTET STRING), not stored twice.
 */
import type { Env } from "../env";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const API = "https://api.github.com";
let cached: { token: string; until: number; app: string } | null = null;

/** Test hook: forget the cached token. */
export function resetAppTokenCache(): void { cached = null; }

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlJson = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  for (let v = n; v > 0; v >>= 8) out.unshift(v & 0xff);
  return [0x80 | out.length, ...out];
}
const der = (tag: number, body: Uint8Array) => new Uint8Array([tag, ...derLength(body.length), ...body]);

/** PEM (PKCS#1 or PKCS#8) → PKCS#8 DER bytes. */
export function pkcs8FromPem(pem: string): Uint8Array {
  const text = pem.replace(/\\n/g, "\n");
  const body = text.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  if (!/BEGIN RSA PRIVATE KEY/.test(text)) return bytes;
  // PrivateKeyInfo ::= SEQUENCE { version 0, AlgorithmIdentifier rsaEncryption NULL, OCTET STRING pkcs1 }
  const algo = new Uint8Array([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const octet = der(0x04, bytes);
  return der(0x30, new Uint8Array([...version, ...algo, ...octet]));
}

async function appJwt(appId: string, pem: string, now: number): Promise<string> {
  const key = await crypto.subtle.importKey("pkcs8", pkcs8FromPem(pem) as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const iat = Math.floor(now / 1000) - 60;
  const unsigned = `${b64urlJson({ alg: "RS256", typ: "JWT" })}.${b64urlJson({ iat, exp: iat + 540, iss: appId })}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  return `${unsigned}.${b64url(sig)}`;
}

/**
 * The app's installation token, cached until 5 minutes before GitHub's expiry. Null when the app's
 * three keys are not all set or the mint fails (the caller then uses the PAT); `why` says which.
 */
export async function appToken(env: Env, now: number, fetchImpl: Fetch): Promise<{ token: string | null; why: string }> {
  const { BOSS_CLOCK_GITHUB_APP_ID: id, BOSS_CLOCK_GITHUB_APP_PRIVATE_KEY: pem, BOSS_CLOCK_GITHUB_INSTALLATION_ID: inst } = env;
  if (!id || !pem || !inst) return { token: null, why: "app keys not set" };
  if (cached && cached.app === `${id}/${inst}` && cached.until > now) return { token: cached.token, why: "app (cached)" };
  try {
    const jwt = await appJwt(id, pem, now);
    const res = await fetchImpl(`${API}/app/installations/${inst}/access_tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "boss-os-clock" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { token: null, why: `app token refused (${res.status})` };
    const j = (await res.json()) as { token?: string; expires_at?: string };
    if (!j.token) return { token: null, why: "app token missing in GitHub's answer" };
    const expires = Date.parse(j.expires_at ?? "") || now + 60 * 60_000;
    cached = { token: j.token, until: expires - 5 * 60_000, app: `${id}/${inst}` };
    return { token: j.token, why: "app" };
  } catch (err) {
    return { token: null, why: `app token failed: ${String(err instanceof Error ? err.message : err).slice(0, 120)}` };
  }
}
