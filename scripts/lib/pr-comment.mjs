import { spawnSync } from "node:child_process";

/** Post one PR comment and return a reason if GitHub refuses it. */
export function commentOnPr(pr, body, run = spawnSync, onPosted) {
  const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(String(pr));
  if (!m) return `--pr must look like owner/repo#123 (got ${pr})`;
  const r = run("gh", ["pr", "comment", m[2], "-R", m[1], "--body-file", "-"], { input: body, encoding: "utf8" });
  if (r.status === 0) onPosted?.(String(r.stdout).trim());
  return r.status === 0 ? null : `gh pr comment failed: ${String(r.stderr).trim().slice(0, 200)}`;
}
