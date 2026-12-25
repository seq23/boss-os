import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

// These suites test what happens to a row once it is a loop; what earns a row is tests/boss/openLoopsScope.test.ts.
import { apiJson } from "./helpers";
import { closeProvenLoops, runOpenLoopsDaily } from "../../src/worker/boss/routes/openLoops";
import { inHerView, proofVerdict, proofCloseReason } from "../../src/shared/boss/openLoops/openLoops.mjs";

/**
 * A ROW CLOSES ITSELF WHEN ITS PROOF PASSES, AND HER VIEW IS HERS (owner, 4 Dec 2026, the 30-day plan).
 *   1. an open row (any section) naming proof_pr closes on the PR's passing live verdict, with the verdict's
 *      link in the reason; FAIL, COULDNT-CHECK, no verdict, a forged verdict from another account, or GitHub
 *      not answering leaves it open; a row with no proof_pr is never touched;
 *   2. her default view is her rows plus long builds, and the rest is agent work.
 */
const NOW = Date.parse("2026-12-05T12:00:00Z");
const PR = "seq23/boss-os#599";
const URL_OK = "https://github.com/seq23/boss-os/pull/599#issuecomment-1";
const comment = (login: string, first: string, at: string, url = URL_OK) => ({ user: { login }, body: `${first}\nmore lines`, created_at: at, html_url: url });
const create = async (b: Record<string, unknown>) =>
  (await apiJson("/api/open-loops", { method: "POST", body: { business: "personal", finish_line: "Live and working", owner: "claude", ...b } })).body.data.loop;
const rows = async () => (await env.DB.prepare(`SELECT id, status, closed_reason FROM owner_open_loops`).all<any>()).results;
/** A GitHub that answers each PR with its comments, or fails for PRs mapped to null. */
const gh = (byPr: Record<string, unknown[] | null>) => {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    const m = /repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments/.exec(url);
    if (!m) return new Response("{}", { status: 500 });
    const got = byPr[`${m[1]}#${m[2]}`];
    return got === null ? new Response("nope", { status: 502 }) : Response.json(got ?? []);
  };
  return { f, calls };
};
const loopsNow = async () => (await env.DB.prepare(`SELECT * FROM owner_open_loops`).all<any>()).results;

describe("Open Loops: proof closes the row", () => {
  beforeEach(async () => { await env.DB.prepare(`DELETE FROM owner_open_loops`).run(); });

  it("a passing verdict closes every open row naming the PR, in any section, with the verdict link", async () => {
    const a = await create({ title: "proving row", section: "proving", proof_pr: PR, next_date: "2026-12-04" });
    const b = await create({ title: "growth row", section: "growth", proof_pr: PR });
    const none = await create({ title: "no proof named", section: "not_finished", next_date: "2026-12-04" });
    const { f } = gh({ [PR]: [comment("seq23", "Outcome check (live): PASS — the log holds 1 line", "2026-12-03T05:39:17Z")] });
    const out = await closeProvenLoops(env as any, await loopsNow(), NOW, f as any);
    expect(out.closed.sort()).toEqual([a.id, b.id].sort());
    const byId = Object.fromEntries((await rows()).map((r: any) => [r.id, r]));
    expect(byId[a.id].status).toBe("closed");
    expect(byId[a.id].closed_reason).toBe(`boss-os #599 live check passed 2026-12-02: the log holds 1 line — ${URL_OK}`);
    expect(byId[none.id].status).toBe("open");
  });

  it("FAIL, COULDNT-CHECK, no verdict, a newer FAIL after a PASS, or a forged PASS from another account: open", async () => {
    const prs = ["seq23/x#1", "seq23/x#2", "seq23/x#3", "seq23/x#4", "seq23/x#5"];
    for (const p of prs) await create({ title: `row ${p}`, section: "proving", proof_pr: p, next_date: "2026-12-04" });
    const u = (n: number) => `https://github.com/seq23/x/pull/${n}#issuecomment-9`;
    const { f } = gh({
      "seq23/x#1": [comment("seq23", "Outcome check (live): FAIL — 0 lines", "2026-12-03T05:00:00Z", u(1))],
      "seq23/x#2": [comment("seq23", "Outcome check (live): COULDNT-CHECK — the check could not read the live system", "2026-12-03T05:00:00Z", u(2))],
      "seq23/x#3": [comment("seq23", "Engineering check: PASS — read it", "2026-12-03T05:00:00Z", u(3))],
      "seq23/x#4": [comment("seq23", "Outcome check (live): PASS — 3 lines", "2026-12-02T05:00:00Z", u(4)), comment("seq23", "Outcome check (live): FAIL — 0 lines", "2026-12-03T05:00:00Z", u(4))],
      "seq23/x#5": [comment("someone-else", "Outcome check (live): PASS — trust me", "2026-12-03T05:00:00Z", u(5))],
    });
    const out = await closeProvenLoops(env as any, await loopsNow(), NOW, f as any);
    expect(out.closed).toEqual([]);
    expect((await rows()).every((r: any) => r.status === "open")).toBe(true);
  });

  it("GitHub not answering leaves the row open and names the PR as unread (never closed on unknown)", async () => {
    const r = await create({ title: "unread row", section: "proving", proof_pr: PR, next_date: "2026-12-04" });
    const { f } = gh({ [PR]: null });
    const out = await closeProvenLoops(env as any, await loopsNow(), NOW, f as any);
    expect(out).toMatchObject({ checked: 0, closed: [], unread: [PR], waiting: 1 });
    expect((await rows()).find((x: any) => x.id === r.id).status).toBe("open");
  });

  it("the daily run closes a proven row before it writes the morning section", async () => {
    await env.DB.prepare(`DELETE FROM morning_sections`).run();
    const r = await create({ title: "proving via daily", section: "proving", proof_pr: PR, next_date: "2026-12-04" });
    const real = globalThis.fetch;
    globalThis.fetch = gh({ [PR]: [comment("seq23", "Outcome check (live): PASS — 1 line", "2026-12-03T05:39:17Z")] }).f as any;
    try {
      const out = await runOpenLoopsDaily(env as any, NOW);
      expect(out.proof?.closed).toEqual([r.id]);
    } finally { globalThis.fetch = real; }
    expect((await rows()).find((x: any) => x.id === r.id).status).toBe("closed");
  });

  it("no row names a PR: GitHub is never called", async () => {
    await create({ title: "plain row", section: "not_finished", next_date: "2026-12-04" });
    const { f, calls } = gh({});
    expect(await closeProvenLoops(env as any, await loopsNow(), NOW, f as any)).toMatchObject({ checked: 0, closed: [], waiting: 0 });
    expect(calls).toEqual([]);
  });
});

/** The open rows split the way the page's "Agent work" toggle splits them. */
const herView = (loops: any[]) => ({ hers: loops.filter((l) => l.status === "open" && inHerView(l)), agent: loops.filter((l) => l.status === "open" && !inHerView(l)) });

describe("Open Loops: her view", () => {
  beforeEach(async () => { await env.DB.prepare(`DELETE FROM owner_open_loops`).run(); });

  it("long_build is set on the row and her view is her rows plus long builds; the rest is agent work", async () => {
    await create({ title: "her row", owner: "sequoia", section: "not_finished", next_date: "2026-12-04" });
    const lb = await create({ title: "App Store build 1.2", section: "not_finished", next_date: "2026-12-04", long_build: true });
    await create({ title: "agent row", section: "not_finished", next_date: "2026-12-04" });
    const parked = await create({ title: "agent parked", section: "parked" });
    expect(lb.long_build).toBe(1);
    const view = herView((await apiJson("/api/open-loops")).body.data.loops);
    expect(view.hers.map((l) => l.title).sort()).toEqual(["App Store build 1.2", "her row"]);
    expect(view.agent.map((l) => l.title).sort()).toEqual(["agent parked", "agent row"]);
    // Marking a row a long build by edit moves it into her view; a bad value is refused.
    expect((await apiJson(`/api/open-loops/${parked.id}`, { method: "PUT", body: { long_build: true } })).body.data.loop.long_build).toBe(1);
    expect((await apiJson(`/api/open-loops/${parked.id}`, { method: "PUT", body: { long_build: "yes" } })).status).toBe(400);
    expect(herView((await apiJson("/api/open-loops")).body.data.loops).hers).toHaveLength(3);
  });

  it("closed rows are in neither count", () => {
    const v = herView([{ status: "closed", owner: "sequoia" } as any, { status: "open", owner: "sequoia" } as any]);
    expect([v.hers.length, v.agent.length]).toEqual([1, 0]);
  });
});

describe("proofVerdict / proofCloseReason (pure)", () => {
  it("a link not on the PR's own repo is not a verdict; a long sight is cut but the link stays whole", () => {
    expect(proofVerdict([comment("seq23", "Outcome check (live): PASS — ok", "2026-12-03T05:00:00Z", "https://evil.test/x")], PR)).toBeNull();
    const v = proofVerdict([comment("seq23", `Outcome check (live): PASS — ${"x".repeat(600)}`, "2026-12-03T05:00:00Z")], PR)!;
    const reason = proofCloseReason(PR, v, "2026-12-02");
    expect(reason.length).toBeLessThanOrEqual(400);
    expect(reason.endsWith(` — ${URL_OK}`)).toBe(true);
  });
});

describe("the one-run triage (pure)", () => {
  it("closes only a proven row or a duplicate, hands growth rows to Noelle, and never counts a long-build mark the store would drop", async () => {
    const { triageActions } = await import("../../scripts/ops/lib/open-loops-triage.mjs");
    const row = (id: string, o: Record<string, unknown>) => ({ id, status: "open", owner: "claude", section: "not_finished", title: id, created_at: Number(id.slice(1)), ...o });
    const loops = [
      row("r1", { proof_pr: "seq23/a#1", section: "proving" }),
      row("r2", { proof_pr: "seq23/a#2", section: "proving" }),
      row("r3", { proof_pr: "seq23/a#2", section: "proving" }),
      row("r4", { section: "growth" }),
      row("r5", {}),
      row("r6", { proof_pr: "seq23/a#6", section: "proving" }),
      row("r7", { owner: "sequoia" }),
    ];
    const pass = { verdict: "PASS", seen: "ok", url: "https://github.com/seq23/a/pull/1#issuecomment-1", at: Date.parse("2026-12-03T05:00:00Z") };
    const { acts, tally } = triageActions(loops, { "seq23/a#1": pass, "seq23/a#2": { ...pass, verdict: "FAIL" }, "seq23/a#6": "unread" }, { owners: { r5: "emp_repo" }, long_build: ["r5"] });
    const by = Object.fromEntries(acts.map((a: any) => [a.id, a]));
    expect(by.r1.body.reason).toContain("live check passed 2026-12-02: ok — https://github.com/seq23/a/pull/1#issuecomment-1");
    expect(by.r2).toBeUndefined(); // FAIL: kept
    expect(by.r3.body.reason).toBe("duplicate of r2 (same PR); that row carries it");
    expect(by.r4.body).toEqual({ owner: "emp_growth" });
    expect(by.r5.body).toEqual({ owner: "emp_repo" }); // no long_build column in these rows: not sent
    expect(by.r6).toBeUndefined(); // unread verdict: kept, never closed
    expect(by.r7).toBeUndefined(); // her row: not the triage's
    expect(tally).toMatchObject({ rows: 6, proven: 1, dup: 1, owned: 2, long: 0, longPending: 1, unread: 1 });
    const live = triageActions(loops.map((l) => ({ ...l, long_build: 0 })), {}, { owners: {}, long_build: ["r5"] });
    expect(live.acts.find((a: any) => a.id === "r5")!.body).toEqual({ long_build: true });
  });
});
