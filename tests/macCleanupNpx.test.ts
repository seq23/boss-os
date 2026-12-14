import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error — plain .mjs ops script, no types
import { pickNpx } from "../scripts/ops/mac-cleanup.mjs";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 14);
const OLD = "0123456789abcdef";
const dir = (key: string, days: number) => ({ key, path: `/h/.npm/_npx/${key}`, touched_at: NOW - days * DAY });

describe("mac-cleanup clears old npx installs, which `npm cache clean` leaves behind", () => {
  it("takes an old unused install and keeps a recent one", () => {
    expect(pickNpx([dir(OLD, 10), dir("fedcba9876543210", 1)], [], NOW)).toEqual([dir(OLD, 10)]);
  });
  it("keeps one a running process uses", () => {
    expect(pickNpx([dir(OLD, 10)], [`123 node /h/.npm/_npx/${OLD}/node_modules/.bin/server`], NOW)).toEqual([]);
  });
  it("removes nothing when processes were not read, or the folder is not an npx key", () => {
    expect(pickNpx([dir(OLD, 10)], null, NOW)).toEqual([]);
    expect(pickNpx([dir("my-notes", 10)], [], NOW)).toEqual([]);
  });
  it("a dry run names the old install and removes nothing", () => {
    const home = mkdtempSync(join(tmpdir(), "mac-cleanup-npx-"));
    const old = join(home, ".npm", "_npx", OLD);
    mkdirSync(join(home, "GitHub"));
    mkdirSync(old, { recursive: true });
    const t = new Date(Date.now() - 10 * DAY);
    utimesSync(old, t, t);
    try {
      const r = spawnSync(process.execPath, ["scripts/ops/mac-cleanup.mjs", "--dry-run"], { encoding: "utf8", env: { ...process.env, HOME: home, BOSS_PASSCODE: "" }, timeout: 60_000 });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain(`would remove npx install ${OLD}`);
      expect(existsSync(old)).toBe(true);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});
