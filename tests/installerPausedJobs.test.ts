// The Boss OS installer counts a job on her one paused list as installed (4 Dec 2026, "make pauses real"):
// ~/bin/launchd-reload keeps a held job's file out of LaunchAgents, so `launchctl print` fails for it on
// purpose. Without this, every runtime-sync would report RUNTIME_INSTALL_FAILED for the paused jobs.
// A list that cannot be read (paused-jobs exit 3) is NOT counted as installed.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SRC = readFileSync("scripts/ops/install-agent-launchd.sh", "utf8");
const FUNCS = SRC.split("\n").filter((l) => /^(PAUSED_JOBS=|held\(\)|loaded\(\))/.test(l)).join("\n");

function loadedSays(label: string, pausedExit: number): boolean {
  const d = mkdtempSync(join(tmpdir(), "inst-"));
  writeFileSync(join(d, "launchctl"), "#!/bin/bash\nexit 113\n");               // nothing is loaded
  writeFileSync(join(d, "paused-jobs"), `#!/bin/bash\n[ "$2" = "com.seq.held" ] && exit ${pausedExit}\nexit 1\n`);
  chmodSync(join(d, "launchctl"), 0o755); chmodSync(join(d, "paused-jobs"), 0o755);
  const script = `${FUNCS}\nloaded "$1" && echo YES || echo NO`;
  const out = execFileSync("bash", ["-c", script, "x", label], {
    env: { PATH: `${d}:/usr/bin:/bin`, PAUSED_JOBS_BIN: join(d, "paused-jobs") }, encoding: "utf8",
  });
  return out.trim() === "YES";
}

describe("installer loaded() and the paused list", () => {
  it("defines held() and a loaded() that uses it", () => {
    expect(FUNCS).toMatch(/held\(\)/);
    expect(FUNCS).toMatch(/loaded\(\).*\|\| held "\$1"/);
  });
  it("a held job counts as installed", () => expect(loadedSays("com.seq.held", 0)).toBe(true));
  it("a job not on the list and not loaded is missing", () => expect(loadedSays("com.seq.other", 0)).toBe(false));
  it("an unreadable list (exit 3) never counts as installed", () => expect(loadedSays("com.seq.held", 3)).toBe(false));
});
