/**
 * Her one Antigravity sign-in (5 Dec 2026): after #707 the lane's walls file is written only after the probe holds
 * (writeLaneWalls), so the sign-in script must probe and write it too, or srt refuses with "srt-agy.json does not exist"
 * and the Keychain check answers unknown. Source-order check: probe, then write, then the first srt spawn.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
