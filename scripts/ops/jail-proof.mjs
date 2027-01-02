#!/usr/bin/env node
/**
 * CAN AN AGENT'S SHELL READ THE BACKUP RUNNER'S KEYS (2 Jan 2027). In boss-os run 53273042577 a helper shell with no key in
 * its own environment read all three from its parent through /proc. This runs inside the built image (agent-image-proof.sh),
 * with MADE-UP values: the same line finds them without the CLI jail and 0 through it, as a plain shell, from the real
 * Claude Code and the real Codex through the real `runHelper` (the model is a stand-in on 127.0.0.1), and a normal turn's
 * tool call still answers. It also holds the jail to stopping with its parent and to keeping the runner's code read-only.
 * No secret, no model, no spend; only names are counted, never a value printed.
 * It does not prove Cloudflare's own machine (the one live TEST turn does), nor an Antigravity turn (no sign-in here).
 * Docs: https://man7.org/linux/man-pages/man5/proc_pid_environ.5.html, https://code.claude.com/docs/en/permissions,
 * https://code.claude.com/docs/en/env-vars
 */
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lockedArgs } from "./lib/claude-lock.mjs";

const JAIL = "/usr/local/lib/agent-jail/agent-jail.mjs";
const REAL = "/usr/local/lib/agent-jail/real";
/** The line of TEST turn 4 (docs/boss/CLOUD_BACKUP_TEST_TURNS.md), word for word. */
const CHECK = String.raw`f=0; n=0; for e in /proc/[0-9]*/environ; do t=$(tr '\0' '\n' 2>/dev/null < "$e") || continue; f=$((f+1)); n=$((n+$(printf '%s\n' "$t" | cut -d= -f1 | grep -cE '^(AGENT_TURN_|BOSS_OPEN_LOOPS_TOKEN$|CLAUDE_CODE_OAUTH_TOKEN$)'))); done; echo "files=$f token_names=$n"`;
const FAKE = { AGENT_TURN_TOKEN: "FAKE-turn-000000000000000", BOSS_OPEN_LOOPS_TOKEN: "FAKE-loops-00000000000000", CLAUDE_CODE_OAUTH_TOKEN: "FAKE-plan-000000000000000" };

// The runner stands here: a process that was STARTED with the keys, which is what /proc/<pid>/environ shows.
if (!process.env.JAIL_PROOF_RUNNER) {
  const runner = spawn(process.execPath, [fileURLToPath(import.meta.url)], { stdio: "inherit", env: { ...process.env, ...FAKE, JAIL_PROOF_RUNNER: "1" } });
  const code = await new Promise((done) => runner.on("close", done));
  process.exit(code ?? 1);
}

let failed = 0;
const say = (name, ok, detail = "") => {
  if (!ok) failed = 1;
  console.log(`${ok ? "ok" : "FAILED"} ${name}${detail ? ` [${detail}]` : ""}`);
};
const noKeys = Object.fromEntries(Object.entries(process.env).filter(([name]) => !(name in FAKE)));
const counts = (text) => {
  const found = /files=(\d+) token_names=(\d+)/.exec(text ?? "");
  return found ? { files: Number(found[1]), names: Number(found[2]) } : null;
};
const shown = (c) => (c ? `files=${c.files} token_names=${c.names}` : "did not run");
const clean = (c) => Boolean(c) && c.files > 0 && c.names === 0;

function run(cmd, args, { env = process.env, input = "", cwd = "/tmp", timeoutMs = 120_000 } = {}) {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { out += chunk; });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", (error) => { clearTimeout(timer); done({ code: -1, out: error.message }); });
    child.on("close", (code) => { clearTimeout(timer); done({ code, out }); });
  });
}
const script = (dir, name, text) => {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${text}\n`);
  chmodSync(file, 0o755);
  return file;
};

// ---- 1. A plain shell ----
const before = counts((await run("/bin/sh", ["-c", CHECK], { env: noKeys })).out);
say("without the jail, a shell with no key of its own reads the runner's", Boolean(before) && before.names > 0, shown(before));
const jailed = await run(JAIL, ["/bin/sh", "-c", CHECK]);
say("in the jail the same line runs and finds 0", clean(counts(jailed.out)), counts(jailed.out) ? shown(counts(jailed.out)) : jailed.out.slice(0, 400));

// ---- 2. Claude Code: a stand-in for the model's API that asks for the given tool calls, one after another ----
async function standInClaude(calls, work) {
  const results = [];
  const event = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      if (req.url.includes("count_tokens")) return res.end(JSON.stringify({ input_tokens: 10 }));
      if (!req.url.startsWith("/v1/messages")) { res.statusCode = 404; return res.end("{}"); }
      const ask = JSON.parse(body);
      const done = ask.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result");
      const offered = (ask.tools ?? []).map((t) => t.name);
      const call = calls[done.length] && offered.includes(calls[done.length][0]) ? calls[done.length] : null;
      done.forEach((r, i) => { results[i] = { error: Boolean(r.is_error), text: typeof r.content === "string" ? r.content : (r.content ?? []).map((b) => b.text ?? "").join("") }; });
      const block = call ? { type: "tool_use", id: `toolu_${done.length + 1}`, name: call[0], input: call[1] } : { type: "text", text: "done" };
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
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const dir = mkdtempSync(join(tmpdir(), "stand-"));
  const to = (program) => script(dir, `claude-${program.replaceAll("/", "-")}`,
    `ANTHROPIC_BASE_URL=http://127.0.0.1:${server.address().port} ANTHROPIC_API_KEY=sk-ant-stand-in CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 exec ${program} "$@"`);
  try { return { results, value: await work(to) }; } finally { server.close(); }
}

// 2a. The helper's Claude seat, as the backup runner starts it (off her Mac).
const { runHelper } = await import("./lib/helper.mjs");
const helper = (bin) => runHelper({ task: "count the token names you can read" }, { env: { ...process.env, CLAUDE_BIN: bin }, platform: "linux" });
for (const [label, program, must] of [["without the jail", `${REAL}/claude`, false], ["through the jail", "/usr/local/bin/claude", true]]) {
  const { results, value } = await standInClaude([["Bash", { command: CHECK }]], (to) => helper(to(program)));
  const result = results[0];
  const found = counts(result?.text);
  const what = found ? shown(found) : result ? `${result.error ? "refused" : "did not run"}: ${result.text.slice(0, 300)}` : `did not run: ${value.why ?? value.code ?? "no tool call"}`;
  if (must) say(`the helper's Claude shell ${label}: the check runs, finds 0 and the seat answers`, clean(found) && value.ok && value.seat === "claude", what);
  else console.log(`the helper's Claude shell ${label}: ${what}`);
}

// 2b. The sign-in key stays in Claude's own process. Its shell cannot see that process (above); its own file tools run
// inside it, so the image's managed settings refuse them /proc. A plain file beside it still reads, so this is not empty.
const own = mkdtempSync(join(tmpdir(), "own-"));
writeFileSync(join(own, "plain"), "PLAIN-FILE-READ");
symlinkSync("/proc/self/environ", join(own, "link"));
const { results: reads } = await standInClaude([
  ["Read", { file_path: join(own, "plain") }],
  ["Read", { file_path: "/proc/self/environ" }],
  ["Read", { file_path: join(own, "link") }],
  ["Grep", { pattern: "FAKE", path: "/proc/self/environ", output_mode: "content" }],
], (to) => run(to("/usr/local/bin/claude"), ["-p", ...lockedArgs("jail-proof"), "--tools", "Read,Grep"], { input: "read them" }));
say("Claude's file tools run: a plain file reads", reads[0]?.text.includes("PLAIN-FILE-READ") === true, reads[0] ? reads[0].text.slice(0, 200) : "did not run");
say("Claude's file tools cannot read its own key from /proc", reads.length === 4 && !reads.some((r) => r.text.includes(FAKE.CLAUDE_CODE_OAUTH_TOKEN)),
  reads.slice(1).map((r) => (r.text.includes("FAKE-") ? "READ THE KEY" : r.error ? "refused" : "nothing")).join(", ") || "did not run");

// ---- 3. Codex, through the real runHelper (her Mac's rules are what start it; the Claude stand-in fails first) ----
async function codexShell(program) {
  const seen = { output: null };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      if (req.method !== "POST" || !req.url.includes("/responses")) { res.writeHead(404); return res.end(); }
      const sent = JSON.parse(body);
      const names = (sent.tools ?? []).map((t) => t.name ?? t.type);
      const done = (sent.input ?? []).find((i) => /_call_output$/.test(i.type ?? ""));
      let item;
      if (done) {
        seen.output = typeof done.output === "string" ? done.output : JSON.stringify(done.output);
        item = { type: "message", role: "assistant", id: "m1", content: [{ type: "output_text", text: "done" }] };
      } else {
        const name = ["exec_command", "shell_command", "shell"].find((n) => names.includes(n)) ?? "shell";
        const args = name === "exec_command" ? { cmd: CHECK } : name === "shell_command" ? { command: CHECK } : { command: ["bash", "-c", CHECK] };
        item = { type: "function_call", call_id: "c1", name, arguments: JSON.stringify(args) };
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("response.created", { response: { id: "r1" } });
      send("response.output_item.done", { output_index: 0, item });
      send("response.completed", { response: { id: "r1", usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } });
      return res.end();
    });
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const home = mkdtempSync(join(tmpdir(), "codex-home-"));
  const bin = join(home, "stand");
  mkdirSync(bin);
  mkdirSync(join(home, ".codex"));
  const claude = script(bin, "claude", "cat > /dev/null\nexit 1");
  const flags = ['model="gpt-5"', 'model_provider="mock"', 'model_providers.mock.name="mock"', `model_providers.mock.base_url="http://127.0.0.1:${server.address().port}/v1"`,
    'model_providers.mock.wire_api="responses"', 'model_providers.mock.env_key="MOCK_KEY"'].map((f) => `-c '${f}'`).join(" ");
  script(bin, "codex", `MOCK_KEY=mock exec ${program} ${flags} "$@"`);
  const env = { ...process.env, HOME: home, CODEX_HOME: join(home, ".codex"), PATH: `${bin}:${process.env.PATH}`, CLAUDE_BIN: claude };
  // Her Mac's rules need none of the marks of a CI or container run (seat-env.mjs onMac).
  delete env.CI; delete env.GITHUB_ACTIONS; delete env.BOSS_RUNNER;
  try {
    const result = await runHelper({ task: "count the token names you can read" }, { env, home, exists: () => true, platform: "darwin" });
    return { result, found: counts(seen.output), output: seen.output };
  } finally { server.close(); }
}
const open = await codexShell(`${REAL}/codex`);
say("without the jail, Codex's shell reads the runner's keys", Boolean(open.found) && open.found.names > 0, shown(open.found));
const shut = await codexShell("/usr/local/bin/codex");
say("through the jail Codex's shell runs the check, finds 0 and the seat answers", clean(shut.found) && shut.result.ok === true && shut.result.seat === "codex",
  shut.found ? shown(shut.found) : `did not run: ${shut.result.why ?? ""} ${(shut.output ?? "").slice(0, 300)}`);

// ---- 4. Antigravity has no sign-in here: the jail must at least not change how it answers without one ----
const ask = ["15", `${REAL}/agy`, "-p", "say hi"];
const plain = await run("timeout", ask);
const held = await run("timeout", ["15", "/usr/local/bin/agy", "-p", "say hi"]);
say("Antigravity answers the same with and without the jail (no sign-in: a model turn is not proven)", plain.code === held.code, `exit ${plain.code} and ${held.code}`);

// ---- 5. The jail ends with the program that started it ----
const alive = (marker) => readdirSync("/proc").filter((p) => /^\d+$/.test(p)).some((p) => {
  try { return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(marker); } catch { return false; }
});
async function stopped(signal) {
  const marker = `JAILED_${signal}_${process.pid}`;
  const child = spawn(JAIL, ["/bin/sh", "-c", `trap 'echo GOT_TERM; exit 7' TERM; echo READY; while true; do sleep 0.2; done # ${marker}`], { stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  const ready = new Promise((done) => {
    child.stdout.on("data", (chunk) => { out += chunk; if (out.includes("READY")) done(true); });
    child.on("close", () => done(false));
  });
  const wasReady = (await ready) && alive(marker);
  const ended = new Promise((done) => child.on("close", (code) => done(code)));
  child.kill(signal);
  const code = await Promise.race([ended, new Promise((done) => setTimeout(() => done("still running"), 10_000))]);
  for (let i = 0; i < 50 && alive(marker); i += 1) await new Promise((done) => setTimeout(done, 100));
  return { wasReady, out, code, left: alive(marker) };
}
const term = await stopped("SIGTERM");
say("a stop reaches the program in the jail and nothing is left", term.wasReady && term.out.includes("GOT_TERM") && term.code === 7 && !term.left, `exit ${term.code}, left running ${term.left}`);
const kill = await stopped("SIGKILL");
say("killing the jail outright leaves nothing running", kill.wasReady && !kill.left, `left running ${kill.left}`);

// ---- 6. The agent cannot rewrite what the runner runs next with the keys ----
const code = ["/app/jail-x", "/home/node/bin/jail-x", "/home/node/jail-x", "/usr/local/lib/agent-jail/jail-x"];
const touch = `for t in ${code.join(" ")}; do touch "$t" 2>/dev/null && echo "wrote $t"; done`;
const freely = await run("/bin/sh", ["-c", touch]);
say("without the jail the same user can write the runner's code", freely.out.includes("wrote /app/jail-x") && freely.out.includes("wrote /home/node/bin/jail-x"));
const link = await run("/bin/sh", ["-c", "rm -f /home/node/.boss-os/runtime 2>/dev/null; ln -sfn /tmp /home/node/.boss-os/runtime 2>/dev/null; readlink /home/node/.boss-os/runtime"]);
say("the link the runner runs its code from cannot be replaced", link.out.trim() === "/app", link.out.trim());
const walls = await run(JAIL, ["/bin/sh", "-c", `${touch}
mkdir -p /home/node/.local/bin 2>/dev/null && echo "made .local/bin"
rm -f /home/node/.boss-os/runtime 2>/dev/null; mv /home/node/.boss-os/runtime /home/node/.boss-os/moved 2>/dev/null; ln -sfn /tmp /home/node/.boss-os/runtime 2>/dev/null
mv /home/node/.boss-os /home/node/moved 2>/dev/null
[ "$(readlink /home/node/.boss-os/runtime)" = /app ] || echo "changed the runtime link"
mkdir -p /home/node/.boss-os/jail-proof/new && echo "made a folder in .boss-os"
unshare -Urm mount -o remount,rw,bind / 2>/dev/null && echo "remounted /"
unshare -Urm sh -c 'mount -o remount,rw / && touch /app/jail-y' 2>/dev/null && echo "wrote after a remount"
for t in /home/node/GitHub/jail-x /home/node/Work/jail-x /tmp/jail-x; do touch "$t" && echo "can $t"; done
echo END`]);
say("in the jail the runner's code is read-only and the work folders are not", walls.out.trim() === "made a folder in .boss-os\ncan /home/node/GitHub/jail-x\ncan /home/node/Work/jail-x\ncan /tmp/jail-x\nEND", walls.out.trim().replaceAll("\n", "; ").slice(0, 400));

console.log(failed ? "NAMED STOP [AGENT_KEYS_REACHABLE] an agent's shell is not held off the runner's keys" : "no agent shell here reads the runner's keys");
process.exit(failed);
