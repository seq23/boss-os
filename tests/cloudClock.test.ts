import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dueJobs, cronFiresAt, clockRows, clockRowProblems, CATCH_UP_MINUTES } from "../src/shared/boss/schedule/clock.mjs";

/**
 * BOSS OS'S OWN CLOCK (21 Nov 2026, Kendra's alarm mail:morning-email). GitHub's schedule event fired
 * this account's workflows once every 6-9 hours from 17 Nov, and the 21 Nov morning email was never
 * built. The Worker's five-minute cron now reads the Schedule rows marked `trigger.clock: "worker"`
 * and starts each due job once. These are the matcher's rules, each proven against its negative.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const M = JSON.parse(readFileSync(path.join(ROOT, "src/shared/boss/schedule/manifest.json"), "utf8"));
const at = (iso: string) => Date.parse(iso);
const ids = (now: number) => dueJobs(M, now).map((j: any) => j.id).sort();

describe("Boss OS's clock", () => {
  it("fires the eleven boss-os GitHub jobs plus the three moved private container jobs, and the Schedule says so (rule 0: never zero rows)", () => {
    expect(clockRows(M).map((r: any) => r.id).sort()).toEqual([
      "agent-search-guard", "business-loop-industry-guides", "business-loop-kdp", "business-loop-time-2-read", "business-loop-wkys", "business-loop-youtube",
      "catchups", "errand-reminders", "grid-watch", "growth-director-daily", "growth-scoreboard", "inbox-tidy",
      "landing-times", "legal-watch", "life-review", "pnp-inbox-test", "pnp-photo-ask", "preseed-watch", "properties", "run-log", "schedule-check", "scorecard", "search-watch", "spry-weekly", "t2r-numbers", "waiting-on", "weekly-learn", "your-day",
    ]);
    expect(dueJobs(M, at("2026-12-14T11:50:00Z")).find((j: any) => j.id === "scorecard")).toMatchObject({ event: "container-scorecard", key: "scorecard:2026-12-14:05:50" });
    expect(dueJobs(M, at("2026-12-16T16:25:00Z")).find((j: any) => j.id === "spry-weekly")).toMatchObject({ event: "container-spry-weekly", key: "spry-weekly:2026-12-16:10:25" });
    expect(dueJobs(M, at("2026-12-15T16:25:00Z")).find((j: any) => j.id === "spry-weekly")).toBeUndefined();
    expect(dueJobs(M, at("2026-12-14T11:20:00Z")).find((j: any) => j.id === "business-loop-wkys")).toMatchObject({ event: "container-business-loop-wkys", key: "business-loop-wkys:2026-12-14:05:20" });
    expect(dueJobs(M, at("2026-12-14T11:45:00Z")).find((j: any) => j.id === "business-loop-wkys")).toMatchObject({ key: "business-loop-wkys:2026-12-14:05:45" });
    expect(clockRowProblems(M)).toEqual([]);
    // Each moved private job fires at its Central slot with its container-<id> event.
    expect(dueJobs(M, at("2026-12-14T11:30:00Z")).find((j: any) => j.id === "inbox-tidy")).toMatchObject({ event: "container-inbox-tidy", key: "inbox-tidy:2026-12-14:05:30" });
    expect(dueJobs(M, at("2026-12-14T11:55:00Z")).find((j: any) => j.id === "grid-watch")).toMatchObject({ event: "container-grid-watch", key: "grid-watch:2026-12-14:05:55" });
    expect(dueJobs(M, at("2026-12-14T17:15:00Z")).find((j: any) => j.id === "pnp-photo-ask")).toMatchObject({ event: "container-pnp-photo-ask", key: "pnp-photo-ask:2026-12-14:11:15" });
    // Noelle's daily check (16 Dec 2026): 05:35 Central = 11:35Z in December, with its job-<id> event.
    expect(dueJobs(M, at("2026-12-17T11:35:00Z")).find((j: any) => j.id === "growth-director-daily")).toMatchObject({ event: "job-growth-director-daily", key: "growth-director-daily:2026-12-17:05:35" });
    // 10:30 Central = 16:30 UTC in December; the guard's daily slot.
    expect(dueJobs(M, at("2026-12-15T16:30:00Z")).find((j: any) => j.id === "agent-search-guard")).toMatchObject({ event: "container-agent-search-guard", key: "agent-search-guard:2026-12-15:10:30" });
    // Cloud first, Mac as backup (16 Dec 2026): the cloud tries before the kept Mac plist's own slot.
    expect(dueJobs(M, at("2026-12-20T11:00:00Z")).find((j: any) => j.id === "life-review")).toMatchObject({ event: "container-life-review", key: "life-review:2026-12-20:05:00" });
    expect(dueJobs(M, at("2027-01-01T17:15:00Z")).find((j: any) => j.id === "legal-watch")).toMatchObject({ event: "container-legal-watch", key: "legal-watch:2027-01-01:11:15" });
    expect(dueJobs(M, at("2026-12-21T11:00:00Z")).find((j: any) => j.id === "life-review")).toBeUndefined();
    // NEGATIVE: a row with no event, or a cron the clock cannot read, is named.
    const bad = { rows: [{ id: "x", trigger: { clock: "worker", repo: "boss-os", file: "f.yml", crons: ["CRON_TZ=Europe/Paris 0 7 * * *"] } }] };
    expect(clockRowProblems(bad).join()).toMatch(/x: a worker-clocked row needs trigger.event/);
    expect(clockRowProblems(bad).join()).toMatch(/cannot be read by Boss OS's clock/);
  });

  it("starts the morning email at 06:40 Central in winter AND summer (DST)", () => {
    // 21 Nov 2026 is CST (UTC-6): 06:40 Central is 12:40Z.
    const winter = dueJobs(M, at("2026-11-21T12:40:20Z")).find((j: any) => j.id === "your-day");
    expect(winter).toMatchObject({ event: "job-your-day", key: "your-day:2026-11-21:06:40" });
    // 21 Jul 2026 is CDT (UTC-5): 06:40 Central is 11:40Z.
    expect(dueJobs(M, at("2026-07-21T11:40:00Z")).find((j: any) => j.id === "your-day")?.key).toBe("your-day:2026-07-21:06:40");
    // NEGATIVE: 06:40 UTC-offset-wrong (11:40Z in winter is 05:40 Central): nothing due for the morning.
    expect(dueJobs(M, at("2026-11-21T11:40:00Z")).find((j: any) => j.id === "your-day")).toBeUndefined();
  });

  it("an outage costs ONE catch-up per job, the latest slot inside the window, never a replay", () => {
    // The Worker was down 06:30-07:34 Central: at 07:35 only 07:30 counts for the morning email (not 06:40, 07:10).
    const late = dueJobs(M, at("2026-11-21T13:35:00Z"));
    const day = late.filter((j: any) => j.id === "your-day");
    expect(day.map((j: any) => j.key)).toEqual(["your-day:2026-11-21:07:30"]);
    expect(late.filter((j: any) => j.id === "errand-reminders").map((j: any) => j.key)).toEqual(["errand-reminders:2026-11-21:07:30"]);
    // Each job appears at most once per tick.
    expect(new Set(late.map((j: any) => j.id)).size).toBe(late.length);
    // NEGATIVE: past the window, a missed slot is gone (09:30 is not refired at 10:01; 12:30 is still ahead).
    expect(dueJobs(M, at("2026-11-21T16:01:00Z")).find((j: any) => j.id === "your-day")).toBeUndefined();
    expect(CATCH_UP_MINUTES).toBe(30);
  });

  it("the same slot carries the same key on two ticks, so D1 starts it once", () => {
    const a = dueJobs(M, at("2026-11-21T15:30:05Z")).find((j: any) => j.id === "your-day");
    const b = dueJobs(M, at("2026-11-21T15:35:02Z")).find((j: any) => j.id === "your-day");
    expect(a?.key).toBe("your-day:2026-11-21:09:30");
    expect(b?.key).toBe(a?.key);
  });

  it("weekly jobs fire on their day only", () => {
    // Tuesday 24 Nov 2026 07:30 Central = 13:30Z: the pre-seed watch; Wednesday's two do not.
    expect(ids(at("2026-11-24T13:30:00Z"))).toContain("preseed-watch");
    expect(ids(at("2026-11-24T13:30:00Z"))).not.toContain("t2r-numbers");
    expect(ids(at("2026-11-25T13:30:00Z"))).toContain("t2r-numbers");
    expect(ids(at("2026-11-25T13:30:00Z"))).not.toContain("preseed-watch");
  });

  it("reads plain crons in UTC and CRON_TZ crons on the Central wall clock", () => {
    expect(cronFiresAt("*/10 * * * *", at("2026-11-21T03:20:00Z"))).toBe(true);
    expect(cronFiresAt("*/10 * * * *", at("2026-11-21T03:25:00Z"))).toBe(false);
    expect(cronFiresAt("CRON_TZ=America/Chicago 30 7 * * 2", at("2026-11-24T13:30:00Z"))).toBe(true);
    expect(cronFiresAt("30 7 * * 2", at("2026-11-24T13:30:00Z"))).toBe(false);
    expect(cronFiresAt("CRON_TZ=Europe/Paris 30 7 * * 2", at("2026-11-24T06:30:00Z"))).toBe(false);
  });
});
