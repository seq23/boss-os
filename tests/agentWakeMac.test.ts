/** Her Mac's one-minute check (scripts/ops/agent-wake.mjs). */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain Node script with no types
import { jobState, probeDoor, wakeOnce } from "../scripts/ops/agent-wake.mjs";

describe("her Mac's script", () => {
  const printed = (state: string) => ({ status: 0, stdout: `com.example = {\n\tstate = ${state}\n}\n` });

  it("reads loaded from the exit code and running from the text", () => {
    expect(jobState("x", 501, () => ({ status: 113, stdout: "" }))).toEqual({ loaded: false, running: false });
    expect(jobState("x", 501, () => printed("running"))).toEqual({ loaded: true, running: true });
    expect(jobState("x", 501, () => printed("not running"))).toEqual({ loaded: true, running: false });
  });

  it("starts only whom the Worker names, never with -k, and fails loudly on a bad answer", async () => {
    const calls: string[][] = [];
    const run = (args: string[]) => { calls.push(args); return printed("not running"); };
    expect(await wakeOnce({ boss: async () => ({ wake: ["simone"] }), run, uid: 501 })).toBe(1);
    expect(calls.filter((c) => c[0] === "kickstart")).toEqual([["kickstart", "gui/501/com.seq.boss-simone-commands"]]);
    await expect(wakeOnce({ boss: async () => ({}), run, uid: 501 })).rejects.toThrow("WAKE_CHECK_UNREADABLE");
    await expect(wakeOnce({ boss: async () => ({ wake: ["simone"] }), run: (a: string[]) => ({ status: a[0] === "print" ? 0 : 1, stdout: "" }), uid: 501 }))
      .rejects.toThrow("WAKE_KICKSTART_FAILED");
  });
});

describe("the installer is never ahead of the deploy", () => {
  /** The real install script, with the machine's tools stood in: `npm` is the probe's answer. */
  const install = (probeExit: number) => {
    const home = mkdtempSync(join(tmpdir(), "wake-install-"));
    const bin = join(home, "bin");
    mkdirSync(bin);
    mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
    const tool = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
    tool("npm", `echo "$@" >> "$HOME/npm.log"; exit ${probeExit}`);
    for (const name of ["plutil", "launchctl", "reload"]) tool(name, "exit 0");
    const r = spawnSync("/bin/bash", [resolve("scripts/ops/install-agent-wake.sh")], {
      encoding: "utf8", env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, LAUNCHD_RELOAD: join(bin, "reload"), BOSS_OS_REPO: resolve(".") },
    });
    const plist = existsSync(join(home, "Library", "LaunchAgents", "com.seq.boss-agent-wake.plist"));
    rmSync(home, { recursive: true, force: true });
    return { status: r.status, plist, err: r.stderr };
  };

  it("installs nothing while the live Worker does not answer, and installs once it does", () => {
    const refused = install(1);
    expect(refused).toMatchObject({ status: 3, plist: false });
    expect(refused.err).toContain("NOT INSTALLED");
    expect(install(0)).toMatchObject({ status: 0, plist: true });
  });

  it("the probe sends an empty report and refuses an answer it cannot read", async () => {
    const sent: unknown[] = [];
    await probeDoor(async (...a: unknown[]) => { sent.push(a); return { wake: [] }; });
    expect(sent).toEqual([["POST", "/wake-check", {}]]);
    await expect(probeDoor(async () => ({}))).rejects.toThrow("WAKE_CHECK_UNREADABLE");
  });
});
