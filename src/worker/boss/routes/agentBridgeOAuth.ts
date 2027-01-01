// Dot's sign-in pages, mounted at /api/agent-bridge (served as /api/boss/agent-bridge): the consent page, the token
// endpoint, and her own route for the one hand-entered client. The protocol is the library's (agentBridge/oauth.ts).
import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { AuthorizationError } from "@cloudflare/workers-oauth-provider";
import type { Env } from "../env";
import { HERS_ONLY, openedByHer, readDevice, readSession, signIn } from "../auth";
import { AppError, ok } from "../lib/http";
import { BridgeError, sha256 } from "../agentBridge/core";
import { AUTHORIZE_PATH, requireTap } from "../agentBridge/passkey";
import {
  AUTHORIZE, ISSUER, NO_CTX, ORIGIN, RESOURCE_METADATA, TOKEN, type Claim, disconnectDot, dotKeys, endedLine,
  giveBack, grantEnded, grantedScopes, hasGrant, keepOnly, oauthServer, openSignIn, removeClient, resourceMetadata, setClient, signInOpen,
  storedClient, usedAgain, voidSignIn,
} from "../agentBridge/oauth";
import { OWN_HOSTS } from "../agentBridge/evidence";

type App = { Bindings: Env; Variables: any };

const PATH = "/api/agent-bridge/oauth";
/** What the session gate lets through by exact method and path: each checks its own caller. */
export const OAUTH_OPEN: ReadonlySet<string> = new Set([`GET ${PATH}/authorize`, `POST ${PATH}/authorize`, `POST ${PATH}/token`, `GET ${PATH}/dot`, `POST ${PATH}/dot`]);

const FORM_BYTES = 8192;

export const agentBridgeOAuth = new Hono<App>();

const here = async (c: Context<App>) => OWN_HOSTS.includes(new URL(c.req.url).hostname) && (await signInOpen(c.env));
const sessionOf = (c: Context<App>) => readSession(c.env, getCookie(c, "boss_session"));

/** The two root documents (and the path form of the first), or null: the app then answers its JSON 404. */
export async function wellKnown(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const resource = url.pathname === "/.well-known/oauth-protected-resource" || url.pathname === new URL(RESOURCE_METADATA).pathname;
  const server = url.pathname === "/.well-known/oauth-authorization-server";
  if (request.method !== "GET" || !OWN_HOSTS.includes(url.hostname) || !(resource || server) || !(await signInOpen(env))) return null;
  if (server) {
    const said = await oauthServer(env).fetch(new Request(`${ISSUER}${url.pathname}`), env, NO_CTX);
    // The library also lists the two secret logins and has no option to drop them; the one client here has no secret.
    return Response.json({ ...(await said.json<Record<string, unknown>>()), token_endpoint_auth_methods_supported: ["none"] }, { status: said.status, headers: said.headers });
  }
  return Response.json(resourceMetadata(), { headers: { "cache-control": "no-store" } });
}

/** A form post as the library reads it, or null: wrong type, too long, or a name given twice. */
async function formOf(request: Request): Promise<URLSearchParams | null> {
  if (!(request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded")) return null;
  const reader = request.body?.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > FORM_BYTES) { await reader.cancel(); return null; }
    chunks.push(new Uint8Array(value));
  }
  const form = new URLSearchParams(await new Blob(chunks).text());
  // Which copy of a repeated name counts is a guess; single use must count the one the library uses.
  return [...form.keys()].length === new Set(form.keys()).size ? form : null;
}

// ---- the page ----

const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

const STYLE = `:root{color-scheme:light dark;--bg:#f7f6f3;--card:#fff;--ink:#1c1b19;--soft:#5d5a54;--line:#dcd9d2;--go:#1c1b19;--goink:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#141312;--card:#1e1d1b;--ink:#f1efe9;--soft:#b3afa6;--line:#38352f;--go:#f1efe9;--goink:#141312}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
main{max-width:30rem;margin:0 auto;padding:24px 16px}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin:12px 0}
h1{font-size:1.3rem;line-height:1.3;margin:0 0 8px}h2{font-size:1rem;margin:0 0 6px}ul{margin:0;padding-left:1.2rem}p{margin:8px 0}.soft{color:var(--soft)}
label{display:block;margin:8px 0}input[type=password]{width:100%;font:inherit;padding:12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
button{width:100%;font:inherit;min-height:48px;margin-top:10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
button.go{background:var(--go);color:var(--goink);border-color:var(--go)}a{color:inherit}[role=alert]{font-weight:600}`;

/** The sign-in page alone runs one script of ours (the passkey tap) and may ask this site for it. */
const TAP_SCRIPT = "script-src 'self'; connect-src 'self'; ";

/** Every page: not framed, not cached, no script unless named, and a form may go only here or on to ChatGPT. */
function page(status: number, title: string, body: string, extra?: Headers, script = ""): Response {
  const headers = new Headers(extra);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("content-security-policy", `default-src 'none'; ${script}style-src 'unsafe-inline'; form-action 'self' https://chatgpt.com; frame-ancestors 'none'; base-uri 'none'`);
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "same-origin");
  headers.set("cache-control", "no-store");
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>${STYLE}</style></head><body><main><h1>${escape(title)}</h1>${body}</main></body></html>`, { status, headers });
}

const off = () => page(503, "Dot's sign-in is switched off", "<p>Nothing was connected. It works only while the Agent Bridge and Dot are both switched on.</p>");
const signInFirst = (then = "press Connect again in ChatGPT", done = "Nothing was connected.") =>
  page(401, "Sign in to Boss OS first", `<p>${done} <a href="/">Open Boss OS</a> in this browser, sign in, then ${then}.</p>`);
// Signed in, but not by her: the same rule and words as every owner write (index.ts), as a page.
const notHers = (done: string) => page(403, HERS_ONLY.message, `<p>${done} ${HERS_ONLY.hint}</p><p><a href="/">Open Boss OS</a></p>`);
const refused = (status: number, why: string) => page(status, "That sign-in request was refused", `<p>Nothing was connected. ${escape(why)}</p><p>Go back to ChatGPT and press Connect again.</p>`);

const CAN: Record<string, string[]> = {
  "bridge.read": ["See the tasks, messages and alerts meant for Dot"],
  "bridge.write": ["Take a task, report on it and hand the result in", "Send a message or a new task to Noelle or Simone, and to no one else"],
};
const CANNOT = [
  "Send, post, buy, book, sign or accept terms",
  "Change an account, a setting or another agent's access",
  "Open anything else in Boss OS: your mail, calendar, files or money",
  "Act as you, Noelle, Simone, Muse or Duet",
];
const list = (items: string[]) => `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;

/** The page itself. The library's request is read from this address, so a wrong passcode can ask again. */
async function consent(c: Context<App>, search: string, problem = "", status = 200): Promise<Response> {
  const api = oauthServer(c.env).getOAuthApi(c.env);
  const asked = await api.parseAuthRequest(new Request(`${AUTHORIZE}${search}`));
  if (asked.clientId !== (await storedClient(c.env.DB))) return refused(400, "It did not come from the ChatGPT connection entered in Boss OS.");
  const about = await api.describeConsent(asked);
  const { handle, headers } = await api.beginConsent(asked);
  return page(status, "Connect Dot to the Agent Bridge?", `
<p class="soft">${escape(about.clientName)} is asking. Either button sends you back to <strong>${escape(about.redirectHost)}</strong>.</p>
<form method="post" action="${escape(`authorize${search}`)}" data-tap-path="${AUTHORIZE_PATH}">
<input type="hidden" name="tap" value="">
<input type="hidden" name="handle" value="${escape(handle)}">
<input type="hidden" name="identity" value="dot">
<section><h2>Signs in as</h2><p>Dot (ChatGPT)</p></section>
<section><h2>Dot will be able to</h2>${list(grantedScopes(about.scope).flatMap((scope) => CAN[scope] ?? []))}</section>
<section><h2>This does not let Dot</h2>${list(CANNOT)}</section>
<p>What Dot reads here is sent to OpenAI. Other chats in your ChatGPT account may be able to use this connection too.</p>
<p class="soft">It stays signed in between runs for up to 90 days. To end it at once, open <a href="dot">Disconnect Dot</a> (${escape(`${ORIGIN.slice(8)}/api/boss/agent-bridge/oauth/dot`)}). Switching Dot or the bridge off blocks it until you switch back on.</p>
${problem ? `<p role="alert">${escape(problem)}</p>` : ""}
<label for="passcode">Your Boss OS passcode</label><input type="password" id="passcode" name="passcode" autocomplete="current-password" required>
<p class="soft">Allow also asks for your passkey.</p>
<p role="alert" data-tap-said hidden></p>
<button class="go" name="decision" value="allow">Allow</button>
<button name="decision" value="deny" formnovalidate>Deny</button>
</form>
<script type="module" src="/bridge-tap.js"></script>`, headers, TAP_SCRIPT);
}

/** A failure of ours is a plain sentence: what broke never reaches the page or the log. */
const broke = (what: string, next = "Go back to ChatGPT and press Connect again.") => {
  console.warn("agent-bridge oauth page failed");
  return page(503, "Something went wrong", `<p role="alert">${what} Try again.</p><p>${next}</p>`);
};

/** The library's refusals: back to the client only where it says that is safe, else said here. */
function authError(error: unknown): Response {
  if (!(error instanceof AuthorizationError)) return broke("Nothing was connected.");
  if (error.redirectTo) return new Response(null, { status: 302, headers: { location: error.redirectTo, "cache-control": "no-store" } });
  return refused(400, "The request was not one Boss OS accepts, or this page was already used.");
}

const redirect = (to: string, extra: Headers) => {
  const headers = new Headers(extra);
  headers.set("location", to);
  headers.set("cache-control", "no-store");
  return new Response(null, { status: 302, headers });
};

agentBridgeOAuth.get("/oauth/authorize", async (c) => {
  try {
    if (!(await here(c))) return off();
    if (!(await sessionOf(c))) return signInFirst();
    return await consent(c, new URL(c.req.url).search);
  } catch (error) { return authError(error); }
});

agentBridgeOAuth.post("/oauth/authorize", async (c) => {
  try {
    if (!(await here(c))) return off();
    if (c.req.header("origin") !== ORIGIN) return refused(403, "The form did not come from this page.");
    const session = await sessionOf(c);
    if (!session) return signInFirst();
    if (!openedByHer(session)) return notHers("Nothing was connected.");
    const form = await formOf(c.req.raw);
    if (!form || form.get("identity") !== "dot") return refused(400, "The form was not the one this page sends.");
    const api = oauthServer(c.env).getOAuthApi(c.env);
    const bound = new Request(AUTHORIZE, { method: "POST", headers: c.req.raw.headers });
    const handle = form.get("handle") ?? "";
    if (form.get("decision") !== "allow") {
      const denied = await api.denyConsent(bound, handle);
      return redirect(denied.redirectTo, denied.headers);
    }
    // Her passcode again and her passkey tap, before the one-time value is used up: a typo costs nothing but a retry.
    try {
      const { tap, passcode: _passcode, ...shown } = Object.fromEntries(form);
      const { token } = await signIn(c.env, { passcode: form.get("passcode") ?? "", jobKey: "", device: await readDevice(c, c.env) }, c.req.header("cf-connecting-ip") ?? "unknown");
      await c.env.SESSIONS.delete(`session:${token}`); // the check only: no second session is left behind
      await requireTap(c.env, tap, { method: "POST", path: AUTHORIZE_PATH, body: shown }, Date.now());
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return await consent(c, new URL(c.req.url).search, `${error.message}. ${error.hint ? `${error.hint} ` : ""}Nothing was connected.`, error.status);
    }
    const approved = await api.approveConsent(bound, handle);
    if (approved.request.clientId !== (await storedClient(c.env.DB))) return refused(400, "It did not come from the ChatGPT connection entered in Boss OS.");
    const signInId = await openSignIn(c.env.DB, Date.now());
    let done: { redirectTo: string };
    try {
      done = await api.completeAuthorization({
        request: approved.request, userId: "sequoia", metadata: {},
        scope: grantedScopes(approved.request.scope), props: { agent: "dot", signIn: signInId },
      });
    } catch (error) {
      await voidSignIn(c.env.DB, signInId, Date.now());
      throw error;
    }
    // The library has already dropped the earlier grant, so a failure to tidy the rows leaves nothing open.
    await keepOnly(c.env.DB, signInId, Date.now()).catch(() => console.warn("agent-bridge oauth earlier rows not ended"));
    return redirect(done.redirectTo, approved.headers);
  } catch (error) { return authError(error); }
});

// ---- her page to end it: a signed-in session, no passcode, and it works with every switch off (it only ever ends) ----

const own = (c: Context<App>) => OWN_HOSTS.includes(new URL(c.req.url).hostname);
const day = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" }).format(at);
const notHere = () => page(404, "Not here", "<p>Open this page on Boss OS itself.</p>");
const signInToEnd = () => signInFirst("open this page again", "Nothing was changed.");
const AGAIN_HERE = `<a href="dot">Open Disconnect Dot</a>`;

async function dotPage(env: Env, done = ""): Promise<Response> {
  const keys = await dotKeys(env.DB, Date.now());
  const ended = await endedLine(env.DB);
  const state = keys[0]
    ? `<section><p><strong>Dot is allowed in.</strong> Since ${day(keys[0].created_at)}, until ${day(keys[0].expires_at)}.</p>
<form method="post" action="dot"><button class="go">Disconnect Dot</button></form>
<p class="soft">Dot stops at once. Connecting again takes your passcode and your passkey.</p></section>`
    : `<section><p><strong>Dot is not connected.</strong></p>${ended ? `<p>${escape(ended)}</p>` : ""}</section>`;
  return page(200, "Dot's connection", `${done ? `<p role="alert">${done}</p>` : ""}${state}<p><a href="/">Back to Boss OS</a></p>`);
}

agentBridgeOAuth.get("/oauth/dot", async (c) => {
  try {
    if (!own(c)) return notHere();
    if (!(await sessionOf(c))) return signInToEnd();
    return await dotPage(c.env);
  } catch { return broke("Nothing was changed.", AGAIN_HERE); }
});

agentBridgeOAuth.post("/oauth/dot", async (c) => {
  try {
    if (!own(c)) return notHere();
    if (c.req.header("origin") !== ORIGIN) return page(403, "That was refused", "<p>Nothing was changed. The press did not come from this page.</p>");
    const session = await sessionOf(c);
    if (!session) return signInToEnd();
    if (!openedByHer(session)) return notHers("Nothing was changed.");
    await disconnectDot(c.env, Date.now());
    return await dotPage(c.env, "Dot is disconnected.");
  } catch { return broke("Dot may still be connected.", AGAIN_HERE); }
});

// ---- the token endpoint: ChatGPT's server, never a browser ----

const oauthJson = (status: number, error: string) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

agentBridgeOAuth.post("/oauth/token", async (c) => {
  if (!(await here(c))) return oauthJson(503, "temporarily_unavailable");
  const form = await formOf(c.req.raw);
  if (!form) return oauthJson(400, "invalid_request");
  const client = await storedClient(c.env.DB);
  if (!client || form.get("client_id") !== client) return oauthJson(401, "invalid_client");
  const grant = form.get("grant_type");
  const revoking = grant === null && form.has("token");
  if (!revoking && grant !== "authorization_code" && grant !== "refresh_token") return oauthJson(400, "unsupported_grant_type");
  const used = revoking ? null : form.get(grant === "refresh_token" ? "refresh_token" : "code");
  // Only the body goes on: a public client names itself there, and no header of the caller's is needed.
  const request = new Request(TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString() });
  const claim: Claim | undefined = used ? { hash: await sha256(used) } : undefined;
  let answer: Response | undefined;
  try {
    const again = claim ? await usedAgain(c.env.DB, claim.hash, Date.now()) : null;
    if (again) return again === "busy" ? oauthJson(503, "temporarily_unavailable") : oauthJson(400, "invalid_grant");
    const had = revoking && (await hasGrant(c.env));
    answer = await oauthServer(c.env, claim).fetch(request, c.env, NO_CTX);
    if (had && answer.ok) await grantEnded(c.env, Date.now());
    return answer;
  } catch {
    // The database or the store failed, or the same value is being exchanged: nothing is issued, the reason stays out.
    return oauthJson(503, "temporarily_unavailable");
  } finally {
    // Nothing was issued, so the value is not used up and ChatGPT's retry works.
    if (claim?.taken && !answer?.ok) await giveBack(c.env.DB, claim).catch(() => console.warn("agent-bridge oauth value not given back"));
  }
});

// ---- her own route (behind the session gate): the one client, entered by hand ----

agentBridgeOAuth.get("/owner/oauth-client", async (c) => ok(c, { client_id: await storedClient(c.env.DB) }));

agentBridgeOAuth.post("/owner/oauth-client", async (c) => {
  const body = await c.req.json<{ redirect_uri?: unknown }>().catch(() => null);
  try {
    const redirectUri = typeof body?.redirect_uri === "string" ? body.redirect_uri : "";
    return ok(c, { client_id: await setClient(c.env, redirectUri, Date.now()) });
  } catch (error) {
    if (!(error instanceof BridgeError)) throw error;
    return c.json({ ok: false, error: { message: error.message, code: error.code } }, error.status);
  }
});

agentBridgeOAuth.delete("/owner/oauth-client", async (c) => {
  await removeClient(c.env, Date.now());
  return ok(c, { client_id: null });
});
