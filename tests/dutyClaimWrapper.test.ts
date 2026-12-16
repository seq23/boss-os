/**
 * ONE ERRAND, ONE RUNNER: THE WRAPPER HALF (her decision, 16 Dec 2026: "cloud first, with the Mac job kept as
 * backup ... a per-errand claim, so the Mac and the cloud never both run the same errand").
 *
 * The Worker half (tests/boss/dutyClaim.test.ts) proves the claim statement over the real migration. This file
 * proves the real duty-run.sh, against a stub Boss OS: it claims after the brief says due and before it runs; a
 * refusal is a named skip that runs nothing; an unreachable claim is a failure that runs nothing; the key reaches
 * /ran; NAMED WAIT gives the claim back; and a duty with one runner never asks.
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { plan } from "../scripts/ops/duty-claim.mjs";

const ROOT = path.resolve(__dirname, "..");
const KEY = "duty_legal_watch@1798736700000";
const due = { duty_id: "duty_legal_watch", paused: false, removed: false, owner_schedule: false, due: true, reason: "due", instructions: null, version: null };

type ClaimAnswer = { status: number; data?: unknown };
const granted: ClaimAnswer = { status: 200, data: { claimed: true, key: KEY, runner: "cloud", expires_at: Date.now() + 45 * 60_000 } };
const heldByMac: ClaimAnswer = { status: 200, data: { claimed: false, key: KEY, runner: "cloud", held_by: "mac", state: "claimed", since: Date.now() } };

async function runWrapper(flags: string[], claimAnswer: ClaimAnswer, command = "echo OUTPUT 3 rules") {
  const calls: Array<{ url: string; body: any }> = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      const parsed = body ? JSON.parse(body) : null;
      calls.push({ url: req.url ?? "", body: parsed });
      if (req.url === "/api/boss/auth/unlock") { res.setHeader("set-cookie", "boss_session=t; Path=/"); res.end(JSON.stringify({ ok: true, data: {} })); return; }
      if (req.url?.startsWith("/api/boss/duties/brief/")) { res.end(JSON.stringify({ ok: true, data: due })); return; }
      if (req.url === "/api/boss/duties/claim") {
        if (parsed?.action === "release") { res.end(JSON.stringify({ ok: true, data: { released: true, key: parsed.key } })); return; }
        res.statusCode = claimAnswer.status; res.end(JSON.stringify({ ok: claimAnswer.status === 200, data: claimAnswer.data })); return;
      }
      if (req.url === "/api/boss/duties/ran") { res.statusCode = 201; res.end(JSON.stringify({ ok: true, data: { duty_id: "duty_legal_watch", claim: null } })); return; }
      res.statusCode = 404; res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  const tmp = mkdtempSync(path.join(tmpdir(), "duty-claim-"));
  const repo = path.join(tmp, "repo");
  mkdirSync(repo);
  for (const d of ["scripts", "src", "node_modules"]) if (existsSync(path.join(ROOT, d))) symlinkSync(path.join(ROOT, d), path.join(repo, d));
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ type: "module", scripts: { "vault:run": "env BOSS_PASSCODE=test" } }));
  const flag = path.join(tmp, "ran.flag");
  // ASYNC, NOT spawnSync: the stub server lives in this process and must answer while the wrapper waits.
  const r = await new Promise<{ status: number | null; out: string }>((resolve) => {
    const child = spawn("bash", [path.join(ROOT, "scripts/ops/duty-run.sh"), "legal-watch.mjs", ...flags, "--",
      "bash", "-c", `touch "${flag}"; ${command}`], {
      env: { ...process.env, HOME: tmp, BOSS_OS_REPO: repo, BOSS_OS_ORIGIN: `http://127.0.0.1:${port}` },
    });
    let out = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { out += c; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("close", (status) => { clearTimeout(timer); resolve({ status, out }); });
  });
  await new Promise<void>((r) => server.close(() => r()));
  return {
    status: r.status, out: r.out, commandRan: existsSync(flag),
    claims: calls.filter((c) => c.url === "/api/boss/duties/claim").map((c) => c.body),
    ran: calls.filter((c) => c.url === "/api/boss/duties/ran").map((c) => c.body),
    order: calls.map((c) => c.url.replace(/^\/api\/boss\//, "").replace(/\/legal-watch\.mjs$/, "")).filter((u) => u !== "auth/unlock"),
  };
}

describe("duty-claim.mjs: a claim answer becomes run, skip or stop", () => {
  it("claimed runs with the key; held by the other runner is a named skip; done is a named skip", () => {
    expect(plan({ ok: true, data: granted.data }, { localJob: "legal-watch.mjs", runner: "cloud" })).toMatchObject({ code: 0, key: KEY });
    const skip = plan({ ok: true, data: heldByMac.data }, { localJob: "legal-watch.mjs", runner: "cloud" });
    expect(skip.code).toBe(10);
    expect(skip.line).toMatch(/^NAMED SKIP \[CLAIMED_BY_MAC\] SKIPPED legal-watch\.mjs/);
    const done = plan({ ok: true, data: { claimed: false, key: KEY, held_by: "cloud", state: "done", since: 1 } }, { localJob: "legal-watch.mjs", runner: "mac" });
    expect(done).toMatchObject({ code: 10, key: null });
    expect(done.line).toMatch(/CLAIMED_BY_CLOUD.*already did this period/);
  });
  it("could not ask, or an answer it cannot read, is a stop: never a licence to run", () => {
    expect(plan({ ok: false, why: "down" }, { localJob: "legal-watch.mjs", runner: "mac" }).line).toMatch(/^NAMED STOP \[CLAIM_UNKNOWN\]/);
    expect(plan({ ok: true, data: { claimed: true } }, { localJob: "legal-watch.mjs", runner: "mac" }).code).toBe(6);
    expect(plan({ ok: true, data: { claimed: false, held_by: "laptop" } }, { localJob: "legal-watch.mjs", runner: "mac" }).code).toBe(6);
  });
});

describe("duty-run.sh --claim <mac|cloud>", () => {
  it("claims after the brief and before the job; the key reaches /ran, which settles it", async () => {
    const r = await runWrapper(["--only-if-due", "--claim", "cloud"], granted);
    expect(r.status, r.out).toBe(0);
    expect(r.commandRan).toBe(true);
    expect(r.order).toEqual(["duties/brief", "duties/claim", "duties/ran"]);
    expect(r.claims).toEqual([{ local_job: "legal-watch.mjs", runner: "cloud" }]);
    expect(r.ran).toHaveLength(1);
    expect(r.ran[0]).toMatchObject({ local_job: "legal-watch.mjs", outcome: "ok", claim_key: KEY, runner: "cloud" });
  }, 90_000);

  it("the other runner holds the period: a named skip, exit 0, the job never runs and nothing is recorded", async () => {
    const r = await runWrapper(["--only-if-due", "--claim", "cloud"], heldByMac);
    expect(r.status, r.out).toBe(0);
    expect(r.commandRan).toBe(false);
    expect(r.ran).toEqual([]);
    // container-job.sh reads SKIPPED in the last lines as a named skip, so the cloud slot is green, not a failure.
    expect(r.out.trim().split("\n").pop()).toMatch(/^NAMED SKIP \[CLAIMED_BY_MAC\] SKIPPED /);
  }, 90_000);

  it("an unreachable claim is a failure: non-zero, NAMED STOP, the job never runs", async () => {
    const r = await runWrapper(["--only-if-due", "--claim", "mac"], { status: 500, data: null });
    expect(r.status).not.toBe(0);
    expect(r.commandRan).toBe(false);
    expect(r.ran).toEqual([]);
    expect(r.out).toMatch(/NAMED STOP \[CLAIM_UNKNOWN\]/);
  }, 90_000);

  it("a failed job reports failed with the key, so the route gives the period to the other runner", async () => {
    const r = await runWrapper(["--claim", "mac", "--only-if-due"], granted, "echo 'NAMED STOP [TEST_DOWN] reader down'; exit 3");
    expect(r.status).toBe(3);
    expect(r.ran[0]).toMatchObject({ outcome: "failed", claim_key: KEY, runner: "mac" });
  }, 90_000);

  it("NAMED WAIT gives the claim back and records nothing", async () => {
    const r = await runWrapper(["--only-if-due", "--claim", "cloud"], granted, "echo 'NAMED WAIT [NOT_YET] later'; exit 75");
    expect(r.status, r.out).toBe(0);
    expect(r.ran).toEqual([]);
    expect(r.claims).toEqual([{ local_job: "legal-watch.mjs", runner: "cloud" }, { local_job: "legal-watch.mjs", runner: "cloud", action: "release", key: KEY }]);
  }, 90_000);

  it("a runner that is not mac or cloud is refused before anything is asked", async () => {
    const r = await runWrapper(["--claim", "laptop"], granted);
    expect(r.status).toBe(2);
    expect(r.commandRan).toBe(false);
    expect(r.order).toEqual([]);
    expect(r.out).toMatch(/NAMED STOP \[BAD_CLAIM_RUNNER\]/);
  }, 90_000);

  it("a duty with one runner never asks for a claim (nothing changes for every other job)", async () => {
    const r = await runWrapper(["--only-if-due"], granted);
    expect(r.status, r.out).toBe(0);
    expect(r.claims).toEqual([]);
    expect(r.ran[0]).not.toHaveProperty("claim_key");
  }, 90_000);
});
