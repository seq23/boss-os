import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiJson } from "./helpers";
import { closeProvenLoops } from "../../src/worker/boss/routes/openLoops";
import { dayIdInZone } from "../../src/shared/boss/timezone";
import { GROUPS, CHECK_DAYS, groupOf, checkDay, isLaterWork, boardOf, boardCounts, boardWords, checksWords, checkWords, resultToStore } from "../../src/shared/boss/openLoops/openLoops.mjs";

/**
 * GROUPS: A CHECK IS NOT UNFINISHED WORK (owner, 25 Dec 2026, FEATURE_RULES Open Loops 7). Every row is in
 * exactly one group; a failed check is Not working; a row is a check by its fields, never by its words.
 */
const TODAY = "2026-12-25";
const PR = "seq23/boss-os#599";
const row = (over: Record<string, unknown> = {}): any => ({
  id: "r", title: "a row", finish_line: "Live", next_step: null, owner: "claude", next_date: "2026-12-26", business: "personal",
  section: "not_finished", status: "open", proof_pr: null, is_check: 0, check_result: null, blocked_by: null, created_at: 1, updated_at: 1, ...over,
});
const group = (over: Record<string, unknown> = {}, others: any[] = []) => {
  const l = row(over);
  return groupOf(l, new Map([l, ...others].map((x) => [x.id, x])));
};
const listed = (b: ReturnType<typeof boardOf>) =>
  [b.needs, b.waiting, b.broken, b.work, b.later, b.parked, b.closed, ...CHECK_DAYS.map((d) => b.checks[d])].flat().map((l: any) => l.id);

describe("Open Loops groups: the one function", () => {
  it("every combination of section, owner, date, proof, flag, result, block and status lands in exactly one group", () => {
    const axes: Record<string, unknown[]> = {
      section: ["not_finished", "parked", "proving", "growth", "decide"],
      owner: ["sequoia", "claude", "codex"],
      next_date: [null, "2026-12-20", "2026-12-25", "2026-12-26", "2026-12-29", "2027-01-04", "2027-02-01"],
      proof_pr: [null, PR], is_check: [0, 1], check_result: [null, "failed", "unknown"],
      blocked_by: [null, "open-step", "closed-step", "missing-step"], status: ["open", "closed"],
    };
    let combos: Record<string, unknown>[] = [{}];
    for (const [k, vs] of Object.entries(axes)) combos = combos.flatMap((c) => vs.map((v) => ({ ...c, [k]: v })));
    const rows = combos.map((c, i) => row({ ...c, id: `c${i}` }));
    const steps = [row({ id: "open-step" }), row({ id: "closed-step", status: "closed" })];
    const all = [...rows, ...steps];
    const byId = new Map(all.map((l) => [l.id, l]));
    const bad: string[] = [];
    for (const l of rows) {
      const g = groupOf(l, byId);
      const hers = l.owner === "sequoia" || l.section === "decide";
      const want = l.status === "closed" ? "closed"
        : l.section === "parked" || l.section === "growth" ? "parked"
        : l.section === "proving" ? (l.check_result === "failed" ? "broken" : "checks")
        : hers ? (l.owner === "sequoia" && l.blocked_by === "open-step" ? "waiting" : "needs")
        : l.check_result === "failed" ? "broken"
        : l.proof_pr || l.is_check ? "checks"
        : l.next_date ? "work" : "needs";
      if (g !== want || !GROUPS.includes(g)) bad.push(`${JSON.stringify(l)} -> ${g}, want ${want}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
    const board = boardOf(all, TODAY);
    const ids = listed(board);
    expect(ids.length).toBe(all.length);
    expect(new Set(ids).size).toBe(all.length);
  });

  it("only a dated stamp at the START of the next step is a result; a stored answer wins; a proving stamp is old", () => {
    const at = (next_step: string, over: Record<string, unknown> = {}) => group({ proof_pr: PR, next_step, ...over });
    expect(at("NOT WORKING (2026-12-20) — the page answers 500")).toBe("broken");
    expect(at("Waits for its first run; a fail brings it back marked NOT WORKING.")).toBe("checks");
    expect(at("Was NOT WORKING (2026-12-20), fixed since")).toBe("checks");
    expect(at("COULDN'T CHECK (2026-12-20) — no login")).toBe("checks");
    expect(at("NOT WORKING (2026-12-20) — old", { check_result: "unknown" })).toBe("checks");
    expect(at("NOT WORKING (2026-12-20) — old", { section: "proving" })).toBe("checks");
    expect(at("anything", { check_result: "failed" })).toBe("broken");
  });

  it("a row is a check by its fields, never by its title", () => {
    expect(group({ title: "Check: the page loads tomorrow" })).toBe("work");
    expect(group({ title: "Build the thing", is_check: 1 })).toBe("checks");
    expect(group({ title: "Build the thing", is_check: true })).toBe("checks");
  });

  it("checks are sub-headed by the Central day: late, today, tomorrow, this week, later, none", () => {
    const days: [string | null, string][] = [
      ["2026-12-01", "late"], ["2026-12-24", "late"], ["2026-12-25", "today"], ["2026-12-26", "tomorrow"],
      ["2026-12-27", "week"], ["2026-12-31", "week"], ["2027-01-01", "later"], [null, "none"],
    ];
    for (const [next_date, want] of days) expect([next_date, checkDay(row({ next_date }), TODAY)]).toEqual([next_date, want]);
    // 23:30 Central on the 25th is already the 26th in UTC: tomorrow is still the 26th.
    const lateEvening = dayIdInZone(Date.parse("2026-12-26T05:30:00Z"));
    expect(lateEvening).toBe(TODAY);
    expect(checkDay(row({ next_date: "2026-12-26" }), lateEvening)).toBe("tomorrow");
  });

  it("work more than 14 days out folds under later, and is still counted as work", () => {
    expect(isLaterWork(row({ next_date: "2027-01-08" }), TODAY)).toBe(false);
    expect(isLaterWork(row({ next_date: "2027-01-09" }), TODAY)).toBe(true);
    const b = boardOf([row({ id: "a", next_date: "2027-01-08" }), row({ id: "b", next_date: "2027-01-09" })], TODAY);
    expect(b.work.map((l: any) => l.id)).toEqual(["a"]);
    expect(b.later.map((l: any) => l.id)).toEqual(["b"]);
    expect(boardCounts(b).work).toBe(2);
  });

  it("counts work, checks and needs-you apart, late first; empty, one row, 200 rows and no title", () => {
    expect(boardWords(boardCounts(boardOf([], TODAY)))).toBe("0 to decide · 0 projects · checks: 0, 0 failed");
    expect(boardWords(boardCounts(boardOf([row({ owner: "sequoia", title: undefined })], TODAY)))).toBe("1 to decide · 0 projects · checks: 0, 0 failed");
    const many = Array.from({ length: 200 }, (_, i) => row({
      id: `m${i}`, title: i % 7 === 0 ? undefined : `row ${i}`, is_check: i % 2,
      next_date: i % 2 ? ["2026-12-24", "2026-12-25", "2026-12-26"][i % 3] : "2026-12-27",
    }));
    const b = boardOf(many, TODAY);
    expect(listed(b).length).toBe(200);
    const c = boardCounts(b);
    expect(c).toMatchObject({ work: 100, checks: 100, late: b.checks.late.length, today: b.checks.today.length, tomorrow: b.checks.tomorrow.length });
    expect(c.late).toBeGreaterThan(0);
    expect(checksWords(c)).toBe("Checks: 100, 0 failed");
    // All 100 unsorted rows are the agents', so her top line does not mention them.
    expect(boardWords(c)).toBe("0 to decide · 0 projects · checks: 100, 0 failed");
  });

  it("a check reads as what will be looked at and when, never as its command", () => {
    const l = row({ proof_pr: PR, next_date: "2026-12-26", finish_line: "Next-day live check passes: curl -fsS https://example.test/health" });
    expect(checkWords(l, TODAY)).toBe("Live check of boss-os #599 is tomorrow.");
    expect(checkWords(row({ is_check: 1, next_date: "2026-12-20" }), TODAY)).toBe("Check was due Sun Dec 20 and has not passed.");
    expect(checkWords(row({ is_check: 1, next_date: null }), TODAY)).toBe("Check has no day set.");
    expect(checkWords(row({ proof_pr: PR, next_date: "2026-12-25", check_result: "unknown" }), TODAY)).toBe("Live check of boss-os #599 is today. The last try could not check it.");
  });

  it("what a verdict stores: a fail marks, could-not-check never erases it, proving takes only a newer fail", () => {
    const fail = { verdict: "FAIL", at: 100 };
    const unsure = { verdict: "COULDNT-CHECK", at: 100 };
    expect(resultToStore(row(), fail)).toBe("failed");
    expect(resultToStore(row(), unsure)).toBe("unknown");
    expect(resultToStore(row({ check_result: "failed" }), unsure)).toBeNull();
    expect(resultToStore(row({ check_result: "failed" }), fail)).toBeNull();
    expect(resultToStore(row({ check_result: "unknown" }), fail)).toBe("failed");
    expect(resultToStore(row({ section: "proving", updated_at: 99 }), fail)).toBe("failed");
    expect(resultToStore(row({ section: "proving", updated_at: 101 }), fail)).toBeNull();
    expect(resultToStore(row({ section: "proving", updated_at: 99 }), unsure)).toBeNull();
  });
});

const create = async (b: Record<string, unknown>) =>
  (await apiJson("/api/open-loops", { method: "POST", body: { business: "personal", finish_line: "Live and working", owner: "claude", ...b } })).body.data.loop;
const get = async () => (await apiJson("/api/open-loops")).body.data.loops as any[];
const one = async (id: string) => (await get()).find((l) => l.id === id);
const put = async (id: string, body: Record<string, unknown>) => apiJson(`/api/open-loops/${id}`, { method: "PUT", body });
const day = (plus: number) => dayIdInZone(Date.now() + plus * 86_400_000);

describe("Open Loops groups: the route stores and sends them", () => {
  beforeEach(async () => { await env.DB.prepare(`DELETE FROM owner_open_loops`).run(); });
  afterEach(() => { vi.useRealTimers(); });

  it("Today counts no check as unfinished work, whether it is proving, names a PR or is marked a check", async () => {
    await create({ title: "one only the owner can do", owner: "sequoia" });
    await create({ title: "agent work", next_date: day(3) });
    await create({ title: "waiting on a PR", proof_pr: PR });
    await create({ title: "waiting on a first run", section: "proving", proof_pr: "seq23/boss-os#600" });
    await create({ title: "marked a check", is_check: true });
    const blocks = (await apiJson("/api/today?blocks=open_loops")).body.data.blocks as any[];
    expect(blocks.find((x) => x.key === "open_loops").content.page).toMatchObject({ open: 2, yours: 1 });
  });

  it("is_check is stored on create and edit, sent with group and bucket, and refused when not a flag", async () => {
    const a = await create({ title: "a check", next_date: day(1), is_check: true });
    const b = await create({ title: "plain work", next_date: day(1) });
    expect(await one(a.id)).toMatchObject({ is_check: 1, group: "checks", bucket: "tomorrow" });
    expect(await one(b.id)).toMatchObject({ is_check: 0, group: "work", bucket: null });
    await put(b.id, { is_check: true });
    expect(await one(b.id)).toMatchObject({ is_check: 1, group: "checks" });
    await put(b.id, { title: "plain work, reworded" });
    expect((await one(b.id)).is_check).toBe(1);
    await put(b.id, { is_check: false });
    expect((await one(b.id)).group).toBe("work");
    expect((await put(b.id, { is_check: "yes" })).status).toBe(400);
    expect((await put(b.id, { check_result: "broken" })).status).toBe(400);
  });

  it("an older writer that sends neither field still works, and a repeated title never unsets the flag", async () => {
    const a = await create({ title: "same title", next_date: day(1), is_check: true });
    await create({ title: "Same  title", next_date: day(1) });
    expect((await one(a.id)).is_check).toBe(1);
    const b = await create({ title: "becomes a check", next_date: day(1) });
    await create({ title: "becomes a check", next_date: day(1), is_check: true });
    expect((await one(b.id)).is_check).toBe(1);
    expect((await get()).length).toBe(2);
  });

  it("tomorrow is the Central day's tomorrow on the live route, late in the evening too", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T05:30:00Z"));
    const a = await create({ title: "evening check", next_date: "2026-12-26", is_check: true });
    expect(await one(a.id)).toMatchObject({ group: "checks", bucket: "tomorrow" });
  });

  it("a failed check is kept when the row is reworded, and cleared when it goes back to proving", async () => {
    const a = await create({ title: "deployed thing", next_date: day(1), proof_pr: PR });
    await put(a.id, { check_result: "failed" });
    expect((await one(a.id)).group).toBe("broken");
    await put(a.id, { next_step: "Fix the page" });
    expect((await one(a.id)).group).toBe("broken");
    await put(a.id, { section: "proving" });
    expect(await one(a.id)).toMatchObject({ check_result: null, group: "checks" });
    // An older writer only stamps the text: the answer is stored from it, so a later reword cannot lose it.
    await put(a.id, { section: "not_finished", next_step: "NOT WORKING (2026-12-20) — 500" });
    await put(a.id, { next_step: "Fix the page" });
    expect(await one(a.id)).toMatchObject({ check_result: "failed", group: "broken" });
  });

  it("a failed row already in proving stays Not working through an edit, and only an explicit clear frees it", async () => {
    const a = await create({ title: "waiting thing", section: "proving", next_date: day(1), proof_pr: PR });
    await put(a.id, { check_result: "failed" });
    for (const edit of [{ title: "waiting thing, reworded" }, { next_date: day(3) }, { next_step: "Fix landed" }, { section: "proving" }, { state: "unproven" }]) {
      expect((await put(a.id, edit)).status).toBe(200);
      expect(await one(a.id)).toMatchObject({ section: "proving", check_result: "failed", group: "broken" });
    }
    await put(a.id, { check_result: null });
    expect(await one(a.id)).toMatchObject({ check_result: null, group: "checks" });
  });

  it("a repo's stop posted again starts over: no old failure on it", async () => {
    const post = () => apiJson("/api/open-loops/intake", { method: "POST", body: { repo: "seq23/x", stop: "PAGE_DOWN", finish_line: "The page answers" } });
    await post();
    const id = (await get())[0].id;
    await put(id, { check_result: "failed" });
    await post();
    expect((await one(id)).check_result).toBeNull();
  });

  it("the daily proof read stores a FAIL and a could-not-check on the waiting rows, and leaves them open", async () => {
    const work = await create({ title: "moved back", next_date: day(1), proof_pr: PR });
    const proving = await create({ title: "still proving", section: "proving", next_date: day(1), proof_pr: PR });
    const unsure = await create({ title: "unsure one", next_date: day(1), proof_pr: "seq23/boss-os#600" });
    const comment = (verdict: string, n: number) => ({ user: { login: "seq23" }, body: `Outcome check (live): ${verdict} — seen`, created_at: "2999-01-01T00:00:00Z", html_url: `https://github.com/seq23/boss-os/pull/${n}#issuecomment-1` });
    const fetchImpl = async (url: string) => Response.json(url.includes("/issues/599/") ? [comment("FAIL", 599)] : url.includes("/issues/600/") ? [comment("COULDNT-CHECK", 600)] : {});
    const loops = (await env.DB.prepare(`SELECT * FROM owner_open_loops`).all<any>()).results;
    const out = await closeProvenLoops(env as any, loops, Date.now(), fetchImpl as any);
    expect(out.closed).toEqual([]);
    expect(await one(work.id)).toMatchObject({ status: "open", check_result: "failed", group: "broken" });
    expect(await one(proving.id)).toMatchObject({ status: "open", check_result: "failed", group: "broken" });
    expect(await one(unsure.id)).toMatchObject({ status: "open", check_result: "unknown", group: "checks" });
    expect(loops.find((l: any) => l.id === work.id).check_result).toBe("failed");
  });
});
