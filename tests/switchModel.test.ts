import { describe, expect, it } from "vitest";
import { viewFor } from "../src/shared/boss/switches/model.mjs";
import { buildReport } from "../scripts/ops/switch-report.mjs";

/**
 * "On and off" says off only when every way of starting a job was seen closed (her words, 23 Dec 2026:
 * "this should not be hard"). Each case is a way the page could lie to her.
 */
const NOW = Date.UTC(2026, 11, 23, 13, 0);
const fresh = (v: unknown) => ({ v, at: NOW - 60_000 });

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id, what: "test", kind: "search", business: "spry", slots: [], trigger: { repo: "repo", file: ".github/workflows/a.yml" }, ...over,
});

function view(rows: unknown[], reads: Record<string, { v: unknown; at: number }>, over: Record<string, unknown> = {}) {
  return viewFor({
    manifest: { rows } as any,
    reads: new Map(Object.entries(reads)) as any,
    duties: new Map(),
    friends: new Set(["friend-site"]),
    map: { entries: [] } as any,
    held: () => false,
    now: NOW,
    ...over,
  }) as any;
}

describe("what the page claims", () => {
  const two = row("two", { trigger: { repo: "repo", file: ".github/workflows/a.yml", launchd: ["com.seq.two"] } });

  const shop = [{ env: "A", label: "Shop", business: "spry", owner: "yours" }];
  const queue = { from: "A", service: "instagram", name: "shop", scheduled: 3, drafts: 0, owner: "yours", business: "spry" };

  it("a Buffer account never read, or not read lately, is not checked, and neither are its queues", () => {
    const never = view([], {}, { accounts: shop });
    expect(never.items[0]).toMatchObject({ id: "bufacct:A", state: "unknown", what: "Could not check: this account has not been read yet." });
    expect(never.buffer).toEqual({ listed: 1, checked: 0 });
    const old = view([], { "bufacct:A": { v: { why: "ok" }, at: NOW - 5 * 3600_000 }, "buffer:c": fresh(queue) }, { accounts: shop });
    expect(old.items.find((i: any) => i.id === "buffer:c")).toMatchObject({ state: "unknown", was: "on" });
    expect(old.items.find((i: any) => i.id === "bufacct:A").what).toBe("Could not check: this account has not been read lately.");
  });

  it("is off only when every way of starting it was seen closed", () => {
    const off = { "gh:repo/.github/workflows/a.yml": fresh({ state: "disabled_manually" }) };
    expect(view([two], off).items[0].state).toBe("unknown");
    expect(view([two], { ...off, "launchd:com.seq.two": fresh({ loaded: true }) }).items[0].state).toBe("on");
    expect(view([two], { ...off, "launchd:com.seq.two": fresh({ loaded: false }) }).items[0].state).toBe("off");
  });

  it("a note saying paused does not turn a running job off: it reads on, but you said off, and is listed first", () => {
    const page = view([row("noted", { paused: "Paused while Noelle is off." })], { "gh:repo/.github/workflows/a.yml": fresh({ state: "active" }) });
    expect(page.items[0]).toMatchObject({ state: "on", said_off: true });
    expect(page.said_off).toEqual(["noted"]);
  });

  it("the Mac's paused list is a reason, not the state", () => {
    const page = view([row("mac", { trigger: { launchd: ["com.seq.mac"] } })], { "launchd:com.seq.mac": fresh({ loaded: true, paused: { why: "resting" } }) });
    expect(page.items[0]).toMatchObject({ state: "on", said_off: true });
  });

  it("friends' and West Peek jobs are never in her counts", () => {
    const reads = { "gh:repo/.github/workflows/a.yml": fresh({ state: "active" }), "gh:friend-site/.github/workflows/a.yml": fresh({ state: "active" }) };
    const page = view([
      row("mine"),
      row("friend", { trigger: { repo: "friend-site", file: ".github/workflows/a.yml" } }),
      row("wp", { business: "west-peek" }),
    ], reads);
    expect(page.totals).toMatchObject({ on: 1, total: 1 });
    expect(page.items.map((i: any) => i.owner)).toEqual(["yours", "friends", "west-peek"]);
  });

  it("a queue with posts waiting counts as on even when every job is off", () => {
    const page = view([], { "buffer:c": fresh({ service: "instagram", name: "shop", scheduled: 3, drafts: 0, owner: "yours", business: "spry" }) });
    expect(page.totals).toMatchObject({ on: 1, total: 1 });
    expect(page.items[0].what).toBe("3 posts waiting to go out");
  });
});

describe("what her Mac reports", () => {
  const manifest = { rows: [
    { id: "a", trigger: { launchd: ["com.seq.a"] } },
    { id: "b", trigger: { launchd: ["com.seq.b"] } },
    { id: "c", system: "cloudflare", trigger: { repo: "site", file: "wrangler.toml" } },
  ] };
  const reads = {
    manifest,
    launchctlList: () => "PID\tStatus\tLabel\n1\t0\tcom.seq.a\n",
    launchctlDisabled: () => "",
    readPaused: () => "",
    plistExists: () => true,
    readWrangler: () => 'name = "site"\n',
    cloudflare: async () => ["0 * * * *"],
  };

  it("says which jobs are loaded and which would come back after a restart", async () => {
    const out = await buildReport(reads);
    expect(out.error).toBeNull();
    expect(out.launchd).toEqual([{ label: "com.seq.a", loaded: true }, { label: "com.seq.b", loaded: false, returns: true }]);
    expect(out.cloudflare).toEqual([{ repo: "site", file: "wrangler.toml", crons: ["0 * * * *"] }]);
  });

  it("an empty launchctl answer reports no job at all, not every job off", async () => {
    const out = await buildReport({ ...reads, launchctlList: () => "PID\tStatus\tLabel\n" });
    expect(out.launchd).toEqual([]);
    expect(out.error).toContain("Mac jobs not read");
  });

  it("a refused Cloudflare key reports no timers for that Worker, and says so", async () => {
    const out = await buildReport({ ...reads, cloudflare: async () => { throw new Error("Cloudflare answered 403"); } });
    expect(out.cloudflare).toEqual([]);
    expect(out.error).toContain("403");
  });
});
