import { DEFAULT_MAILBOX, WORKSPACE_MAILBOXES } from "../../../shared/boss/commands/parse.mjs";
import { CONNECT_REASONS, type ConnectReason } from "../../../shared/boss/simone/connectReasons.mjs";
import { brokerageMailbox, isBrokerageAddress } from "../../../shared/boss/settings/ownerAddresses.mjs";
import { BOSS_ORIGIN } from "../../../shared/boss/research/page.mjs";
import type { Env } from "../env";
import { AppError } from "../lib/http";
import { sha256Hex } from "../lib/id";
import { operatingStopped } from "../lib/operatingStop";
import { decryptSecret, encryptSecret, secretDoorConfigured } from "../service/secretHandoff";
import { carriesSecretLine, containsCredential } from "../../../shared/boss/service/secretLines.mjs";

export const GOOGLE_ACCOUNT_PREFIX = "simone_google:";
const ACCOUNT = GOOGLE_ACCOUNT_PREFIX + "account:";
const SICK_DAY = GOOGLE_ACCOUNT_PREFIX + "until:";
const FLOW = GOOGLE_ACCOUNT_PREFIX + "flow:";
const TOKEN = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";
const DAY = 86_400_000;
/** Google's own sign-in (password, passkey, 2-step) can take a while: 30 minutes (was 10; 21 Dec 2026, her first connect came back "error"). */
export const FLOW_WINDOW = 30 * 60_000;
const REDIRECT = BOSS_ORIGIN + "/api/boss/simone/accounts/callback";
/*
 * THE SICK-DAY SWITCH (her rulings 25 Nov 2026): Simone reads and sends MAIL in these two inboxes only
 * while the owner's own email has switched them on for a set time. Her West Peek calendar and Drive are
 * not inboxes and stay on by default, as #577 built them (the review of #582, 27 Nov 2026, finding 1).
 * The brokerage account is read on the Mac only, so every Google service of it waits for the switch.
 */
/* HELD BY ITS DOMAIN, LET IN BY ITS EXACT ADDRESS (13 Dec 2026): any spry.vc address is refused here even with the
 * BROKERAGE_MAILBOX setting missing; only the setting's own address can ever be listed or switched on. */
const restrictedMail = (address: string) => address === DEFAULT_MAILBOX || isBrokerageAddress(address);
/** The only inboxes the owner's sick-day email can switch on (simoneSickDay.ts reads her words). */
export const sickDayMailboxes = (): readonly string[] => [DEFAULT_MAILBOX, brokerageMailbox()];
/** What Simone is about to touch in an account: its mail, or one of its other Google services. */
export type SimoneAccountUse = "mail" | "calendar" | "drive" | "docs" | "sheets";
/** Whether this use of this account waits for the owner's sick-day email. */
export function needsSickDay(address: string, use: SimoneAccountUse) {
  return isBrokerageAddress(address) || (use === "mail" && restrictedMail(address));
}
const SCOPES = ["openid", "email", ...["gmail.readonly", "calendar.readonly", "drive.readonly"]
  .map((scope) => "https://www.googleapis.com/auth/" + scope)];

function canonicalAddress(value: unknown) {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    ? value.toLowerCase() : null;
}

type GoogleAccount = { address: string; enabled: boolean; tokenRef?: string; disconnecting?: boolean; refusedAt?: number };
const accountKey = async (address: string) => ACCOUNT + await sha256Hex(address);
const vaultKey = (id: string) => `simone/google/${id}`;
const delegated = (address: string) => WORKSPACE_MAILBOXES.includes(address) || (isBrokerageAddress(address) && address === brokerageMailbox());

async function setting<T>(db: D1Database, key: string) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row ? JSON.parse(row.value) as T : null;
}

export async function simoneAccountGate(env: Env, address: string | null, use: SimoneAccountUse, now = Date.now()) {
  if (!address || await operatingStopped(env.DB)) return null;
  const stored = await setting<GoogleAccount>(env.DB, await accountKey(address));
  if (stored && (!stored.enabled || stored.disconnecting)) return null;
  if (needsSickDay(address, use)) {
    const until = await setting<number>(env.DB, SICK_DAY + address);
    if (!Number.isSafeInteger(until) || until! <= now) return null;
  }
  if (stored?.tokenRef) return { source: "oauth", tokenRef: stored.tokenRef } as const;
  if (delegated(address)) return { source: "delegation" } as const;
  if (address === canonicalAddress(env.BOSS_SIMONE_PERSONAL_GOOGLE_ACCOUNT)) return { source: "personal" } as const;
  return null;
}

/**
 * HER DIRECT, TIME-LIMITED OK FOR THIS INBOX'S MAIL (her ruling 17 Dec 2026, choice B for the West Peek
 * Ventures inbox: Simone leaves it alone unless she gives one). The OK is the same record her authenticated
 * sick-day email writes (enableSickDay: 72 hours by default, seven days at most, off by itself): true only
 * while it runs. Nothing else, a peer, a page or a forwarded line included, can record it.
 */
export async function mailOkRunning(env: Env, address: string, now = Date.now()) {
  const until = await setting<number>(env.DB, SICK_DAY + address);
  return Number.isSafeInteger(until) && until! > now;
}

/**
 * The owner's own On/Off for this account on Simone's page, without the sick-day rule. Only for the
 * header-only invitations duty, which read every one of these inboxes before the switch existed
 * (migration 0359, live on main): turning it Off there stops that read too; nothing else turns it off.
 * Since 17 Dec 2026 the duty also asks `mailOkRunning` before it reads West Peek Ventures mail (her choice B).
 */
export async function simoneAccountSwitchedOn(env: Env, address: string) {
  const stored = await setting<GoogleAccount>(env.DB, await accountKey(address));
  return !stored || (stored.enabled && !stored.disconnecting);
}

export async function simoneAccounts(env: Env, now = Date.now()) {
  const { results } = await env.DB.prepare("SELECT value FROM settings WHERE key >= ? AND key < ?")
    .bind(ACCOUNT, ACCOUNT + "~").all<{ value: string }>();
  const known = new Map<string, GoogleAccount>();
  const personal = canonicalAddress(env.BOSS_SIMONE_PERSONAL_GOOGLE_ACCOUNT);
  for (const address of [...new Set([...WORKSPACE_MAILBOXES, ...sickDayMailboxes(), ...(personal ? [personal] : [])])]) {
    known.set(address, { address, enabled: true });
  }
  for (const { value } of results) {
    const entry = JSON.parse(value) as GoogleAccount;
    known.set(entry.address, entry);
  }
  return Promise.all([...known.values()].map(async ({ address, enabled, tokenRef, disconnecting, refusedAt }) => {
    const restricted = restrictedMail(address);
    const whole = isBrokerageAddress(address);
    const until = restricted ? await setting<number>(env.DB, SICK_DAY + address) : null;
    return {
      address, enabled: enabled && !disconnecting && (!whole || (until ?? 0) > now),
      until: enabled && (until ?? 0) > now ? until : null,
      // "mail": only its inbox waits for her sick-day email; "all": the whole account does.
      restricted: restricted ? (whole ? "all" : "mail") as "all" | "mail" : null,
      disconnecting: disconnecting === true, canDisconnect: Boolean(tokenRef),
      // The day Google refused the saved sign-in for good: the page says so and how to fix it. Gone once it is disconnected or connected again.
      refusedAt: tokenRef && disconnecting !== true && Number.isSafeInteger(refusedAt) ? refusedAt! : null,
    };
  }));
}

export async function switchSimoneAccount(env: Env, value: unknown, enabled: boolean, now = Date.now()) {
  const address = canonicalAddress(value);
  if (!address) throw new AppError(400, "Choose a Google account.");
  if (enabled && isBrokerageAddress(address)) throw new AppError(403, "Use your authenticated email to start temporary access.");
  const key = await accountKey(address);
  const known = delegated(address) || address === canonicalAddress(env.BOSS_SIMONE_PERSONAL_GOOGLE_ACCOUNT);
  const result = known
    ? await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = json_set(settings.value, '$.enabled', json(?)), updated_at = excluded.updated_at
      WHERE json_extract(settings.value, '$.disconnecting') IS NOT 1`)
      .bind(key, JSON.stringify({ address, enabled }), now, JSON.stringify(enabled)).run()
    : await env.DB.prepare(`UPDATE settings SET value = json_set(value, '$.enabled', json(?)), updated_at = ?
      WHERE key = ? AND json_type(value, '$.tokenRef') = 'text' AND json_extract(value, '$.disconnecting') IS NOT 1`)
      .bind(JSON.stringify(enabled), now, key).run();
  if (!result.meta.changes) throw new AppError(409, "This Google account is not connected.");
}

export async function enableSickDay(env: Env, { address, until }: { address: string; until: number }, now: number) {
  if (!sickDayMailboxes().includes(address) || !Number.isSafeInteger(until) || until <= now || until > now + 7 * DAY) {
    throw new AppError(400, "Choose a temporary access end time within seven days.");
  }
  const key = await accountKey(address);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE settings.updated_at <= excluded.updated_at`)
      .bind(SICK_DAY + address, String(until), now),
    env.DB.prepare(`UPDATE settings SET value = json_set(value, '$.enabled', json('true')), updated_at = ?
      WHERE key = ? AND updated_at <= ?`).bind(now, key, now),
  ]);
}

async function googleConfig(env: Env) {
  if (!env.BOSS_SIMONE_GOOGLE_CLIENT_ID || !env.BOSS_SIMONE_GOOGLE_CLIENT_SECRET || !await secretDoorConfigured(env)) {
    throw new AppError(503, "Google account connection needs its OAuth client and vault key.");
  }
  return { client_id: env.BOSS_SIMONE_GOOGLE_CLIENT_ID, client_secret: env.BOSS_SIMONE_GOOGLE_CLIENT_SECRET };
}

/** Why a connect did not finish: one short code the page turns into one plain sentence (never Google's own words). */
export { CONNECT_REASONS };
export type { ConnectReason };
export class ConnectRefused extends AppError {
  constructor(status: number, message: string, public reason: ConnectReason) { super(status, message); }
}

export async function startSimoneGoogle(env: Env, session: string, now = Date.now()) {
  const { client_id } = await googleConfig(env);
  const state = crypto.randomUUID();
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const key = FLOW + await sha256Hex(session + ":" + state);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM settings WHERE key >= ? AND key < ? AND updated_at < ?").bind(FLOW, FLOW + "~", now - FLOW_WINDOW),
    env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").bind(key, JSON.stringify({ verifier }), now),
  ]);
  const params = new URLSearchParams({ client_id, redirect_uri: REDIRECT, response_type: "code", scope: SCOPES.join(" "),
    access_type: "offline", prompt: "consent select_account", state, code_challenge_method: "S256", code_challenge: challenge });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + params;
}

type GoogleToken = { access_token?: string; refresh_token?: string; scope?: string; error?: string };

const googleFetch: typeof fetch = (url, init = {}) =>
  fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15_000) });

async function form(url: string, fields: Record<string, string>) {
  return googleFetch(url, { method: "POST", body: new URLSearchParams(fields) });
}

export async function connectSimoneGoogle(env: Env, session: string, state: string, code: string, now = Date.now()) {
  if (!/^[\da-f-]{36}$/.test(state) || !code || code.length > 2048) throw new ConnectRefused(400, "Google connection expired. Try again.", "expired");
  const config = await googleConfig(env).catch((err) => { throw new ConnectRefused(503, err instanceof Error ? err.message : "Google account connection is not set up.", "vault"); });
  const key = FLOW + await sha256Hex(session + ":" + state);
  // Single-use and session-bound: the row is taken whatever happens next; only its age decides "expired".
  const pending = await env.DB.prepare("DELETE FROM settings WHERE key = ? RETURNING value, updated_at")
    .bind(key).first<{ value: string; updated_at: number }>();
  if (!pending || pending.updated_at < now - FLOW_WINDOW) {
    console.log(`simone google connect: ${pending ? "the sign-in took longer than 30 minutes" : "no sign-in was started for this session and state"}`);
    throw new ConnectRefused(400, "Google connection expired. Try again.", "expired");
  }
  const { verifier } = JSON.parse(pending.value) as { verifier: string };
  const exchanged = await form(TOKEN, { ...config, grant_type: "authorization_code", redirect_uri: REDIRECT, code, code_verifier: verifier });
  const token = exchanged.ok ? await exchanged.json<GoogleToken>() : null;
  if (!token?.access_token || !token.refresh_token) throw new ConnectRefused(502, "Google did not finish connecting this account.", "google");
  const identity = await googleFetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: "Bearer " + token.access_token },
  });
  const profile = identity.ok ? await identity.json<{ email?: string; email_verified?: boolean }>() : null;
  const address = profile?.email_verified === true ? canonicalAddress(profile.email) : null;
  if (!address) throw new ConnectRefused(502, "Google did not confirm the account address.", "address");
  if (isBrokerageAddress(address)) throw new ConnectRefused(403, "The brokerage inbox uses Mac delegation.", "brokerage");
  const granted = new Set(token.scope?.split(" "));
  if (!SCOPES.slice(2).every((scope) => granted.has(scope))) throw new ConnectRefused(409, "Allow all three Google services (mail, calendar and Drive) to finish connecting.", "scopes");
  const acct = await accountKey(address);
  const id = crypto.randomUUID();
  const encrypted = await encryptSecret(env, JSON.stringify({ address, token: token.refresh_token }));
  if (!encrypted) throw new ConnectRefused(503, "The Google token vault is unavailable.", "vault");
  await env.VAULT.put(vaultKey(id), JSON.stringify(encrypted));
  // A fresh connect is her own act: it switches the account on and clears Google's old refusal ("refusedAt").
  const inserted = await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = json_remove(json_set(settings.value, '$.tokenRef', ?, '$.disconnecting', json('false'), '$.enabled', json('true')), '$.refusedAt'),
      updated_at = excluded.updated_at WHERE json_extract(settings.value, '$.tokenRef') IS NULL`)
    .bind(acct, JSON.stringify({ address, enabled: true, tokenRef: id }), now, id).run();
  if (!inserted.meta.changes) {
    await env.VAULT.delete(vaultKey(id));
    throw new ConnectRefused(409, "This Google account already has an OAuth connection.", "already");
  }
}

async function refreshToken(env: Env, address: string, id: string) {
  const obj = await env.VAULT.get(vaultKey(id));
  if (!obj) return null;
  const stored = await decryptSecret(env, await obj.json<{ ciphertext: string; iv: string }>());
  if (!stored) throw new AppError(503, "The Google token vault is unavailable.");
  const value = JSON.parse(stored) as { address: string; token: string };
  if (value.address !== address || !value.token) throw new AppError(503, "The Google token vault is unavailable.");
  return value.token;
}

async function oauthAccess(env: Env, address: string, ref: string) {
  const config = await googleConfig(env);
  const token = await refreshToken(env, address, ref);
  if (!token) return null;
  const response = await form(TOKEN, { ...config, grant_type: "refresh_token", refresh_token: token });
  const access = response.ok ? (await response.json<GoogleToken>()).access_token : null;
  return access ? { access, refresh: token } : null;
}

/** Google (or our own vault) refused the sign-in of a connected account. `permanent`: waiting will not help. */
export class ConnectedReadRefused extends Error {
  permanent: boolean;
  constructor(permanent: boolean, says: string) { super(says); this.permanent = permanent; }
}

/**
 * Every Google account the owner connected to Simone by OAuth (not the Workspace delegation): the invitations
 * duty reads each one's mail, read-only. `enabled` is her On/Off on Simone's accounts page; `refusedAt` is the
 * day Google last refused it for good (deleted account, revoked grant), so it is not tried again every morning.
 */
export async function simoneConnectedAccounts(env: Env) {
  const { results } = await env.DB.prepare("SELECT value FROM settings WHERE key >= ? AND key < ?")
    .bind(ACCOUNT, ACCOUNT + "~").all<{ value: string }>();
  const out: { address: string; tokenRef: string; enabled: boolean; refusedAt: number | null }[] = [];
  for (const { value } of results ?? []) {
    let entry: GoogleAccount;
    try { entry = JSON.parse(value) as GoogleAccount; } catch { continue; }
    const address = canonicalAddress(entry.address);
    if (!address || typeof entry.tokenRef !== "string" || !entry.tokenRef || entry.disconnecting) continue;
    if (isBrokerageAddress(address)) continue; // the brokerage inbox is read on the Mac, never here
    out.push({ address, tokenRef: entry.tokenRef, enabled: entry.enabled === true, refusedAt: Number.isSafeInteger(entry.refusedAt) ? entry.refusedAt! : null });
  }
  return out.sort((a, b) => a.address.localeCompare(b.address));
}

/** A gmail.readonly access token for one connected account, from its saved refresh token. Never throws a token. */
export async function simoneConnectedReadToken(env: Env, address: string, tokenRef: string, fetchImpl: typeof fetch = googleFetch) {
  const config = await googleConfig(env).catch(() => { throw new ConnectedReadRefused(false, "Google's OAuth client is not set on the Worker"); });
  let refresh: string | null;
  try { refresh = await refreshToken(env, address, tokenRef); } catch { throw new ConnectedReadRefused(false, "the Google token vault is unavailable"); }
  if (!refresh) throw new ConnectedReadRefused(true, "the saved Google sign-in is gone");
  let res: Response;
  try {
    res = await fetchImpl(TOKEN, { method: "POST", body: new URLSearchParams({ ...config, grant_type: "refresh_token", refresh_token: refresh }), redirect: "manual", signal: AbortSignal.timeout(15_000) });
  } catch { throw new ConnectedReadRefused(false, "Google's sign-in did not answer"); }
  const body = await res.json<GoogleToken>().catch(() => null);
  // Only invalid_grant is about this account (deleted, or the grant revoked). invalid_client and unauthorized_client
  // are about our own OAuth client: marking the account then would leave every account to reconnect by hand.
  if (res.status === 400 && body?.error === "invalid_grant") {
    throw new ConnectedReadRefused(true, `Google refused the saved sign-in (${body.error})`);
  }
  if (!res.ok || !body?.access_token) throw new ConnectedReadRefused(false, `Google's sign-in answered ${res.status}${body?.error ? ` (${String(body.error).slice(0, 40)})` : ""}`);
  return body.access_token;
}

/** Remember that Google refused this account for good, so the duty stops trying it each morning. */
export async function markSimoneAccountRefused(env: Env, address: string, tokenRef: string, now: number) {
  await env.DB.prepare(`UPDATE settings SET value = json_set(value, '$.refusedAt', ?), updated_at = ?
    WHERE key = ? AND json_extract(value, '$.tokenRef') = ?`).bind(now, now, await accountKey(address), tokenRef).run();
}

export async function disconnectSimoneGoogle(env: Env, value: unknown, now = Date.now()) {
  const address = canonicalAddress(value);
  if (!address) throw new AppError(400, "Choose a Google account.");
  const key = await accountKey(address);
  const record = await env.DB.prepare(`UPDATE settings SET value = json_set(value, '$.enabled', json('false'),
    '$.disconnecting', json('true')), updated_at = ? WHERE key = ? AND json_type(value, '$.tokenRef') = 'text'
    RETURNING value`).bind(now, key).first<{ value: string }>();
  if (!record) throw new AppError(409, "This Google account has no OAuth connection.");
  const { tokenRef } = JSON.parse(record.value) as Required<GoogleAccount>;
  const token = await refreshToken(env, address, tokenRef);
  if (token) {
    const result = await form(REVOKE, { token }).catch(() => null);
    if (!result || (!result.ok && (result.status !== 400 || (await result.json<GoogleToken>().catch(() => null))?.error !== "invalid_token"))) {
      throw new AppError(502, "Google revocation is pending. Access is off. Retry Disconnect.");
    }
    await env.VAULT.delete(vaultKey(tokenRef));
  }
  if (delegated(address) || address === canonicalAddress(env.BOSS_SIMONE_PERSONAL_GOOGLE_ACCOUNT)) {
    await env.DB.prepare(`UPDATE settings SET value = json_remove(value, '$.tokenRef', '$.disconnecting', '$.refusedAt')
      WHERE key = ? AND json_extract(value, '$.tokenRef') = ?`).bind(key, tokenRef).run();
  } else {
    await env.DB.prepare(`DELETE FROM settings WHERE key = ? AND json_extract(value, '$.tokenRef') = ?`).bind(key, tokenRef).run();
  }
}

const WORKSPACE_APIS = {
  gmail: ["https://gmail.googleapis.com", "/gmail/v1/users/me/"],
  calendar: ["https://www.googleapis.com", "/calendar/v3/"],
  drive: ["https://www.googleapis.com", "/drive/v3/"],
  docs: ["https://docs.googleapis.com", "/v1/documents/"],
  sheets: ["https://sheets.googleapis.com", "/v4/spreadsheets/"],
} as const;

async function delegatedAccess(env: Env, address: string, service: keyof typeof WORKSPACE_APIS) {
  if (service === "calendar") {
    const { calendarFor } = await import("../commands/google");
    const result = await calendarFor(env, address);
    return result.ok ? result.token : null;
  }
  if (service === "gmail") {
    const { serviceAccountFrom } = await import("../wealth/gmailDraft");
    const { readToken } = await import("../lib/googleRead");
    const creds = serviceAccountFrom(env);
    return creds ? readToken(creds, address, googleFetch) : null;
  }
  if (address !== DEFAULT_MAILBOX) return null;
  const { driveToken } = await import("../intake/readFiles");
  return driveToken(env, googleFetch);
}

export async function simoneWorkspace(env: Env, service: keyof typeof WORKSPACE_APIS, task: unknown, now: number, daily = false) {
  const refusal = (code: string) => ({ ok: false, code } as const);
  if (typeof task !== "string" || task.length > 8_192) return refusal("GOOGLE_REQUEST_REQUIRED");
  let args: { account?: unknown; path?: unknown; query?: unknown; method?: unknown };
  try { args = JSON.parse(task); } catch { return refusal("GOOGLE_REQUEST_REQUIRED"); }
  const address = canonicalAddress(args?.account);
  const path = args?.path;
  if (!address || typeof path !== "string" || path.length > 512 ||
      /[\x00-\x1F\x7F#?%\\]/.test(path) ||
      path.split("/").some((segment) => !segment || segment === "." || segment === "..") ||
      Object.keys(args).some((key) => !["account", "path", "query", "method"].includes(key))) {
    return refusal("GOOGLE_REQUEST_REQUIRED");
  }
  if (args.method !== undefined && args.method !== "GET") return refusal("GOOGLE_OPERATION_RESTRICTED");
  if ((service === "gmail" && !/^(?:profile|labels|messages|threads|history|drafts)(?:\/|$)/.test(path)) ||
      (service === "calendar" && !/^(?:calendars|users\/me\/(?:calendarList|settings))(?:\/|$)/.test(path)) ||
      (service === "drive" && !/^(?:about|files|changes|drives)(?:\/|$)/.test(path))) {
    return refusal("GOOGLE_OPERATION_RESTRICTED");
  }
  const [origin, base] = WORKSPACE_APIS[service];
  const url = new URL(origin + base + path);
  if (args.query !== undefined) {
    if (!args.query || typeof args.query !== "object" || Array.isArray(args.query)) return refusal("GOOGLE_REQUEST_REQUIRED");
    for (const [key, value] of Object.entries(args.query)) {
      if (!/^[\w.]+$/.test(key) || /^(?:access_token|oauth_token|key|quotaUser)$/i.test(key)) {
        return refusal("GOOGLE_REQUEST_REQUIRED");
      }
      const values = Array.isArray(value) ? value : [value];
      for (const item of values) {
        if (typeof item !== "string" && typeof item !== "number" && typeof item !== "boolean") {
          return refusal("GOOGLE_REQUEST_REQUIRED");
        }
        url.searchParams.append(key, String(item));
      }
    }
  }
  // A daily run is told whose title an event carries from fields it may not choose away, and a calendar that is not
  // the account's own is marked: nothing on it is hers.
  let otherCalendar = false;
  if (daily && service === "calendar") {
    url.searchParams.delete("fields");
    const [root, which] = path.split("/");
    otherCalendar = root === "calendars" && which !== "primary" && which!.toLowerCase() !== address;
  }
  try {
    const use: SimoneAccountUse = service === "gmail" ? "mail" : service;
    const account = await simoneAccountGate(env, address, use, now);
    if (!account) return refusal("GOOGLE_ACCOUNT_OFF");
    if (isBrokerageAddress(address)) {
      return service === "gmail"
        ? { ok: true, brokerageRead: url.pathname + url.search } as const
        : refusal("BROKERAGE_MAC_READ_REQUIRED");
    }
    if (account.source === "personal") return refusal("GOOGLE_OAUTH_CONNECTION_REQUIRED");
    const oauth = account.source === "oauth" ? await oauthAccess(env, address, account.tokenRef) : null;
    const access = account.source === "delegation" ? await delegatedAccess(env, address, service) : oauth?.access;
    if (!access) return refusal("GOOGLE_SIGN_IN_UNAVAILABLE");
    const current = await simoneAccountGate(env, address, use);
    if (current?.source !== account.source || (current.source === "oauth" && current.tokenRef !== account.tokenRef)) {
      return refusal("GOOGLE_ACCOUNT_OFF");
    }
    const response = await googleFetch(url, { headers: { Authorization: "Bearer " + access } });
    if (!response.ok || !response.body) return refusal("GOOGLE_COULD_NOT_CHECK");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 240_000) {
        await reader.cancel();
        return refusal("GOOGLE_NARROW_THE_READ");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const after = await simoneAccountGate(env, address, use);
    if (after?.source !== account.source || (after.source === "oauth" && after.tokenRef !== account.tokenRef)) {
      return refusal("GOOGLE_ACCOUNT_OFF");
    }
    // Gmail returns bodies base64url-encoded: the check reads every decoded view, every vault value the Worker
    // holds, and a SECRET hand-off line still carrying its value (her own old hand-off mail).
    if (text.includes(access) || (oauth && text.includes(oauth.refresh)) || containsCredential(text, env) ||
        carriesSecretLine(text)) return refusal("SECRET_OUTPUT");
    return { ok: true, receipt: service, evidence: text, ...(otherCalendar ? { otherCalendar } : {}) } as const;
  } catch {
    return refusal("GOOGLE_COULD_NOT_CHECK");
  }
}
