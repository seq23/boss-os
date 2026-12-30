#!/usr/bin/env node
/**
 * EVERY AGENT BRIDGE ROUTE MUST CHECK THE DOOR ITSELF.
 *
 * WHY THIS EXISTS. The bridge is the one place an outside agent reaches Boss OS. Its door paths are
 * skipped at the session gate (BRIDGE_DOOR in routes/agentBridge.ts), so a handler there that forgets
 * `await door(` is open to the whole internet. A test proves today's routes; this fails the build for
 * the next one.
 *
 * THE RULE, over every `agentBridge.<method>("/path", …)` in the router:
 *   - a path under /owner/ is behind the ordinary session, and no door entry may name it;
 *   - every other path awaits door( before anything it does;
 *   - the router is only registered that way (no `.use`, `.route`, or a path held in a variable);
 *   - finding no route at all is a failure, never a pass.
 *
 *   node scripts/validate/agent-bridge-door.mjs
 *   node scripts/validate/agent-bridge-door.mjs --self-test
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ROUTER = "src/worker/boss/routes/agentBridge.ts";

/** Comments out, so a commented-out `await door(` proves nothing. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;{}])\/\/.*$/gm, "$1");

export function problems(source) {
  const text = code(source);
  const found = [];
  const registrations = [...text.matchAll(/\bagentBridge\s*\.\s*(\w+)\s*\(/g)];
  let doorRoutes = 0;
  for (const [i, m] of registrations.entries()) {
    const body = text.slice(m.index, registrations[i + 1]?.index ?? text.length);
    const method = m[1];
    const path = /^agentBridge\s*\.\s*\w+\s*\(\s*"([^"]*)"/.exec(body)?.[1];
    if (!["get", "post", "put", "patch", "delete"].includes(method) || path === undefined) {
      found.push(`agentBridge.${method}(…) is not a plain method with a quoted path, so its door cannot be checked`);
      continue;
    }
    if (path.startsWith("/owner/")) continue;
    doorRoutes += 1;
    // The first thing the handler awaits is the door: nothing may run for a caller before it.
    const first = /\bawait\s+([\w.]+)/.exec(body)?.[1];
    if (first !== "door") found.push(`${method.toUpperCase()} ${path} does not await door( first`);
  }
  if (doorRoutes === 0) found.push("no door route was found, so nothing was checked");
  const door = /export const BRIDGE_DOOR[\s\S]*?\]\);/.exec(text)?.[0];
  if (!door) found.push("BRIDGE_DOOR was not found");
  else if (door.includes("/owner")) found.push("BRIDGE_DOOR names an /owner path, which would drop her session check");
  return found;
}

function selfTest() {
  const good = `export const BRIDGE_DOOR = new Set([\n  \`POST \${BASE}/mcp\`,\n]);
agentBridge.post("/mcp", async (c) => { const a = await door(c, cost); return await mcp(c, a); });
agentBridge.get("/owner/board", async (c) => c.json(await board(c)));`;
  const cases = [
    ["a route with no door", good.replace("const a = await door(c, cost); ", "const a = 1; ")],
    ["a door only in a comment", good.replace("const a = await door(c, cost); ", "/* await door(c, cost) */ ")],
    ["work before the door", good.replace("const a = await door", "await log(c); const a = await door")],
    ["a second route with no door", `${good}\nagentBridge.post("/v1/:tool", async (c) => c.json(await callTool(c)));`],
    ["an /owner path in the door", good.replace("}/mcp`,", "}/mcp`, `POST ${BASE}/owner/tokens`,")],
    ["a middleware registration", `${good}\nagentBridge.use("*", open);`],
    ["a path in a variable", `${good}\nagentBridge.post(PATH, async (c) => { await door(c); });`],
    ["no routes at all", "export const BRIDGE_DOOR = new Set([]);"],
  ];
  const missed = cases.filter(([, source]) => problems(source).length === 0).map(([name]) => name);
  if (problems(good).length) missed.push("a correct router was refused");
  if (missed.length) {
    console.error(`agent-bridge-door self-test FAILED: ${missed.join("; ")}`);
    process.exit(1);
  }
  console.log(`agent-bridge-door self-test passed: ${cases.length} bad routers caught, one good one let through.`);
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  const found = problems(readFileSync(join(ROOT, ROUTER), "utf8"));
  if (found.length) {
    console.error(`agent-bridge-door FAILED (${ROUTER}):\n${found.map((f) => `  - ${f}`).join("\n")}`);
    process.exit(1);
  }
  console.log("agent-bridge-door passed: every route outside /owner/ awaits the door.");
}
