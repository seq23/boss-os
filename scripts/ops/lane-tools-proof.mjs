#!/usr/bin/env node
/**
 * CAN HER TURN REACH HER TOOLS, ON THE MACHINE THAT RUNS IT (27 Dec 2026). The GitHub proof turn ended
 * DUTIES_TOOL_UNAVAILABLE in 40 seconds and no test could have said so: the fault was in the runner's sandbox, not in
 * any function. This runs the REAL launcher (runAgent: her settings, her sandbox, her tool broker, her prompt) and the
 * real `claude`, with a stand-in for the model's API on 127.0.0.1 that asks for one read, `duties`, by whatever route
 * this run offers it. No secret, no model, no spend. CI runs it on the turn's own image and install (lane-tools.yml).
 * Docs read 27 Dec 2026: https://code.claude.com/docs/en/headless, https://code.claude.com/docs/en/agent-sdk/mcp.
 *
 * `--turn` (1 Jan 2027) is ONE WHOLE TURN through the backup container's real entry: lease, refresh of the code, claim,
 * ai-run, claude, the tool, the reply and the end, with Boss OS stood in for too. It runs only inside the image
 * (agent-image-proof.sh), which puts a `claude` first on the launcher's fixed path that points the real one here.
 */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";

// Off a runner it works in a short throwaway home (a Unix socket path has about 100 characters), never in hers.
if (!process.env.CI) process.env.HOME = mkdtempSync("/tmp/lane-");
const { runAgent } = await import("./simone.mjs");

const WHOLE_TURN = process.argv.includes("--turn");
// The entry runs `git reset --hard` on BOSS_OS_REPO: never anywhere but the image's own copy.
if (WHOLE_TURN && process.env.BOSS_OS_REPO !== "/app") throw new Error("NAMED STOP [TURN_PROOF_IN_THE_IMAGE_ONLY]");
const REPLY = "TEST whole-turn reply.";
const ANSWER = "LANE_PROOF_ANSWER";
const TOOL = "mcp__simone__run_tool";
const seen = { offered: [], results: [], told: false };

const event = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => { body += chunk; });
  req.on("end", () => {
    if (req.url.includes("count_tokens")) return res.end(JSON.stringify({ input_tokens: 10 }));
    if (!req.url.startsWith("/v1/messages")) { res.statusCode = 404; return res.end("{}"); }
    const ask = JSON.parse(body);
    const results = ask.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result");
    const names = (ask.tools ?? []).map((t) => t.name);
    let call = null;
    if (names.includes("Bash") || names.includes(TOOL)) {
      seen.offered = names;
      seen.told ||= JSON.stringify(ask.system ?? "").includes(TOOL);
      seen.results = results.map((r) => JSON.stringify(r.content));
      if (!results.length) call = names.includes(TOOL) ? [TOOL, { tool: "duties" }] : ["Bash", { command: "node simone-tool.mjs duties" }];
      // Then one shell command: her turn writes its notes and works through Bash, inside the same sandbox.
      if (results.length === 1) call = ["Bash", { command: "echo LANE_SHELL_$((40+2))" }];
    }
    const block = call ? { type: "tool_use", id: `toolu_${results.length + 1}`, name: call[0], input: call[1] } : { type: "text", text: WHOLE_TURN ? `${REPLY}\nOUTPUT: 1 done` : "done" };
    const stop = call ? "tool_use" : "end_turn";
    const message = { id: "msg_1", type: "message", role: "assistant", model: ask.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
    if (!ask.stream) return res.end(JSON.stringify({ ...message, content: [block], stop_reason: stop }));
    res.writeHead(200, { "content-type": "text/event-stream" });
    event(res, "message_start", { message });
    event(res, "content_block_start", { index: 0, content_block: call ? { ...block, input: {} } : { type: "text", text: "" } });
    event(res, "content_block_delta", { index: 0, delta: call ? { type: "input_json_delta", partial_json: JSON.stringify(call[1]) } : { type: "text_delta", text: block.text } });
    event(res, "content_block_stop", { index: 0 });
    event(res, "message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
    event(res, "message_stop", {});
    return res.end();
  });
});
await new Promise((ready) => model.listen(WHOLE_TURN ? 8765 : 0, "127.0.0.1", ready));

/** The launcher's own settings, arguments and walls; only the model's address and its key are stand-ins. */
function claude(_role, { prompt, cwd, out, env }) {
  const child = spawn("claude", ["-p", ...env.AI_RUN_CLAUDE_ARGS.split(" ")], {
    cwd, stdio: ["pipe", "pipe", "pipe"],
    env: { ...env, ...(process.env.CI ? {} : { PATH: process.env.PATH }), ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.address().port}`,
      ANTHROPIC_API_KEY: "sk-ant-stand-in-for-the-local-server", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
  });
  let log = "", err = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { err += chunk; });
  child.stdin.end(prompt);
  const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
  return new Promise((done) => child.on("close", async (code) => {
    clearTimeout(timer);
    await writeFile(out, log);
    if (code !== 0) console.log(`claude exit ${code}: ${err.slice(0, 600)}`);
    done({ code: code ?? 1, out: log, err, timedOut: code === null });
  }));
}

const api = async () => ({ ok: true, rows: [{ answer: ANSWER }] });
if (WHOLE_TURN) process.exit(await wholeTurn());
let failed = 0;
// One ordinary turn and one hands turn: the two sets of walls a GitHub turn runs under.
for (const source of ["simone_daily", "simone_stuck"]) {
  Object.assign(seen, { offered: [], results: [], told: false });
  const call = { id: "lane-proof", lease: 1, message: { source, body: "Lane proof: read the duties." } };
  const run = await runAgent(call, "Read the duties.", api, "claude_seat", null, { runAsImpl: claude });
  const answered = seen.results.some((r) => r.includes(ANSWER));
  const receipted = run.receipts.some((r) => JSON.stringify(r).includes("duties"));
  const told = seen.offered.includes(TOOL) && seen.told;
  const shell = seen.results.some((r) => r.includes("LANE_SHELL_42"));
  const ok = answered && receipted && told && shell && !run.stop;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok" : "FAILED"} ${source}: answered=${answered} receipted=${receipted} told=${told} shell=${shell} stop=${run.stop ?? "none"}`);
  if (!ok) {
    const init = String(run.log ?? "").split("\n").find((line) => line.includes('"subtype":"init"'));
    console.log(`  mcp_servers=${init ? JSON.stringify(JSON.parse(init).mcp_servers) : "no init line"} offered=${seen.offered.join(",")}`);
    for (const result of seen.results) console.log(`  tool result: ${result.slice(0, 300)}`);
    // The stand-in model wrote every word of this run, so its log holds nothing of hers.
    for (const line of String(run.log ?? "").trim().split("\n").slice(-4)) console.log(`  log: ${line.slice(0, 900)}`);
  }
}
model.close();
console.log(failed ? "NAMED STOP [LANE_TOOLS_UNREACHABLE] her turn cannot reach her tools on this machine" : "her tools answered");
process.exit(failed ? 1 : 0);

async function wholeTurn() {
  const asked = [];
  const answers = {
    "/agents-cloud/lease/renew": { held: true },
    "/simone/claimed": { call: { id: "turn-proof", lease: 1, message: { source: "app", body: "TEST: read the duties and answer." } } },
    "/simone/memory-copy?group=tasks": { files: [{ path: "turn-proof.md", text: "STATUS: PASS a TEST task sheet" }] },
    "/simone/reply": { replied: true },
    "/simone/release": { released: true },
  };
  const boss = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      const path = req.url.replace("/api/boss", "");
      asked.push({ path, body: body ? JSON.parse(body) : null });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: answers[path] ?? await api() }));
    });
  });
  await new Promise((ready) => boss.listen(8764, "127.0.0.1", ready));
  const entry = spawn(process.execPath, ["scripts/ops/container-agent-turn.mjs"], {
    stdio: "inherit",
    env: { ...process.env, BOSS_OS_ORIGIN: "http://127.0.0.1:8764", AGENT_PLACE: "container", AGENT_NAME: "simone",
      AGENT_TURN_ID: "turn-proof", AGENT_TURN_LEASE: "1", AGENT_TURN_TOKEN: "turn-proof-token",
      BOSS_OPEN_LOOPS_TOKEN: "stand-in-machine-token", CLAUDE_CODE_OAUTH_TOKEN: "stand-in-seat-token-not-a-real-one" }, // ai-run refuses under 20 characters
  });
  const timer = setTimeout(() => entry.kill("SIGKILL"), 300_000);
  const code = await new Promise((done) => entry.on("close", done));
  clearTimeout(timer);
  const reply = asked.find((a) => a.path === "/simone/reply")?.body;
  const end = asked.find((a) => a.path === "/agents-cloud/end")?.body;
  const checks = { exit: code === 0, tool: seen.results.some((r) => r.includes(ANSWER)), replied: Boolean(reply?.text?.includes(REPLY)),
    receipted: (reply?.work?.length ?? 0) > 0, ended: end?.ok === true && end?.ran === true };
  const ok = Object.values(checks).every(Boolean);
  console.log(`${ok ? "ok" : "FAILED"} whole turn: ${Object.entries(checks).map(([name, held]) => `${name}=${held}`).join(" ")}`);
  // Every word in this run is the stand-ins', so all of it can be shown.
  if (!ok) for (const { path, body } of asked) console.log(`  asked ${path} ${JSON.stringify(body).slice(0, 300)}`);
  if (!ok) for (const result of seen.results) console.log(`  tool result: ${result.slice(0, 300)}`);
  boss.close();
  model.close();
  return ok ? 0 : 1;
}
