/**
 * Her one Antigravity sign-in (5 Dec 2026): after #707 the lane's walls file is written only after the probe holds
 * (writeLaneWalls), so the sign-in script must probe and write it too, or srt refuses with "srt-agy.json does not exist"
 * and the Keychain check answers unknown. Source-order check: probe, then write, then the first srt spawn.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no types
import { signinWalls } from "../scripts/ops/lib/noelle-lane.mjs";

const src = readFileSync(new URL("../scripts/ops/noelle-agy-signin.mjs", import.meta.url), "utf8");

describe("noelle:agy-signin writes her walls before agy runs", () => {
  it("probes her walls, writes the walls file, then spawns srt", () => {
    const probe = src.indexOf("srtProbe(");
    const write = src.indexOf("writeLaneWalls(lane)");
    const spawn = src.indexOf("spawnSync(SRT");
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

/**
 * 5 Dec 2026, her real Terminal: agy died at once under srt, "error entering raw mode: operation not permitted": her
 * walls refuse the tty ioctl agy's sign-in screen needs. The sign-in alone runs under the same walls plus srt's
 * allowPty (/dev/ptmx and /dev/ttys* only); every probe, check and lane run keeps the walls without it.
 */
describe("her sign-in gets a terminal, nothing else does", () => {
  const lane = { bin: "/TEST/agy", home: "/TEST/lane", env: { HOME: "/TEST/lane" }, file: "/TEST/run/srt-agy.json",
    config: { network: { allowedDomains: ["*.googleapis.com"], deniedDomains: [] }, filesystem: { denyRead: ["/TEST"], allowRead: [], allowWrite: ["/TEST/lane"], denyWrite: [] } } };
  it("signinWalls adds allowPty to the same walls, in its own file, and leaves the lane's walls as they were", () => {
    const before = JSON.stringify(lane);
    const s = signinWalls(lane);
    expect(s.config.allowPty).toBe(true);
    expect(s.file).toBe("/TEST/run/srt-agy-signin.json");
    const { allowPty, ...rest } = s.config;
    expect(rest).toEqual(lane.config);
    expect(s.env).toEqual(lane.env);
    expect(JSON.stringify(lane)).toBe(before);
  });

  // The real script end to end, with a stand-in srt that answers the probe and the checks and records the walls
  // file each call ran under (srt itself is macOS's sandbox; its pty rule is shown on her Mac in the PR).
  const REPO = resolve(__dirname, "..");
  const run = (extra: string[]) => {
    const t = mkdtempSync(join(tmpdir(), "agy-signin-"));
    const home = join(t, "home");
    for (const d of [".ssh", "Work/noelle", ".boss-os/noelle/runs/run-1"]) mkdirSync(join(home, d), { recursive: true });
    const settings = join(t, "settings.json");
    writeFileSync(settings, readFileSync(join(REPO, "scripts/ops/noelle-permissions.json"), "utf8").replaceAll("__HOME__", home).replaceAll("__REPO__", REPO).replaceAll("__RUN__", "run-1"));
    const agy = join(t, "agy");
    writeFileSync(agy, "#!/bin/sh\nexit 0\n"); chmodSync(agy, 0o755);
    const srt = join(t, "srt.mjs");
    // Absolute node: the lane runs its checks with a clean PATH, which on a Linux runner holds no node.
    writeFileSync(srt, `#!${process.execPath}
import { appendFileSync, readFileSync } from "node:fs";
const a = process.argv.slice(2), cmd = a.slice(a.indexOf("--") + 1);
const cfg = JSON.parse(readFileSync(a[a.indexOf("--settings") + 1], "utf8"));
appendFileSync(${JSON.stringify(join(t, "calls.jsonl"))}, JSON.stringify({ cmd, file: a[a.indexOf("--settings") + 1], allowPty: cfg.allowPty === true }) + "\\n");
if (cmd[0] === "/bin/sh") { for (const p of cmd.slice(cmd.indexOf("probe") + 1)) console.log(p.replace(/^wall:/, "WALLED ").replace(/^read:/, "READ ").replace(/^write:/, "WROTE ")); process.exit(0); }
if (cmd[0] === "/usr/bin/security") { console.error("The specified item could not be found in the keychain."); process.exit(44); }
if (cmd[1] === "usage") { console.log("{}"); process.exit(0); }
process.exit(0);
`); chmodSync(srt, 0o755);
    const r = spawnSync(process.execPath, [join(REPO, "scripts/ops/noelle-agy-signin.mjs"), ...extra], { encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: t, NOELLE_SETTINGS: settings, NOELLE_SRT: srt, NOELLE_AGY_REAL: agy, NOELLE_AGY_HOME: join(home, ".boss-os/noelle/agy-lane") } });
    if (!existsSync(join(t, "calls.jsonl"))) throw new Error(`srt never ran: ${r.stdout}${r.stderr}`);
    const calls = readFileSync(join(t, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    return { r, calls, agy };
  };
  it("the sign-in run opens agy itself under allowPty; the probe and both checks run without it", () => {
    const { r, calls } = run([]);
    expect(r.stdout).toContain("OUTPUT her agy lane holds");
    const signin = calls.filter((c) => c.cmd.length === 1);
    expect(signin).toHaveLength(1);
    expect(signin[0].allowPty).toBe(true);
    expect(signin[0].file).toMatch(/srt-agy-signin\.json$/);
    const rest = calls.filter((c) => c.cmd.length !== 1);
    expect(rest.map((c) => c.cmd[0])).toEqual(["/bin/sh", "/usr/bin/security", expect.stringMatching(/agy$/)]);
    for (const c of rest) expect(c.allowPty).toBe(false);
  });
  it("--check never opens agy's screen and never asks for a terminal", () => {
    const { r, calls } = run(["--check"]);
    expect(r.stdout).toContain("OUTPUT her agy lane holds");
    expect(calls.some((c) => c.cmd.length === 1)).toBe(false);
    expect(calls.some((c) => c.allowPty)).toBe(false);
  });
});
