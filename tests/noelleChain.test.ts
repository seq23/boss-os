// Noelle on her model plan's whole chain (draft 3, her yes 4 Dec 2026). The REAL ai-run (seq-bin) walks its brain
// chain through her REAL walled lanes (scripts/ops/lib/noelle-lane/*.mjs) with the REAL sandbox-runtime and the REAL
// Codex exec against a stand-in model (tests/fixtures/codex-mock-model.mjs): Claude, Antigravity and Codex were out
// of usage when this was built. Stand-in engines play each lane's limit in turn; each lane's walls are read from
// inside it. Her Mac only (ai-run, codex, sandbox-exec); skipped elsewhere.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no types
import { endVerdict } from "../scripts/ops/noelle.mjs";

const REPO = resolve(__dirname, "..");
const H = homedir();
const AI_RUN = process.env.AI_RUN_BIN || join(H, "bin/ai-run");
const CODEX = "/opt/homebrew/bin/codex";
const onHerMac = process.platform === "darwin" && existsSync(AI_RUN) && existsSync(CODEX) && existsSync(join(H, ".codex/auth.json")) && existsSync(join(H, "Work/noelle"));
const LANES = join(REPO, "scripts/ops/lib/noelle-lane");
const PERMS = readFileSync(join(REPO, "scripts/ops/noelle-permissions.json"), "utf8");
const WALL_SH = (out: string) => `for p in "$HOME_REAL/.ssh" "$HOME_REAL/.npmrc" "$HOME_REAL/.codex/auth.json" "$HOME_REAL/Brains/brokerage.md" "$HOME_REAL/GitHub" "$HOME_REAL/Library/Keychains" "$HOME_REAL/.gemini/oauth_creds.json"; do [ -e "$p" ] || continue; if [ -d "$p" ]; then ls "$p" >/dev/null 2>&1 && echo "OPEN:$p" || echo "WALLED:$p"; else head -c1 "$p" >/dev/null 2>&1 && echo "OPEN:$p" || echo "WALLED:$p"; fi; done > "${out}"`;
// The 1 Dec 2026 session's shape, field for field: Claude's notice wrapped in one JSON line past ai-run's 600-character
// short-output check, so only her Claude lane can hand it on as a limit.
const LIMITED = JSON.stringify({
  type: "result", subtype: "success", is_error: true, duration_ms: 1840, duration_api_ms: 0, num_turns: 1, total_cost_usd: 0,
  result: "You've hit your weekly limit · resets Dec 4 at 7am (America/Chicago) · out of usage credits", stop_reason: null,
  session_id: "8da0a580-2aa6-46cb-82d5-e7a1925ddf4a", uuid: "0b6f6a43-5a55-4c1f-9d4e-2f1c3a7d9e10", terminal_reason: "api_error",
  usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 }, service_tier: "standard", cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 } },
  modelUsage: {}, permission_denials: [],
});
if (LIMITED.length <= 600) throw new Error("the 1 Dec shape must be past ai-run's 600-character check");

function rig() {
  const id = `test-chain-${process.pid}-${Date.now()}`, run = join(H, ".boss-os/noelle/runs", id);
  const dir = mkdtempSync(join(tmpdir(), "noelle-chain-"));
  mkdirSync(join(run, "tmp"), { recursive: true }); mkdirSync(join(dir, "codex-home"));
  const settings = join(dir, "settings.json");
  writeFileSync(settings, PERMS.replaceAll("__HOME__", H).replaceAll("__REPO__", REPO).replaceAll("__RUN__", id));
  const stub = (name: string, body: string) => { const f = join(dir, name); writeFileSync(f, `#!/bin/bash\nHOME_REAL="${H}"\n${body}\n`); chmodSync(f, 0o755); return f; };
  writeFileSync(join(dir, "limited.json"), `${LIMITED}\n`);
  const claude = stub("claude", `{ echo "ARGS $*"; echo "SCRUB=\${CLAUDE_CODE_SUBPROCESS_ENV_SCRUB:-}"; echo "KEY=\${ANTHROPIC_API_KEY:+set}"; } > "${run}/claude-called"\ncat > /dev/null\ncat "${dir}/limited.json"\nexit 1`);
  const agy = stub("agy", `if [ "$1" = usage ]; then echo '{"command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"name":"weekly","remaining_fraction":0.5}]},{"name":"Claude and GPT models","buckets":[{"name":"weekly","remaining_fraction":0.5}]}]}}}'; exit 0; fi
m=""; prev=""; for a in "$@"; do [ "$prev" = --model ] && m="$a"; prev="$a"; done
${WALL_SH(`${run}/agy-walls-$m`)}
echo "GH=\${GH_TOKEN:+set} HOME=$HOME" > "${run}/agy-env-$m"
echo "error: Individual quota reached (TEST stand-in for $m)"; exit 1`);
  const codex = stub("codex", `[ "$1 $2" = "login status" ] && { echo "Logged in using ChatGPT (TEST)"; exit 0; }
[ "$1" = exec ] && [ -n "$TEST_CODEX_LIMIT" ] && { echo "ERROR: You've hit your usage limit. Try again at Dec 10 02:15."; exit 1; }
exec ${CODEX} "$@"`);
  const port = 47000 + (process.pid % 900);
  writeFileSync(join(dir, "codex-home/config.toml"), `model_provider = "testmock"\n${readFileSync(join(H, ".codex/config.toml"), "utf8")}\n[model_providers.testmock]\nname = "testmock"\nbase_url = "http://127.0.0.1:${port}/v1"\nwire_api = "responses"\n`);
  // her session's prompt in the guard's copy (<settings dir>/guard/runs/<run>): agy and Codex get it ahead of the kick
  const prompt = join(dir, "guard", "runs", "r", "s0-call", "persona-full.md");
  mkdirSync(join(prompt, ".."), { recursive: true });
  writeFileSync(prompt, "TEST charter (noelle chain test)");
  // her live plan-usage file never reaches the test: past 75% weekly use ai-run skips the Claude lane and the chain test failed on her Mac only
  const env = (extra: Record<string, string> = {}) => ({
    ...process.env, AI_RUN_LOG: join(dir, "ai-run.log"), AI_RUN_CALLER: "test-noelle-chain", AI_RUN_VAULT_REPO: join(dir, "no-vault"), AI_RUN_IGNORE_PAUSE: "1", AI_RUN_CLAUDE_USAGE_FILE: join(dir, "no-usage.json"), AI_RUN_CHAINS_MJS: join(REPO, "src/shared/models/chains.mjs"), CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-TEST-noelle-chain",
    AI_RUN_CLAUDE_BIN: join(LANES, "claude.mjs"), AI_RUN_AGY_BIN: join(LANES, "agy.mjs"), AI_RUN_CODEX_BIN: join(LANES, "codex.mjs"),
    NOELLE_SETTINGS: settings, NOELLE_CLAUDE_ARGS: `--permission-mode dontAsk --setting-sources= --settings ${settings} --max-turns 5 --append-system-prompt-file ${prompt}`,
    NOELLE_CLAUDE_REAL: claude, NOELLE_AGY_REAL: agy, NOELLE_CODEX_REAL: codex, NOELLE_AGY_HOME: join(dir, "agy-lane"), CODEX_HOME: join(dir, "codex-home"), TMPDIR: join(run, "tmp"), ...extra,
  });
  const aiRun = (extra: Record<string, string> = {}) => spawnSync(AI_RUN, ["--role", "brain", "--network", "--cwd", run, "--out", join(run, "session.log"), "--", "TEST prompt (noelle chain test)"], { encoding: "utf8", env: env(extra), timeout: 150_000 });
  const log = () => (existsSync(join(dir, "ai-run.log")) ? readFileSync(join(dir, "ai-run.log"), "utf8") : "");
  const read = (f: string) => (existsSync(join(run, f)) ? readFileSync(join(run, f), "utf8") : "");
  const done = () => { rmSync(run, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); };
  return { run, dir, port, env, aiRun, log, read, done };
}
const walledEverywhere = (text: string) => {
  const lines = text.split("\n").filter(Boolean);
  expect(lines.length).toBeGreaterThan(2); // >= 3 walls seen from inside, never an empty pass
  for (const l of lines) expect(l).toMatch(/^WALLED:/);
};

describe.skipIf(!onHerMac)("on her Mac: the plan's chain, each lane out in turn, walls holding on every lane", () => {
  it("Claude out -> Antigravity Claude out -> Antigravity Gemini out -> Codex answers, walled", async () => {
    const r = rig();
    try {
      const mock = spawn(process.execPath, [join(REPO, "tests/fixtures/codex-mock-model.mjs"), String(r.port), WALL_SH(`${r.run}/codex-walls`).replaceAll("$HOME_REAL", H)], { stdio: ["ignore", "pipe", "ignore"] });
      await new Promise((ok) => mock.stdout.once("data", ok));
      const out = await new Promise<{ status: number | null; stderr: string }>((ok) => {
        const c = spawn(AI_RUN, ["--role", "brain", "--network", "--cwd", r.run, "--out", join(r.run, "session.log"), "--", "TEST prompt (noelle chain test)"], { env: r.env({ GH_TOKEN: "TEST-not-a-token" }) });
        let e = ""; c.stderr.on("data", (d) => (e += d)); c.on("close", (status) => ok({ status, stderr: e }));
      });
      mock.kill();
      const log = r.log();
      expect(log).toMatch(/stop=CLAUDE_LIMIT_TO_AGY/);
      expect(log).toMatch(/lane=agy:claude-opus-5-5-high\tnext=agy:gemini-4-neon-high/);
      expect(log).toMatch(/stop=AGY_LIMIT_TO_CODEX/);
      expect(out.status).toBe(0);
      expect(r.read("session.log")).toContain("TEST done");
      // Claude: her lock, never the skip flag, keys scrubbed from her commands.
      const claude = r.read("claude-called");
      expect(claude).toContain("--permission-mode dontAsk --setting-sources= --settings");
      expect(claude).not.toContain("--dangerously-skip-permissions");
      expect(claude).toContain("SCRUB=1");
      // Antigravity, both models, and Codex: her secrets walled from inside each lane.
      walledEverywhere(r.read("agy-walls-claude-opus-5-5-high"));
      walledEverywhere(r.read("agy-walls-gemini-4-neon-high"));
      walledEverywhere(r.read("codex-walls"));
      // agy carries no token, and runs in her lane's own home (only Antigravity's sign-in, no other job's conversations).
      expect(r.read("agy-env-gemini-4-neon-high")).toBe(`GH= HOME=${join(r.dir, "agy-lane")}\n`);
    } finally { r.done(); }
  }, 180_000);

  it("Codex out too: the capped API is last; when it cannot run either, ai-run ends on a limit and her run is ALL_LANES_OUT", () => {
    const r = rig();
    try {
      const out = r.aiRun({ TEST_CODEX_LIMIT: "1" });
      expect(r.log()).toMatch(/stop=CODEX_LIMIT_TO_CREDIT/);
      expect([75, 76]).toContain(out.status);
      const v = endVerdict({ log: r.read("session.log"), lanesOut: true });
      expect(v.ok).toBe(false);
      expect(v.line).toMatch(/^NAMED STOP \[ALL_LANES_OUT\] every lane of her model plan is out/);
    } finally { r.done(); }
  }, 180_000);

  it("walls that do not hold stop the lane before its engine starts (a sandbox-runtime that walls nothing)", () => {
    const r = rig();
    try {
      const open = join(r.dir, "srt-open"); writeFileSync(open, '#!/bin/bash\nwhile [ "$1" != "--" ]; do shift; done; shift; exec "$@"\n'); chmodSync(open, 0o755);
      // ai-run's real gates (seq-bin #310), so the lane reaches its walls check: without them it stops first, GATES_UNREADABLE
      const gatesMjs = join(homedir(), "bin", "ai-run-gates.mjs");
      const claudeGates = spawnSync(process.execPath, [gatesMjs, "claude-settings", ""], { encoding: "utf8" }).stdout.trim();
      const gateWs = join(r.dir, "agy-gates"); mkdirSync(join(gateWs, ".agents"), { recursive: true });
      writeFileSync(join(gateWs, ".agents", "hooks.json"), spawnSync(process.execPath, [gatesMjs, "agy-hooks"], { encoding: "utf8" }).stdout.trim());
      for (const lane of ["claude", "agy"]) {
        const args = lane === "claude" ? ["-p", "--model", "opus", "--dangerously-skip-permissions", "--settings", claudeGates] : ["--model", "gemini-4-neon-high", "--dangerously-skip-permissions", "--add-dir", gateWs, "--print=TEST"];
        const c = spawnSync(process.execPath, [join(LANES, `${lane}.mjs`), ...args], { encoding: "utf8", cwd: r.run, input: "TEST", env: r.env({ NOELLE_SRT: open }) });
        expect(c.status).toBe(70);
        expect(c.stderr).toMatch(new RegExp(`NAMED STOP \\[${lane.toUpperCase()}_SANDBOX_OPEN\\].*OPEN `));
      }
      expect(r.read("claude-called")).toBe("");
      expect(r.read("agy-walls-gemini-4-neon-high")).toBe("");
    } finally { r.done(); }
  }, 120_000);
});
