/**
 * A CHANGE WAITS ONLY FOR THE KEYS IT NEEDS (28 Dec 2026). The runner recorded a wait for every name in a repo's
 * `## Secrets` that the Boss OS vault did not hold, so a RUNBOOK-only change waited on ten Worker secrets.
 * The real runner is run against a local stand-in for Boss OS with a stub `claude`; no live model, API or mailer.
 */
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** One plan phase of a repair in a repo whose runbook lists two keys the vault does not hold. Returns the waits posted. */
async function waitsFor(
  result: Record<string, unknown> | null,
  says = "planned a repair",
  codex?: { error: string; releaseReason?: string },
): Promise<string[][]> {
  const home = mkdtempSync(path.join(tmpdir(), "rc-secrets-"));
  dirs.push(home);
  const bin = path.join(home, "bin");
  const repo = path.join(home, "repos", "fixture");
  const workDir = path.join(home, "work", "rc_secrets");
  for (const d of [bin, repo, path.join(home, ".west-peek-os", "vault")]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(home, ".west-peek-os", "vault", "manifest.json"), JSON.stringify({ keyNames: [] }));
  execFileSync("git", ["init", "-q", repo]);
  writeFileSync(path.join(repo, "RUNBOOK.md"), "# RUNBOOK\n\n## Secrets per studio\n\n- `SESSION_SECRET`\n- `OWNER_EMAIL`\n");
  writeFileSync(path.join(home, "result.json"), JSON.stringify({
    repo: "fixture", publish_ready: true, built_today: { answer: "yes", different: "nothing: one note in the runbook, written as it would be today" },
    plan_text: "Add one note to RUNBOOK.md.", decided: [], asks: [], ...result,
  }));
  if (says === "PHASE_STUCK") {
    // Work left behind after the last continuation: the runner stops instead of releasing the change again.
    mkdirSync(workDir, { recursive: true });
    writeFileSync(path.join(workDir, "plan-draft.md"), "A draft.\n");
    writeFileSync(path.join(workDir, "continuations-plan.json"), JSON.stringify({ count: 3 }));
  }
  const copy = result === null ? "" : `/bin/cp "${home}/result.json" "${workDir}/plan.json"\n`;
  const claude = codex
    ? `echo '{"type":"result","is_error":true,"result":"Claude AI usage limit reached|1798739100"}'\nexit 1\n`
    : `${copy}echo REPO-CHANGE-PHASE-COMPLETE\n`;
  writeFileSync(path.join(bin, "claude"), `#!/bin/bash\n${claude}`, { mode: 0o755 });
  if (codex) {
    mkdirSync(path.join(home, ".codex"));
    writeFileSync(path.join(home, ".codex", "auth.json"), '{"auth_mode":"chatgpt"}');
    writeFileSync(path.join(bin, "codex"), `#!/bin/bash\nif [ "$2" = --help ]; then echo '--sandbox --add-dir'; exit 0; fi\ncat >/dev/null\nprintf '%s\\n' "$TEST_CODEX_ERROR" >&2\nexit 1\n`, { mode: 0o755 });
  }

  const claim = {
    id: "rc_secrets", task_id: "tsk_secrets", phase: "plan", repo: "fixture", instruction: "Add one note to the runbook.", rework_count: 0,
    origin: "repair", repair_kind: "red_check", constraints: [], asks: [], decided: [],
  };
  let claimed = false;
  const waits: string[][] = [];
  const phaseOutcomes: { endpoint: string; detail: string }[] = [];
  const server = createServer((req, res) => {
    let sent = "";
    req.on("data", (d) => { sent += d; });
    req.on("end", () => {
      if (req.url?.endsWith("/secret-waits")) waits.push(JSON.parse(sent).names);
      const endpoint = req.url?.split("/").at(-1);
      if (endpoint === "release" || endpoint === "failed") {
        const { reason, failure } = JSON.parse(sent);
        phaseOutcomes.push({ endpoint, detail: reason ?? failure });
      }
      const body = req.url?.endsWith("/claimable") ? { claimable: claimed ? [] : [{ id: claim.id, phase: "plan" }], waiting: [] }
        : req.url?.endsWith("/claim") ? (claimed = true, claim) : {};
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: body }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  let out = "";
  try {
    const child = spawn(process.execPath, ["scripts/ops/repo-change.mjs"], {
      env: {
        HOME: home, PATH: `${bin}:/usr/bin:/bin`, BOSS_OS_ORIGIN: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        BOSS_PASSCODE: "test", BOSS_OS_DEVICE_ID: "mac-test", NODE_ENV: "test", CLAUDE_CODE_OAUTH_TOKEN: "test",
        REPO_CHANGE_WORK_DIR: path.join(home, "work"), REPO_CHANGE_GITHUB_DIR: path.join(home, "repos"),
        TEST_CODEX_ERROR: codex?.error,
      },
    });
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    await new Promise((r) => child.on("close", r));
  } finally {
    server.close();
  }
  expect(out).toContain(says);
  if (codex) {
    expect(phaseOutcomes).toEqual([{
      endpoint: codex.releaseReason ? "release" : "failed",
      detail: expect.stringContaining(codex.releaseReason ?? says),
    }]);
  }
  return waits;
}

describe("the keys a repo change waits for", () => {
  it("records no wait when the planned change needs none of the runbook's missing keys", async () => {
    expect(await waitsFor({ needs_secrets: [] })).toEqual([]);
  }, 60_000);

  it("still waits for the missing key the planned change needs, and only that one", async () => {
    expect(await waitsFor({ needs_secrets: ["SESSION_SECRET"] })).toEqual([["SESSION_SECRET"]]);
  }, 60_000);

  it("keeps every missing key when the phase did not say which it needs", async () => {
    expect(await waitsFor({})).toEqual([["OWNER_EMAIL", "SESSION_SECRET"]]);
  }, 60_000);

  it("keeps every missing key when the phase names one that is not on the missing list", async () => {
    expect(await waitsFor({ needs_secrets: ["`SESSION_SECRET`"] })).toEqual([["OWNER_EMAIL", "SESSION_SECRET"]]);
  }, 60_000);

  it("records every missing key when the phase dies without a result file", async () => {
    expect(await waitsFor(null, "PHASE_DID_NOT_COMPLETE")).toEqual([["OWNER_EMAIL", "SESSION_SECRET"]]);
  }, 60_000);

  it("records every missing key when the phase is stuck after its last continuation", async () => {
    expect(await waitsFor(null, "PHASE_STUCK")).toEqual([["OWNER_EMAIL", "SESSION_SECRET"]]);
  }, 60_000);

  it("releases the plan for the Codex reset when both subscriptions refuse the run", async () => {
    expect(await waitsFor(null, "NAMED STOP [CODEX_LIMIT]", {
      error: "ERROR: You’ve hit your usage limit. Upgrade to Pro or try again at 11:46 AM.",
      releaseReason: "waits for the Codex reset (11:46 AM)",
    })).toEqual([]);
  }, 60_000);

  it("attributes an ordinary fallback failure to Codex", async () => {
    expect(await waitsFor(null, "NAMED STOP [PHASE_DID_NOT_COMPLETE] Codex exited 1", {
      error: "ERROR: tool exited unexpectedly",
    })).toEqual([["OWNER_EMAIL", "SESSION_SECRET"]]);
  }, 60_000);
});
