/**
 * NOTHING IS SWITCHED OFF WITHOUT HER TAP (owner, 16 Dec 2026: "we def need some intelligence and POVs by
 * experts behind any changes that could turn something off"). The four fixes from the independent review:
 *   1. a second miss is "Pause proposed"; her link shows "Pause it" and "Keep running", and opening it acts on nothing;
 *   2. the Scorecard's outreach pause is its own hold, so its restart never lifts a complaint pause;
 *   3. (money floors: tests/moneyNotJudged.test.ts);
 *   4. links have no script, work once, expire after 14 days, and Paused is recorded only after every switch held.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../../src/worker/boss/index";
import { apiJson } from "./helpers";
import { setSetting, getSetting } from "../../src/worker/boss/lib/settings";
import { centralDay, addDays } from "../../src/shared/boss/scorecard/scorecard.mjs";

const ID = "t2r-institutional";
const DECIDE = `sc${"a".repeat(36)}`;
const RESTART = `sc${"b".repeat(36)}`;
const today = centralDay();

async function tap(path: string, method = "GET") {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test/api/auth/tap/${path}`, { method, redirect: "manual" }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, text: await res.text() };
}
const state = async () => JSON.parse((await getSetting(env.DB as any, "scorecard_state"))!);
const put = (rec: Record<string, unknown>, st = "Pause proposed") =>
  setSetting(env.DB as any, "scorecard_state", JSON.stringify({ at: 1, week: today, rows: { [ID]: { state: st, note: "4 groups a month (floor 10), after version B.", next: null, record: { start: "2026-10-01", bOn: "2026-11-01", missed: "first", history: [], ...rec } } } }));
const outreach = (key: string) => env.DB.prepare(`SELECT paused_at, pause_reason, scorecard_paused_at, scorecard_pause_reason FROM outreach_domain_state WHERE business_key = ?`).bind(key).first<any>();

beforeEach(async () => {
  await env.DB.exec("DELETE FROM settings WHERE key = 'scorecard_state'; DELETE FROM outreach_domain_state;");
});

describe("her decision link", () => {
  it("opening it shows two buttons, runs no script and changes nothing", async () => {
    await put({ pauseProposedOn: today, decisionToken: DECIDE, decisionTokenOn: today });
    const g = await tap(DECIDE);
    expect(g.text).toContain("Pause it");
    expect(g.text).toContain("Keep running");
    expect(g.text).not.toMatch(/<script/i);
    const s = await state();
    expect(s.rows[ID].record.pauseApprovedOn).toBeUndefined();
    expect(s.rows[ID].record.decisionToken).toBe(DECIDE);
  });

  it("Pause it records her approval and switches nothing off itself; the link then has done its job", async () => {
    await put({ pauseProposedOn: today, decisionToken: DECIDE, decisionTokenOn: today });
    const p = await tap(`${DECIDE}?do=pause`, "POST");
    expect(p.text).toContain("Pause approved");
    const s = await state();
    expect(s.rows[ID].state).toBe("Pause proposed");
    expect(s.rows[ID].record.pauseApprovedOn).toBe(today);
    expect(s.rows[ID].record.pausedOn ?? null).toBeNull();
    expect(s.rows[ID].record.decisionToken).toBeNull();
    expect(await outreach("time2read")).toBeNull(); // the Mac does the switching, after read-back
    expect((await tap(`${DECIDE}?do=pause`, "POST")).text).toContain("done its job");
  });

  it("Keep running withdraws the proposal and gives version B a fresh window", async () => {
    await put({ pauseProposedOn: today, decisionToken: DECIDE, decisionTokenOn: today });
    expect((await tap(`${DECIDE}?do=keep`, "POST")).text).toContain("Kept running");
    const s = await state();
    expect(s.rows[ID].state).toBe("Trying version B");
    expect(s.rows[ID].record.pauseProposedOn).toBeNull();
    expect(s.rows[ID].record.bOn).toBe(today);
    expect(s.rows[ID].next).toBe(addDays(today, 30));
  });

  it("a link over 14 days old, or with a button that is not its own, changes nothing", async () => {
    await put({ pauseProposedOn: today, decisionToken: DECIDE, decisionTokenOn: addDays(today, -15) });
    expect((await tap(`${DECIDE}?do=pause`, "POST")).text).toContain("expired");
    await put({ pauseProposedOn: today, decisionToken: DECIDE, decisionTokenOn: today });
    expect((await tap(`${DECIDE}?do=restart`, "POST")).text).toContain("Nothing was changed");
    expect((await state()).rows[ID].record.pauseApprovedOn).toBeUndefined();
  });
});

describe("the pause is recorded only once every switch held", () => {
  it("a failed switch leaves the row proposed, with the reason, and no restart link", async () => {
    await put({ pauseProposedOn: today, pauseApprovedOn: today });
    // Nothing turned off, so there is nothing to restart.
    const r = await apiJson<any>("/api/scorecard/paused", { method: "POST", body: { id: ID, done: [], failed: ["Time-2-Read groups: duty refused"] } });
    expect(r.status).toBe(200);
    const s = await state();
    expect(s.rows[ID].state).toBe("Pause proposed");
    expect(s.rows[ID].record.pausedOn ?? null).toBeNull();
    expect(s.rows[ID].record.pauseError).toMatch(/duty refused/);
    expect(s.rows[ID].record.restartToken ?? null).toBeNull();
  });

  it("a part-done pause can be undone: the switches that did turn off get a restart link", async () => {
    await put({ pauseProposedOn: today, pauseApprovedOn: today });
    await apiJson("/api/outreach/business/time2read", { method: "PUT", body: { pause: true, pause_reason: "Scorecard: missed after version B; paused at the owner's word.", hold: "scorecard" } });
    await apiJson<any>("/api/scorecard/paused", { method: "POST", body: { id: ID, done: [{ kind: "outreach", key: "time2read", ours: true }], failed: ["Time-2-Read groups: duty refused"] } });
    const token = (await state()).rows[ID].record.restartToken;
    expect(token).toMatch(/^sc[a-f0-9]{36}$/);
    expect((await tap(`${token}?do=restart`, "POST")).text).toContain("Restarted");
    expect((await outreach("time2read")).scorecard_paused_at).toBeNull();
    expect((await state()).rows[ID].record.pauseApprovedOn).toBeNull(); // the daily run stops retrying
  });

  it("a retry keeps the same workflow file in another repo as its own switch", async () => {
    await put({ pauseProposedOn: today, pauseApprovedOn: today });
    const wf = (repo: string, ours = true) => ({ kind: "workflow", repo, file: "search-loop.yml", ours });
    await apiJson<any>("/api/scorecard/paused", { method: "POST", body: { id: ID, done: [wf("site-a")], failed: ["site-b search-loop.yml: refused"] } });
    await apiJson<any>("/api/scorecard/paused", { method: "POST", body: { id: ID, done: [wf("site-a", false), wf("site-b")], failed: [] } });
    const targets = (await state()).rows[ID].record.pausedTargets;
    expect(targets.map((t: any) => t.repo)).toEqual(["site-a", "site-b"]);
    expect(targets[0].ours).toBe(true); // the first record of a switch stands
  });

  it("every switch held: Paused, with a restart link", async () => {
    await put({ pauseProposedOn: today, pauseApprovedOn: today });
    await apiJson<any>("/api/scorecard/paused", { method: "POST", body: { id: ID, done: [{ kind: "outreach", key: "time2read", ours: true }], failed: [] } });
    const s = await state();
    expect(s.rows[ID].state).toBe("Paused");
    expect(s.rows[ID].record.pausedOn).toBe(today);
    expect(s.rows[ID].record.restartToken).toMatch(/^sc[a-f0-9]{36}$/);
  });

  it("a pause she never approved is refused", async () => {
    await put({ pauseProposedOn: today });
    expect((await apiJson<any>("/api/scorecard/paused", { method: "POST", body: { id: ID, done: [], failed: [] } })).status).toBe(400);
  });
});

describe("the Scorecard's outreach pause is its own hold", () => {
  it("writes only its own columns, and still holds sending", async () => {
    const r = await apiJson<any>("/api/outreach/business/time2read", { method: "PUT", body: { pause: true, pause_reason: "Scorecard: missed after version B; paused at the owner's word.", hold: "scorecard" } });
    expect(r.status).toBe(200);
    const o = await outreach("time2read");
    expect(o.scorecard_paused_at).toBeTruthy();
    expect(o.paused_at).toBeNull();
    const list = await apiJson<any>("/api/outreach");
    const t2r = (list.body.data?.businesses ?? list.body.data ?? []).find?.((b: any) => b.key === "time2read");
    if (t2r) expect(t2r.paused).toBe(true);
  });

  it("restart lifts only the Scorecard's hold, never a complaint pause", async () => {
    await apiJson("/api/outreach/business/time2read", { method: "PUT", body: { pause: true, pause_reason: "Paused automatically: 2 complaints in 14 days." } });
    await apiJson("/api/outreach/business/time2read", { method: "PUT", body: { pause: true, pause_reason: "Scorecard: missed after version B; paused at the owner's word.", hold: "scorecard" } });
    await put({ pauseProposedOn: today, pauseApprovedOn: today, pausedOn: today, restartToken: RESTART, restartTokenOn: today, pausedTargets: [{ kind: "outreach", key: "time2read", ours: true }] }, "Paused");
    const g = await tap(RESTART);
    expect(g.text).toContain("Restart it");
    expect(g.text).not.toMatch(/<script/i);
    expect((await tap(`${RESTART}?do=restart`, "POST")).text).toContain("Restarted");
    const o = await outreach("time2read");
    expect(o.scorecard_paused_at).toBeNull();
    expect(o.paused_at).toBeTruthy(); // the complaint pause stands
    expect(o.pause_reason).toMatch(/complaints/);
    const s = await state();
    expect(s.rows[ID].state).toBe("Too early");
    expect(s.rows[ID].record.restartToken).toBeNull();
  });

  it("Lift the pause on a business only the Scorecard holds is refused with where to restart it", async () => {
    await apiJson("/api/outreach/business/time2read", { method: "PUT", body: { pause: true, pause_reason: "Scorecard: missed after version B; paused at the owner's word.", hold: "scorecard" } });
    const r = await apiJson<any>("/api/outreach/business/time2read", { method: "PUT", body: { resume: true } });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/Scorecard page/);
    expect((await outreach("time2read")).scorecard_paused_at).toBeTruthy();
  });

  it("a hold that is not the Scorecard's is refused by name", async () => {
    expect((await apiJson<any>("/api/outreach/business/time2read", { method: "PUT", body: { pause: true, pause_reason: "Some reason that is long", hold: "other" } })).status).toBe(400);
  });
});

describe("her tap wins over the Mac's run", () => {
  it("a run carrying the record from before her tap keeps her decision", async () => {
    await put({ pauseProposedOn: null, keptOn: today, bOn: today, tapAt: Date.now() }, "Trying version B");
    const before = (await state()).rows[ID];
    const r = await apiJson<any>("/api/scorecard/run", { method: "POST", body: { week: today, results: [{ id: ID, state: "Pause proposed", note: "proposed", next: null, actions: [{ kind: "proposePause" }], record: { start: "2026-10-01", bOn: "2026-11-01", pauseProposedOn: today, history: [{ week: today, state: "Pause proposed", first: 4, real: 0, firstRaw: 4, realRaw: 0, note: "" }] } }] } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.kept).toEqual([ID]);
    const s = await state();
    expect(s.rows[ID].state).toBe("Trying version B");
    expect(s.rows[ID].record.keptOn).toBe(before.record.keptOn);
    expect(s.rows[ID].record.history).toHaveLength(1);
  });

  it("a run that says Paused without a recorded pause is refused", async () => {
    const r = await apiJson<any>("/api/scorecard/run", { method: "POST", body: { week: today, results: [{ id: ID, state: "Paused", note: "x", next: null, actions: [], record: { history: [] } }] } });
    expect(r.status).toBe(400);
  });
});

// The learning part (16 Dec 2026 expert panel): version B's clock starts only when B is confirmed live, and each
// proposed pause carries one checked review, which her tap page shows and her choice is logged against.
const setRows = (rows: Record<string, { state: string; record: Record<string, unknown> }>) =>
  setSetting(env.DB as any, "scorecard_state", JSON.stringify({ at: 1, week: today, rows: Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, { note: "", next: null, ...r, record: { start: "2026-10-01", v: 2, history: [], ...r.record } }])) }));
const REVIEW = { recommendation: "keep", skeptic: "Four groups is too few to call.", cause: "The new letter went out in December.", keepCost: "Keeping it costs one send a week.", pauseLoss: "Pausing loses 4 groups a month." };

describe("version B is live only when confirmed", () => {
  it("a version B that is not hers starts its clock the day it is confirmed", async () => {
    await setRows({ "spry-pinterest": { state: "Making version B", record: { bAskedOn: addDays(today, -3), missed: "first" } } });
    const r = await apiJson("/api/scorecard/b-live", { method: "POST", body: { id: "spry-pinterest", how: "Switched the pins to the new square format." } });
    expect(r.status).toBe(200);
    const s = await state();
    expect(s.rows["spry-pinterest"]).toMatchObject({ state: "Trying version B", next: addDays(today, 30) });
    expect(s.rows["spry-pinterest"].record).toMatchObject({ bLiveOn: today, bOn: today });
    await setRows({ "spry-pinterest": { state: "Making version B", record: { ...s.rows["spry-pinterest"].record, bOn: null } } }); // a Mac run that read before
    expect((await apiJson("/api/scorecard/b-live", { method: "POST", body: { id: "spry-pinterest", how: "Switched the pins again, later." } })).status).toBe(400); // the clock is never restarted
  });

  it("a version B that changes who is contacted is confirmed only with her yes", async () => {
    await setRows({ [ID]: { state: "Making version B", record: { bAskedOn: addDays(today, -3), missed: "first" } } });
    expect((await apiJson("/api/scorecard/b-live", { method: "POST", body: { id: ID, how: "Added the district list to the sends." } })).status).toBe(400);
    expect((await state()).rows[ID].record.bOn ?? null).toBeNull();
    const ok = await apiJson("/api/scorecard/b-live", { method: "POST", body: { id: ID, how: "Added the district list to the sends.", approvedBy: "owner", approval: "her reply on 16 Dec" } });
    expect(ok.status).toBe(200);
    expect((await state()).rows[ID].record.bOn).toBe(today);
  });

  it("a row that is not making a version B, or a confirmation that says nothing, is refused", async () => {
    await setRows({ "spry-pinterest": { state: "On track", record: {} } });
    expect((await apiJson("/api/scorecard/b-live", { method: "POST", body: { id: "spry-pinterest", how: "Switched the pins to the new square format." } })).status).toBe(400);
    await setRows({ "spry-pinterest": { state: "Making version B", record: { bAskedOn: today } } });
    expect((await apiJson("/api/scorecard/b-live", { method: "POST", body: { id: "spry-pinterest", how: "done" } })).status).toBe(400);
  });
});

describe("the checked review of a proposed pause", () => {
  it("is stored against this proposal, shown on her page, and her choice is logged against it", async () => {
    await setRows({ [ID]: { state: "Pause proposed", record: { bOn: "2026-11-01", missed: "first", pauseProposedOn: today, decisionToken: DECIDE, decisionTokenOn: today } } });
    expect((await apiJson("/api/scorecard/review", { method: "POST", body: { id: ID, review: REVIEW } })).status).toBe(200);
    expect((await state()).rows[ID].record.review).toMatchObject({ recommendation: "keep", forProposal: today });
    const g = await tap(DECIDE);
    expect(g.text).toContain("The review suggests keeping it running.");
    expect(g.text).toContain("The skeptic&#39;s case: Four groups is too few to call.");
    await tap(`${DECIDE}?do=pause`, "POST");
    expect((await state()).rows[ID].record.decisions).toEqual([{ on: today, recommended: "keep", chose: "pause", checkOn: addDays(today, 60) }]);
  });

  it("a review that is not the checked shape, or carries a link or an address, is refused", async () => {
    await setRows({ [ID]: { state: "Pause proposed", record: { pauseProposedOn: today } } });
    for (const bad of [{ ...REVIEW, recommendation: "delete" }, { ...REVIEW, cause: "" }, { ...REVIEW, cause: "See https://example.com" }, { ...REVIEW, skeptic: "Write to a@b.co" }]) {
      expect((await apiJson("/api/scorecard/review", { method: "POST", body: { id: ID, review: bad } })).status).toBe(400);
    }
    expect((await state()).rows[ID].record.review ?? null).toBeNull();
  });

  it("a review that did not finish is recorded, and her page says so plainly", async () => {
    await setRows({ [ID]: { state: "Pause proposed", record: { pauseProposedOn: today, decisionToken: DECIDE, decisionTokenOn: today, review: { ...REVIEW, forProposal: "2026-09-01" } } } });
    expect((await apiJson("/api/scorecard/review", { method: "POST", body: { id: ID, failed: "the review did not pass its check" } })).status).toBe(200);
    expect((await state()).rows[ID].record.reviewFailedOn).toBe(today);
    const g = await tap(DECIDE);
    expect(g.text).toContain("The expert review did not finish this week");
    expect(g.text).not.toContain("The review suggests"); // an older proposal's review is never shown
  });
});
