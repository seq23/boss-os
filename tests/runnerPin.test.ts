import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/** The agents' runner on GitHub uses one known Claude Code version, and nothing of a turn is kept by the run. */

const at = (path: string) => new URL(`../${path}`, import.meta.url).pathname;
const workflow = () => parse(readFileSync(at(".github/workflows/agent-turn.yml"), "utf8"));

/** install-claude.sh with stand-in npm and claude: what it asked npm for, and how it ended. */
function install(pin: string | null, answers = "2.1.352") {
  const dir = mkdtempSync(join(tmpdir(), "runner-pin-"));
  const tool = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  tool("npm", `echo "$@" >> "${dir}/npm.log"`);
  tool("claude", `echo "${answers} (Claude Code)"`);
  tool("sudo", `exec "$@"`);
  if (pin !== null) writeFileSync(join(dir, "runner.pin"), pin);
  const run = spawnSync("bash", [at("scripts/ops/install-claude.sh")], {
    env: { PATH: `${dir}:${process.env.PATH}`, RUNNER_PIN_FILE: join(dir, "runner.pin"), CLAUDE_MANAGED_DIR: join(dir, "managed") },
    encoding: "utf8",
  });
  const read = (path: string) => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8").trim() : "");
  return { status: run.status, err: run.stderr.trim(), asked: read("npm.log"), managed: read("managed/managed-settings.json") };
}

describe("the Claude Code version her GitHub turns run on", () => {
  it("is an exact version in the pin file, and that is what gets installed", () => {
    const pin = readFileSync(at("scripts/ops/runner.pin"), "utf8");
    const version = pin.match(/^claude-code=(\d+\.\d+\.\d+)$/m)?.[1] ?? "";
    expect(version).not.toBe("");
    expect(install(pin, version)).toMatchObject({ status: 0, asked: `install -g @anthropic-ai/claude-code@${version}` });
  });

  it("stops by name, installing nothing, when the pin is not an exact version", () => {
    for (const pin of [null, "", "claude-code=latest\n", "claude-code=^2.1.352\n", "claude-code=2.1\n", "seq-bin=2.1.352\n"]) {
      const run = install(pin);
      expect(run, String(pin)).toMatchObject({ status: 2, asked: "" });
      expect(run.err).toContain("NAMED STOP [RUNNER_PIN_INVALID]");
    }
  });

  it("stops by name when the CLI that answers is another version, or none", () => {
    for (const answers of ["2.1.358", ""]) {
      const run = install("claude-code=2.1.352\n", answers);
      expect(run.status).toBe(2);
      expect(run.err).toContain("NAMED STOP [RUNNER_PIN_MISMATCH]");
    }
  });

  it("is installed that way by the turn and its proof, and by no other line", () => {
    for (const file of ["agent-turn.yml", "lane-tools.yml"]) {
      const text = readFileSync(at(`.github/workflows/${file}`), "utf8");
      expect(text).toContain("bash scripts/ops/install-claude.sh");
      expect(text).not.toMatch(/npm (i|install) [^\n]*@anthropic-ai\/claude-code/);
    }
  });

  it("runs one named commit of seq-bin's scripts, never its main or a ref worked out at run time", () => {
    const checkouts = workflow().jobs.turn.steps.filter((step: any) => step.with?.repository === "seq23/seq-bin");
    expect(checkouts).toHaveLength(1);
    expect(String(checkouts[0].with.ref)).toMatch(/^[0-9a-f]{40}$/);
  });

  it("is not updated under the turn: every launch on the runner is told so", () => {
    const run = install("claude-code=2.1.352\n");
    expect(run.status).toBe(0);
    expect(JSON.parse(run.managed)).toEqual({ env: { DISABLE_AUTOUPDATER: "1" } });
  });
});

/** Only these two actions, and no cache input: an artifact or a cache of a public repository's run can be read. */
const ALLOWED = [/^actions\/checkout@v4$/, /^actions\/setup-node@v4$/];
function keptByTheRun(flow: any): string[] {
  return Object.entries<any>(flow.jobs).flatMap(([name, job]) => [
    ...(job.uses ? [`${name} calls ${job.uses}`] : []),
    ...(job.steps ?? []).flatMap((step: any) => {
      if (!step.uses) return [];
      if (!ALLOWED.some((ok) => ok.test(step.uses))) return [String(step.uses)];
      return Object.keys(step.with ?? {}).filter((key) => /cache/i.test(key)).map((key) => `${step.uses} with ${key}`);
    }),
  ]);
}

describe("agent-turn.yml keeps nothing from a turn", () => {
  it("uses no upload-artifact and no cache step", () => {
    expect(workflow().jobs.turn.steps.length).toBeGreaterThan(3);
    expect(keptByTheRun(workflow())).toEqual([]);
  });

  it("is refused for each way of keeping something", () => {
    for (const step of [
      { uses: "actions/upload-artifact@v4" }, { uses: "actions/cache@v4" }, { uses: "actions/cache/save@v4" },
      { uses: "actions/setup-node@v4", with: { "node-version": 24, cache: "npm" } }, { uses: "./.github/actions/keep" },
    ]) expect(keptByTheRun({ jobs: { turn: { steps: [step] } } }), JSON.stringify(step)).toHaveLength(1);
    expect(keptByTheRun({ jobs: { turn: { uses: "org/repo/.github/workflows/x.yml@main" } } })).toHaveLength(1);
  });
});
