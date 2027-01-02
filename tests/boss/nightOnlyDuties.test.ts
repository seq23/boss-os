import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { dutyBrief } from "../../src/worker/boss/duties/ownerEdits";
import { briefDecision } from "../../src/shared/boss/duties/ownerEdits.mjs";

/**
 * SOME WORK RUNS ON ITS OWN NIGHT OR NOT AT ALL (maintenance-cadence, 13 and 21 Dec 2026).
 *
 * A failed run or a usage wait never moves next_due_at, so the Search Readiness repair owed since
 * Wed 23 Dec 2026 was started by the daily 22:15 tick on six other nights. These ask the gate the Mac
 * asks, with the clock left exactly where a failed run leaves it.
 */
const ct = (iso: string) => Date.parse(`${iso}-06:00`);

async function ask(id: string, job: string, owedSince: number, now: number) {
  await env.DB.prepare(`UPDATE standing_duties SET suspended = 0, removed_at = NULL, owner_schedule_at = NULL, next_due_at = ? WHERE id = ?`)
    .bind(owedSince, id).run();
  const brief = await dutyBrief(env as any, job, now);
  return { brief, run: briefDecision(brief as any, { onlyIfDue: true }).run };
}

const sr = (now: number, owed = ct("2026-12-23T22:15:00")) =>
  ask("duty_search_readiness_repair", "search-readiness-fix.sh", owed, now);
const ahrefs = (now: number) => ask("duty_site_audit_repair", "ahrefs-audit-fix.sh", ct("2027-01-01T22:15:00"), now);

describe("a night-only duty whose run failed waits for its next night", () => {
  it.each([
    ["Thursday's tick", "2026-12-24T22:15:00"],
    ["Friday's tick", "2026-12-25T22:15:00"],
    ["Tuesday's tick", "2026-12-29T22:15:00"],
    ["the morning after, once the Mac starts no heavy job", "2026-12-31T10:00:00"],
  ])("Search Readiness does not run on %s", async (_n, at) => {
    const { brief, run } = await sr(ct(at));
    expect(run).toBe(false);
    expect(brief.reason).toContain("waits for the next one");
  });

  it.each([
    ["the next Wednesday's tick", "2026-12-30T22:15:00"],
    ["a late start early on Thursday, after a wait for a heavy slot", "2026-12-31T04:20:00"],
    ["an Eastern Mac's tick, an hour before the Central slot", "2026-12-30T21:15:00"],
  ])("Search Readiness runs on %s", async (_n, at) => {
    expect((await sr(ct(at))).run).toBe(true);
  });

  it("stays not due on its own night once a run has moved the clock on", async () => {
    expect((await sr(ct("2026-12-30T23:00:00"), ct("2027-01-06T22:15:00"))).run).toBe(false);
  });

  it("the monthly Ahrefs repair waits for the 1st of next month", async () => {
    expect((await ahrefs(ct("2027-01-02T22:15:00"))).run).toBe(false);
    expect((await ahrefs(ct("2027-02-01T22:15:00"))).run).toBe(true);
  });

  it("NEGATIVE: every other duty still catches up the next day", async () => {
    const { run } = await ask("duty_lp_daily", "lp-daily.mjs", ct("2026-12-23T05:45:00"), ct("2026-12-25T05:45:00"));
    expect(run).toBe(true);
    // A daily duty always has a slot close by, so only a weekly one can tell whether the gate spread to it.
    const weekly = await ask("duty_kdp_publish", "kdp-publish.sh", ct("2026-12-27T22:15:00"), ct("2026-12-29T22:15:00"));
    expect(weekly.run).toBe(true);
  });
});
