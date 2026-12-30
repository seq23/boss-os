// Dot's sign-in. The OAuth protocol itself is @cloudflare/workers-oauth-provider; this file is our rules around it
// (docs/boss/FEATURE_RULES.md "The Agent Bridge: Dot's sign-in"). The token check (core.ts) holds no OAuth code.
// Everything here fails closed: no KV, a switch that cannot be read or a sign-in row that is gone is a refusal.
import { OAuthAuthorizationServer, OAuthError } from "@cloudflare/workers-oauth-provider";
import type { Env } from "../env";
import { agentOn, audit, auditIf, bridgeOn, newId, refuse, sha256, within } from "./core";
import { OWN_HOSTS } from "./evidence";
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

/** The library's fetch wants an execution context; these calls queue nothing on it. */
export const NO_CTX = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;

/** Dot's sign-in works only while the bridge and Dot are both switched on. */
export async function signInOpen(env: Env): Promise<boolean> {
  return Boolean(env.OAUTH_KV) && (await bridgeOn(env.DB)) && (await agentOn(env, "dot"));
}

/**
 * The one library server. `presented` is the hash of the code or refresh token in the token request being served:
 * the library still accepts the refresh token it just replaced, so single use is enforced here.
 */
export function oauthServer(env: Env, presented?: string) {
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
      if (!presented || !(await signInLive(env.DB, id, now))) throw new OAuthError("invalid_grant", { description: "sign in again" });
      if (await within(env.DB, "dot", grantType === "refresh_token" ? "refresh" : "code", presented, 1)) return undefined;
      // Presented twice: someone holds a copy. The whole sign-in ends.
      await env.DB.batch([
        env.DB.prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now, id),
        auditIf(env.DB, { at: now, actor: "dot", tool: "oauth_reuse", outcome: id }),
      ]);
      throw new OAuthError("invalid_grant", { description: "already used; sign in again" });
    },
  });
}

// ---- the sign-in row: one per consent, in the token table, so her revoke, the 90 days and a restore all reach it ----

const signInLive = async (db: D1Database, id: unknown, now: number): Promise<boolean> =>
  typeof id === "string" && id.startsWith("sig_") && Boolean(await db
    .prepare("SELECT 1 AS live FROM agent_bridge_tokens WHERE id = ? AND agent_id = 'dot' AND revoked_at IS NULL AND expires_at > ?")
    .bind(id, now).first());

const endSignIns = (db: D1Database, now: number) => db
  .prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE agent_id = 'dot' AND substr(id, 1, 4) = 'sig_' AND revoked_at IS NULL")
  .bind(now);

/** A new sign-in ends the one before it. Its hash is of a value no bearer token can take. */
export async function openSignIn(db: D1Database, now: number): Promise<string> {
  const id = newId("sig");
  await db.batch([
    endSignIns(db, now),
    db.prepare("INSERT INTO agent_bridge_tokens (id, agent_id, hash, created_at, expires_at) VALUES (?, 'dot', ?, ?, ?)")
      .bind(id, await sha256(`oauth:${id}`), now, now + LIMITS.tokenDays * DAY),
    audit(db, { at: now, actor: "sequoia", tool: "oauth_consent", outcome: id }),
  ]);
  return id;
}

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

/** The two root documents (and the path form of the first), or null: the app then answers its JSON 404. */
export async function wellKnown(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const resource = url.pathname === "/.well-known/oauth-protected-resource" || url.pathname === new URL(RESOURCE_METADATA).pathname;
  const server = url.pathname === "/.well-known/oauth-authorization-server";
  if (request.method !== "GET" || !OWN_HOSTS.includes(url.hostname) || !(resource || server) || !(await signInOpen(env))) return null;
  if (server) return oauthServer(env).fetch(new Request(`${ISSUER}${url.pathname}`), env, NO_CTX);
  return Response.json({
    resource: RESOURCE,
    authorization_servers: [ISSUER],
    scopes_supported: TOOL_SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Boss OS Agent Bridge",
  }, { headers: { "cache-control": "no-store" } });
}
