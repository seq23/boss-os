/**
 * THE OWNER'S TAP (docs/boss/FEATURE_RULES.md "The Agent Bridge"). A job holds the job key, the passcode and the
 * vault, so none of them may say yes for her. Every bridge write that approves, mints or turns something on needs a
 * passkey tap from her own device, bound to that exact request. Turning off, refusing, revoking and reading do not.
 *
 * WebAuthn is @simplewebauthn/server; nothing here does its own cryptography.
 */
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import type { Context, Next } from "hono";
import { NEEDS_TAP_HINT, TAP_HEADER } from "../../../shared/boss/bridgeTap";
import type { Env, Vars } from "../env";
import { AppError } from "../lib/http";
import { audit, unapproveAll } from "./core";
import { sendPasskeyNotices, sendSetupCodeStopped } from "./passkeyNotice";

/** Fixed, never read from a request: a tap made for any other site is refused. */
export const RP_ID = "boss.sequoiataylor.com";
export const ORIGIN = `https://${RP_ID}`;
export { TAP_HEADER };
export const OWNER_PATH = "/api/agent-bridge/owner";
/** The sign-in page "Allow" is pressed on (#1282): its route asks for the tap bound to this path. */
export const AUTHORIZE_PATH = "/api/agent-bridge/oauth/authorize";
const TAP_MS = 2 * 60_000;
const REGISTER_MS = 5 * 60_000;
export const MIN_CODE = 20;

export interface Action { method: string; path: string; body: unknown }
interface Key { id: string; public_key: string; counter: number; transports: string | null }

const REFUSALS = {
  no_passkey: ["No passkey is set up yet, so this stays off", "Set one up on your phone, in Settings, under Agent Bridge passkey."],
  tap_needed: ["This needs your passkey", NEEDS_TAP_HINT],
  tap_refused: ["That tap did not match this action or has expired", "Try again."],
  no_code: ["No setup code is set", `Add the Worker secret BRIDGE_PASSKEY_SETUP_CODE (${MIN_CODE} characters or more) in Cloudflare first.`],
  wrong_code: ["That setup code is not right", "Type the code exactly as you saved it in Cloudflare."],
  used_code: ["That setup code has already been used", "Save a new one in Cloudflare and use that."],
  too_many: ["Too many wrong setup codes, so this is stopped for now", "Try again in an hour. An email about it was sent to you."],
  code_needed: ["The first passkey needs the setup code", "Save BRIDGE_PASSKEY_SETUP_CODE in Cloudflare, then type it here."],
  register_refused: ["That passkey could not be checked, so nothing was saved", "Start again."],
} as const;

/** A plain sentence for her; a code, never a word of the request, for the log. */
function deny(code: keyof typeof REFUSALS): never {
  console.warn(JSON.stringify({ level: "warn", what: "bridge_passkey_refused", code }));
  const [message, hint] = REFUSALS[code];
  throw new AppError(403, message, hint);
}

const sha256 = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]))
      : v;
/** What one tap is for: the method, the path and every field sent (the words' hash, the switch and its value). */
export const bindingOf = async (a: Action) => hex(await sha256(`${a.method} ${a.path}\n${JSON.stringify(sorted(a.body ?? null))}`));

export const activeKeys = async (db: D1Database): Promise<Key[]> =>
  (await db.prepare("SELECT id, public_key, counter, transports FROM agent_bridge_passkeys WHERE retired_at IS NULL ORDER BY created_at").all<Key>()).results;

const transportsOf = (k: Key) => (k.transports ? (JSON.parse(k.transports) as AuthenticatorTransport[]) : undefined);

async function challengeRow(db: D1Database, challenge: string, purpose: "tap" | "register", binding: string, now: number, life: number) {
  await db.batch([
    db.prepare("DELETE FROM agent_bridge_taps WHERE expires_at < ?").bind(now - 60_000),
    db.prepare("INSERT INTO agent_bridge_taps (challenge, purpose, binding, expires_at) VALUES (?, ?, ?, ?)").bind(challenge, purpose, binding, now + life),
  ]);
}

/** What the browser signed: the challenge, and whether it was asked from inside another site's frame. */
function signedOver(clientDataJSON: unknown): string | null {
  try {
    const data = JSON.parse(isoBase64URL.toUTF8String(String(clientDataJSON))) as { challenge?: unknown; crossOrigin?: unknown };
    return typeof data.challenge === "string" && data.crossOrigin !== true ? data.challenge : null;
  } catch {
    return null;
  }
}

export async function tapOptions(env: Env, action: Action, now: number) {
  const keys = await activeKeys(env.DB);
  if (!keys.length) deny("no_passkey");
  const options = await generateAuthenticationOptions({
    rpID: RP_ID, userVerification: "required", timeout: TAP_MS,
    allowCredentials: keys.map((k) => ({ id: k.id, transports: transportsOf(k) })),
  });
  await challengeRow(env.DB, options.challenge, "tap", await bindingOf(action), now, TAP_MS);
  return options;
}

/** The tap for exactly this action, used once. Returns the passkey that made it. */
export async function requireTap(env: Env, tap: string | undefined, action: Action, now: number): Promise<string> {
  const db = env.DB;
  const keys = await activeKeys(db);
  if (!keys.length) deny("no_passkey");
  if (!tap) deny("tap_needed");
  let response: AuthenticationResponseJSON;
  try {
    response = JSON.parse(isoBase64URL.toUTF8String(tap)) as AuthenticationResponseJSON;
  } catch {
    return deny("tap_refused");
  }
  const challenge = signedOver(response?.response?.clientDataJSON);
  const key = keys.find((k) => k.id === response?.id);
  if (!challenge || !key) deny("tap_refused");
  // Spent before it is checked, and only for the action it was made for: it can never be tried twice.
  const spent = await db.prepare("UPDATE agent_bridge_taps SET used_at = ? WHERE challenge = ? AND purpose = 'tap' AND binding = ? AND used_at IS NULL AND expires_at > ? RETURNING challenge")
    .bind(now, challenge, await bindingOf(action), now).first();
  if (!spent) deny("tap_refused");
  const checked = await verifyAuthenticationResponse({
    response, expectedChallenge: challenge, expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true,
    credential: { id: key.id, publicKey: isoBase64URL.toBuffer(key.public_key), counter: key.counter, transports: transportsOf(key) },
  }).catch(() => null);
  if (!checked?.verified) deny("tap_refused");
  await db.prepare("UPDATE agent_bridge_passkeys SET counter = ?, last_used_at = ? WHERE id = ?").bind(checked.authenticationInfo.newCounter, now, key.id).run();
  return key.id;
}

/** Wrong setup codes allowed in one clock hour. */
const SETUP_TRIES = 10;

/** The hash of the setup code, only when it is the one she saved in Cloudflare and it has not registered before. */
async function setupCode(env: Env, code: string, now: number): Promise<string> {
  const secret = env.BRIDGE_PASSKEY_SETUP_CODE ?? "";
  if (secret.length < MIN_CODE) deny("no_code");
  // The try is counted before the compare, so a burst cannot get more than ten guesses in.
  const hour = new Date(now).toISOString().slice(0, 13);
  const row = await env.DB.prepare(`INSERT INTO agent_bridge_usage (agent, kind, window, count) VALUES ('setup_code', 'wrong', ?, 1)
      ON CONFLICT (agent, kind, window) DO UPDATE SET count = count + 1 RETURNING count`).bind(hour).first<{ count: number }>();
  const tries = row?.count ?? Infinity;
  if (tries > SETUP_TRIES) deny("too_many");
  const [given, real] = [await sha256(code), await sha256(secret)];
  // Cloudflare adds timingSafeEqual to SubtleCrypto; the DOM types this project also loads do not list it.
  if (!(crypto.subtle as unknown as { timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean }).timingSafeEqual(given, real)) {
    if (tries === SETUP_TRIES) await sendSetupCodeStopped(env, now);
    deny("wrong_code");
  }
  // A right code was not a wrong try.
  await env.DB.prepare("UPDATE agent_bridge_usage SET count = count - 1 WHERE agent = 'setup_code' AND kind = 'wrong' AND window = ?").bind(hour).run();
  const hash = hex(real);
  if (await env.DB.prepare("SELECT 1 AS used FROM agent_bridge_passkeys WHERE setup_code_hash = ?").bind(hash).first()) deny("used_code");
  return hash;
}

/**
 * A registration starts one of two ways: the setup code (the first passkey, or a lost phone), or a tap from a
 * passkey she already has (a second one). The passcode and the job key alone start neither.
 */
export async function registerOptions(env: Env, body: { code?: string }, tap: string | undefined, now: number) {
  const keys = await activeKeys(env.DB);
  let binding: string;
  if (body.code !== undefined) binding = `code:${await setupCode(env, body.code, now)}`;
  else {
    if (!keys.length) deny("code_needed");
    binding = `tap:${await requireTap(env, tap, { method: "POST", path: `${OWNER_PATH}/passkeys/options`, body }, now)}`;
  }
  const options = await generateRegistrationOptions({
    rpName: "Boss OS", rpID: RP_ID, userName: "Boss OS owner", userDisplayName: "Boss OS owner", timeout: REGISTER_MS, attestationType: "none",
    authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
    // A second passkey must be a second device; a replacement may be the same one again.
    excludeCredentials: body.code === undefined ? keys.map((k) => ({ id: k.id, transports: transportsOf(k) })) : [],
  });
  await challengeRow(env.DB, options.challenge, "register", binding, now, REGISTER_MS);
  return options;
}

export async function register(env: Env, response: RegistrationResponseJSON, now: number) {
  const db = env.DB;
  const challenge = signedOver(response?.response?.clientDataJSON);
  if (!challenge) deny("register_refused");
  const row = await db.prepare("UPDATE agent_bridge_taps SET used_at = ? WHERE challenge = ? AND purpose = 'register' AND used_at IS NULL AND expires_at > ? RETURNING binding")
    .bind(now, challenge, now).first<{ binding: string }>();
  if (!row) deny("register_refused");
  const checked = await verifyRegistrationResponse({
    response, expectedChallenge: challenge, expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true,
  }).catch(() => null);
  if (!checked?.verified) deny("register_refused");
  const { credential, credentialBackedUp } = checked.registrationInfo;
  const keys = await activeKeys(db);
  const [how, proof] = row.binding.split(":") as [string, string];
  const byCode = how === "code";
  // The code must still be the saved one, and the passkey that allowed a second one must still be in use.
  if (byCode && hex(await sha256(env.BRIDGE_PASSKEY_SETUP_CODE ?? "")) !== proof) deny("register_refused");
  if (!byCode && !keys.some((k) => k.id === proof)) deny("register_refused");
  const mode = byCode ? (keys.length ? "replaced" : "first") : "added";
  const insert = db.prepare(`INSERT INTO agent_bridge_passkeys (id, public_key, counter, transports, synced, setup_code_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(credential.id, isoBase64URL.fromBuffer(credential.publicKey), credential.counter,
      credential.transports ? JSON.stringify(credential.transports) : null, credentialBackedUp ? 1 : 0, byCode ? proof : null, now);
  // A first or replaced passkey is a fresh start: old ones retired, every agent key revoked, every switch off,
  // and no earlier yes stands (a lost phone may have made the last one).
  const fresh = [
    db.prepare("UPDATE agent_bridge_passkeys SET retired_at = ? WHERE retired_at IS NULL").bind(now),
    db.prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE revoked_at IS NULL").bind(now),
    db.prepare("DELETE FROM agent_bridge_settings"),
    db.prepare("UPDATE agent_bridge_agents SET enabled = 0"),
    unapproveAll(db),
  ];
  try {
    // One transaction: a code already used (or a passkey already saved) changes nothing.
    await db.batch([...(byCode ? fresh : []), insert, audit(db, { at: now, actor: "sequoia", tool: "passkey", outcome: mode })]);
  } catch {
    deny("register_refused");
  }
  return { mode, emailed: await sendPasskeyNotices(env, now) };
}

/** What the page shows: her passkeys (never their keys) and whether a setup code is saved. */
export async function passkeyState(db: D1Database, env: Env) {
  const { results } = await db.prepare("SELECT created_at, last_used_at, synced, retired_at, notified_at FROM agent_bridge_passkeys ORDER BY created_at DESC LIMIT 20")
    .all<{ created_at: number; last_used_at: number | null; synced: number; retired_at: number | null; notified_at: number | null }>();
  return { passkeys: results, setup_code_saved: (env.BRIDGE_PASSKEY_SETUP_CODE ?? "").length >= MIN_CODE };
}

const field = (body: unknown, name: string) => (body && typeof body === "object" ? (body as Record<string, unknown>)[name] : undefined);

/** Writes that only turn something off, refuse or read. Every other write needs the tap, including ones added later. */
export function tapFree(method: string, path: string, body: unknown): boolean {
  const p = path.slice(OWNER_PATH.length);
  if (method === "DELETE") return /^\/(tokens\/[^/]+|oauth-client(\/[^/]+)?)$/.test(p);
  if (method !== "POST") return false;
  if (p === "/switch") return field(body, "on") === false;
  // A card: only No is free. Yes and Change both say yes to words.
  if (/^\/cards\/[^/]+$/.test(p)) return field(body, "choice") === "no";
  // These check their own proof: asking for a challenge changes nothing, and registering needs the code or a tap.
  if (p === "/taps" || p === "/passkeys" || p === "/passkeys/options") return true;
  return /^\/tools\/(withdraw_task|get_task|read_board)$/.test(p);
}

/** After the session and passcode guards: the tap, for every write that is not on the free list. */
export async function tapGuard(c: Context<{ Bindings: Env; Variables: Vars }>, next: Next) {
  const { method, path } = c.req;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
  const raw = await c.req.text();
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = raw;
  }
  const tap = c.req.header(TAP_HEADER);
  if (!tapFree(method, path, body)) {
    await requireTap(c.env, tap, { method, path, body }, Date.now());
    c.set("tapped", true);
  }
  await next();
}

/** An approval on the general screen or by mail reply that would release bridge work. */
export const isBridgeApproval = async (db: D1Database, approvalId: string) =>
  Boolean(await db.prepare("SELECT 1 AS bridge FROM judgement_calls WHERE approval_id = ? AND resume_kind LIKE 'agent_bridge%'").bind(approvalId).first());
