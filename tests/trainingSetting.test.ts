/**
 * The weekly training-setting check (agents plan step p0-sec): training ON goes red, and a setting
 * that cannot be read is unknown, never a pass. Every value here is invented.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loginsOwed, outputLines } from "../scripts/ops/credential-check.mjs";
import { FRESH_MS, probeTraining } from "../scripts/ops/lib/training-setting.mjs";

const NOW = Date.UTC(2027, 0, 1);
const config = (entry: unknown, uuid = "test-uuid") => JSON.stringify({ oauthAccount: { accountUuid: uuid }, groveConfigCache: { [uuid]: entry } });
// The first account's verdict; the second config is signed in to its own login.
const claude = (read: (file: string) => string) =>
  probeTraining({ home: "/test-home", now: NOW, read: (f: string) => (f.includes(".claude-wp") ? read(f).replaceAll("test-uuid", "wp-uuid") : read(f)) })[0]!;

describe("the training setting", () => {
  it("is red when training is on, however old the reading", () => {
    expect(claude(() => config({ grove_enabled: true, timestamp: NOW })).state).toBe("dead");
    expect(claude(() => config({ grove_enabled: true, timestamp: 0 })).state).toBe("dead");
  });

  it("passes only on a fresh reading of off", () => {
    expect(claude(() => config({ grove_enabled: false, timestamp: NOW - FRESH_MS })).state).toBe("live");
  });

  it("is unknown when it cannot be read, never a pass", () => {
    const unreadable: Array<(file: string) => string> = [
      () => { throw new Error("ENOENT"); },
      () => "not json",
      () => "{}",
      () => config({}),
      () => config({ grove_enabled: "false", timestamp: NOW }),
      () => config({ grove_enabled: false, timestamp: NOW - FRESH_MS - 1 }),
      () => config({ grove_enabled: false }),
      // A reading dated in the future would otherwise stay "fresh" for ever.
      () => config({ grove_enabled: false, timestamp: NOW + 86_400_000 }),
      // Another account's "off" says nothing about the one signed in now.
      () => JSON.stringify({ oauthAccount: { accountUuid: "signed-in" }, groveConfigCache: { other: { grove_enabled: false, timestamp: NOW } } }),
    ];
    for (const read of unreadable) expect(claude(read).state).toBe("unknown");
  });

  it("says unknown for both when the two configs share one login: one account was never read", () => {
    const rows = probeTraining({ home: "/test-home", now: NOW, read: () => config({ grove_enabled: false, timestamp: NOW }) });
    expect(rows.map((r) => r.state)).toEqual(["unknown", "unknown"]);
    expect(rows[0]!.detail).toContain("same account");
  });

  it("reads both Claude accounts, each one with a row on the register", () => {
    const files: string[] = [];
    const rows = probeTraining({ home: "/test-home", now: NOW, read: (f: string) => { files.push(f); return config({ grove_enabled: false, timestamp: NOW }, f); } });
    expect(files).toEqual(["/test-home/.claude.json", "/test-home/.claude-wp/.claude.json"]);
    expect(rows.map((r) => `${r.id} ${r.state}`)).toEqual(["cred_training_claude live", "cred_training_claude_wp live"]);
    const declared = readFileSync("migrations/0452_boss_the_training_setting_is_checked.sql", "utf8");
    for (const r of rows) expect(declared).toContain(`('${r.id}'`);
  });

  it("is reported on its own line, never counted as a login", () => {
    const probes = [
      { id: "cred_test_login", state: "live" },
      ...probeTraining({ home: "/test-home", now: NOW, read: () => config({ grove_enabled: true, timestamp: NOW }) }),
    ];
    expect(loginsOwed(probes)).toBe(1);
    const lines = outputLines(probes);
    expect(lines.at(-1)).toBe("OUTPUT 1 logins checked");
    expect(lines.join("\n")).toContain("ON: cred_training_claude, cred_training_claude_wp");
    expect(lines.join("\n")).toContain("could not be read: ChatGPT, Google Gemini");
    expect(lines.join("\n")).not.toContain("NOT_CHECKED");
  });
});
