import { describe, expect, it } from "vitest";
import { GROUPS, viewFor } from "../src/shared/boss/switches/model.mjs";
import { POSTER_CHECKS } from "../src/shared/boss/switches/posting.mjs";
import { buildReport, workerNames } from "../scripts/ops/switch-report.mjs";
import schedule from "../src/shared/boss/schedule/manifest.json";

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
    // Her own senders that never answered are listed beside her job, as not checked, never as off.
    expect(page.totals).toMatchObject({ on: 1, off: 0, unknown: POSTER_CHECKS.length, total: 1 + POSTER_CHECKS.length });
    expect(page.items.filter((i: any) => !i.id.startsWith("poster:")).map((i: any) => i.owner)).toEqual(["yours", "friends", "west-peek"]);
  });

  it("a queue with posts waiting counts as on even when every job is off", () => {
    const page = view([], { "buffer:c": fresh({ service: "instagram", name: "shop", scheduled: 3, drafts: 0, owner: "yours", business: "spry" }) });
    expect(page.totals).toMatchObject({ on: 1, off: 0, total: 1 + POSTER_CHECKS.length });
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
    readWrangler: () => ({ name: "site" }),
    workers: async () => ["site"],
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
    expect(out.cloudflare_error).toContain("403");
    // Her Mac was read: the Cloudflare failure is not put on it.
    expect(out.error).toBeNull();
  });

  it("asks for every environment's Worker, not only the file's own name", async () => {
    expect(workerNames({ name: "app", env: { production: {}, studios: { name: "studio1" } } })).toEqual(["app", "app-production", "studio1"]);
    const asked: string[] = [];
    const out = await buildReport({ ...reads, readWrangler: () => ({ name: "site", env: { staging: {} } }), workers: async () => ["site-staging"], cloudflare: async (name: string) => { asked.push(name); return ["5 * * * *"]; } });
    expect(asked).toEqual(["site-staging"]);
    expect(out.cloudflare).toEqual([{ repo: "site", file: "wrangler.toml", crons: ["5 * * * *"] }]);
    expect(out.cloudflare_error).toBeNull();
  });

  it("a Worker the account does not list is not deployed, not a failed read", async () => {
    const two = { rows: [...manifest.rows, { id: "d", system: "cloudflare", trigger: { repo: "gone", file: "wrangler.toml" } }] };
    const out = await buildReport({ ...reads, manifest: two, readWrangler: (repo: string) => ({ name: repo }) });
    expect(out.cloudflare).toContainEqual({ repo: "gone", file: "wrangler.toml", crons: [], missing: true });
    expect(out.cloudflare_error).toBeNull();
  });

  it("an account with none of the Schedule's Workers is a failed read, never everything taken down", async () => {
    for (const workers of [async () => ["somebody-else"], async () => [] as string[]]) {
      const out = await buildReport({ ...reads, workers });
      expect(out.cloudflare).toEqual([]);
      expect(out.cloudflare_error).toContain("Cloudflare not read");
    }
  });
});

describe("review 1088: what a job's own file and name say", () => {
  const job = (trigger: any) => ({ id: "k", name: "K", kind: "social", business: "keepmyproof", system: "github", slots: [], trigger, note: "" });
  const fresh = (v: any) => ({ v, at: NOW });
  const reads = (extra: Record<string, any>) => new Map(Object.entries({ "reader:github": fresh({ ok: true }), "gh:app/.github/workflows/post.yml": fresh({ state: "active" }), ...extra }));
  const one = (row: any, extra: Record<string, any>) =>
    viewFor({ manifest: { rows: [row] }, reads: reads(extra), duties: new Map(), friends: new Set(), map: { entries: [] } as any, held: () => false, now: NOW }).items[0] as any;
  const timed = job({ repo: "app", file: ".github/workflows/post.yml", crons: ["0 5 * * *"] });

  it("a job whose timer was taken out of its file is off, with no next run", () => {
    const slotted = { ...timed, slots: ["daily 05:00"] };
    const item = one(slotted, { "timed:app/.github/workflows/post.yml": fresh({ timed: false }) });
    expect(item.state).toBe("off");
    expect(item.when).toBe("");
    expect(item.reasons.map((r: any) => r.why)).toContain("Its timer was taken out of its file.");
    const running = one(slotted, { "timed:app/.github/workflows/post.yml": fresh({ timed: true }) });
    expect(running.state).toBe("on");
    expect(running.when).toMatch(/^Next: /);
    // A file not opened yet is not a timer seen.
    expect(one(timed, {}).state).toBe("unknown");
  });

  it("every Schedule row is in one of the six groups", () => {
    const keys = GROUPS.map((g) => g.key);
    expect(keys).toHaveLength(6);
    expect((schedule as any).rows.filter((r: any) => !keys.includes(r.kind)).map((r: any) => r.id)).toEqual([]);
  });

  it("jobs that share a workflow file name share a group", () => {
    // These three names are what every repo calls its own entry file, so they say nothing about the job.
    const anyRepo = new Set(["index.ts", "wrangler.jsonc", "wrangler.toml"]);
    const kinds = new Map<string, Set<string>>();
    for (const r of (schedule as any).rows) {
      const name = r.trigger?.file?.split("/").pop();
      if (!name || anyRepo.has(name)) continue;
      kinds.set(name, (kinds.get(name) ?? new Set()).add(r.kind));
    }
    expect(kinds.size).toBeGreaterThan(20);
    expect([...kinds].filter(([, k]) => k.size > 1).map(([name, k]) => `${name}: ${[...k].join(", ")}`)).toEqual([]);
  });

  it("the posting jobs are counted under Social posts", () => {
    const rows = (schedule as any).rows as any[];
    const posting = rows.filter((r) => /(-posts|-autopost|pin-drip|pinterest-drip)\.yml$/.test(r.trigger?.file ?? "") || /auto-post/i.test(r.name));
    expect(posting.map((r) => r.id)).toContain("authority-backlink-network-authority-v4-autopilot");
    expect(posting.filter((r) => r.kind !== "social" || r.posts === false).map((r) => r.id)).toEqual([]);
  });
});
