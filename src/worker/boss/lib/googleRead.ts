/**
 * THE WORKER'S ONE GOOGLE READ SEAM (29 Nov 2026). A gmail.readonly token for one inbox Boss OS
 * reads, and a Gmail GET that keeps Google's own reason when it refuses and waits out a rate limit
 * (the rule in src/shared/boss/mail/googleRefusal.mjs, shared with Toni's read on the Mac).
 *
 * Moved here from invitations/run.ts so Simone's accounts page no longer reaches into a duty's run
 * file for its token. READ ONLY BY CONSTRUCTION: the only scope in this file is gmail.readonly and
 * the only Gmail call is a GET; nothing here can send, draft or write a calendar.
 *
 * Users: src/worker/boss/invitations/run.ts, src/worker/boss/agents/simoneAccounts.ts. Pinned by
 * scripts/validate/a-refusal-carries-its-reason.mjs.
 */
import type { ServiceAccount } from "../wealth/gmailDraft";
import { INVITE_INBOXES } from "../../../shared/boss/invitations/invitations.mjs";
import { GMAIL_TRIES, googleRefusal, refusalBody, retryDelayMs } from "../../../shared/boss/mail/googleRefusal.mjs";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const GMAIL_READ = "https://gmail.googleapis.com/gmail/v1/users/me";
export const READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
/** A Gmail read that has not answered in this long is a failure, never a hang. */
const READ_TIMEOUT_MS = 20_000;

const b64url = (bytes: ArrayBuffer | string): string => {
  const raw = typeof bytes === "string" ? new TextEncoder().encode(bytes) : new Uint8Array(bytes);
  let s = "";
  for (const b of raw) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
function pemToDer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----BEGIN [A-Z ]+-----/, "").replace(/-----END [A-Z ]+-----/, "").replace(/\s+/g, "");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** A gmail.readonly token for ONE named inbox from the list. No write scope exists in this file. */
export async function readToken(creds: ServiceAccount, inbox: string, fetchImpl: typeof fetch): Promise<string> {
  if (!INVITE_INBOXES.some((b) => b.address === inbox)) throw new Error(`${inbox} is not an inbox Boss OS reads`);
  const iat = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: creds.client_email, sub: inbox, scope: READ_SCOPE, aud: TOKEN_ENDPOINT, iat, exp: iat + 3600 }));
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(creds.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${header}.${claims}.${b64url(sig)}` }).toString(),
  });
  if (!res.ok) {
    const r = googleRefusal(res.status, await refusalBody(res), "Google's sign-in");
    throw new Error(`Google refused the read sign-in (${res.status})${r.detail ? `: ${r.detail}` : ""}`);
  }
  const t = ((await res.json().catch(() => ({}))) as { access_token?: string }).access_token;
  if (!t) throw new Error("Google's sign-in answer carried no token");
  return t;
}

/** A refusal that keeps Google's reason; `kind` says whether waiting would have helped. */
export class GoogleReadRefused extends Error {
  kind: string; status: number; reason: string; plain: string;
  constructor(kind: string, status: number, reason: string, plain: string, says: string) {
    super(says);
    this.kind = kind; this.status = status; this.reason = reason; this.plain = plain;
  }
}

export interface ReadOptions {
  /** Checked before every try (e.g. "still switched on"); throwing stops the read. */
  guard?: () => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  tries?: number;
}

/**
 * GET one Gmail path ("/messages?…") as JSON. A transient refusal (429, 403 rate limit, 5xx) is
 * waited out per `retryDelayMs`, at most GMAIL_TRIES tries; anything else throws GoogleReadRefused
 * at once, its message Google's own reason, never the token.
 */
export async function gmailRead(token: string, path: string, fetchImpl: typeof fetch, opts: ReadOptions = {}): Promise<any> {
  if (!path.startsWith("/")) throw new Error("a Gmail read path starts with /");
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const tries = opts.tries ?? GMAIL_TRIES;
  for (let attempt = 1; ; attempt++) {
    if (opts.guard) await opts.guard();
    let res: Response;
    try {
      res = await fetchImpl(`${GMAIL_READ}${path}`, { method: "GET", headers: { authorization: `Bearer ${token}` }, redirect: "manual", signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    } catch (err) {
      const timedOut = err instanceof Error && /timeout|abort/i.test(`${err.name} ${err.message}`);
      if (attempt < tries) { await sleep(Math.min(1000 * 2 ** (attempt - 1), 16_000)); continue; }
      throw new GoogleReadRefused("transient", 0, timedOut ? "timeout" : "network", "Google did not answer", timedOut ? `Gmail did not answer within ${READ_TIMEOUT_MS / 1000} seconds` : "Gmail could not be reached");
    }
    if (res.ok) return res.json();
    const wait = attempt < tries ? await retryDelayMs(res, attempt) : null;
    if (wait !== null) { await sleep(wait); continue; }
    const r = googleRefusal(res.status, await refusalBody(res));
    throw new GoogleReadRefused(r.kind, r.status, r.reason, r.plain, r.says);
  }
}
