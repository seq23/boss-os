import { describe, expect, it } from "vitest";
import { row } from "./helpers";

/**
 * ONE CLOCK FOR THE SEARCH READINESS REPAIR PASS (owner rulings, 25 Oct 2026): weekly, TUESDAY NIGHT 22:15
 * Central since the Mac's day (21 Nov 2026, migration 0373: heavy work at night; 06:30 from 1 Nov, 07:30 before), working from Monday's 06:00 audit queue; the Thursday Ahrefs pass is unchanged. The duty
 * row is the schedule — launchd only ticks daily and asks it (--only-if-due).
 */
describe("duty_search_readiness_repair", () => {
  it("is weekly on Wednesday at 22:15 Central (decided 13 Dec 2026), Danielle's, run by the queue driver", async () => {
    const d = await row<any>(`SELECT cadence, weekday, local_hour, local_minute, timezone, executor, employee_id, task_input, suspended, next_due_at FROM standing_duties WHERE id = 'duty_search_readiness_repair'`);
    expect(d).toMatchObject({ cadence: "weekly", weekday: 3, local_hour: 22, local_minute: 15, timezone: "America/Chicago", executor: "local_job", employee_id: "emp_repo", suspended: 0 });
    expect(JSON.parse(d.task_input).local_job).toBe("search-readiness-fix.sh");
    // 0414 writes wall-clock columns only (validate:duty-clock); clockRepair moves next_due_at at runtime.
    expect(d.next_due_at).toBeGreaterThan(Date.now());
  });
  it("consolidates the Ahrefs pass onto Wednesday night too (decided 13 Dec 2026)", async () => {
    const a = await row<any>(`SELECT cadence, weekday, local_hour, local_minute, next_due_at FROM standing_duties WHERE id = 'duty_site_audit_repair'`);
    expect(a).toMatchObject({ cadence: "weekly", weekday: 3, local_hour: 22, local_minute: 15 }); // Wednesday night (decided 13 Dec 2026)
    expect(a.next_due_at).toBeGreaterThan(Date.now());
  });
});
