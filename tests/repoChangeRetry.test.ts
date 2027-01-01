import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
// @ts-ignore
import { stopTag, sameStopSiblings, checkoutContains, waitForRuntime, retryChange } from "../scripts/ops/repo-change-retry.mjs";

const idOf = (p: string): string => p.split("/")[2] ?? "";
const row = (id: string, over: any = {}) => ({ id, phase: "failed", origin: "repair", task_status: "failed", failure: "NAMED STOP [WORKTREE_NOT_MADE] x", ...over });

/** A stub API: `phase(id)` is what each read returns; `post` records and may move it. */
function stub(phases: Record<string, string | undefined>, moveTo: string | null = "build", list: unknown = { items: [row("a"), row("b")] }) {
  const posted: string[] = [];
  const bodies: any[] = [];
  const lines: string[] = [];
  const api = {
    get: async (p: string) => (p === "/repo-changes" ? list : { ...row(idOf(p)), phase: phases[idOf(p)] }),
    post: async (p: string, body?: unknown) => { bodies.push(body); posted.push(idOf(p)); if (moveTo !== null) phases[idOf(p)] = moveTo || undefined; },
  };
  return { api, posted, bodies, lines, log: (l: string) => lines.push(l), phases };
}

describe("repo-change:retry", () => {
  it("reads the stop tag and picks only failed repairs with the same tag", () => {
    expect(stopTag("NAMED STOP [WORKTREE_NOT_MADE] git")).toBe("WORKTREE_NOT_MADE");
    const items = [row("a"), row("b"), row("c", { phase: "done" }), row("d", { origin: "owner" }), row("e", { task_status: "done" }), row("f", { failure: "NAMED STOP [OTHER] y" })];
    expect(sameStopSiblings(items, "a", "WORKTREE_NOT_MADE")).toEqual(["b"]);
    expect(sameStopSiblings(items, "a", null)).toEqual([]);
  });

  it("asks git whether the runtime CONTAINS the fix, not whether the two commits are equal", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rc-retry-"));
    try {
      const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8" }).trim();
      git("init", "-q");
      git("commit", "-q", "--allow-empty", "-m", "fix");
      const fix = git("rev-parse", "HEAD");
      git("commit", "-q", "--allow-empty", "-m", "later");
      const later = git("rev-parse", "HEAD");
      expect(checkoutContains(dir, fix)).toBe(true); // the runtime moved past the fix
      git("checkout", "-q", fix);
      expect(checkoutContains(dir, later)).toBe(false); // behind
      expect(checkoutContains(dir, "0".repeat(40))).toBe(false); // a commit git cannot answer for
      expect(checkoutContains(path.join(dir, "gone"), fix)).toBe(false); // no checkout at all
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("waits for the runtime, then gives up at the deadline", async () => {
    let t = 0; let reads = 0;
    const sleep = async (ms: number) => { t += ms; };
    expect(await waitForRuntime({ carries: () => ++reads > 2, now: () => t, sleep, waitMs: 900, pollMs: 100 })).toBe(true);
    expect(await waitForRuntime({ carries: () => false, now: () => t, sleep, waitMs: 900, pollMs: 100 })).toBe(false);
  });

  it("retries only the change named, and lists the others the same stop failed", async () => {
    const s = stub({ a: "failed", b: "failed" });
    expect(await retryChange({ api: s.api, id: "a", log: s.log })).toBe(0);
    expect(s.posted).toEqual(["a"]);
    expect(s.bodies[0]).toMatchObject({ via: "command" });
    expect(s.lines.join("\n")).toContain("NOT retried: b");
    expect(s.phases.b).toBe("failed");
  });

  it("exits non-zero when the door takes the post and the change still reads failed, or cannot be read", async () => {
    for (const moveTo of [null, ""]) {
      const s = stub({ a: "failed" }, moveTo);
      expect(await retryChange({ api: s.api, id: "a", log: s.log })).toBe(1);
      expect(s.lines.join("\n")).toContain("RETRY_NOT_TAKEN");
    }
    const blank = stub({});
    expect(await retryChange({ api: blank.api, id: "a", log: blank.log })).toBe(1);
    expect(blank.posted).toEqual([]);
    expect(blank.lines.join("\n")).toContain("RETRY_UNREAD");
  });

  it("exits non-zero on a refusal, and leaves a change that is not failed alone", async () => {
    const s = stub({ a: "failed" });
    s.api.post = async () => { throw new Error("409 nope"); };
    expect(await retryChange({ api: s.api, id: "a", log: s.log })).toBe(1);
    expect(s.lines.join("\n")).toContain("RETRY_REFUSED");
    const done = stub({ a: "build" });
    expect(await retryChange({ api: done.api, id: "a", log: done.log })).toBe(0);
    expect(done.posted).toEqual([]);
  });

  it("says it could not check the others when the list does not come back", async () => {
    const s = stub({ a: "failed" }, "build", {});
    expect(await retryChange({ api: s.api, id: "a", log: s.log })).toBe(0);
    expect(s.lines.join("\n")).toContain("Could not check");
  });

  it("refuses the old --same-stop flag, and a checkout it cannot read, before touching anything", () => {
    const home = mkdtempSync(path.join(tmpdir(), "rc-home-")); // no checkout and no vault in it
    try {
      const cli = (...args: string[]) => spawnSync("node", ["scripts/ops/repo-change-retry.mjs", ...args], { encoding: "utf8", timeout: 20_000, env: { ...process.env, HOME: home } });
      const flagged = cli("rc_x", "--same-stop");
      expect(flagged.status).toBe(2);
      expect(flagged.stderr).toContain("usage:");
      const blind = cli("rc_x");
      expect(blind.status).toBe(1);
      expect(blind.stderr).toContain("HEAD_NOT_READ");
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});
