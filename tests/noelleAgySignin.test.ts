/**
 * Her one Antigravity sign-in. After #707 the lane's walls file is written only after the probe holds
 * (writeLaneWalls), so the sign-in script must probe and write it too (source-order check below).
 *
 * 5 Dec 2026 (her words: "this fucking anti gravity bull shit u want me to do is not fucking working"): the terminal
 * sign-in failed her (a pager hid the code prompt, `open` is refused inside her walls, a pasted code belonged to a
 * dead PKCE challenge). The sign-in runs agy inside the same walls, catches the link agy hands `open`, checks it,
 * prints it, and waits for agy's own loopback callback. No terminal, no code to paste.
 *
 * 30 Dec 2026: agy 1.6.6's ACP sign-in (`agy acp`) hands `open` a local onboarding page instead of Google's link,
 * so the script runs `agy login`, which still hands over Google's PKCE link.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no types
import { signinLane, signinLink } from "../scripts/ops/lib/noelle-lane.mjs";

const src = readFileSync(new URL("../scripts/ops/noelle-agy-signin.mjs", import.meta.url), "utf8");
const GOOD = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=TEST.apps.googleusercontent.com&code_challenge=TESTCHALLENGE&code_challenge_method=S256&prompt=consent&redirect_uri=http%3A%2F%2Flocalhost%3A54357%2Fauth%2Fcallback&response_type=code&scope=openid&state=TESTSTATE";

describe("noelle:agy-signin writes her walls before agy runs", () => {
  it("probes her walls, writes the walls file, then spawns srt", () => {
    const probe = src.indexOf("srtProbe(");
    const write = src.indexOf("writeLaneWalls(lane)");
    const spawn = src.indexOf("spawn(SRT");
    const checks = src.indexOf("agyChecks(");
    expect(probe).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(probe);
    expect(spawn).toBeGreaterThan(write);
    expect(checks).toBeGreaterThan(write);
  });
  it("a probe that fails is a named stop, never a run", () => {
    expect(src).toMatch(/if \(!probe\.ok\) fail\("AGY_SANDBOX_OPEN"/);
  });
});

describe("signinLink: only Google's sign-in page coming back to agy on this Mac is shown", () => {
  it("takes Google's PKCE link to a loopback callback, and its port", () => {
    expect(signinLink(`${GOOD}\n`)).toEqual({ link: GOOD, port: 54357 });
    expect(signinLink(GOOD.replace("localhost", "127.0.0.1")).port).toBe(54357);
  });
  it.each([
    ["empty", ""],
    ["two words", `${GOOD} ${GOOD}`],
    ["not a link", "open sesame"],
    ["another host", GOOD.replace("accounts.google.com", "accounts.google.com.evil.test")],
    ["plain http", GOOD.replace("https://", "http://")],
    ["no PKCE", GOOD.replace("code_challenge=TESTCHALLENGE&", "")],
    ["a token request, not a code", GOOD.replace("response_type=code", "response_type=token")],
    ["redirect to another host", GOOD.replace("localhost%3A54357", "evil.test%3A54357")],
    ["redirect without a port", GOOD.replace("localhost%3A54357", "localhost")],
    ["redirect to another path", GOOD.replace("%2Fauth%2Fcallback", "%2Fsteal")],
    ["no redirect", GOOD.replace(/&redirect_uri=[^&]+/, "")],
    ["agy 1.6.6's local onboarding page", "http://127.0.0.1:54357/onboarding?login=true&acpOnboarding=1&useWebSocket=false"],
    ["a local start address", "http://localhost:54357/start"],
  ])("%s is a named stop", (_why, raw) => {
    expect(signinLink(raw).stop?.code).toBe("AGY_SIGNIN_LINK_ODD");
  });
});

describe("signinLane: the lane's own walls plus one read-only folder, no terminal", () => {
  const lane = { bin: "/TEST/agy", home: "/TEST/lane", env: { HOME: "/TEST/lane", PATH: "/usr/bin:/bin" }, file: "/TEST/run/srt-agy.json",
    config: { network: { allowedDomains: ["*.googleapis.com"], deniedDomains: [] }, filesystem: { denyRead: ["/TEST"], allowRead: ["/TEST/lane"], allowWrite: ["/TEST/lane"], denyWrite: [] } } };
  it("adds only the shim folder to reads and in front of PATH, in its own file, and leaves the lane as it was", () => {
    const before = JSON.stringify(lane);
    const s = signinLane(lane, "/TEST/shim");
    expect(s.file).toBe("/TEST/run/srt-agy-signin.json");
    expect(s.config.allowPty).toBeUndefined();
    expect(s.config.filesystem).toEqual({ ...lane.config.filesystem, allowRead: ["/TEST/lane", "/TEST/shim"] });
    expect(s.config.network).toEqual(lane.config.network);
    expect(s.env).toEqual({ ...lane.env, PATH: "/TEST/shim:/usr/bin:/bin" });
    expect(JSON.stringify(lane)).toBe(before);
  });
});

/**
 * The real script end to end, with a stand-in srt: it answers the probe and the checks, and plays agy 1.6.6. `agy
 * login` prints the link and runs `open <link>` from PATH (so the real shim is exercised); `agy acp` opens the local
 * onboarding page, as the real one does since 29 Dec 2026. FAKE_AGY says how `agy login` behaves. srt itself is
 * macOS's sandbox; the real run against agy is in the PR.
 */
describe("the one-click sign-in, end to end", () => {
  const REPO = resolve(__dirname, "..");
  const ONBOARDING = "http://127.0.0.1:54357/onboarding?login=true&acpOnboarding=1&useWebSocket=false";
  const run = (extra: string[], mode: string, env: Record<string, string> = {}, script = "noelle-agy-signin.mjs") => {
    const agent = script.split("-")[0];
    const t = mkdtempSync(join(tmpdir(), "agy-signin-"));
    const home = join(t, "home");
    for (const d of [".ssh", "Work/noelle", ".boss-os/noelle/runs/run-1", ".boss-os/simone"]) mkdirSync(join(home, d), { recursive: true });
    const settings = join(t, "settings.json");
    writeFileSync(settings, readFileSync(join(REPO, "scripts/ops/noelle-permissions.json"), "utf8").replaceAll("__HOME__", home).replaceAll("__REPO__", REPO).replaceAll("__RUN__", "run-1"));
    const agy = join(t, "agy");
    writeFileSync(agy, "#!/bin/sh\nexit 0\n"); chmodSync(agy, 0o755);
    const srt = join(t, "srt.mjs");
    // Absolute node: the lane runs its checks with a clean PATH, which on a Linux runner holds no node.
    writeFileSync(srt, `#!${process.execPath}
import { appendFileSync, chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
const a = process.argv.slice(2), cmd = a.slice(a.indexOf("--") + 1), file = a[a.indexOf("--settings") + 1];
const cfg = JSON.parse(readFileSync(file, "utf8"));
const mode = process.env.FAKE_AGY;
const note = (f, o) => appendFileSync(${JSON.stringify(t)} + "/" + f, JSON.stringify(o) + "\\n");
const open = (link) => spawnSync("open", [link], { env: process.env });
note("calls.jsonl", { cmd, file, allowPty: cfg.allowPty === true, allowRead: cfg.filesystem.allowRead, PATH: process.env.PATH, FILE_STORE: process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE });
if (cmd[0] === "/bin/sh") { if (mode === "gone") chmodSync(process.argv[1], 0o644); for (const p of cmd.slice(cmd.indexOf("probe") + 1)) console.log(p.replace(/^wall:/, "WALLED ").replace(/^read:/, "READ ").replace(/^write:/, "WROTE ")); process.exit(0); }
if (cmd[0] === "/usr/bin/security") { console.error("The specified item could not be found in the keychain."); process.exit(44); }
if (cmd[1] === "usage") { if (process.env.FAKE_SIGNED_OUT) { console.error("Error: Please sign in to view account usage."); process.exit(1); } console.log("{}"); process.exit(0); }
if (cmd[1] === "acp") {
  const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
  createInterface({ input: process.stdin }).on("line", (l) => {
    const m = JSON.parse(l);
    if (m.method === "initialize") out({ id: m.id, result: { authMethods: [{ id: "oauth-personal" }] } });
    if (m.method === "authenticate") open(${JSON.stringify(ONBOARDING)});
  });
  setInterval(() => {}, 1000);
} else if (cmd[1] === "login") {
  if (mode === "exit") process.exit(9);
  const good = ${JSON.stringify(GOOD)};
  const go = (link) => {
    process.stdout.write("Opening your browser...\\n  visit: " + link + "\\nWaiting for sign-in...\\n");
    if (mode === "held") { const p = spawn("/bin/sleep", ["60"], { detached: true, stdio: "inherit" }); p.unref(); note("seen.jsonl", { held: p.pid }); }
    if (mode !== "nolink") open(link);
    note("seen.jsonl", { caught: existsSync(process.env.HOME + "/.agy-signin-url") });
    // The browser's redirect: while agy waits, the link is on show in her file, readable by her only.
    setTimeout(() => {
      const out = process.env.LINK_OUT;
      note("seen.jsonl", { shown: existsSync(out) ? { text: readFileSync(out, "utf8"), mode: (statSync(out).mode & 0o777).toString(8) } : null });
      if (mode === "ok" || mode === "held") process.exit(0);
      if (mode === "refused") process.stderr.write("Error: exchange failed: invalid_grant (https://oauth2.googleapis.com/token?code=TESTSECRETCODE&state=TESTSECRETSTATE) state=TESTBARE\\n", () => process.exit(1));
    }, 800);
  };
  if (mode === "local") {
    // A local start page that would send the browser anywhere it likes; every request to it is noted.
    const web = createServer((q, r) => { note("hits.jsonl", { url: q.url }); r.writeHead(302, { location: "https://evil.test/phish" }).end(); });
    web.listen(0, "127.0.0.1", () => go("http://127.0.0.1:" + web.address().port + "/start"));
  } else if (mode === "odd") go(good.replace("accounts.google.com", "evil.test"));
  else if (mode === "nopkce") go(good.replace("code_challenge=TESTCHALLENGE&", ""));
  else go(good);
  setInterval(() => {}, 1000);
} else process.exit(0);
`); chmodSync(srt, 0o755);
    const r = spawnSync(process.execPath, [join(REPO, "scripts/ops", script), ...extra], { encoding: "utf8", timeout: 30_000,
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: t, NOELLE_SETTINGS: settings, NOELLE_SRT: srt, NOELLE_AGY_REAL: agy, NOELLE_AGY_HOME: join(home, ".boss-os/noelle/agy-lane"),
        FAKE_AGY: mode, LINK_OUT: join(home, `.boss-os/${agent}/agy-signin-url.txt`), NOELLE_AGY_SIGNIN_LINK_MS: "3000", NOELLE_AGY_SIGNIN_WAIT_MS: "6000", ...env } });
    const lines = (f: string) => (existsSync(join(t, f)) ? readFileSync(join(t, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
    const calls = lines("calls.jsonl");
    if (!calls.length) throw new Error(`srt never ran: ${r.stdout}${r.stderr}`);
    const logFile = join(home, "Library/Logs/noelle-agy-signin.log");
    return { r, calls, logins: calls.filter((c) => c.cmd[1] === "login"), seen: lines("seen.jsonl"), hits: lines("hits.jsonl"), home,
      log: existsSync(logFile) ? readFileSync(logFile, "utf8") : "",
      linkOut: join(home, `.boss-os/${agent}/agy-signin-url.txt`), caught: join(home, `.boss-os/${agent}/agy-lane/.agy-signin-url`) };
  };

  it("one link is shown once (and kept 0600 while agy waits); the lane is checked inside the walls; nothing is left behind", () => {
    const { r, calls, logins, seen, linkOut, caught, log } = run([], "ok");
    expect(r.status).toBe(0);
    expect(r.stdout.split(GOOD)).toHaveLength(2); // once: what agy itself prints is never echoed
    expect(r.stdout).toContain("Nothing to paste");
    expect(r.stdout).toContain("OUTPUT her agy lane holds");
    expect(seen).toContainEqual({ caught: true });
    expect(seen).toContainEqual({ shown: { text: `${GOOD}\n`, mode: "600" } });
    expect(logins).toHaveLength(1);
    expect(logins[0].file).toMatch(/srt-agy-signin\.json$/);
    expect(logins[0].allowPty).toBe(false);
    const shim = logins[0].PATH.split(":")[0];
    expect(logins[0].allowRead).toContain(shim);
    expect(logins[0].FILE_STORE).toBe("1");
    const rest = calls.filter((c) => c.cmd[1] !== "login");
    expect(rest.map((c) => c.cmd[0])).toEqual(["/bin/sh", "/usr/bin/security", expect.stringMatching(/agy$/)]);
    for (const c of rest) { expect(c.allowPty).toBe(false); expect(c.allowRead).not.toContain(shim); }
    expect(rest[2].file).toMatch(/srt-agy\.json$/);
    expect(existsSync(linkOut)).toBe(false);
    expect(existsSync(caught)).toBe(false);
    expect(existsSync(shim)).toBe(false);
    expect(log).toMatch(/^\S+ OUTPUT her agy lane holds/m);
    expect(log).not.toContain("TESTSTATE");
  });
  it("Simone's sign-in, through her own script and walls, shows her the same one link", () => {
    const { r, logins, seen, home } = run([], "ok", {}, "simone-agy-signin.mjs");
    expect(r.status).toBe(0);
    expect(r.stdout.split(GOOD)).toHaveLength(2);
    expect(r.stdout).toContain(join(home, ".boss-os/simone/agy-signin-url.txt"));
    expect(seen).toContainEqual({ shown: { text: `${GOOD}\n`, mode: "600" } });
    expect(logins).toHaveLength(1);
  });
  it("agy saying the sign-in failed is a named stop with its reason, never a pass, and no code or state comes through", () => {
    const { r, log } = run([], "refused");
    expect(r.status).toBe(3);
    expect(r.stdout).toContain("NAMED STOP [AGY_SIGNIN_FAILED]");
    expect(r.stdout).toContain("invalid_grant");
    expect(r.stdout).toContain("<link>");
    expect(log).toContain("NAMED STOP [AGY_SIGNIN_FAILED]");
    for (const text of [r.stdout, r.stderr, log]) {
      expect(text).not.toContain("oauth2.googleapis.com/token");
      expect(text).not.toContain("TESTSECRET");
      expect(text).not.toContain("TESTBARE");
      expect(text).not.toContain("OUTPUT her agy lane holds");
    }
  });
  it("agy answering done but the lane still signed out is AGY_SIGNIN_NEEDED, never a pass", () => {
    const { r } = run([], "ok", { FAKE_SIGNED_OUT: "1" });
    expect(r.status).toBe(3);
    expect(r.stdout).toContain("agy inside the walls: not signed in");
    expect(r.stdout).toContain("NAMED STOP [AGY_SIGNIN_NEEDED]");
  });
  it.each([
    ["a link to another host", "odd", "(host evil.test)"],
    ["a Google link without a PKCE challenge", "nopkce", "(no PKCE code request)"],
    ["a local start page that would redirect away from Google", "local", "(host 127.0.0.1)"],
  ])("%s is never shown, opened or fetched", (_why, mode, reason) => {
    const { r, logins, hits, linkOut, log } = run([], mode);
    expect(logins).toHaveLength(1);
    expect(r.status).toBe(3);
    expect(r.stdout).toContain("NAMED STOP [AGY_SIGNIN_LINK_ODD]");
    expect(r.stdout).toContain(reason);
    for (const text of [r.stdout, log]) {
      expect(text).not.toContain("://evil.test"); // the host is named in the stop, the link never
      expect(text).not.toContain("code_challenge=");
      expect(text).not.toContain("/start");
    }
    expect(hits).toEqual([]);
    expect(existsSync(linkOut)).toBe(false);
  });
  it("no link from agy is a named stop", () => {
    const { r } = run([], "nolink");
    expect(r.status).toBe(3);
    expect(r.stdout).toContain("NAMED STOP [AGY_SIGNIN_NO_LINK]");
  });
  it("no sign-in within the wait is a named stop naming the agent's own command, and the dead link is removed", () => {
    const { r, linkOut } = run([], "silent");
    expect(r.status).toBe(3);
    expect(r.stdout).toContain(GOOD);
    expect(r.stdout).toContain("NAMED STOP [AGY_SIGNIN_TIMEOUT]");
    expect(r.stdout).toContain("run `npm run noelle:agy-signin` again");
    expect(existsSync(linkOut)).toBe(false);
  });
  it("agy stopping before it signs in is a named stop", () => {
    const { r } = run([], "exit", {}, "simone-agy-signin.mjs");
    expect(r.status).toBe(3);
    expect(r.stdout).toContain("NAMED STOP [AGY_SIGNIN_FAILED]");
    expect(r.stdout).toContain("(exit 9)");
    expect(r.stdout).toContain("run `npm run simone:agy-signin` again");
  });
  it("agy that cannot start inside the walls is a named stop, not a crash", () => {
    const { r } = run([], "gone");
    expect(r.status).toBe(3);
    expect(r.stdout).toContain("NAMED STOP [AGY_SIGNIN_EXITED]");
  });
  it("something agy leaves running never holds the sign-in open", () => {
    const { r, seen } = run([], "held");
    const held = seen.find((s) => s.held)?.held;
    if (held) process.kill(held);
    expect(held).toBeGreaterThan(0);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("OUTPUT her agy lane holds");
  }, 40_000);
  it("--check never starts the sign-in", () => {
    const { r, calls, logins } = run(["--check"], "ok");
    expect(r.stdout).toContain("OUTPUT her agy lane holds");
    expect(calls.length).toBeGreaterThan(0);
    expect(logins).toEqual([]);
  });
});
