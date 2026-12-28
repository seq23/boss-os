/** The runner tells the queue which finished builds it has not reported, so a non-build day still offers them. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withUnreported } from "../scripts/ops/repo-change.mjs";

describe("withUnreported", () => {
  const work = (dirs: Record<string, string[]>) => {
    const root = mkdtempSync(join(tmpdir(), "repair-unreported-"));
    for (const [dir, files] of Object.entries(dirs)) {
      mkdirSync(join(root, dir));
      for (const f of files) writeFileSync(join(root, dir, f), "{}");
    }
    return root;
  };

  it("names only the builds that finished and were not reported", () => {
    const root = work({ rc_finished: ["build.json"], rc_told: ["build.json", "build.json.reported"], rc_running: [], notes: ["build.json"] });
    expect(withUnreported("/api/repo-changes/claimable", root)).toBe("/api/repo-changes/claimable?unreported=rc_finished");
    expect(withUnreported("/api/repo-changes/claimable?scope=live", root)).toBe("/api/repo-changes/claimable?scope=live&unreported=rc_finished");
  });

  it("leaves the path alone when there is nothing, or no work folder", () => {
    expect(withUnreported("/api/repo-changes/claimable", work({}))).toBe("/api/repo-changes/claimable");
    expect(withUnreported("/api/repo-changes/claimable", join(tmpdir(), "no-such-repair-folder"))).toBe("/api/repo-changes/claimable");
  });
});
