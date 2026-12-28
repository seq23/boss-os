/**
 * HER CORRECTIONS REACH DANIELLE'S REAL PROMPT, AND ONLY HER CLAUDE SEAT SEES THE PRIVATE ONES (13 Dec 2026).
 * The real runner (scripts/ops/repo-change.mjs) is run against a local stand-in for Boss OS, with stub `claude`, `codex`
 * and `ai-run` commands that write down the prompt they were handed. Nothing here calls a model, the network or a mailer.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { reasonsBlock } from "../src/shared/boss/rewriteReasons/reasons.mjs";
import { runSimone, simonePrompt } from "../scripts/ops/simone.mjs";
import { REPO_RESTART_WORDS } from "../src/shared/boss/simoneStuck.mjs";
// @ts-expect-error — plain ESM with no declaration file
import { phasePrompts, runPhaseModel } from "../scripts/ops/repo-change.mjs";

const PUBLIC = "Invented public correction: keep the button green.";
const PRIVATE = "Invented private correction: never name the client.";
const at = Date.UTC(2026, 11, 13);
const block = reasonsBlock([
  { business: "porch-and-party", kind: "change", note: PUBLIC, private: 0, created_at: at },
  { business: null, kind: "hold", note: PRIVATE, private: 1, created_at: at },
], { keepPrivate: true });

const dirs: string[] = [];
const temp = () => { const d = mkdtempSync(path.join(tmpdir(), "rc-reasons-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); delete process.env.AI_RUN_BIN; });
const command = (file: string, body: string) => { writeFileSync(file, `#!/bin/bash\n${body}\n`); chmodSync(file, 0o755); };

describe("Danielle's runner", () => {
  it("puts what the claim carried into the prompt Claude reads; when Claude is out, Codex gets it without the private line", async () => {
    const home = temp();
    const bin = path.join(home, "bin");
    mkdirSync(bin);
    mkdirSync(path.join(home, ".codex"));
    writeFileSync(path.join(home, ".codex", "auth.json"), JSON.stringify({ auth_mode: "chatgpt" }));
    command(path.join(bin, "claude"), `printf '%s' "$2" > "${home}/claude.txt"\necho '{"type":"result","is_error":true,"result":"Claude AI usage limit reached|1759071600"}'\nexit 1`);
    command(path.join(bin, "codex"), `if [ "$2" = "--help" ]; then echo "--sandbox --add-dir"; exit 0; fi\ncat > "${home}/codex.txt"\nexit 1`);
    const claim = {
      id: "rc_reasons", task_id: "tsk_reasons", phase: "plan", repo: null, instruction: "Make the button bigger.", rework_count: 0,
      origin: "repair", repair_kind: "red_check", constraints: [], asks: [], decided: [], rewrite_reasons: block,
    };
    let claimed = false;
    const server = createServer((req, res) => {
      const body = req.url?.endsWith("/claimable") ? { claimable: claimed ? [] : [{ id: claim.id, phase: "plan" }], waiting: [] }
        : req.url?.endsWith("/claim") ? (claimed = true, claim) : {};
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: body }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const child = spawn(process.execPath, ["scripts/ops/repo-change.mjs"], {
        env: {
          HOME: home, PATH: `${bin}:/usr/bin:/bin`, BOSS_OS_ORIGIN: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          BOSS_PASSCODE: "test", BOSS_OS_DEVICE_ID: "mac-test", NODE_ENV: "test", CLAUDE_CODE_OAUTH_TOKEN: "test",
          REPO_CHANGE_WORK_DIR: path.join(home, "work"), REPO_CHANGE_GITHUB_DIR: path.join(home, "repos"),
        },
      });
      let out = "";
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      await new Promise((r) => child.on("close", r));
      expect(existsSync(path.join(home, "claude.txt")), out).toBe(true);
      expect(existsSync(path.join(home, "codex.txt")), out).toBe(true);
      // The log says how many rode along, never what they say.
      expect(out).toMatch(/her corrections in this plan prompt: 2\b/);
      expect(out).not.toContain(PRIVATE);
      const fixed = readFileSync(path.join(home, "Library", "Logs", "repo-change", "corrections.log"), "utf8");
      expect(fixed).toMatch(/rc_reasons her corrections in this plan prompt: 2\b/);
      expect(fixed).not.toContain(PRIVATE);
    } finally {
      server.close();
    }
    const claude = readFileSync(path.join(home, "claude.txt"), "utf8");
    const codex = readFileSync(path.join(home, "codex.txt"), "utf8");
    expect(claude).toContain(PUBLIC);
    expect(claude).toContain(PRIVATE);
    expect(codex).toContain(PUBLIC);
    expect(codex).not.toContain(PRIVATE);
    // The cut takes the private line and nothing else of the job.
    expect(codex).toContain("Make the button bigger.");
    expect(codex).toContain("REPO-CHANGE-PHASE-COMPLETE");
  }, 60_000);

  it("a build, which Codex runs, never carries a private line even if the claim did", async () => {
    const dir = temp();
    const bin = path.join(dir, "ai-run");
    command(bin, `printf '%s' "\${@: -1}" > "${dir}/build.txt"`);
    process.env.AI_RUN_BIN = bin;
    await runPhaseModel({ phase: "build", ...phasePrompts("build", {}, block), cwd: dir, timeoutMin: 1 });
    const sent = readFileSync(path.join(dir, "build.txt"), "utf8");
    expect(sent).toContain(PUBLIC);
    expect(sent).not.toContain(PRIVATE);
  });
});

describe("Simone's lanes", () => {
  it("her Claude seat reads the private line; every lane after it gets the same prompt with that line cut", async () => {
    const seen: Record<string, string> = {};
    const lane = (name: string) => ({ lane: name, run: async (_c: unknown, prompt: string) => { seen[name] = prompt; return { log: "", successful: false, stop: "CLAUDE_LIMIT" }; } });
    const api = async (_m: string, p: string) => (p === "/claim"
      ? { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" }, rewriteReasons: block } } : { released: true });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await runSimone({ api, lanes: ["claude_seat", "agy_claude", "codex_seat"].map(lane) } as never);
    quiet.mockRestore();
    expect(seen.claude_seat).toContain(PRIVATE);
    for (const name of ["agy_claude", "codex_seat"]) {
      expect(seen[name]).toContain(PUBLIC);
      expect(seen[name]).not.toContain(PRIVATE);
    }
  });

  it("her instructions offer the correction flag on steer_thread, the only way a thread reason is kept", () => {
    const line = simonePrompt({ roster: [], message: { body: "TEST", context: "" } } as never).split("\n").find((l: string) => l.includes("use steer_thread"));
    expect(line).toContain("correction: true");
  });

  // She restarts a stopped change only if her turn is told the verb does it (her words 27 Dec 2026).
  it("tells the daily, stopped-work, booked and owner-asked turns that a stopped repo change runs again with the card verbs", () => {
    for (const source of ["simone_daily", "simone_stuck", "simone_booked", "email"]) {
      const prompt = simonePrompt({ roster: [], message: { source, subject: "TEST", body: "TEST", context: "" } } as never);
      expect(prompt, source).toContain(REPO_RESTART_WORDS);
    }
  });
});
