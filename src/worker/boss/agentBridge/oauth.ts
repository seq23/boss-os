// Dot's sign-in. The OAuth protocol itself is @cloudflare/workers-oauth-provider; this file is our rules around it
// (docs/boss/FEATURE_RULES.md "The Agent Bridge: Dot's sign-in"). The token check (core.ts) holds no OAuth code.
// Everything here fails closed: no KV, a switch that cannot be read or a sign-in row that is gone is a refusal.
import { OAuthAuthorizationServer, OAuthError } from "@cloudflare/workers-oauth-provider";
import type { Env } from "../env";
import { agentOn, audit, auditIf, bridgeOn, newId, refuse, sha256, within } from "./core";
import { OWN_HOSTS } from "./evidence";
import { card } from "./tools";
import { DAY, LIMITS } from "../../../shared/boss/agentBridge.mjs";

export const ORIGIN = `https://${OWN_HOSTS[0]}`;
export const ISSUER = ORIGIN;
export const RESOURCE = `${ORIGIN}/api/boss/agent-bridge/mcp`;
export const AUTHORIZE = `${ORIGIN}/api/boss/agent-bridge/oauth/authorize`;
export const TOKEN = `${ORIGIN}/api/boss/agent-bridge/oauth/token`;
export const RESOURCE_METADATA = `${ORIGIN}/.well-known/oauth-protected-resource/api/boss/agent-bridge/mcp`;
export const SCOPES = ["bridge.read", "bridge.write", "offline_access"];
/** What a tool call may need, as a client asks for it. */
export const TOOL_SCOPES = ["bridge.read", "bridge.write"];

type Props = { agent: "dot"; signIn: string };
/** The hash of the code or refresh token being exchanged, and (once taken here) the row that says so. */
export type Claim = { hash: string; taken?: string };
/** Another request holds the same value right now: nothing is issued and nothing ends. */
class Busy extends Error {}
/** A refresh token presented again this soon is two runs at once, not a copy. It still gets nothing. */
export const REFRESH_GRACE_MS = 30_000;

/** The library's fetch wants an execution context; these calls queue nothing on it. */
export const NO_CTX = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;

/** Dot's sign-in works only while the bridge and Dot are both switched on. */
export async function signInOpen(env: Env): Promise<boolean> {
  return Boolean(env.OAUTH_KV) && (await bridgeOn(env.DB)) && (await agentOn(env, "dot"));
}

/**
 * The one library server. `claim` is for the token request being served. The library still accepts the refresh token
 * it just replaced, so that one value is exchanged once is enforced here: the value is taken before the library writes,
 * and the token route gives it back if nothing was issued (our own failure must not use it up).
 */
export function oauthServer(env: Env, claim?: Claim) {
  return new OAuthAuthorizationServer<Env>({
    issuer: ISSUER,
    resources: [RESOURCE],
    defaultResource: RESOURCE,
    authorizeEndpoint: AUTHORIZE,
    tokenEndpoint: TOKEN,
    scopesSupported: SCOPES,
    accessTokenTTL: 3600,
    refreshTokenTTL: (LIMITS.tokenDays * DAY) / 1000,
    // The library's default logs the description, which can quote what a caller sent.
    onError: ({ status, code }) => { console.warn(`agent-bridge oauth ${status} ${code}`); },
    // Runs only after the library has accepted the code or refresh token, so a bad one writes nothing.
    tokenExchangeCallback: async ({ grantType, props }) => {
      const now = Date.now();
      const id = (props as Props | undefined)?.signIn ?? "";
      if (!claim || !(await signInLive(env.DB, id, now))) throw new OAuthError("invalid_grant", { description: "sign in again" });
      const kind = `${grantType === "refresh_token" ? "refresh" : "code"}:${id}`;
      const taken = await env.DB.prepare("INSERT OR IGNORE INTO agent_bridge_usage (agent, kind, window, count) VALUES ('dot', ?, ?, ?)")
        .bind(kind, claim.hash, now).run();
      // Not OAuthError: for invalid_grant the library would drop the grant.
      if (!taken.meta.changes) {
        if (grantType === "refresh_token") await refusedInWindow(env.DB, id, now);
        throw new Busy();
      }
      claim.taken = kind;
      return undefined;
    },
  });
}

// ---- one value, one exchange. In agent_bridge_usage, for these rows, count holds when the value was taken. ----

/** Nothing was issued for it: the same value may be tried again. */
export const giveBack = (db: D1Database, claim: Claim) => db
  .prepare("DELETE FROM agent_bridge_usage WHERE agent = 'dot' AND kind = ? AND window = ?").bind(claim.taken ?? "", claim.hash).run();

/** A second use moments later ends nothing, so it is written down: it may not have been ChatGPT. */
const refusedInWindow = (db: D1Database, signIn: string, now: number) =>
  audit(db, { at: now, actor: "dot", tool: "oauth_refresh_refused", outcome: signIn }).run();

/**
 * A value already exchanged: null when it never was, "busy" for the same refresh token moments later, and otherwise
 * someone holds a copy, so the sign-in it belonged to ends and she is told.
 */
export async function usedAgain(db: D1Database, hash: string, now: number): Promise<"busy" | "ended" | null> {
  const used = await db.prepare("SELECT kind, count AS at FROM agent_bridge_usage WHERE agent = 'dot' AND window = ? AND (kind LIKE 'code:%' OR kind LIKE 'refresh:%')")
    .bind(hash).first<{ kind: string; at: number }>();
  if (!used) return null;
  const [type, id = ""] = used.kind.split(":");
  if (type === "refresh" && now - used.at < REFRESH_GRACE_MS) {
    await refusedInWindow(db, id, now);
    return "busy";
  }
  if (await signInLive(db, id, now)) {
    await db.batch([
      db.prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now, id),
      auditIf(db, { at: now, actor: "dot", tool: "oauth_reuse", outcome: id }),
    ]);
    await tellEnded(db, now, "Dot's sign-in ended: an old sign-in key was used a second time. Press Connect in ChatGPT to sign in again.");
  }
  return "ended";
}

// ---- telling her: the bridge's own alert and card, one while it is open ----

export async function tellEnded(db: D1Database, now: number, line: string): Promise<void> {
  const id = newId("alert");
  const made = await db.prepare(`INSERT OR IGNORE INTO agent_bridge_alerts (id, key, flag, subject, line, sent_to, state, raised_at)
      VALUES (?, 'signin:dot', 'signin_ended', 'dot', ?, '["sequoia"]', 'open', ?)`).bind(id, line, now).run();
  if (made.meta.changes) await card(db, id, "alert", now);
}

/** A new sign-in, or her own disconnect, answers it. */
const closeEnded = (db: D1Database, now: number, why: string) => db
  .prepare("UPDATE agent_bridge_alerts SET state = 'closed', closed_at = ?, closed_why = ? WHERE key = 'signin:dot' AND state = 'open'")
  .bind(now, why);

/** The 90 days are up: the sign-in is marked ended and she is told. The hourly pass calls it. */
export async function endExpired(db: D1Database, now: number): Promise<void> {
  const ended = await db.prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE agent_id = 'dot' AND substr(id, 1, 4) = 'sig_' AND revoked_at IS NULL AND expires_at <= ?")
    .bind(now, now).run();
  if (ended.meta.changes) await tellEnded(db, now, "Dot's sign-in reached its 90 days and ended. Press Connect in ChatGPT to allow it again.");
}

export const hasGrant = async (env: Env): Promise<boolean> =>
  (await oauthServer(env).getOAuthApi(env).listUserGrants("sequoia")).items.length > 0;

/**
 * ChatGPT revoked its own token and the library dropped the grant: the row must not go on saying "signed in". The
 * caller saw a grant before the revocation, so a stale token revoked at a reconnect cannot end the new sign-in.
 */
export async function grantEnded(env: Env, now: number): Promise<void> {
  if (await hasGrant(env)) return;
  const ended = await endSignIns(env.DB, now).run();
  if (ended.meta.changes) await tellEnded(env.DB, now, "ChatGPT ended Dot's sign-in. Press Connect in ChatGPT to sign in again.");
}

/**
 * Her "Disconnect Dot": every key Dot has ends first, then the library's grants. A store that cannot be written then
 * changes nothing she is owed, since the door and the token route both need the row that has just ended.
 */
export async function disconnectDot(env: Env, now: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE agent_id = 'dot' AND revoked_at IS NULL").bind(now),
    closeEnded(env.DB, now, "sequoia"),
    audit(env.DB, { at: now, actor: "sequoia", tool: "oauth_disconnect", outcome: "dot" }),
  ]);
  if (!env.OAUTH_KV) return;
  try {
    const api = oauthServer(env).getOAuthApi(env);
    for (const grant of (await api.listUserGrants("sequoia")).items) await api.revokeGrant(grant.id, "sequoia");
  } catch {
    console.warn("agent-bridge oauth grant not removed; its sign-in has ended");
  }
}

/** Dot's live keys, for her page: the latest sign-in first. */
export async function dotKeys(db: D1Database, now: number): Promise<{ id: string; created_at: number; expires_at: number }[]> {
  return (await db.prepare("SELECT id, created_at, expires_at FROM agent_bridge_tokens WHERE agent_id = 'dot' AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC, id LIMIT 10")
    .bind(now).all<{ id: string; created_at: number; expires_at: number }>()).results;
}

/** The sentence of the open "sign-in ended" alert, or null. */
export async function endedLine(db: D1Database): Promise<string | null> {
  return (await db.prepare("SELECT line FROM agent_bridge_alerts WHERE key = 'signin:dot' AND state = 'open'").first<{ line: string }>())?.line ?? null;
}

// ---- the sign-in row: one per consent, in the token table, so her revoke, the 90 days and a restore all reach it ----

const signInLive = async (db: D1Database, id: unknown, now: number): Promise<boolean> =>
  typeof id === "string" && id.startsWith("sig_") && Boolean(await db
    .prepare("SELECT 1 AS live FROM agent_bridge_tokens WHERE id = ? AND agent_id = 'dot' AND revoked_at IS NULL AND expires_at > ?")
    .bind(id, now).first());

const endSignIns = (db: D1Database, now: number) => db
  .prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE agent_id = 'dot' AND substr(id, 1, 4) = 'sig_' AND revoked_at IS NULL")
  .bind(now);

/** A consent's row. The one before stays until this one has worked. Its hash is of a value no bearer token can take. */
export async function openSignIn(db: D1Database, now: number): Promise<string> {
  const id = newId("sig");
  await db.batch([
    db.prepare("INSERT INTO agent_bridge_tokens (id, agent_id, hash, created_at, expires_at) VALUES (?, 'dot', ?, ?, ?)")
      .bind(id, await sha256(`oauth:${id}`), now, now + LIMITS.tokenDays * DAY),
    audit(db, { at: now, actor: "sequoia", tool: "oauth_consent", outcome: id }),
  ]);
  return id;
}

/** The consent did not complete: its row is void and the sign-in that worked before is untouched. */
export const voidSignIn = (db: D1Database, id: string, now: number) => db
  .prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now, id).run();

/** It completed: every earlier sign-in ends and any "connect again" is answered. */
export const keepOnly = (db: D1Database, id: string, now: number) => db.batch([
  db.prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE agent_id = 'dot' AND substr(id, 1, 4) = 'sig_' AND id <> ? AND revoked_at IS NULL").bind(now, id),
  closeEnded(db, now, "signed_in"),
]);

/** The scopes a consent gives: those asked for that the bridge has, or all of them when neither tool scope was named. */
export function grantedScopes(asked: string[]): string[] {
  const known = SCOPES.filter((scope) => asked.includes(scope));
  return TOOL_SCOPES.some((scope) => known.includes(scope)) ? known : SCOPES;
}

// ---- the one client, entered by hand ----

export async function storedClient(db: D1Database): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM agent_bridge_settings WHERE key = 'oauth_client'").first<{ value: string }>();
  return row?.value ?? null;
}

/** Only ChatGPT's own https callback, as its settings page shows it. No secret is made: the client proves itself with PKCE. */
export async function setClient(env: Env, redirectUri: string, now: number): Promise<string> {
  let url: URL | null = null;
  try { url = new URL(redirectUri); } catch { /* refused below */ }
  if (!url || url.protocol !== "https:" || url.hostname !== "chatgpt.com" || url.port || url.username || url.password || url.hash || url.href !== redirectUri) {
    refuse(400, "bad_redirect", "the redirect address must be the https://chatgpt.com/… one ChatGPT shows, exactly");
  }
  if (!env.OAUTH_KV) refuse(503, "no_store", "the sign-in store is missing");
  const api = oauthServer(env).getOAuthApi(env);
  const made = await api.createClient({
    clientName: "ChatGPT", redirectUris: [redirectUri], tokenEndpointAuthMethod: "none",
    grantTypes: ["authorization_code", "refresh_token"], responseTypes: ["code"],
  });
  for (const other of (await api.listClients()).items) if (other.clientId !== made.clientId) await api.deleteClient(other.clientId);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO agent_bridge_settings (key, value, updated_at) VALUES ('oauth_client', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(made.clientId, now),
    endSignIns(env.DB, now),
    audit(env.DB, { at: now, actor: "sequoia", tool: "oauth_client", outcome: "set" }),
  ]);
  return made.clientId;
}

/** Disconnect: the sign-in ends first, so nothing later can leave it working. */
export async function removeClient(env: Env, now: number): Promise<void> {
  await env.DB.batch([
    endSignIns(env.DB, now),
    env.DB.prepare("DELETE FROM agent_bridge_settings WHERE key = 'oauth_client'"),
    audit(env.DB, { at: now, actor: "sequoia", tool: "oauth_client", outcome: "removed" }),
  ]);
  if (!env.OAUTH_KV) return;
  const api = oauthServer(env).getOAuthApi(env);
  for (const client of (await api.listClients()).items) await api.deleteClient(client.clientId);
}

// ---- the door's question, and the two discovery documents ----

/** Whose OAuth access token this is, or null. A store that cannot be read throws: the caller refuses. */
export async function oauthCaller(env: Env, token: string, now: number): Promise<{ agent: "dot"; scope: string[] } | null> {
  if (!env.OAUTH_KV || token.startsWith("bridge_") || !token.includes(":")) return null;
  const found = await oauthServer(env).validateToken<Props>(RESOURCE, token, env);
  if (!found || found.props?.agent !== "dot" || found.clientId !== (await storedClient(env.DB))) return null;
  return (await signInLive(env.DB, found.props.signIn, now)) ? { agent: "dot", scope: found.scope } : null;
}

/** What the protected resource says about itself (RFC 9728). The route file serves it. */
export const resourceMetadata = () => ({
  resource: RESOURCE,
  authorization_servers: [ISSUER],
  scopes_supported: TOOL_SCOPES,
  bearer_methods_supported: ["header"],
  resource_name: "Boss OS Agent Bridge",
});
