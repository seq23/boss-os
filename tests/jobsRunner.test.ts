import { describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  containerRows,
  isContainerEvent,
  parseRetiredLaunchd,
  retiredSyncProblems,
  runnerRowProblems,
  runnerSecretNames,
  runnerSpec,
  STATE_MAX_BYTES,
  runnerStateDirs,
  backupPairProblems,
  claimTtlMinutes,
  dutyRunInvocations,
  hasBackup,
  CLAIM_MARGIN_MIN,
  RUNNER_MAX_TIMEOUT_MIN,
} from "../src/shared/boss/schedule/runner.mjs";
import { toBossEnv } from "../src/worker/bossMount";
import { isWestPeekKey } from "../scripts/lib/vault-env.mjs";
import { hasJobsRunnerBinding, runnerBindingProblems } from "../src/shared/boss/schedule/runnerToml.mjs";
import {
  parseRunnerVar,
  parseRunnerWorkerName,
  planRunnerSync,
  syncRunnerSecrets,
} from "../scripts/vault/runner-sync.mjs";
import { parseStateDirs, pullState, pushState, stateKey } from "../scripts/ops/r2-state.mjs";
import { startOnRunner } from "../src/worker/boss/cron/jobsRunner";
import schedule from "../src/shared/boss/schedule/manifest.json";

const row = (over: Record<string, unknown> = {}, trig: Record<string, unknown> = {}) => ({
  id: "demo-job", slots: ["daily 10:00"], output: { floor: 1 },
  trigger: {
    clock: "worker", repo: "boss-os", event: "container-demo-job",
    crons: ["CRON_TZ=America/Chicago 0 10 * * *"],
    command: "npm run --silent demo", secrets: ["DEMO_KEY"], timeout: 10,
    retired_launchd: "com.seq.boss-demo-job",
    ...trig,
  },
  ...over,
});
const M = (r = row()) => ({ rows: [r] });
const HELD = { BOSS_PASSCODE: "p", DEMO_KEY: "d", OTHER_JOBS_KEY: "secret-of-another-job", STATE_BUCKET: "boss-os-documents" };

/** Extract every launchd label actively installed (`require_loaded`) or written as a plist in install-agent-launchd.sh. */
function installedLabelsIn(installerText: string): string[] {
  const vars = new Map<string, string>();
  for (const m of installerText.matchAll(/^([A-Z0-9_]+_LABEL|LABEL)="(com\.seq\.[^"]+)"/gm)) {
    if (m[1] && m[2]) vars.set(m[1], m[2]);
  }
  const resolve = (token: string) => {
    const clean = token.replace(/^["']|["']$/g, "");
    const vm = /^\$\{?([A-Z0-9_]+)\}?$/.exec(clean);
    return vm?.[1] ? (vars.get(vm[1]) ?? clean) : clean;
  };
  const out = new Set<string>();
  for (const m of installerText.matchAll(/^\s*require_loaded\s+(\S+)/gm)) {
    if (m[1]) out.add(resolve(m[1]));
  }
  for (const m of installerText.matchAll(/<key>Label<\/key>\s*<string>([^<]+)<\/string>/g)) {
    if (m[1]) out.add(resolve(m[1].trim()));
  }
  return [...out].sort();
}

describe("the container runner's job table (runner.mjs)", () => {
  it("passes the job key on when the runner holds it, and starts the job without it when not", () => {
    const start = (held: Record<string, string>) =>
      runnerSpec(M(), "demo-job", "demo-job:2026-12-04:10:00", held) as { env?: Record<string, string>; stop?: string };
    expect(start({ ...HELD, BOSS_JOB_KEY: "k" }).env?.BOSS_JOB_KEY).toBe("k");
    expect(start(HELD).stop).toBeUndefined();
    expect(start(HELD).env).not.toHaveProperty("BOSS_JOB_KEY");
    const base = { manifest: M(), tomlText: 'name = "boss-jobs-runner"\n', env: {} };
    const secrets = { BOSS_PASSCODE: "p", DEMO_KEY: "d", CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_API_TOKEN: "tok" };
    expect((planRunnerSync({ ...base, secrets }) as { names: string[] }).names).toEqual(["BOSS_PASSCODE", "DEMO_KEY"]);
    expect((planRunnerSync({ ...base, secrets: { ...secrets, BOSS_JOB_KEY: "k" } }) as { names: string[] }).names).toEqual(["BOSS_PASSCODE", "DEMO_KEY", "BOSS_JOB_KEY"]);
  });

  it("sends the cloud backup's two secrets to the runner by name, and says which the vault lacks", () => {
    const base = { manifest: M(), tomlText: 'name = "boss-jobs-runner"\n', env: {} };
    const secrets = { BOSS_PASSCODE: "p", DEMO_KEY: "d", CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_API_TOKEN: "tok" };
    const agent = { BOSS_OPEN_LOOPS_TOKEN: "t", ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "c" };
    const plan = planRunnerSync({ ...base, secrets: { ...secrets, ...agent } }) as { names: string[]; noAgent: string[] };
    expect(plan.names).toEqual(["BOSS_PASSCODE", "DEMO_KEY", "BOSS_OPEN_LOOPS_TOKEN", "ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN"]);
    expect(plan.noAgent).toEqual([]);
    expect((planRunnerSync({ ...base, secrets }) as { noAgent: string[] }).noAgent).toEqual(["BOSS_OPEN_LOOPS_TOKEN", "ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN"]);
    // A job's container is never given them.
    const job = runnerSpec(M(), "demo-job", "demo-job:2026-12-04:10:00", { ...HELD, ...agent }) as { env: Record<string, string> };
    expect(job.env.BOSS_OPEN_LOOPS_TOKEN).toBeUndefined();
  });

  it("starts a job with ONLY its own secrets plus the base, from the reviewed row", () => {
    const s = runnerSpec(M(), "demo-job", "demo-job:2026-12-04:10:00", HELD) as { env: Record<string, string>; timeoutMin: number };
    expect(s.env.DEMO_KEY).toBe("d");
    expect(s.env.BOSS_PASSCODE).toBe("p");
    expect(s.env.OTHER_JOBS_KEY).toBeUndefined();
    expect(s.env.COMMAND).toBe("npm run --silent demo");
    expect(s.env.OUTPUT_FLOOR).toBe("1");
    expect(s.env.STATE_DIRS).toBeUndefined();
    expect(s.timeoutMin).toBe(10);
  });

  it("wires STATE_DIRS + STATE_BUCKET from config when a job declares trigger.state, and refuses without STATE_BUCKET", () => {
    const withState = M(row({}, { state: ["inbox-tidy"] }));
    const s = runnerSpec(withState, "demo-job", "demo-job:2026-12-04:10:00", HELD) as { env: Record<string, string>; timeoutMin: number };
    expect(s.env.STATE_DIRS).toBe("inbox-tidy");
    expect(s.env.STATE_BUCKET).toBe("boss-os-documents");
    expect(s.env.STATE_PREFIX).toBe("job-state/dirs");

    const noBucket = { BOSS_PASSCODE: "p", DEMO_KEY: "d" };
    expect(runnerSpec(withState, "demo-job", "demo-job:2026-12-04:10:00", noBucket)).toEqual({
      stop: expect.stringContaining("RUNNER_STATE_NO_BUCKET"),
    });
  });

  it("refuses by name: unknown job, a slot key of another job, a missing secret, a GitHub row", () => {
    expect(runnerSpec(M(), "nope", "nope:x", HELD)).toEqual({ stop: expect.stringContaining("RUNNER_UNKNOWN_JOB") });
    expect(runnerSpec(M(), "demo-job", "other:2026", HELD)).toEqual({ stop: expect.stringContaining("RUNNER_BAD_KEY") });
    expect(runnerSpec(M(), "demo-job", "demo-job:k", { BOSS_PASSCODE: "p" })).toEqual({ stop: expect.stringContaining("RUNNER_SECRET_MISSING") });
    expect(runnerSpec(M(row({}, { event: "job-demo-job" })), "demo-job", "demo-job:k", HELD)).toEqual({ stop: expect.stringContaining("RUNNER_UNKNOWN_JOB") });
  });

  it("row problems: Mac paths, invalid state, lingering launchd, no floor, bad timeout are named", () => {
    expect(runnerRowProblems(M(row({}, { command: "bash /Users/x/bin/y" })))[0]).toMatch(/Mac path/);
    expect(runnerRowProblems(M(row({}, { state: "lp" })))[0]).toMatch(/state/);
    expect(runnerRowProblems(M(row({}, { state: [] })))[0]).toMatch(/state/);
    expect(runnerRowProblems(M(row({}, { state: ["../etc"] })))[0]).toMatch(/state/);
    expect(runnerRowProblems(M(row({}, { launchd: "com.seq.boss-demo-job" })))[0]).toMatch(/launchd/);
    expect(runnerRowProblems(M(row({ output: {} })))[0]).toMatch(/floor/);
    expect(runnerRowProblems(M(row({}, { timeout: 90 })))[0]).toMatch(/timeout/);
    expect(runnerRowProblems(M())).toEqual([]);
    expect(runnerRowProblems(M(row({}, { state: ["inbox-tidy"] })))).toEqual([]);
  });

  it("the live Schedule's moved private rows are all runnable, floored, and West-Peek-free", () => {
    expect(runnerRowProblems(schedule)).toEqual([]);
    const moved = containerRows(schedule);
    expect(moved.map((r) => r.id).sort()).toEqual([
      "agent-search-guard", "business-loop-industry-guides", "business-loop-kdp", "business-loop-time-2-read", "business-loop-wkys", "business-loop-youtube",
      "grid-watch", "inbox-tidy", "legal-watch", "life-review", "pnp-photo-ask", "scorecard", "spry-weekly",
    ]);

    // Rule 0 floors for each moved job
    const byId = Object.fromEntries(moved.map((r) => [r.id, r]));
    expect((byId["inbox-tidy"] as any).output?.floor).toBe(0);
    expect((byId["grid-watch"] as any).output?.floor).toBe(1);
    expect((byId["pnp-photo-ask"] as any).output?.floor).toBe(0);
    // an unread guard day prints OUTPUT 0 and must be a failed slot, never a pass
    expect((byId["agent-search-guard"] as any).output?.floor).toBe(1);
    expect((byId["spry-weekly"] as any).output?.floor).toBe(1);
    expect(runnerStateDirs(schedule).sort()).toEqual([
      "agent-search", "duties-business-loop-industry-guides", "duties-business-loop-kdp", "duties-business-loop-time-2-read",
      "duties-business-loop-wkys", "duties-business-loop-youtube", "duties-scorecard", "inbox-tidy", "pnp-photo-ask", "spry-weekly",
    ]);

    // Every moved job uses container-<id> event and holds no West Peek secret
    for (const r of moved) {
      expect(r.trigger.event).toBe(`container-${r.id}`);
      if (hasBackup(r)) {
        // Cloud first, Mac as backup (16 Dec 2026): the plist is kept, never retired, and both sides claim.
        expect(r.trigger.launchd).toEqual([r.trigger.backup_launchd]);
        expect(r.trigger.retired_launchd).toBeUndefined();
        expect(dutyRunInvocations(r.trigger.command)[0]).toMatchObject({ claim: "cloud", onlyIfDue: true });
        continue;
      }
      expect(r.trigger.launchd).toBeUndefined();
      expect(typeof r.trigger.retired_launchd).toBe("string");
    }
    // Exactly the two jobs her decision names have a backup; every other moved job keeps one runner.
    expect(moved.filter(hasBackup).map((r) => r.id).sort()).toEqual(["legal-watch", "life-review"]);
    const secrets = runnerSecretNames(schedule);
    expect(secrets).toContain("BOSS_PASSCODE");
    expect(secrets.filter((s) => isWestPeekKey(s))).toEqual([]);

    expect(runnerSecretNames(M())).toEqual(["BOSS_PASSCODE", "DEMO_KEY"]);
    expect(isContainerEvent("container-x")).toBe(true);
    expect(isContainerEvent("job-x")).toBe(false);
  });
});

/*
 * CLOUD FIRST, MAC AS BACKUP (her decision on Simone's cloud runner, 16 Dec 2026: "cloud first, with the Mac job kept
 * as backup ... a per-errand claim, so the Mac and the cloud never both run the same errand"). The ONE allowance in
 * the one-runner rule: a container row may keep its plist as trigger.backup_launchd, only when both sides claim.
 * Every branch below has its failing case, and the old one-runner errors are proved to still fire.
 */
describe("the one allowed second runner: a backup plist, both sides claiming", () => {
  const LBL = "com.seq.boss-demo-job";
  const cloud = "bash scripts/ops/duty-run.sh demo-job.mjs --only-if-due --claim cloud -- npm run --silent demo";
  const backup = (trig: Record<string, unknown> = {}) =>
    row({}, { duty: "duty_demo", command: cloud, launchd: [LBL], backup_launchd: LBL, retired_launchd: undefined, ...trig });
  const mac = (flags = "--only-if-due --claim mac") => `install_l_job ${LBL} "duty-run.sh demo-job.mjs ${flags} -- npm run --silent demo" '<dict/>' demo\nrequire_loaded ${LBL}\n`;

  it("a whole pair passes both halves", () => {
    expect(runnerRowProblems(M(backup()))).toEqual([]);
    expect(backupPairProblems(M(backup()), mac())).toEqual([]);
    expect(retiredSyncProblems(M(backup()), "", [LBL])).toEqual([]);
  });

  it("the old one-runner errors still fire for a row with no backup", () => {
    expect(runnerRowProblems(M(row({}, { launchd: [LBL] })))[0]).toMatch(/must not keep trigger\.launchd/);
    expect(retiredSyncProblems(M(), "", []).some((p) => p.includes("launchd/retired.txt"))).toBe(true);
    expect(retiredSyncProblems(M(row({}, { retired_launchd: undefined })), "", []).some((p) => p.includes("retired_launchd"))).toBe(true);
    expect(retiredSyncProblems(M(), `${LBL}\tdemo-job\tmoved\n`, [LBL]).some((p) => p.includes("still installed"))).toBe(true);
  });

  it("no --claim on the cloud side, or on the Mac side, is refused by name", () => {
    expect(runnerRowProblems(M(backup({ command: cloud.replace(" --claim cloud", "") })))).toEqual(
      [expect.stringMatching(/two runners without a claim: the cloud command needs --claim cloud/)]);
    expect(backupPairProblems(M(backup()), mac("--only-if-due"))).toEqual(
      [expect.stringMatching(/two runners without a claim: the Mac's duty-run\.sh demo-job\.mjs line needs --claim mac/)]);
  });

  it("both sides claiming as the same runner is refused; each side must claim as itself", () => {
    expect(backupPairProblems(M(backup()), mac("--only-if-due --claim cloud"))).toEqual([expect.stringMatching(/both sides claim as "cloud"/)]);
    expect(runnerRowProblems(M(backup({ command: cloud.replace("--claim cloud", "--claim mac") })))).toEqual([expect.stringMatching(/claims as "mac"; it must claim as cloud/)]);
  });

  it("a claimed side without --only-if-due is refused (it would run the next period after the first one's ok)", () => {
    expect(runnerRowProblems(M(backup({ command: cloud.replace(" --only-if-due", "") })))).toEqual([expect.stringMatching(/needs --only-if-due/)]);
    expect(backupPairProblems(M(backup()), mac("--claim mac"))).toEqual([expect.stringMatching(/needs --only-if-due/)]);
  });

  it("a backup plist that is not installed, or that is also in retired.txt, is refused", () => {
    expect(retiredSyncProblems(M(backup()), "", [])).toEqual([expect.stringMatching(/backup com\.seq\.boss-demo-job is not installed/)]);
    const both = retiredSyncProblems(M(backup()), `${LBL}\tdemo-job\tmoved\n`, [LBL]);
    expect(both.some((p) => p.includes("is listed in launchd/retired.txt; a backup is installed, never retired"))).toBe(true);
    expect(both.some((p) => p.includes("whose row keeps its Mac plist as backup_launchd"))).toBe(true);
    expect(backupPairProblems(M(backup()), "")).toEqual([expect.stringMatching(/runs nothing: install-agent-launchd\.sh has no duty-run\.sh demo-job\.mjs line/)]);
  });

  it("a backup row must keep exactly its plist, never also retire it, and name its duty", () => {
    expect(runnerRowProblems(M(backup({ retired_launchd: LBL }))).some((p) => p.includes("never both"))).toBe(true);
    expect(runnerRowProblems(M(backup({ launchd: undefined }))).some((p) => p.includes("keeps exactly that plist"))).toBe(true);
    expect(runnerRowProblems(M(backup({ launchd: [LBL, "com.seq.boss-other"] }))).some((p) => p.includes("keeps exactly that plist"))).toBe(true);
    expect(runnerRowProblems(M(backup({ duty: undefined }))).some((p) => p.includes("needs trigger.duty"))).toBe(true);
    expect(runnerRowProblems(M(backup({ backup_launchd: "not-a-label", launchd: ["not-a-label"] }))).some((p) => p.includes("is not a launchd label"))).toBe(true);
  });

  it("a --claim with no pair is refused on either side (a claim needs two runners)", () => {
    expect(backupPairProblems(M(), mac())).toEqual([expect.stringMatching(/claims as "mac" but has no cloud row naming its plist/)]);
    expect(backupPairProblems(M(row({}, { command: cloud })), "")).toEqual([expect.stringMatching(/claims as "cloud" but the row names no backup_launchd/)]);
  });

  it("the live pair: install-agent-launchd.sh and the manifest agree for legal-watch and life-review", () => {
    const installer = readFileSync("scripts/ops/install-agent-launchd.sh", "utf8");
    expect(backupPairProblems(schedule, installer)).toEqual([]);
    for (const job of ["legal-watch.mjs", "life-review.mjs"]) {
      expect(dutyRunInvocations(installer).filter((i) => i.token === job)).toEqual([{ token: job, claim: "mac", onlyIfDue: true }]);
    }
  });

  it("a claim holds for the job's own time limit plus the margin, never past the runner's maximum", () => {
    expect(claimTtlMinutes(schedule, "duty_legal_watch")).toBe(20 + CLAIM_MARGIN_MIN);
    expect(claimTtlMinutes(M(backup({ timeout: undefined })), "duty_demo")).toBe(RUNNER_MAX_TIMEOUT_MIN + CLAIM_MARGIN_MIN);
    expect(claimTtlMinutes(schedule, "duty_no_such")).toBe(RUNNER_MAX_TIMEOUT_MIN + CLAIM_MARGIN_MIN);
  });
});

describe("one runner per job: launchd/retired.txt, Schedule container rows, and JOBS_RUNNER binding", () => {
  const retiredText = readFileSync("launchd/retired.txt", "utf8");
  const installerText = readFileSync("scripts/ops/install-agent-launchd.sh", "utf8");
  const rootWrangler = readFileSync("wrangler.toml", "utf8");
  const runnerWrangler = readFileSync("workers/jobs-runner/wrangler.toml", "utf8");
  const installed = installedLabelsIn(installerText);

  it("live manifest, launchd/retired.txt, install-agent-launchd.sh, and wrangler.toml agree with zero overlaps", () => {
    expect(installed.length).toBeGreaterThan(20);
    const entries = parseRetiredLaunchd(retiredText);
    expect(entries.map((e) => e.label).sort()).toEqual([
      "com.seq.agent-search-guard",
      "com.seq.boss-business-loops",
      "com.seq.boss-grid",
      "com.seq.boss-inbox-tidy",
      "com.seq.boss-pnp-photos",
      "com.seq.boss-scorecard",
      "com.seq.boss-spry-weekly",
    ]);
    expect(retiredSyncProblems(schedule, retiredText, installed)).toEqual([]);
    expect(hasJobsRunnerBinding(rootWrangler, "boss-jobs-runner")).toBe(true);
    expect(runnerBindingProblems(schedule, rootWrangler, runnerWrangler)).toEqual([]);
  });

  it("fails if a container row is missing from launchd/retired.txt", () => {
    const missing = retiredText.split("\n").filter((l) => !l.includes("com.seq.boss-grid")).join("\n");
    const probs = retiredSyncProblems(schedule, missing, installed);
    expect(probs.some((p) => p.includes("com.seq.boss-grid") && p.includes("launchd/retired.txt"))).toBe(true);
  });

  it("fails if any retired label lacks a container cloud row", () => {
    const extra = `${retiredText.trim()}\ncom.seq.boss-phantom\tphantom-job\tshould fail\n`;
    const probs = retiredSyncProblems(schedule, extra, installed);
    expect(probs.some((p) => p.includes("com.seq.boss-phantom") && p.includes("no container row"))).toBe(true);

    const withoutGridRow = { rows: schedule.rows.filter((r: any) => r.id !== "grid-watch") };
    const missingRowProbs = retiredSyncProblems(withoutGridRow, retiredText, installed);
    expect(missingRowProbs.some((p) => p.includes("com.seq.boss-grid") && p.includes("no container row"))).toBe(true);
  });

  it("fails if a retired label is still installed by install-agent-launchd.sh", () => {
    const probs = retiredSyncProblems(schedule, retiredText, [...installed, "com.seq.boss-inbox-tidy"]);
    expect(probs.some((p) => p.includes("com.seq.boss-inbox-tidy") && p.includes("still installed"))).toBe(true);
  });

  it("fails if a container row omits trigger.retired_launchd", () => {
    const badManifest = M(row({}, { retired_launchd: undefined }));
    const probs = retiredSyncProblems(badManifest, "", []);
    expect(probs.some((p) => p.includes("retired_launchd"))).toBe(true);
  });

  it("an update of the runner waits for a running job: the grace period outlasts the longest container job", () => {
    const grace = Number(/^rollout_active_grace_period\s*=\s*(\d+)/m.exec(runnerWrangler)?.[1] ?? 0);
    const longest = Math.max(...containerRows(schedule).map((r: any) => (r.trigger.timeout ?? 15) * 60));
    expect(longest).toBeGreaterThan(0);
    expect(grace).toBeGreaterThan(longest);
  });

  it("fails if any container row exists while the production JOBS_RUNNER binding is absent from wrangler.toml", () => {
    const withoutBinding = rootWrangler.replace(/\[\[env\.production\.services\]\][\s\S]*?service\s*=\s*"boss-jobs-runner"/, "");
    expect(hasJobsRunnerBinding(withoutBinding, "boss-jobs-runner")).toBe(false);
    const probs = runnerBindingProblems(schedule, withoutBinding, runnerWrangler);
    expect(probs.some((p) => p.includes("JOBS_RUNNER") && p.includes("boss-jobs-runner"))).toBe(true);

    // Top-level [[services]] is NOT inherited into [env.production], so it must still fail.
    const topLevelOnly = `${withoutBinding}\n[[services]]\nbinding = "JOBS_RUNNER"\nservice = "boss-jobs-runner"\n`;
    expect(hasJobsRunnerBinding(topLevelOnly, "boss-jobs-runner")).toBe(false);
    expect(runnerBindingProblems(schedule, topLevelOnly, runnerWrangler).length).toBe(1);

    // Wrong service name fails too.
    const wrongService = `${withoutBinding}\n[[env.production.services]]\nbinding = "JOBS_RUNNER"\nservice = "other-worker"\n`;
    expect(hasJobsRunnerBinding(wrongService, "boss-jobs-runner")).toBe(false);
    expect(runnerBindingProblems(schedule, wrongService, runnerWrangler).length).toBe(1);
  });

  it("toBossEnv forwards JOBS_RUNNER so the production service binding reaches the cloud clock", () => {
    const fakeRunner = { fetch: async () => new Response("ok", { status: 202 }) };
    const bossEnv = toBossEnv({
      WP_OS_DB: {} as D1Database,
      WP_OS_DOCUMENTS: {} as R2Bucket,
      WP_OS_KV: {} as KVNamespace,
      ASSETS: {} as Fetcher,
      WP_OS_ENV: "production",
      JOBS_RUNNER: fakeRunner,
    });
    expect(bossEnv.JOBS_RUNNER).toBe(fakeRunner);
  });
});

vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} } }));
describe("the runner keeps a job's container alive (workers/jobs-runner/src/index.ts)", () => {
  it("holds it for the job's whole time limit and reports how it ended", async () => {
    const { JobRunner } = await import("../workers/jobs-runner/src/index");
    const held = Object.fromEntries([...(runnerSecretNames(schedule) as Iterable<string>)].map((n: string) => [n, "x"]));
    const limits: number[] = [];
    const waits: Promise<unknown>[] = [];
    const container = { running: false, start: vi.fn(), setInactivityTimeout: vi.fn(async (ms: number) => { limits.push(ms); }), monitor: vi.fn(() => Promise.reject(Object.assign(new Error("exit"), { exitCode: 9 }))) };
    const ctx = { container, storage: { setAlarm: vi.fn(), put: vi.fn() }, waitUntil: (p: Promise<unknown>) => { waits.push(p); } };
    const error: any = vi.spyOn(console, "error").mockImplementation(() => {});
    const r: any = await new (JobRunner as any)(ctx, { ...held, STATE_BUCKET: "b" }).begin("grid-watch", "grid-watch:2026-12-14:05:55");
    await Promise.all(waits);
    expect(r.status).toBe(202);
    expect(container.start).toHaveBeenCalledTimes(1);
    expect(limits).toEqual([(containerRows(schedule) as any[]).find((x) => x.id === "grid-watch").trigger.timeout * 60_000]);
    expect(error.mock.calls.flat().join(" ")).toMatch(/RUNNER_EXIT.*9/);
    error.mockRestore();
  });

  it("an alarm left by the job's last run never kills the new one; its own limit still does", async () => {
    const { JobRunner } = await import("../workers/jobs-runner/src/index");
    const held = Object.fromEntries([...(runnerSecretNames(schedule) as Iterable<string>)].map((n: string) => [n, "x"]));
    const kept = new Map<string, any>();
    const order: string[] = [];
    const container = { running: false, start: vi.fn(() => { order.push("start"); container.running = true; }), destroy: vi.fn(), setInactivityTimeout: vi.fn(), monitor: () => new Promise(() => {}) };
    const storage = { setAlarm: vi.fn((t: number) => { order.push("alarm"); kept.set("alarm", t); }), put: vi.fn((k: string, v: unknown) => { kept.set(k, v); }), get: vi.fn(async (k: string) => kept.get(k)) };
    const runner = new (JobRunner as any)({ container, storage, waitUntil: () => {} }, { ...held, STATE_BUCKET: "b" });
    await runner.begin("inbox-tidy", "inbox-tidy:2026-12-14:05:30");
    expect(order).toEqual(["alarm", "start"]);
    await runner.alarm();                                  // the old run's alarm, firing as the new run starts
    expect(container.destroy).not.toHaveBeenCalled();
    expect(kept.get("alarm")).toBe(kept.get("slot").until);
    kept.set("slot", { ...kept.get("slot"), until: Date.now() - 1 });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await runner.alarm();
    expect(container.destroy).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

describe("vault:sync:runner (scripts/vault/runner-sync.mjs)", () => {
  const realToml = readFileSync("workers/jobs-runner/wrangler.toml", "utf8");

  it("parses worker name and STATE_BUCKET from workers/jobs-runner/wrangler.toml", () => {
    expect(parseRunnerWorkerName(realToml)).toBe("boss-jobs-runner");
    expect(parseRunnerVar(realToml, "STATE_BUCKET")).toBe("boss-os-documents");
    expect(parseRunnerVar(realToml, "STATE_PREFIX")).toBe("job-state/dirs");
  });

  it("syncs ONLY runnerSecretNames via stdin (never argv, never logged, never extra vault keys)", () => {
    const calls: Array<{ cmd: string; args: string[]; input: string }> = [];
    const logs: string[] = [];
    const secrets = {
      BOSS_PASSCODE: "SECRET_PASS_VALUE_123",
      DEMO_KEY: "SECRET_DEMO_VALUE_456",
      EXTRA_PRIVATE_KEY: "DO_NOT_SYNC_789",
      ANTHROPIC_API_KEY: "DO_NOT_SYNC_CLAUDE",
      RESEND_API_KEY: "DO_NOT_SYNC_FUND",
      CLOUDFLARE_ACCOUNT_ID: "acct-test",
      BOSS_RUNNER_CLOUDFLARE_API_TOKEN: "tok-test",
    };

    const res = syncRunnerSecrets({
      manifest: M(),
      secrets,
      tomlText: realToml,
      env: {},
      run: (cmd: string, args: string[], opts: { input: string }) => {
        calls.push({ cmd, args, input: opts.input });
        return { status: 0, stdout: "", stderr: "" };
      },
      log: (line: string) => logs.push(line),
    });

    expect(res.workerName).toBe("boss-jobs-runner");
    expect(res.synced).toEqual(["BOSS_PASSCODE", "DEMO_KEY"]);
    expect(calls.map((c) => c.args)).toEqual([
      ["--no-install", "wrangler", "secret", "put", "BOSS_PASSCODE", "--config", "workers/jobs-runner/wrangler.toml"],
      ["--no-install", "wrangler", "secret", "put", "DEMO_KEY", "--config", "workers/jobs-runner/wrangler.toml"],
    ]);
    // Secret values travel ONLY on stdin (`input`), never in argv, never in logs.
    expect(calls.map((c) => c.input)).toEqual(["SECRET_PASS_VALUE_123", "SECRET_DEMO_VALUE_456"]);
    const allArgs = calls.flatMap((c) => c.args).join(" ");
    const allLogs = logs.join("\n");
    for (const secretVal of ["SECRET_PASS_VALUE_123", "SECRET_DEMO_VALUE_456", "DO_NOT_SYNC_789", "DO_NOT_SYNC_CLAUDE", "DO_NOT_SYNC_FUND"]) {
      expect(allArgs).not.toContain(secretVal);
      expect(allLogs).not.toContain(secretVal);
    }
  });

  it("dryRun makes zero wrangler calls and never logs secret values", () => {
    let ran = 0;
    const logs: string[] = [];
    const res = syncRunnerSecrets({
      manifest: M(),
      secrets: { BOSS_PASSCODE: "TOP_SECRET_A", DEMO_KEY: "TOP_SECRET_B", CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_API_TOKEN: "tok" },
      tomlText: realToml,
      env: {},
      dryRun: true,
      run: () => { ran += 1; return { status: 0 }; },
      log: (l: string) => logs.push(l),
    });
    expect(ran).toBe(0);
    expect(res.synced).toEqual([]);
    expect(res.planned).toEqual(["BOSS_PASSCODE", "DEMO_KEY"]);
    expect(logs.join("\n")).not.toContain("TOP_SECRET_A");
    expect(logs.join("\n")).not.toContain("TOP_SECRET_B");
  });

  it("fails closed before writing anything on missing secret, West Peek key, foreign worker, missing auth, or bad row", () => {
    const base = {
      manifest: M(),
      secrets: { BOSS_PASSCODE: "p", DEMO_KEY: "d", CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_API_TOKEN: "tok" },
      tomlText: realToml,
      env: {},
    };
    expect(planRunnerSync({ ...base, secrets: { BOSS_PASSCODE: "p", CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_API_TOKEN: "tok" } }).error).toContain("RUNNER_VAULT_MISSING");
    expect(planRunnerSync({ ...base, manifest: M(row({}, { secrets: ["RESEND_API_KEY"] })) }).error).toContain("RUNNER_FUND_KEY");
    expect(planRunnerSync({ ...base, tomlText: 'name = "west-peek-os"\n' }).error).toContain("RUNNER_FOREIGN_TARGET");
    expect(planRunnerSync({ ...base, secrets: { BOSS_PASSCODE: "p", DEMO_KEY: "d", CLOUDFLARE_API_TOKEN: "tok" } }).error).toContain("RUNNER_NO_ACCOUNT");
    expect(planRunnerSync({ ...base, secrets: { BOSS_PASSCODE: "p", DEMO_KEY: "d", CLOUDFLARE_ACCOUNT_ID: "acct" } }).error).toContain("RUNNER_NO_TOKEN");
    expect(planRunnerSync({ ...base, manifest: M(row({}, { command: "bash /Users/x/y.sh" })) }).error).toContain("RUNNER_ROW_INVALID");

    // Non-zero wrangler exit throws NAMED STOP without leaking the secret value.
    expect(() => syncRunnerSecrets({
      ...base,
      secrets: { ...base.secrets, DEMO_KEY: "NEVER_ECHO_THIS_VALUE" },
      run: () => ({ status: 1, stdout: "", stderr: "auth error" }),
      log: () => {},
    })).toThrow(/RUNNER_SECRET_PUT_FAILED/);
  });
});

describe("wrangler.toml is read as TOML, not line by line (runnerToml.mjs)", () => {
  const bound = (toml: string) => hasJobsRunnerBinding(toml, "boss-jobs-runner");

  it("reads valid TOML a line parser guesses wrong: single quotes, an inline table, a # inside a string", () => {
    expect(parseRunnerWorkerName("name = 'boss-jobs-runner'\n")).toBe("boss-jobs-runner");
    expect(parseRunnerVar("[vars]\nSTATE_BUCKET = 'a#b'\n", "STATE_BUCKET")).toBe("a#b");
    expect(bound('[env.production]\nservices = [{ binding = "JOBS_RUNNER", service = "boss-jobs-runner" }]\n')).toBe(true);
  });

  it("does not take a binding written inside a multi-line string for a real one", () => {
    const quoted = 'note = """\n[[env.production.services]]\nbinding = "JOBS_RUNNER"\nservice = "boss-jobs-runner"\n"""\n';
    expect(bound(quoted)).toBe(false);
  });

  it("takes only the right type: a number is not a name, a table is not a list of services", () => {
    expect(parseRunnerWorkerName("name = 42\n")).toBeNull();
    expect(parseRunnerVar("[vars]\nSTATE_BUCKET = true\n", "STATE_BUCKET")).toBeNull();
    expect(bound('[env.production.services]\nbinding = "JOBS_RUNNER"\nservice = "boss-jobs-runner"\n')).toBe(false);
  });

  it("refuses a file that is not TOML, even when the lines it wants look right", () => {
    const runnerWrangler = readFileSync("workers/jobs-runner/wrangler.toml", "utf8");
    const broken = `${readFileSync("wrangler.toml", "utf8")}\nbroken = [\n`;
    expect(runnerBindingProblems(M(), broken, runnerWrangler).join()).toMatch(/wrangler\.toml: not valid TOML/);
    const plan = planRunnerSync({ manifest: M(), secrets: {}, tomlText: 'name = "boss-jobs-runner"\nbroken = [\n' });
    expect((plan as { error: string }).error).toContain("RUNNER_TOML_UNREADABLE");
  });
});

describe("R2 state sync for --state container jobs (scripts/ops/r2-state.mjs)", () => {
  it("parses and validates state dirs, refusing path traversal", () => {
    expect(parseStateDirs("inbox-tidy, pnp-listings, inbox-tidy")).toEqual(["inbox-tidy", "pnp-listings"]);
    expect(stateKey("inbox-tidy")).toBe("job-state/dirs/inbox-tidy.tgz");
    expect(stateKey("inbox-tidy", "/custom/prefix/")).toBe("custom/prefix/inbox-tidy.tgz");
    expect(() => parseStateDirs("../etc")).toThrow(/STATE_BAD_DIR/);
    expect(() => parseStateDirs("/Users/seq/.boss-os/inbox-tidy")).toThrow(/STATE_BAD_DIR/);
  });

  it("round-trips a real directory via pushState → pullState through the Boss OS R2 endpoint", async () => {
    const store = new Map<string, Uint8Array>();
    const seenHeaders: Array<Record<string, string>> = [];
    const fetchMock = async (url: string, init: RequestInit = {}) => {
      if (url.endsWith("/api/boss/auth/unlock")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "set-cookie": "boss_session=tok123; Path=/" } });
      }
      const m = /\/api\/boss\/duties\/state\/([^/?]+)$/.exec(url);
      if (!m?.[1]) return new Response("not found", { status: 404 });
      const dir = decodeURIComponent(m[1]);
      seenHeaders.push((init.headers ?? {}) as Record<string, string>);
      if (init.method === "PUT") {
        store.set(dir, new Uint8Array(init.body as Uint8Array));
        return new Response(JSON.stringify({ ok: true, dir }), { status: 200 });
      }
      const saved = store.get(dir);
      if (!saved) return new Response("NAMED STOP [STATE_NOT_SEEDED]", { status: 404 });
      return new Response(Buffer.from(saved), { status: 200, headers: { "content-type": "application/gzip" } });
    };

    const srcHome = mkdtempSync(join(tmpdir(), "r2-src-"));
    const dstHome = mkdtempSync(join(tmpdir(), "r2-dst-"));
    try {
      mkdirSync(join(srcHome, "inbox-tidy"), { recursive: true });
      writeFileSync(join(srcHome, "inbox-tidy", "seen.json"), JSON.stringify({ lastId: "msg_42" }));

      const pushed = await pushState({
        dirs: ["inbox-tidy"], bucket: "boss-os-documents", origin: "https://boss.test",
        passcode: "p", stateHome: srcHome, fetchImpl: fetchMock as any,
      });
      expect(pushed.pushed).toEqual(["inbox-tidy"]);
      expect(store.get("inbox-tidy")?.byteLength).toBeGreaterThan(20);

      const pulled = await pullState({
        dirs: ["inbox-tidy"], bucket: "boss-os-documents", origin: "https://boss.test",
        passcode: "p", stateHome: dstHome, fetchImpl: fetchMock as any,
      });
      expect(pulled.pulled).toEqual(["inbox-tidy"]);
      expect(JSON.parse(readFileSync(join(dstHome, "inbox-tidy", "seen.json"), "utf8"))).toEqual({ lastId: "msg_42" });
      expect(seenHeaders.every((h) => h["x-boss-state-bucket"] === "boss-os-documents" && h.cookie === "boss_session=tok123")).toBe(true);
    } finally {
      rmSync(srcHome, { recursive: true, force: true });
      rmSync(dstHome, { recursive: true, force: true });
    }
  });

  it("a damaged tarball stops the pull and leaves the state already on disk as it was", async () => {
    const home = mkdtempSync(join(tmpdir(), "r2-cut-"));
    const src = mkdtempSync(join(tmpdir(), "r2-cut-src-"));
    try {
      mkdirSync(join(src, "inbox-tidy"), { recursive: true });
      writeFileSync(join(src, "inbox-tidy", "a.json"), "new ".repeat(50_000));
      writeFileSync(join(src, "inbox-tidy", "seen.json"), Array.from({ length: 20_000 }, (_, i) => `${i}:${Math.sin(i)}`).join());
      let saved = new Uint8Array();
      const fetchMock = async (url: string, init: RequestInit = {}) => {
        if (url.endsWith("/unlock")) return new Response("{}", { status: 200, headers: { "set-cookie": "boss_session=s; Path=/" } });
        if (init.method === "PUT") { saved = new Uint8Array(init.body as Uint8Array); return new Response("{}", { status: 200 }); }
        return new Response(Buffer.from(saved.slice(0, Math.floor(saved.length * 0.7))), { status: 200 });
      };
      const opts = { dirs: ["inbox-tidy"], bucket: "b", origin: "https://boss.test", passcode: "p", fetchImpl: fetchMock as any };
      await pushState({ ...opts, stateHome: src });
      mkdirSync(join(home, "inbox-tidy"), { recursive: true });
      writeFileSync(join(home, "inbox-tidy", "a.json"), "old");
      await expect(pullState({ ...opts, stateHome: home })).rejects.toThrow(/STATE_UNREADABLE/);
      expect(readFileSync(join(home, "inbox-tidy", "a.json"), "utf8")).toBe("old");
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(src, { recursive: true, force: true });
    }
  });

  it("does not upload a tarball over the limit, and says so", async () => {
    const src = mkdtempSync(join(tmpdir(), "r2-big-"));
    try {
      mkdirSync(join(src, "inbox-tidy"), { recursive: true });
      const methods: string[] = [];
      const fetchMock = async (url: string, init: RequestInit = {}) => {
        if (url.endsWith("/unlock")) return new Response("{}", { status: 200, headers: { "set-cookie": "boss_session=s; Path=/" } });
        methods.push(String(init.method));
        return new Response("{}", { status: 200 });
      };
      const tar = (args: string[]) => { writeFileSync(args[1]!, Buffer.alloc(STATE_MAX_BYTES + 1)); };
      await expect(pushState({ dirs: ["inbox-tidy"], bucket: "b", origin: "https://boss.test", passcode: "p", stateHome: src, fetchImpl: fetchMock as any, tar: tar as any }))
        .rejects.toMatchObject({ message: expect.stringContaining("over the"), code: 4 });
      expect(methods).toEqual([]);
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });

  it("fails closed on missing bucket (2), unseeded 404 (3), missing local dir on push (4), and failed PUT (4)", async () => {
    const emptyHome = mkdtempSync(join(tmpdir(), "r2-fail-"));
    try {
      await expect(pullState({ dirs: ["inbox-tidy"], bucket: "", passcode: "p", stateHome: emptyHome }))
        .rejects.toMatchObject({ message: expect.stringContaining("STATE_NO_BUCKET"), code: 2 });

      const fetch404 = async (url: string) => url.endsWith("/unlock")
        ? new Response("{}", { status: 200, headers: { "set-cookie": "boss_session=s; Path=/" } })
        : new Response("not seeded", { status: 404 });
      await expect(pullState({ dirs: ["inbox-tidy"], bucket: "boss-os-documents", origin: "https://boss.test", passcode: "p", stateHome: emptyHome, fetchImpl: fetch404 as any }))
        .rejects.toMatchObject({ message: expect.stringContaining("STATE_NOT_SEEDED"), code: 3 });

      await expect(pushState({ dirs: ["inbox-tidy"], bucket: "boss-os-documents", origin: "https://boss.test", passcode: "p", stateHome: emptyHome, fetchImpl: fetch404 as any }))
        .rejects.toMatchObject({ message: expect.stringContaining("STATE_NOT_SAVED"), code: 4 });

      mkdirSync(join(emptyHome, "inbox-tidy"), { recursive: true });
      writeFileSync(join(emptyHome, "inbox-tidy", "a.txt"), "hi");
      const fetch500 = async (url: string) => url.endsWith("/unlock")
        ? new Response("{}", { status: 200, headers: { "set-cookie": "boss_session=s; Path=/" } })
        : new Response("r2 down", { status: 500 });
      await expect(pushState({ dirs: ["inbox-tidy"], bucket: "boss-os-documents", origin: "https://boss.test", passcode: "p", stateHome: emptyHome, fetchImpl: fetch500 as any }))
        .rejects.toMatchObject({ message: expect.stringContaining("STATE_NOT_SAVED"), code: 4 });
    } finally {
      rmSync(emptyHome, { recursive: true, force: true });
    }
  });
});

describe("the clock starts container slots through the runner binding (dispatch.ts)", () => {
  const slot = { id: "demo-job", event: "container-demo-job", due_at: 0, key: "demo-job:2026-12-04:10:00" } as never;
  const runner = (status: number, seen: unknown[] = []) => ({
    fetch: async (req: Request) => { seen.push(await req.json()); return new Response(JSON.stringify({ detail: "x" }), { status }); },
  });
  it("sends only job and key; 202 is accepted", async () => {
    const seen: unknown[] = [];
    expect((await startOnRunner(slot, runner(202, seen), 0)).status).toBe("accepted");
    expect(seen).toEqual([{ job: "demo-job", key: "demo-job:2026-12-04:10:00" }]);
  });
  it("no binding is a named refusal, never accepted; 409 waits a tick; 422 is terminal", async () => {
    expect((await startOnRunner(slot, undefined, 0)).status).toBe("no_token");
    expect(await startOnRunner(slot, runner(409), 0)).toMatchObject({ status: "refused", retryAfter: 300_000 });
    const r = await startOnRunner(slot, runner(422), 0);
    expect(r.status).toBe("refused");
    expect(r.retryAfter).toBeUndefined();
  });
  it("a runner that throws is an error with a retry, never accepted", async () => {
    const r = await startOnRunner(slot, { fetch: async () => { throw new Error("down"); } }, 0);
    expect(r).toMatchObject({ status: "error", retryAfter: 60_000 });
  });
});

describe("container-job.sh: Rule 0 and R2 state gating inside the container", () => {
  const run = (command: string, floor = "1", extraEnv: Record<string, string> = {}) => spawnSync("bash", ["scripts/ops/container-job.sh"], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, BOSS_OS_RUNNER: "container", BOSS_OS_CLOUD_RUN: "1",
      RUNNER_SKIP_REFRESH: "1", BOSS_OS_REPO: process.cwd(), JOB: "demo-job", SLOT_KEY: "",
      COMMAND: command, OUTPUT_FLOOR: floor, ...extraEnv,
    },
  });
  it("a job that writes nothing goes red: NO_OUTPUT_LINE, exit 9", () => {
    const r = run("echo working; true");
    expect(r.status).toBe(9);
    expect(r.stdout).toContain("NAMED STOP [NO_OUTPUT_LINE]");
  });
  it("a census under the floor goes red; at the floor is green; named skip is green; the job's own failure keeps its code", () => {
    expect(run("echo 'OUTPUT 0 rows'", "1").status).toBe(9);
    expect(run("echo 'OUTPUT 2 rows'", "1").status).toBe(0);
    expect(run("echo 'OUTPUT 0 rows'", "0").status).toBe(0);
    expect(run("echo 'SKIPPED: paused by owner'", "1").status).toBe(0);
    expect(run("echo 'OUTPUT 5 rows'; exit 3", "1").status).toBe(3);
  });
  it("refuses to run outside the container", () => {
    const r = spawnSync("bash", ["scripts/ops/container-job.sh"], { encoding: "utf8", env: { PATH: process.env.PATH, JOB: "x", COMMAND: "echo OUTPUT 1 x", OUTPUT_FLOOR: "0" } });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("NOT_A_CONTAINER_RUN");
  });
  it("stops BEFORE running the command when STATE_DIRS is set and R2 state pull fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "cj-state-"));
    const marker = join(dir, "ran.txt");
    try {
      const r = run(`touch ${marker}; echo 'OUTPUT 1 ok'`, "0", { STATE_DIRS: "inbox-tidy" });
      expect(r.status).toBe(3);
      expect(r.stderr + r.stdout).toContain("STATE_NO_BUCKET");
      expect(existsSync(marker)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("launchd/stays-on-mac.txt: jobs she ruled stay on the Mac (15 Dec 2026)", () => {
  const stays = readFileSync("launchd/stays-on-mac.txt", "utf8")
    .split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")[0] ?? "");
  const retired = parseRetiredLaunchd(readFileSync("launchd/retired.txt", "utf8")).flatMap((e) => e.jobIds);
  const manifest = JSON.parse(readFileSync("src/shared/boss/schedule/manifest.json", "utf8"));
  const ids = new Set(containerRows(manifest).map((r: { id: string }) => r.id));

  it("lists real Schedule jobs", () => {
    expect(stays.length).toBeGreaterThan(0);
    const all = new Set(manifest.rows.map((r: { id: string }) => r.id));
    expect(stays.filter((id) => !all.has(id))).toEqual([]);
  });

  it("no stays-on-mac job is retired from launchd or has a cloud container row", () => {
    expect(stays.filter((id) => retired.includes(id))).toEqual([]);
    expect(stays.filter((id) => ids.has(id))).toEqual([]);
  });
});

describe("cloud-move batch 4 (15 Dec 2026): none of the 19 remaining Mac jobs is unaccounted", () => {
  // The 19 com.seq.* jobs she listed: each is moved (a container row AND its retired.txt line) or stays on the Mac (with a reason).
  const NINETEEN = [
    "agent-search-guard", "chatgpt-searches", "disk-sweep", "drive-backup", "housekeeping", "lessons-adopt", "mac-snapshot",
    "pnp-fb-groups", "post-land-check", "pr-watch", "restore-drill", "resume-paused", "scooter-watch-digest", "scooter-watch",
    "skills-quarterly", "token-report", "tz-watch", "whats-broken-list", "whats-broken-night",
  ];
  const staysLines = readFileSync("launchd/stays-on-mac.txt", "utf8")
    .split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.split("\t"));
  const stays = new Map(staysLines.map(([id, why]) => [id, why ?? ""]));
  const retired = parseRetiredLaunchd(readFileSync("launchd/retired.txt", "utf8")).flatMap((e) => e.jobIds);
  const manifest = JSON.parse(readFileSync("src/shared/boss/schedule/manifest.json", "utf8"));
  const moved = new Set(containerRows(manifest).map((r: { id: string }) => r.id));
  const where = (id: string) => [moved.has(id) && retired.includes(id) ? "moved" : "", stays.has(id) ? "stays" : ""].filter(Boolean);

  it("each of the 19 is moved (container row + retired line) or stays (with a reason), never both, never neither", () => {
    const bad = NINETEEN.filter((id) => where(id).length !== 1);
    expect(bad).toEqual([]);
    // a container row without its retired line, or a retired line without its row, is half a move
    for (const id of NINETEEN) expect(moved.has(id)).toBe(retired.includes(id));
  });

  it("every stays line gives a real reason", () => {
    const thin = NINETEEN.filter((id) => stays.has(id) && (stays.get(id) ?? "").trim().length < 15);
    expect(thin).toEqual([]);
  });

  it("only agent-search-guard moved in this batch; the other 18 stay on the Mac", () => {
    expect(NINETEEN.filter((id) => where(id)[0] === "moved")).toEqual(["agent-search-guard"]);
    expect(NINETEEN.filter((id) => where(id)[0] === "stays")).toHaveLength(18);
  });

  it("the guard's retired launchd label is the plist the row replaces", () => {
    const row = manifest.rows.find((r: { id: string }) => r.id === "agent-search-guard");
    expect(row.trigger.retired_launchd).toBe("com.seq.agent-search-guard");
    expect(row.trigger.command).toBe("npm run --silent agent-search:guard");
    expect(JSON.parse(readFileSync("package.json", "utf8")).scripts["agent-search:guard"]).toContain("scripts/ops/agent-search-guard.mjs");
  });
});
