import { describe, expect, it } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
// @ts-expect-error plain ESM helper
import { jobKeyFor, loadJobSecrets, modeFor, parseRunArgs, planJobEnv, shadowReport } from "../scripts/vault/job-secrets.mjs";
// @ts-expect-error plain ESM helper
import { callCommand, namesIn, scanJob, shadowSeen, stripComments } from "../scripts/vault/job-secrets-scan.mjs";

// EACH JOB GETS ONLY THE SECRET NAMES IT DECLARES (4 Dec 2026, her "yes to all plan changes"; the
// hostile review's finding 2: every vault:run child held all ~336 secrets). Fake names and values only.

const REPO = resolve(__dirname, "..");
const ctx = { cwd: REPO, repoRoot: REPO, home: "/Users/x" };
const SECRETS: Record<string, string> = { BOSS_PASSCODE: "p", STRIPE_RECOVERY_CODES: "r", GITHUB_SEQ23_PAT: "g", GMAIL_WESTPEEK_VENTURES_REFRESH_TOKEN: "f" };
const table = (mode: string, jobs: Record<string, unknown> = {}) => ({ mode, jobs });
const plan = (args: string[], t: unknown, base: Record<string, string> = { PATH: "/bin" }) =>
  planJobEnv({ secrets: SECRETS, base, parsed: parseRunArgs(args), table: t, ctx });

describe("which job is starting", () => {
  it("names a job by its script, its npm script, or a ~/bin path", () => {
    expect(jobKeyFor(["node", "scripts/ops/sky-snapshot.mjs"], ctx)).toBe("scripts/ops/sky-snapshot.mjs");
    expect(jobKeyFor(["node", `${REPO}/scripts/ops/sky-snapshot.mjs`], ctx)).toBe("scripts/ops/sky-snapshot.mjs");
    expect(jobKeyFor(["npm", "run", "--silent", "lp8:drip"], ctx)).toBe("npm:lp8:drip");
    expect(jobKeyFor(["node", "/Users/x/bin/open-loops-mirror.mjs"], ctx)).toBe("~/bin/open-loops-mirror.mjs");
  });
  it("cannot name a job from `bash -c`, `node -e` or a bare tool: those must say --job or --names", () => {
    expect(jobKeyFor(["bash", "-lc", "cd x && node y.mjs"], ctx)).toBeNull();
    expect(jobKeyFor(["node", "-e", "1"], ctx)).toBeNull();
    expect(jobKeyFor(["npx", "wrangler", "d1"], ctx)).toBeNull();
  });
  it("reads --job and --names, and refuses a wildcard or a bad name", () => {
    expect(parseRunArgs(["--", "--names", "A_B,C", "--", "npx", "w"])).toEqual({ job: null, names: ["A_B", "C"], command: ["npx", "w"] });
    expect(parseRunArgs(["--job", "k", "node", "x.mjs"]).job).toBe("k");
    expect(() => parseRunArgs(["--names", "*", "--", "x"])).toThrow(/VAULT_RUN_ARGS/);
    expect(() => parseRunArgs(["--names", "", "--", "x"])).toThrow(/VAULT_RUN_ARGS/);
  });
});

describe("enforce mode: a job gets exactly its names", () => {
  const t = table("enforce", { "scripts/ops/sky-snapshot.mjs": { names: ["BOSS_PASSCODE"] } });
  it("a listed job's environment holds only its names (NAMES dump)", () => {
    const r = plan(["node", "scripts/ops/sky-snapshot.mjs"], t);
    expect(Object.keys(r.env).filter((k) => k in SECRETS)).toEqual(["BOSS_PASSCODE"]);
    expect(r.env.PATH).toBe("/bin");
  });
  it("a secret the caller already carried is taken away too, never passed through", () => {
    const r = plan(["node", "scripts/ops/sky-snapshot.mjs"], t, { PATH: "/bin", GITHUB_SEQ23_PAT: "leaked" });
    expect(r.env.GITHUB_SEQ23_PAT).toBeUndefined();
  });
  it("a job with no list does not start: NAMED STOP [VAULT_NO_ALLOWLIST]", () => {
    expect(() => plan(["node", "scripts/ops/other.mjs"], t)).toThrow(/NAMED STOP \[VAULT_NO_ALLOWLIST\]/);
    expect(() => plan(["bash", "-c", "anything"], t)).toThrow(/VAULT_NO_ALLOWLIST/);
  });
  it("--names declares the list at the call and gets only those", () => {
    const r = plan(["--names", "STRIPE_RECOVERY_CODES", "--", "npx", "wrangler"], t);
    expect(Object.keys(r.env).filter((k) => k in SECRETS)).toEqual(["STRIPE_RECOVERY_CODES"]);
  });
  it("no list file at all is enforce with no lists: every job stops", () => {
    expect(() => plan(["node", "scripts/ops/sky-snapshot.mjs"], null)).toThrow(/VAULT_NO_ALLOWLIST/);
  });
});

describe("shadow mode and the switch", () => {
  const t = table("shadow", { "scripts/ops/sky-snapshot.mjs": { names: ["BOSS_PASSCODE"] }, "scripts/ops/strict.mjs": { names: [], mode: "enforce" } });
  it("shadow keeps today's behaviour (every secret) and says whether the job is listed", () => {
    const r = plan(["node", "scripts/ops/unknown.mjs"], t);
    expect(r).toMatchObject({ mode: "shadow", listed: false });
    expect(Object.keys(r.env).filter((k) => k in SECRETS).length).toBe(4);
  });
  it("a flag or a job's own mode can only tighten, never loosen", () => {
    expect(modeFor(t, "scripts/ops/sky-snapshot.mjs", { VAULT_ENFORCE: "1" })).toBe("enforce");
    expect(modeFor(t, "scripts/ops/strict.mjs", {})).toBe("enforce");
    expect(modeFor(table("enforce"), "x", { VAULT_ENFORCE: "0" })).toBe("enforce");
    expect(() => plan(["node", "scripts/ops/unknown.mjs"], t, { VAULT_ENFORCE: "1" })).toThrow(/VAULT_NO_ALLOWLIST/);
  });
});

describe("the list file", () => {
  it("an unreadable or malformed file is a named stop, never 'no limits'", () => {
    const d = mkdtempSync(join(tmpdir(), "jobsec-"));
    expect(() => loadJobSecrets(join(d, "missing.json"))).toThrow(/VAULT_ALLOWLIST_UNREADABLE/);
    writeFileSync(join(d, "bad.json"), JSON.stringify({ mode: "off", jobs: {} }));
    expect(() => loadJobSecrets(join(d, "bad.json"))).toThrow(/VAULT_ALLOWLIST_UNREADABLE/);
    writeFileSync(join(d, "bad2.json"), JSON.stringify({ mode: "shadow", jobs: { a: { names: ["*"] } } }));
    expect(() => loadJobSecrets(join(d, "bad2.json"))).toThrow(/VAULT_ALLOWLIST_UNREADABLE/);
  });
  it("the committed file loads, holds names only, and every scheduled job named in the installer has a list", () => {
    const t = loadJobSecrets();
    expect(Object.keys(t.jobs).length).toBeGreaterThan(50);
    const text = readFileSync(join(REPO, "scripts/vault/job-secrets.json"), "utf8");
    // names only: no value-shaped strings (long base64/hex, key prefixes)
    expect(text).not.toMatch(/sk_live_|sk-proj-|ghp_|github_pat_|-----BEGIN|AIza[0-9A-Za-z_-]{20}/);
    for (const j of Object.values(t.jobs) as { names: string[] }[]) for (const n of j.names) expect(n).toMatch(/^[A-Z][A-Z0-9_]*$/);
    const installer = readFileSync(join(REPO, "scripts/ops/install-agent-launchd.sh"), "utf8");
    const keys = [...installer.matchAll(/vault(?::run|\.mjs run) -- node (scripts\/[\w/.-]+\.mjs)/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((k) => !t.jobs[k])).toEqual([]);
  });
});

describe("the shadow report", () => {
  it("clean only when every job that ran is listed and read nothing outside its list", () => {
    const ran = (job: string, listed = true) => JSON.stringify({ at: "2026-12-05T01:00:00Z", job, listed, mode: "shadow" });
    expect(shadowReport([ran("a"), ran("b")].join("\n")).clean).toBe(true);
    const miss = shadowReport([ran("a"), JSON.stringify({ at: "2026-12-05T01:00:01Z", job: "a", listed: true, read_unlisted: ["X_KEY"] })].join("\n"));
    expect(miss).toMatchObject({ clean: false, missing: 1 });
    expect(miss.lines[0]).toBe("MISSING a: X_KEY");
    expect(shadowReport(ran("c", false)).lines[0]).toMatch(/^NO LIST c/);
    expect(shadowReport("")).toMatchObject({ clean: false, jobs: 0 });
  });
});

// ─── THE REAL vault.mjs, END TO END ─────────────────────────────────────────
const VAULT = join(REPO, "scripts/vault/vault.mjs");
function fakeMac(withVault = true, vault: Record<string, string> = SECRETS) {
  const home = mkdtempSync(join(tmpdir(), "vaulthome-"));
  const bin = join(home, "fakebin");
  mkdirSync(bin);
  const key = randomBytes(32);
  const keyB64 = Buffer.from(key).toString("base64");
  writeFileSync(join(bin, "security"), `#!/bin/sh\ncase "$1" in list-keychains) exit 0;; find-generic-password) echo "${keyB64}";; *) exit 1;; esac\n`);
  chmodSync(join(bin, "security"), 0o755);
  const dir = join(home, ".west-peek-os", "vault");
  mkdirSync(dir, { recursive: true });
  if (withVault) {
    const nonce = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, nonce);
    c.setAAD(Buffer.from("west-peek-os-vault:v1", "utf8"));
    const ct = Buffer.concat([c.update(JSON.stringify(vault), "utf8"), c.final()]);
    writeFileSync(join(dir, "secrets.vault"), Buffer.concat([nonce, c.getAuthTag(), ct]).toString("base64"));
  }
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ keyNames: Object.keys(vault) }));
  return { home, bin, log: join(home, "shadow.jsonl") };
}
function run(m: ReturnType<typeof fakeMac>, args: string[], extra: Record<string, string> = {}) {
  const env: Record<string, string> = { PATH: `${m.bin}:${process.env.PATH}`, HOME: m.home, VAULT_SHADOW_LOG_FILE: m.log, ...extra };
  return spawnSync(process.execPath, [VAULT, "run", "--", ...args], { cwd: REPO, env, encoding: "utf8" });
}
const DUMP = `console.log(JSON.stringify(Object.keys(process.env).filter(k => ${JSON.stringify(Object.keys(SECRETS))}.includes(k)).sort()))`;

describe("outage: the vault cannot be opened", () => {
  it("the job never starts and the stop is named VAULT_UNREADABLE", () => {
    const home = mkdtempSync(join(tmpdir(), "vaultdown-"));
    const bin = join(home, "fakebin");
    mkdirSync(bin);
    writeFileSync(join(bin, "security"), "#!/bin/sh\nexit 1\n");
    // A vault file is there; it is the Keychain (the master key) that cannot be read.
    mkdirSync(join(home, ".west-peek-os", "vault"), { recursive: true });
    writeFileSync(join(home, ".west-peek-os", "vault", "secrets.vault"), "AAAA");
    chmodSync(join(bin, "security"), 0o755);
    const marker = join(home, "ran");
    const r = spawnSync(process.execPath, [VAULT, "run", "--", "--names", "BOSS_PASSCODE", "--", process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "x")`], {
      cwd: REPO, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, encoding: "utf8",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Keychain.*NAMED STOP \[VAULT_UNREADABLE\]/);
    expect(existsSync(marker)).toBe(false);
  });
});

describe.runIf(process.platform === "darwin")("vault.mjs run on a Mac (fake Keychain, fake vault)", () => {
  it("enforce: a listed job gets only its names; an unlisted one stops by name and never runs", () => {
    const m = fakeMac();
    const ok = run(m, ["--job", "scripts/ops/sky-snapshot.mjs", "--", process.execPath, "-e", DUMP], { VAULT_ENFORCE: "1" });
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout)).toEqual(["BOSS_PASSCODE"]);
    const marker = join(m.home, "ran");
    const no = run(m, [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "x")`], { VAULT_ENFORCE: "1" });
    expect(no.status).toBe(1);
    expect(no.stderr).toMatch(/NAMED STOP \[VAULT_NO_ALLOWLIST\]/);
    expect(existsSync(marker)).toBe(false);
  });
  it("a missing vault file is an outage, never a run with no secrets", () => {
    const m = fakeMac(false);
    const r = run(m, ["--names", "BOSS_PASSCODE", "--", process.execPath, "-e", DUMP]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/VAULT_UNREADABLE/);
  });
  it("shadow: the job still gets everything, and a name read outside its list lands in the log (names only)", () => {
    const m = fakeMac(true, { ...SECRETS, WP_FUND_KEY: "w" });
    const r = run(m, ["--job", "scripts/ops/sky-snapshot.mjs", "--", process.execPath, "-e", "if (process.env.WP_FUND_KEY) process.exit(9); const a = process.env.BOSS_PASSCODE; const b = process.env.STRIPE_RECOVERY_CODES; const c = { ...process.env }; console.log(Boolean(a && b))"]);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("true");
    const lines = readFileSync(m.log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines[0]).toMatchObject({ job: "scripts/ops/sky-snapshot.mjs", listed: true, mode: "shadow" });
    expect(lines.find((l) => l.read_unlisted)?.read_unlisted).toEqual(["STRIPE_RECOVERY_CODES"]);
    expect(readFileSync(m.log, "utf8")).not.toMatch(/"r"|"g"|"f"/);
  });
});

describe("the scanner reads what the code reads (job-secrets-scan.mjs)", () => {
  const known = new Set(["BOSS_PASSCODE", "AP_GEMINI_API_KEY", "DW_GEMINI_API_KEY", "STRIPE_LIVE_KEY", "ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]);
  it("finds literal names, names built from a fixed suffix, and what a started tool reads; not names in comments", () => {
    expect([...namesIn("process.env.BOSS_PASSCODE", known)]).toEqual(["BOSS_PASSCODE"]);
    expect([...namesIn("process.env[`${biz}_GEMINI_API_KEY`]", known)].sort()).toEqual(["AP_GEMINI_API_KEY", "DW_GEMINI_API_KEY"]);
    expect([...namesIn('spawn("claude", ["-p"])', known)]).toEqual(["ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN"]);
    expect([...namesIn("execFileSync('npx', ['wrangler', 'd1'])", known)].sort()).toEqual(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]);
    expect([...namesIn(stripComments("// STRIPE_LIVE_KEY is not read here\n/* nor STRIPE_LIVE_KEY */\nconst x = 1;"), known)]).toEqual([]);
  });
  it("follows a helper found by `new URL(…, import.meta.url)`: morning lines reach BOSS_PASSCODE through morning-push", () => {
    expect(scanJob("src/shared/boss/mail/morning.mjs", known).names).toContain("BOSS_PASSCODE");
  });
  it("reads the command of a vault:run call in each written form", () => {
    expect(callCommand("cd x && npm run --silent vault:run -- node scripts/ops/a.mjs >> log 2>&1")).toEqual(["node", "scripts/ops/a.mjs"]);
    expect(callCommand('execFileSync("npm", ["run", "-s", "vault:run", "--", "node", "scripts/ops/b.mjs"])')).toEqual(["node", "scripts/ops/b.mjs"]);
    expect(callCommand("node scripts/vault/vault.mjs run -- node scripts/ops/c.mjs</string>")).toEqual(["node", "scripts/ops/c.mjs"]);
  });
  it("a name a job was seen reading on a real run is carried back into its list", () => {
    const s = shadowSeen([JSON.stringify({ at: "2026-12-05T03:00:00Z", job: "scripts/ops/a.mjs", read_unlisted: ["STRIPE_LIVE_KEY"] }), "not json"].join("\n"));
    expect([...s.keys]).toEqual(["scripts/ops/a.mjs"]);
    expect(s.reads.get("scripts/ops/a.mjs").get("STRIPE_LIVE_KEY")).toBe("2026-12-05");
  });
});
