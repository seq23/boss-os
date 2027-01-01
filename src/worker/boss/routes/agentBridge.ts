// The Agent Bridge's two sides (docs/boss/FEATURE_RULES.md "The Agent Bridge").
//
// THE DOOR (`/mcp` and `/v1/*`) is how an outside agent gets in. It is skipped at the session gate by exact
// method and path (BRIDGE_DOOR), so every handler here that is not under `/owner/` MUST await `door()` itself;
// scripts/validate/agent-bridge-door.mjs fails the build when one does not.
// The checks run in this order: bridge switch, web-page origin, body size, token, agent switch, rate.
//
// HER SIDE (`/owner/*`) is behind the ordinary Boss OS session like any other route.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Env, Vars } from "../env";
import {
  agentOn, bridgeOn, BridgeError, mintToken, refuse, revokeToken, setSwitch, spendLimits, tokenAgent, type Agent,
} from "../agentBridge/core";
import { OWN_HOSTS } from "../agentBridge/evidence";
import { passkeyState, register, registerOptions, TAP_HEADER, tapOptions } from "../agentBridge/passkey";
import { AppError } from "../lib/http";
import { oauthCaller, RESOURCE_METADATA, signInOpen, TOOL_SCOPES } from "../agentBridge/oauth";
import { callTool, SHAPES } from "../agentBridge/tools";
import { syncCardsSoon } from "../agentBridge/cards";
import { board, cardView, decideCard, taskPage } from "../agentBridge/screens";
import { AGENTS, LIMITS, NEVER_DO, OUTSIDE, READ_ONLY_TOOLS, TOOL_NAMES, mayUse, toolsOf } from "../../../shared/boss/agentBridge.mjs";

type App = { Bindings: Env; Variables: Vars };
type Ctx = Context<App>;

const BASE = "/api/agent-bridge";
const OUTSIDE_TOOLS = TOOL_NAMES.filter((t) => OUTSIDE.some((a) => mayUse(a, t)));

/** The only requests that skip the session gate, each by its exact method and path. Never a prefix. */
export const BRIDGE_DOOR: ReadonlySet<string> = new Set([
  `POST ${BASE}/mcp`, `GET ${BASE}/mcp`, `DELETE ${BASE}/mcp`, `GET ${BASE}/v1/openapi.json`,
  ...OUTSIDE_TOOLS.map((t) => `POST ${BASE}/v1/${t}`),
]);

const DESCRIPTIONS: Record<string, string> = {
  create_task: "Ask Noelle or Simone for work.",
  delegate_task: "Give an agent a task.",
  send_message: "Send a short message to an agent, optionally on a task.",
  list_inbox: "Read what is waiting for you. Read only.",
  get_task: "Read one task you are on. Read only.",
  read_board: "Read the open tasks. Read only.",
  claim_task: "Take a task before working on it. The claim is a lease that runs out.",
  reply_task: "Say progress, ask a question, or stop with a reason (named_stop gives the task back).",
  complete_task: "Hand in the finished work with its evidence.",
  accept_task: "Accept handed-in work.",
  return_task: "Return handed-in work with the reason.",
  withdraw_task: "Withdraw a task.",
  reassign_task: "Move a task to another agent.",
  hold_task: "Hold a task with the reason.",
  clear_hold: "Clear your own hold.",
  answer_hold: "Answer a hold on your task.",
  lift_hold: "Lift a hold, naming why.",
  triage: "Approve or refuse a task that waits for triage.",
  reorder_task: "Change a task's rank.",
  raise_alert: "Raise a flag about a task or an agent.",
};
const schemaOf = (tool: string) => z.toJSONSchema(SHAPES[tool]!) as { type: "object"; [key: string]: unknown };
const readOnly = (tool: string) => (READ_ONLY_TOOLS as readonly string[]).includes(tool);

/** A refusal in words the caller may see. Anything unexpected is "unavailable": nothing of it goes out or into a log. */
function asRefusal(e: unknown): BridgeError {
  if (e instanceof BridgeError) return e;
  console.error("agent_bridge_unavailable", e instanceof Error ? e.name : typeof e);
  return new BridgeError(503, "unavailable", "the bridge cannot answer right now", 600);
}
const refusalBody = (e: BridgeError) => ({ ok: false, code: e.code, error: e.message, ...(e.retryAfter ? { retry_after: e.retryAfter } : {}) });
async function refusal(c: Ctx, e: unknown): Promise<Response> {
  const r = asRefusal(e);
  if (r.retryAfter) c.header("Retry-After", String(r.retryAfter));
  // Where a client that signs in (Dot) starts: the metadata document, and the scopes to ask for. The document is
  // served only while sign-in is open, so it is named only then: a client sent to a missing page guesses wrong.
  const where = `resource_metadata="${RESOURCE_METADATA}", scope="${TOOL_SCOPES.join(" ")}"`;
  if (r.status === 401) {
    const open = await signInOpen(c.env).catch(() => false);
    c.header("WWW-Authenticate", `Bearer realm="agent-bridge"${open ? `, ${where}` : ""}`);
  }
  if (r.code === "insufficient_scope") c.header("WWW-Authenticate", `Bearer error="insufficient_scope", ${where}`);
  return c.json(refusalBody(r), r.status);
}

/** The body as text, never more than the limit read: a caller's Content-Length is not believed. */
async function readBody(request: Request): Promise<string> {
  const tooBig = () => refuse(413, "too_large", `a call is at most ${LIMITS.bodyBytes} bytes`);
  if (Number(request.headers.get("content-length") ?? 0) > LIMITS.bodyBytes) tooBig();
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > LIMITS.bodyBytes) {
      await reader.cancel();
      tooBig();
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** A refused token is counted by the rate-limit binding, never in D1. */
async function badToken(env: Env, caller: string): Promise<never> {
  const slow = await env.BRIDGE_BAD_TOKEN?.limit({ key: caller }).then((r) => !r.success, () => false);
  if (slow) refuse(429, "bad_token_limit", "too many refused tokens", 60);
  return refuse(401, "bad_token", "a current agent token is needed");
}

interface Cost { write: boolean; reserved: boolean }
const READ: Cost = { write: false, reserved: false };
/** Finishing, and stopping with a reason, keep a reserve when the day's writes are used. */
function costOf(tool: unknown, args: unknown): Cost {
  const name = typeof tool === "string" ? tool : "";
  const stop = name === "reply_task" && (args as { kind?: unknown } | null | undefined)?.kind === "named_stop";
  return { write: !readOnly(name), reserved: name === "complete_task" || stop };
}

/** Every door request passes this, or gets nothing. */
async function door(c: Ctx, cost: (body: unknown) => Cost): Promise<{ agent: Agent; body: unknown; now: number }> {
  const env = c.env;
  const now = Date.now();
  if (!(await bridgeOn(env.DB))) refuse(503, "bridge_off", "the bridge is switched off", 3600);
  const origin = c.req.header("origin");
  if (origin !== undefined && !OWN_HOSTS.some((h) => origin === `https://${h}`)) refuse(403, "bad_origin", "calls from a web page are refused");
  const text = await readBody(c.req.raw);
  const token = /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
  // A bridge token, or else Dot's OAuth sign-in (agentBridge/oauth.ts), which carries the scopes she allowed.
  const held = await tokenAgent(env.DB, token, now);
  const signedIn = held ? null : await oauthCaller(env, token, now);
  const agent = held ?? signedIn?.agent ?? (await badToken(env, c.req.header("cf-connecting-ip") ?? "unknown"));
  if (!(await agentOn(env, agent))) refuse(503, "agent_off", "this agent is switched off", 3600);
  let body: unknown;
  let unreadable = false;
  if (text) {
    try { body = JSON.parse(text); } catch { unreadable = true; }
  }
  const spent = cost(body);
  // Counted before the body is judged, so nonsense with a good token is still limited.
  await spendLimits(env.DB, agent, spent.write, spent.reserved, now);
  // A tool call needs the scope she allowed; connecting and listing tools (READ) need only the sign-in.
  if (signedIn && spent !== READ && !signedIn.scope.includes(spent.write ? "bridge.write" : "bridge.read")) refuse(403, "insufficient_scope", "this sign-in was not allowed to do that");
  if (unreadable) refuse(400, "bad_json", "the body is not JSON");
  return { agent, body, now };
}

// ─── MCP (stateless streamable HTTP) ─────────────────────────────────────────
const signsIn = (scope: string) => {
  const securitySchemes = [{ type: "oauth2", scopes: [scope] }];
  return { securitySchemes, _meta: { securitySchemes } };
};

async function mcp(c: Ctx, agent: Agent, body: unknown): Promise<Response> {
  // One message a request: a batch would be many calls counted as one.
  if (body === undefined || Array.isArray(body)) refuse(400, "one_message", "send one JSON-RPC message per request");
  const server = new Server({ name: "boss-os-agent-bridge", version: "1" }, { capabilities: { tools: {} }, instructions: NEVER_DO });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolsOf(agent).map((name) => ({
      name, description: DESCRIPTIONS[name] ?? name, inputSchema: schemaOf(name),
      ...(readOnly(name) ? { annotations: { readOnlyHint: true } } : {}),
      // ChatGPT reads how to sign in from each tool (developers.openai.com/apps-sdk/build/auth).
      ...(agent === "dot" ? signsIn(readOnly(name) ? "bridge.read" : "bridge.write") : {}),
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    try {
      const out = await callTool(c.env, agent, req.params.name, req.params.arguments, Date.now());
      if (!readOnly(req.params.name)) await syncCardsSoon(c.env);
      return { content: [{ type: "text" as const, text: JSON.stringify(out) }] };
    } catch (e) {
      return { content: [{ type: "text" as const, text: JSON.stringify(refusalBody(asRefusal(e))) }], isError: true };
    }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw, { parsedBody: body });
}

export const agentBridge = new Hono<App>();

agentBridge.post("/mcp", async (c) => {
  try {
    const { agent, body } = await door(c, (b) => {
      const m = b as { method?: unknown; params?: { name?: unknown; arguments?: unknown } } | undefined;
      return m?.method === "tools/call" ? costOf(m.params?.name, m.params?.arguments) : READ;
    });
    return await mcp(c, agent, body);
  } catch (e) {
    return refusal(c, e);
  }
});

// No stream and no session to end: after the door, both are "method not allowed".
agentBridge.get("/mcp", async (c) => {
  try {
    await door(c, () => READ);
    c.header("Allow", "POST");
    return c.json({ ok: false, code: "post_only", error: "send JSON-RPC by POST" }, 405);
  } catch (e) {
    return refusal(c, e);
  }
});
agentBridge.delete("/mcp", async (c) => {
  try {
    await door(c, () => READ);
    c.header("Allow", "POST");
    return c.json({ ok: false, code: "post_only", error: "there is no session to end" }, 405);
  } catch (e) {
    return refusal(c, e);
  }
});

// ─── REST, from the same shapes ──────────────────────────────────────────────
agentBridge.get("/v1/openapi.json", async (c) => {
  try {
    const { agent } = await door(c, () => READ);
    return c.json({
      openapi: "3.1.0",
      info: { title: "Boss OS Agent Bridge", version: "1", description: NEVER_DO },
      servers: [{ url: `https://${OWN_HOSTS[0]}/api/boss/agent-bridge` }],
      components: { securitySchemes: { token: { type: "http", scheme: "bearer" } } },
      security: [{ token: [] }],
      paths: Object.fromEntries(toolsOf(agent).map((name) => [`/v1/${name}`, {
        post: {
          operationId: name, summary: DESCRIPTIONS[name] ?? name,
          requestBody: { required: true, content: { "application/json": { schema: schemaOf(name) } } },
          responses: { "200": { description: "done" }, default: { description: "refused, with a code and when to retry" } },
        },
      }])),
    });
  } catch (e) {
    return refusal(c, e);
  }
});
agentBridge.post("/v1/:tool", async (c) => {
  try {
    const tool = c.req.param("tool");
    const { agent, body, now } = await door(c, (b) => costOf(tool, b));
    const data = await callTool(c.env, agent, tool, body, now);
    if (!readOnly(tool)) await syncCardsSoon(c.env);
    return c.json({ ok: true, data });
  } catch (e) {
    return refusal(c, e);
  }
});

// ─── Her side: session-gated, never in BRIDGE_DOOR ───────────────────────────
async function input<T>(c: Ctx, shape: z.ZodType<T>): Promise<T> {
  const parsed = shape.safeParse(await c.req.json().catch(() => null));
  return parsed.success ? parsed.data : refuse(400, "bad_input", "that request is not the right shape");
}
const badShape = (): never => {
  throw new AppError(400, "That request is not the right shape");
};

/** The board (design 17), with token ids and dates so one can be revoked: never a token's value or hash. */
agentBridge.get("/owner/board", async (c) => {
  try {
    const tokens = await c.env.DB.prepare("SELECT id, agent_id, created_at, expires_at, revoked_at FROM agent_bridge_tokens ORDER BY created_at DESC LIMIT 50").all();
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true, data: { ...(await board(c.env)), tokens: tokens.results } });
  } catch (e) {
    return refusal(c, e);
  }
});
agentBridge.get("/owner/tasks/:id", async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true, data: await taskPage(c.env, c.req.param("id")) });
  } catch (e) {
    return refusal(c, e);
  }
});
agentBridge.get("/owner/cards/:approval", async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true, data: await cardView(c.env, c.req.param("approval")) });
  } catch (e) {
    return refusal(c, e);
  }
});
/** Her tap, naming the hash of what the screen showed her. */
agentBridge.post("/owner/cards/:approval", async (c) => {
  try {
    const words = (max: number) => z.string().trim().min(1).max(max);
    const tap = await input(c, z.strictObject({
      choice: z.enum(["yes", "change", "no"]), hash: z.string().max(64),
      edit: z.strictObject({ title: words(200), brief: words(8000), criteria: words(8000) }).optional(),
    }));
    return c.json({ ok: true, data: await decideCard(c.env, c.req.param("approval"), tap, Date.now(), c.get("tapped") === true) });
  } catch (e) {
    return refusal(c, e);
  }
});
agentBridge.post("/owner/switch", async (c) => {
  try {
    const { target, on } = await input(c, z.strictObject({ target: z.enum(["bridge", ...AGENTS.filter((a) => a !== "sequoia")]), on: z.boolean() }));
    await setSwitch(c.env, target, on, Date.now());
    await syncCardsSoon(c.env);
    return c.json({ ok: true, data: { target, on } });
  } catch (e) {
    return refusal(c, e);
  }
});
/** The token is in this one answer and nowhere else. */
agentBridge.post("/owner/tokens", async (c) => {
  try {
    const { agent } = await input(c, z.strictObject({ agent: z.string().max(20) }));
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true, data: await mintToken(c.env.DB, agent, Date.now()) });
  } catch (e) {
    return refusal(c, e);
  }
});
agentBridge.delete("/owner/tokens/:id", async (c) => {
  try {
    if (!(await revokeToken(c.env.DB, c.req.param("id"), Date.now()))) refuse(404, "no_token", "no live token with that id");
    return c.json({ ok: true, data: { revoked: true } });
  } catch (e) {
    return refusal(c, e);
  }
});
/*
 * Passkeys (agentBridge/passkey.ts). `tapGuard` in index.ts asks every other write here for a tap; these three
 * check their own proof (the setup code, or a tap on a passkey already saved). Their refusals go to the app's
 * error handler, so the screen gets the plain sentence and what to do.
 */
agentBridge.get("/owner/passkeys", async (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, data: await passkeyState(c.env.DB, c.env) });
});
agentBridge.post("/owner/taps", async (c) => {
  const { method, path, body } = await input(c, z.strictObject({ method: z.enum(["POST", "DELETE"]), path: z.string().max(300), body: z.unknown() })).catch(badShape);
  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, data: await tapOptions(c.env, { method, path, body: body ?? null }, Date.now()) });
});
agentBridge.post("/owner/passkeys/options", async (c) => {
  const body = await input(c, z.strictObject({ code: z.string().max(200).optional() })).catch(badShape);
  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, data: await registerOptions(c.env, body, c.req.header(TAP_HEADER), Date.now()) });
});
agentBridge.post("/owner/passkeys", async (c) => {
  const { response } = await input(c, z.strictObject({ response: z.looseObject({ id: z.string().max(1400), response: z.looseObject({}) }) })).catch(badShape);
  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, data: await register(c.env, response as unknown as Parameters<typeof register>[1], Date.now()) });
});
/** Her own tasks and withdrawals go through the same rules as anyone's (create_task, withdraw_task, …). */
agentBridge.post("/owner/tools/:tool", async (c) => {
  try {
    const body = await c.req.json().catch(() => null);
    const data = await callTool(c.env, "sequoia", c.req.param("tool"), body, Date.now());
    await syncCardsSoon(c.env);
    return c.json({ ok: true, data });
  } catch (e) {
    return refusal(c, e);
  }
});
