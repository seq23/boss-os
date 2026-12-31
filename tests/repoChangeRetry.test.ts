import { describe, it, expect } from "vitest";
// @ts-ignore
import { stopTag, sameStopSiblings, waitForRuntime, retryChanges } from "../scripts/ops/repo-change-retry.mjs";

const idOf = (p: string): string => p.split("/")[2] ?? "";
const row = (id: string, over: any = {}) => ({ id, phase: "failed", origin: "repair", task_status: "failed", failure: "NAMED STOP [WORKTREE_NOT_MADE] x", ...over });

describe("repo-change:retry", () => {
  it("reads the stop tag and picks only failed repairs with the same tag", () => {
    expect(stopTag("NAMED STOP [WORKTREE_NOT_MADE] git")).toBe("WORKTREE_NOT_MADE");
    const items = [row("a"), row("b"), row("c", { phase: "done" }), row("d", { origin: "owner" }), row("e", { task_status: "done" }), row("f", { failure: "NAMED STOP [OTHER] y" })];
    expect(sameStopSiblings(items, "a", "WORKTREE_NOT_MADE")).toEqual(["b"]);
    expect(sameStopSiblings(items, "a", null)).toEqual([]);
  });
  it("waits for the runtime, then gives up at the deadline", async () => {
    let t = 0; let reads = 0;
    const sleep = async (ms: number) => { t += ms; };
    expect(await waitForRuntime({ head: "h", readRuntime: () => (++reads > 2 ? "h" : "old"), now: () => t, sleep, waitMs: 900, pollMs: 100 })).toBe(true);
    expect(await waitForRuntime({ head: "h", readRuntime: () => "old", now: () => t, sleep, waitMs: 900, pollMs: 100 })).toBe(false);
  });
  it("retries, reads back, and exits non-zero on a refusal or a change still failed", async () => {
    const phases: Record<string, string> = { a: "failed", b: "failed" };
    const posted: string[] = [];
    const api = {
      get: async (p: string) => (p === "/repo-changes" ? { items: [row("a"), row("b")] } : { ...row(idOf(p)), phase: phases[idOf(p)] }),
      post: async (p: string) => { const id = idOf(p); posted.push(id); if (id === "b") throw new Error("409 nope"); phases.a = "build"; },
    };
    const lines: string[] = [];
    expect(await retryChanges({ api, id: "a", sameStop: true, log: (l: string) => lines.push(l) })).toBe(1);
    expect(posted).toEqual(["a", "b"]);
    expect(lines.join("\n")).toContain("RETRY_REFUSED");
    expect(await retryChanges({ api, id: "a", sameStop: false, log: () => {} })).toBe(0); // already past failed: reported, not retried
  });
});
