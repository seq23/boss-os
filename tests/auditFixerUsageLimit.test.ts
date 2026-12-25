/**
 * A SPENT AI ALLOWANCE IS "RETRY LATER", NOT "NOTHING LEFT TO TRY" (28 Oct 2026) — the guard.
 *
 * CONFIRMED from the logs (~/Library/Logs/boss-sr-fix/2026-10-28-073001.log,
 * ~/Library/Logs/ahrefs-audit-fix/2026-10-28-084817-54940.log): `codex exec` echoes the prompt it was
 * given into the run log, and the prompt carries the completion sentinel as a TEMPLATE
 * ("AHREFS-AUDIT-COMPLETE: projects=<n> fixed=<n> …"). The old `grep -q "AHREFS-AUDIT-COMPLETE:"`
 * matched that echo, so a pass that hit its ChatGPT usage limit in the first second — before the
 * model ran at all — was judged a finished pass and sent on to land a findings file that was never
 * written. These tests run the REAL scripts/ops/ahrefs-audit-fix.sh and
 * scripts/ops/search-readiness-fix.sh against faked codex/claude/gh/security/curl, and fail if: the
 * echoed template is ever accepted as a real sentinel; a missing findings file crashes with a stack
 * instead of a NAMED STOP; a Codex limit is ever handed to Claude; a round where every
 * pass is waiting on a spent allowance burns the remaining rounds instead of stopping with the mark
 * kept; or --rearm does not write the mark the standing resume job watches.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FAKE_AI_RUN } from "./fakeAiRun";

const TEMPLATE_SENTINEL =
  "AHREFS-AUDIT-COMPLETE: projects=<n> fixed=<n> surfaced=<n> off_limits=<n> no_repo=<n> ahrefs_side=<n> ahrefs_credits=<n> client_repo=<n> in_flight=<n>";
const USAGE_LIMIT_LINE =
  "ERROR: You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 12:04 PM.";

/** A scoped pass reads its briefs from the queue before the worker starts (the pass packet): one brief for test-repo. */
function writeQueue(home: string) {
  mkdirSync(join(home, ".boss-os/search-readiness"), { recursive: true });
  writeFileSync(join(home, ".boss-os/search-readiness/fix-queue.json"), JSON.stringify({ written_at: "2026-11-27T00:00:00Z", briefs: [{ id: "sr-test.example-b1", repo: "test-repo", domain: "test.example", item_id: "b1", failure: "a title is 81 chars" }] }));
}

function fakeAhrefsBin(home: string) {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const w = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // codex exec echoes every argument (the prompt included) before it ever produces a result, exactly
  // as the real CLI does; FAKE_CODEX_MODE picks whether this call hit the usage limit or finished.
  w(
    "codex",
    `if [ "$1" = login ]; then exit 0; fi
for a in "$@"; do printf '%s\\n' "$a"; done
if [ "\${FAKE_CODEX_MODE:-usage_limit}" = complete ]; then
  mkdir -p "$BOSS_OS_SITE_AUDIT_DIR"
  echo '{"findings":[]}' > "$BOSS_OS_SITE_AUDIT_DIR/findings.json"
  echo "AHREFS-AUDIT-COMPLETE: projects=0 fixed=0 surfaced=0 off_limits=0 no_repo=0 ahrefs_side=0 ahrefs_credits=0 client_repo=0 in_flight=0"
  exit 0
fi
if [ "\${FAKE_CODEX_MODE:-}" = unknown ]; then echo "usage limit with no reset"; elif [ -n "\${FAKE_CODEX_LIMIT_LINE:-}" ]; then echo "$FAKE_CODEX_LIMIT_LINE"; else echo "${USAGE_LIMIT_LINE}"; fi
exit 1`
  );
  w(
    "claude",
    `echo RAN >> "$CLAUDE_RAN_LOG"
mkdir -p "$BOSS_OS_SITE_AUDIT_DIR"
echo '{"findings":[]}' > "$BOSS_OS_SITE_AUDIT_DIR/findings.json"
echo "AHREFS-AUDIT-COMPLETE: projects=1 fixed=1 surfaced=0 off_limits=0 no_repo=0 ahrefs_side=0 ahrefs_credits=0 client_repo=0 in_flight=0"
exit 0`
  );
  w("gh", `[ "$1" = auth ] && exit 0; exit 0`);
  w("curl", `printf 200`);
  writeFileSync(join(bin, "ai-run"), FAKE_AI_RUN.replace("#!/bin/bash\n", `#!/bin/bash
echo "role=$2 no_credit=\${AI_RUN_NO_CREDIT:-} routine=\${AI_RUN_ROUTINE:-} codex_only=\${AI_RUN_NO_CLAUDE_FALLBACK:-} worker=\${AI_RUN_WORKER:-}" >> "$HOME/ai-run-calls.log"
# The real ai-run's model-plan chain (seq-bin tests/test-ai-run.sh proves its lane order), in its own words.
case "\${FAKE_AI_RUN_CHAIN:-}" in
  agy_answered)
    echo "ai-run: lane codex could not answer (CODEX_LIMIT: resets unknown (Codex gave no reset time: You've hit your usage limit)); next lane: agy:gemini-4-neon-high."
    mkdir -p "$BOSS_OS_SITE_AUDIT_DIR"; echo '{"findings":[]}' > "$BOSS_OS_SITE_AUDIT_DIR/findings.json"
    echo "AHREFS-AUDIT-COMPLETE: projects=1 fixed=1 surfaced=0 off_limits=0 no_repo=0 ahrefs_side=0 ahrefs_credits=0 client_repo=0 in_flight=0"
    exit 0 ;;
  all_out)
    echo "ai-run: lane codex could not answer (CODEX_LIMIT: resets Dec 10th 9:00 AM — the work waits for the reset); next lane: agy:gemini-4-neon-high."
    echo "ai-run: lane agy:gemini-4-neon-high could not answer (AGY_LIMIT: agy usage shows Gemini Models Weekly Limit Remaining 0%, resets 2026-12-09T13:08:57Z — skipped, not called); next lane: agy:claude-sonnet-5-5-high."
    echo "ai-run: lane agy:claude-sonnet-5-5-high could not answer (AGY_LIMIT: agy usage shows Claude and GPT models Weekly Limit Remaining 0%, resets 2026-12-09T17:00:09Z — skipped, not called); next lane: claude."
    echo "NAMED STOP [CLAUDE_LIMIT] resets 7am (America/Chicago) — the work waits for the reset; every lane was tried (codex CODEX_LIMIT, agy:gemini-4-neon-high AGY_LIMIT, agy:claude-sonnet-5-5-high AGY_LIMIT)."
    exit 76 ;;
  codex_wait)
    echo "NAMED STOP [WAIT_FOR_CODEX_RESET] Codex resets 10:04 AM (within 24 hours) and every free lane is out (codex CODEX_LIMIT, agy:gemini-4-neon-high AGY_LIMIT, agy:claude-sonnet-5-5-high AGY_LIMIT); this routine run waits for Codex instead of using Claude."
    exit 75 ;;
esac
if [ "\${FAKE_AI_RUN_UNTIMED_LIMIT:-0}" = 1 ]; then
  echo "Usage limit reached"
  exit 1
fi
`));
  chmodSync(join(bin, "ai-run"), 0o755);
  return bin;
}

function runFixer(opts: { claudeSignedIn: boolean; mode: "usage_limit" | "complete" | "unknown"; extra?: Record<string, string> }) {
  const home = mkdtempSync(join(tmpdir(), "audit-usage-"));
  mkdirSync(join(home, "GitHub"), { recursive: true });
  const bin = fakeAhrefsBin(home);
  writeFileSync(join(bin, "security"), `#!/bin/bash\nexit ${opts.claudeSignedIn ? 0 : 1}\n`);
  chmodSync(join(bin, "security"), 0o755);
  writeFileSync(join(home, "prompt.md"), `Do the thing.\n\nEnd with: ${TEMPLATE_SENTINEL}\n`);
  writeQueue(home);
  const claudeRanLog = join(home, "claude-ran");
  const repoRoot = process.cwd();
  const r = spawnSync("/bin/bash", [join(repoRoot, "scripts/ops/ahrefs-audit-fix.sh")], {
    env: {
      ...(process.env as Record<string, string>),
      ...opts.extra,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      BOSS_OS_REPO: repoRoot,
      AHREFS_AUDIT_PROMPT: join(home, "prompt.md"),
      BOSS_AI_RUNNER: "codex",
      SR_SCOPE_REPO: "test-repo",
      FAKE_CODEX_MODE: opts.mode,
      CLAUDE_RAN_LOG: claudeRanLog,
    },
    encoding: "utf8",
    timeout: 60000,
  });
  return {
    rc: r.status,
    out: `${r.stdout}${r.stderr}`,
    home,
    retryAfter: join(home, ".boss-os/search-readiness/retry-after"),
    claudeRan: existsSync(claudeRanLog),
  };
}

describe("ahrefs-audit-fix.sh on her model plan's worker chain (4 Dec 2026)", () => {
  it("the repair reaches ai-run as routine worker work with the API credit off and nothing pinning one engine; a pass a later lane finished is accepted", () => {
    const { rc, out, home } = runFixer({ claudeSignedIn: false, mode: "usage_limit", extra: { FAKE_AI_RUN_CHAIN: "agy_answered" } });
    const calls = readFileSync(join(home, "ai-run-calls.log"), "utf8").trim().split("\n");
    expect(calls).toContain("role=worker no_credit=1 routine=1 codex_only= worker=");
    expect(calls.every((c) => c.includes("no_credit=1")), calls.join("\n")).toBe(true);
    expect(out).not.toMatch(/AI_USAGE_EXHAUSTED|AUDIT_DID_NOT_COMPLETE|CODEX_LIMIT\] resets/);
    expect(rc, out).not.toBe(13);
  }, 60000);

  it("every lane out (Codex, both Antigravity lanes, Claude): NAMED STOP [AI_USAGE_EXHAUSTED] naming the chain, exit 13, retry at Claude's reset — never 0", () => {
    const { rc, out, retryAfter } = runFixer({ claudeSignedIn: false, mode: "usage_limit", extra: { FAKE_AI_RUN_CHAIN: "all_out" } });
    expect(rc, out).toBe(13);
    expect(out).toMatch(/NAMED STOP \[AI_USAGE_EXHAUSTED\] every lane of the model plan's worker chain is out of usage \(ai-run: \[CLAUDE_LIMIT\] resets 7am .*agy:claude-sonnet-5-5-high AGY_LIMIT.*\); the next run retries at 7am\./);
    const retry = readFileSync(retryAfter, "utf8").trim();
    expect(retry).toMatch(/^\d+ 7am$/);
    const at = new Date(Number(retry.split(" ")[0]) * 1000);
    expect([at.getHours(), at.getMinutes()]).toEqual([7, 0]);
    expect(at.getTime()).toBeGreaterThan(Date.now());
  }, 60000);

  it("routine work waiting for Codex (WAIT_FOR_CODEX_RESET, exit 75): CODEX_LIMIT with Codex's reset, exit 13, retry written at that time", () => {
    const { rc, out, retryAfter } = runFixer({ claudeSignedIn: false, mode: "usage_limit", extra: { FAKE_AI_RUN_CHAIN: "codex_wait" } });
    expect(rc, out).toBe(13);
    expect(out).toMatch(/NAMED STOP \[CODEX_LIMIT\] resets 10:04 AM/);
    expect(readFileSync(retryAfter, "utf8").trim()).toMatch(/^\d+ 10:04 AM$/);
  }, 60000);
});

describe("ahrefs-audit-fix.sh: the sentinel is a result, not the prompt's own template", () => {
  it("codex echoes the template sentinel and hits its usage limit: CODEX_LIMIT with its reset, exit 13 (retried), no stack, never judged complete, no Claude", () => {
    const { rc, out, retryAfter, claudeRan } = runFixer({ claudeSignedIn: false, mode: "usage_limit" });
    expect(rc, out).toBe(13);
    expect(out).toMatch(/NAMED STOP \[CODEX_LIMIT\] resets 12:04 PM/);
    expect(out).not.toMatch(/^sentinel:/m);
    expect(out).not.toMatch(/ENOENT|at Object\.|at async|TypeError|node:internal/);
    const retry = readFileSync(retryAfter, "utf8").trim();
    expect(retry).toMatch(/^\d+ 12:04 PM$/);
    const at = new Date(Number(retry.split(" ")[0]) * 1000);
    expect(at.getTime()).toBeGreaterThan(Date.now());
    expect(at.getHours()).toBe(12);
    expect(at.getMinutes()).toBe(4);
    expect(claudeRan).toBe(false);
  }, 60000);

  it("owner, 3 Nov 2026: a Codex limit with Claude signed in still waits for the reset — the pass is never handed to Claude", () => {
    const { rc, out, claudeRan } = runFixer({ claudeSignedIn: true, mode: "usage_limit" });
    expect(claudeRan).toBe(false);
    expect(out).toMatch(/NAMED STOP \[CODEX_LIMIT\] resets 12:04 PM/);
    expect(out).not.toMatch(/^sentinel:/m);
    expect(rc, out).toBe(13);
  }, 60000);

  it("a reset clock already past is written for tomorrow", () => {
    const now = new Date();
    const past = new Date(now.getTime() - 5 * 60000);
    const time = `${past.getHours() % 12 || 12}:${String(past.getMinutes()).padStart(2, "0")} ${past.getHours() < 12 ? "AM" : "PM"}`;
    const t = runFixer({ claudeSignedIn: false, mode: "usage_limit", extra: { FAKE_CODEX_LIMIT_LINE: `usage limit; try again at ${time}` } });
    const retry = readFileSync(t.retryAfter, "utf8").trim();
    expect(retry).toMatch(/^\d+ /);
    const epoch = Number(retry.split(" ")[0]);
    expect(epoch).toBeGreaterThan(Date.now() / 1000);
    expect(epoch).toBeGreaterThan(now.getTime() / 1000 + 23 * 3600);
    expect(t.claudeRan).toBe(false);
  }, 60000);

  it("a limit with no reset backs off thirty minutes, never invoking Claude", () => {
    const before = Math.floor(Date.now() / 1000);
    const t = runFixer({ claudeSignedIn: true, mode: "unknown" });
    expect(t.rc, t.out).toBe(13);
    expect(t.claudeRan).toBe(false);
    const retry = readFileSync(t.retryAfter, "utf8").trim();
    expect(retry).toMatch(/^\d+ no reset time given$/);
    expect(Number(retry.split(" ")[0])).toBeGreaterThanOrEqual(before + 1800);
    expect(Number(retry.split(" ")[0])).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 1800);
  }, 60000);

  it("a real sentinel with real numbers is accepted: never AUDIT_DID_NOT_COMPLETE or AI_USAGE_EXHAUSTED", () => {
    const { out } = runFixer({ claudeSignedIn: false, mode: "complete" });
    expect(out).toMatch(/sentinel: AHREFS-AUDIT-COMPLETE: projects=0/);
    expect(out).not.toMatch(/NAMED STOP \[AUDIT_DID_NOT_COMPLETE\]/);
    expect(out).not.toMatch(/NAMED STOP \[AI_USAGE_EXHAUSTED\]/);
  }, 60000);

  it("a worker exiting 1 with a usage limit and no reset records a thirty-minute retry", () => {
    const before = Math.floor(Date.now() / 1000);
    const t = runFixer({ claudeSignedIn: false, mode: "unknown", extra: { FAKE_AI_RUN_UNTIMED_LIMIT: "1" } });
    expect(t.rc, t.out).toBe(13);
    expect(t.out).toContain("NAMED STOP [AI_USAGE_EXHAUSTED]");
    expect(t.out).not.toMatch(/NAMED STOP \[CODEX_LIMIT\]|node:internal|at Object\./);
    expect(existsSync(t.retryAfter), t.out).toBe(true);
    const retry = readFileSync(t.retryAfter, "utf8").trim();
    expect(retry).toMatch(/^\d+ no reset time given$/);
    const epoch = Number(retry.split(" ")[0]);
    expect(epoch).toBeGreaterThanOrEqual(before + 1800);
    expect(epoch).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 1800);
  }, 60000);

  it("has_sentinel requires digits: the prompt's own <n> template never matches", () => {
    const script = readFileSync("scripts/ops/ahrefs-audit-fix.sh", "utf8");
    expect(script).toContain("has_sentinel() { grep -qE 'AHREFS-AUDIT-COMPLETE: projects=[0-9]' \"$1\"; }");
  });
});

describe("site-audit-lib.mjs: a missing findings file is a named stop, never a stack trace", () => {
  it("verdict on a missing file: NAMED STOP [NO_FINDINGS_FILE], exit 9", () => {
    const home = mkdtempSync(join(tmpdir(), "audit-lib-"));
    const missing = join(home, "nope/findings.json");
    const r = spawnSync("node", ["scripts/ops/site-audit-lib.mjs", "verdict", missing], { encoding: "utf8" });
    expect(r.status).toBe(9);
    expect(`${r.stdout}${r.stderr}`).toContain(`NAMED STOP [NO_FINDINGS_FILE] ${missing}`);
    expect(`${r.stdout}${r.stderr}`).not.toMatch(/ENOENT|at Object\.|node:internal/);
  });

  it("prs on a missing file: NAMED STOP [NO_FINDINGS_FILE], exit 9", () => {
    const home = mkdtempSync(join(tmpdir(), "audit-lib-"));
    const missing = join(home, "nope/findings.json");
    const r = spawnSync("node", ["scripts/ops/site-audit-lib.mjs", "prs", missing], { encoding: "utf8" });
    expect(r.status).toBe(9);
    expect(`${r.stdout}${r.stderr}`).toContain(`NAMED STOP [NO_FINDINGS_FILE] ${missing}`);
  });
});

type RunnerOpts = { plans: string[]; retryAfter?: string };
const FOUR = "QUEUE total=4 workable=4 protected=0 no_repo=0\nCHUNK a 4 sr-1,sr-2";

function runnerTree(o: RunnerOpts) {
  const home = mkdtempSync(join(tmpdir(), "srnet-usage-run-"));
  const repo = join(home, "boss-os");
  const ops = join(repo, "scripts/ops");
  mkdirSync(join(ops, "lib"), { recursive: true });
  mkdirSync(join(repo, "src/shared/boss/searchReadiness"), { recursive: true });
  const copy = (src: string, dst: string) => writeFileSync(dst, readFileSync(src, "utf8"));
  copy("scripts/ops/search-readiness-fix.sh", join(ops, "search-readiness-fix.sh"));
  copy("scripts/ops/lib/net-wait.sh", join(ops, "lib/net-wait.sh"));
  copy("scripts/ops/lib/flock.sh", join(ops, "lib/flock.sh"));
  writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "stub", scripts: { "sites:audit": "true", "vault:run": "env" } }));
  writeFileSync(join(home, "plans.json"), JSON.stringify(o.plans));
  writeFileSync(
    join(ops, "search-readiness-audit.mjs"),
    `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const plans = JSON.parse(readFileSync(${JSON.stringify(join(home, "plans.json"))}, "utf8"));
const f = ${JSON.stringify(join(home, "plan-n"))};
const n = existsSync(f) ? +readFileSync(f, "utf8") : 0; writeFileSync(f, String(n + 1));
console.log(plans[Math.min(n, plans.length - 1)]);
`
  );
  // Every pass this stub runs is "waiting on a spent AI allowance": rc=13, and it writes the
  // retry-after file exactly as the real ahrefs-audit-fix.sh does when every runner is exhausted.
  writeFileSync(
    join(ops, "ahrefs-audit-fix.sh"),
    `
echo "$SR_SCOPE_REPO" >> ${JSON.stringify(join(home, "passes"))}
mkdir -p ${JSON.stringify(join(home, ".boss-os/search-readiness"))}
echo ${JSON.stringify(o.retryAfter ?? "11:59 PM")} > ${JSON.stringify(join(home, ".boss-os/search-readiness/retry-after"))}
exit 13
`
  );
  writeFileSync(join(ops, "sr-run-stopped.mjs"), `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(join(home, "reported"))}, process.argv[2] + "\\n");`);
  writeFileSync(join(ops, "duty-run.sh"), `echo "$*" >> ${JSON.stringify(join(home, "duty-runs"))}\nwhile [ "$1" != "--" ]; do shift; done; shift; "$@"\n`);
  writeFileSync(join(repo, "src/shared/boss/searchReadiness/audit.mjs"), "export const queueRunLine = () => 'ok';\n");
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const w = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  w("curl", "printf 200");
  w("gh", "exit 0");
  const env = { ...(process.env as Record<string, string>), HOME: home, BOSS_OS_REPO: repo, PATH: `${bin}:${process.env.PATH}`, SR_MAX_ROUNDS: "4" };
  const mark = join(home, ".boss-os/search-readiness/run-unfinished.json");
  const retryAfter = join(home, ".boss-os/search-readiness/retry-after");
  const run = (...args: string[]) => {
    const r = spawnSync("/bin/bash", [join(ops, "search-readiness-fix.sh"), ...args], { env, cwd: repo, encoding: "utf8", timeout: 60000 });
    return { rc: r.status, out: `${r.stdout}${r.stderr}` };
  };
  return { home, repo, ops, env, mark, retryAfter, run };
}

describe("search-readiness-fix.sh: a round fully waiting on a spent allowance stops now, mark kept", () => {
  it("every pass in the round returns 13 with retry-after written: AI_USAGE_EXHAUSTED, NAMED WAIT (75, never done), never SR_QUEUE_STALLED, the mark stays", () => {
    const t = runnerTree({ plans: [FOUR] });
    const { rc, out } = t.run();
    expect(rc, out).toBe(75);
    expect(out).toMatch(/NAMED STOP \[AI_USAGE_EXHAUSTED\]/);
    // duty-run.sh reads only a line that STARTS with NAMED WAIT.
    expect(out).toMatch(/^NAMED WAIT \[AI_USAGE_EXHAUSTED\]/m);
    expect(out).not.toMatch(/SR_QUEUE_STALLED/);
    expect(out).not.toMatch(/fixed nothing; stopping/);
    expect(existsSync(t.mark)).toBe(true);
  }, 60000);

  it("--rearm writes the unfinished mark and prints REARMED, so the standing resume job picks the run up", () => {
    const t = runnerTree({ plans: [FOUR] });
    const r = spawnSync("/bin/bash", [join(t.ops, "search-readiness-fix.sh"), "--rearm"], { env: t.env, cwd: t.repo, encoding: "utf8", timeout: 60000 });
    expect(`${r.stdout}${r.stderr}`).toMatch(/REARMED/);
    expect(existsSync(t.mark)).toBe(true);
  }, 60000);

  it("says what it owed: an empty queue is nothing owed, a queue that was not read is unknown, never zero", () => {
    const empty = runnerTree({ plans: ["QUEUE total=0 workable=0 protected=0 no_repo=0"] }).run();
    expect(empty.out).toMatch(/^OWED 0 search fixes$/m);
    expect(empty.out).toMatch(/^NOTHING OWED because /m);
    const unread = runnerTree({ plans: ["no queue line here"] }).run();
    expect(unread.out).toMatch(/^OWED unknown search fixes$/m);
    expect(unread.out).not.toMatch(/^NOTHING OWED/m);
  }, 60000);

  it("a usage-limit note left by an earlier run never stops a new run before its first pass (16 Dec 2026)", () => {
    const t = runnerTree({ plans: [FOUR] });
    mkdirSync(join(t.home, ".boss-os/search-readiness"), { recursive: true });
    const old = `${Math.floor(Date.now() / 1000) - 3600} no reset time given`;
    writeFileSync(t.retryAfter, old);
    const { rc, out } = t.run();
    expect(rc, out).toBe(75); // this run's own pass then found the allowance spent: a named wait
    expect(out).toContain(`cleared an earlier run's usage-limit note (${old})`);
    expect(readFileSync(join(t.home, "passes"), "utf8").trim()).toBe("a");
    expect(readFileSync(t.retryAfter, "utf8").trim()).toBe("11:59 PM");
  }, 60000);

  it("the fallback retry marker ends round one and preserves the unfinished run", () => {
    const retryAfter = `${Math.floor(Date.now() / 1000) + 1800} no reset time given`;
    const t = runnerTree({ plans: [FOUR], retryAfter });
    const { rc, out } = t.run();
    expect(rc, out).toBe(75);
    expect(out).toContain("NAMED STOP [AI_USAGE_EXHAUSTED]");
    expect(out).toContain(retryAfter);
    expect(out).not.toMatch(/SR_ROUNDS_SPENT|SR_QUEUE_STALLED|round [234]/);
    expect(readFileSync(join(t.home, "passes"), "utf8").trim()).toBe("a");
    expect(JSON.parse(readFileSync(t.mark, "utf8")).reason).toBe("AI_USAGE_EXHAUSTED");
  }, 60000);
});
