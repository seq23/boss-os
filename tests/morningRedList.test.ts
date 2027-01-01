import { describe, expect, it } from "vitest";
import { isOverdue, morningSection, remindersDue, lapsed, type Loop } from "../src/shared/boss/openLoops/openLoops.mjs";
// @ts-expect-error untyped mjs helper (matches tests/oneStuckItem.test.ts)
import { stallBanners } from "../src/shared/boss/duties/stall.mjs";
import { isFault } from "../src/shared/boss/mail/morningVerdict.mjs";
import { BUSINESS_MAP, mapLinesFor } from "../src/shared/boss/businessMap.mjs";
import { dutyFailures, isAiQuotaOrPausedStop, isPausedRow, main as runRedJobs } from "../scripts/ops/red-jobs.mjs";
import {
  briefingDecision,
  briefingLateLine,
  briefingUnavailableReason,
  buildDay,
  canonicalDecisionKey,
  carriedLines,
  normalizedDecisionTitle,
} from "../scripts/ops/your-day.mjs";

const TODAY = "2026-12-14";
const NOW = Date.parse("2026-12-14T12:40:00Z"); // 06:40 CT

const baseMorning = (over: Record<string, unknown> = {}) => ({
  diary: [],
  tasks: [],
  approvals: [],
  repoChanges: [],
  briefing: null,
  feed: { items: [] },
  morning: {},
  prospects: { replies: [], sent: [], next: [], totals: {}, stops: [] },
  ...over,
});

describe("morning email red list rebuild (olp_m9t9hcj9vjb8tgea, 14 Dec 2026)", () => {
  describe("1. overdue Open Loops use due_date < today, never next_date < today", () => {
    it("does not flag non-due Claude backlog rows whose next_date < today", () => {
      const backlog: Partial<Loop>[] = Array.from({ length: 54 }, (_, i) => ({
        id: `olp_b${i}`,
        title: `Claude backlog item ${i}`,
        finish_line: "Done",
        next_step: "Run script",
        owner: "claude",
        business: "spry",
        section: "not_finished" as const,
        status: "open" as const,
        next_date: "2026-12-01",
        due_date: null,
      }));
      expect(backlog.filter((l) => isOverdue(l, TODAY))).toHaveLength(0);
      expect(backlog.filter((l) => lapsed(l, TODAY))).toHaveLength(0);
      expect(remindersDue(backlog, TODAY)).toHaveLength(0);
    });

    it("counts a row as overdue only when due_date < today, and ignores future or today due_date", () => {
      const pastDue: Partial<Loop> = { id: "olp_1", title: "Sign filing", owner: "sequoia", business: "personal", section: "not_finished", status: "open", next_date: "2026-12-01", due_date: "2026-12-12" };
      const dueToday: Partial<Loop> = { id: "olp_2", title: "Review draft", owner: "sequoia", business: "personal", section: "not_finished", status: "open", next_date: "2026-12-01", due_date: TODAY };
      const dueFuture: Partial<Loop> = { id: "olp_3", title: "Jan renewal", owner: "sequoia", business: "personal", section: "not_finished", status: "open", next_date: "2026-12-01", due_date: "2026-12-20" };
      const noDueDate: Partial<Loop> = { id: "olp_4", title: "Backlog task", owner: "sequoia", business: "personal", section: "not_finished", status: "open", next_date: "2026-12-01", due_date: null };

      expect(isOverdue(pastDue, TODAY)).toBe(true);
      expect(isOverdue(dueToday, TODAY)).toBe(false);
      expect(isOverdue(dueFuture, TODAY)).toBe(false);
      expect(isOverdue(noDueDate, TODAY)).toBe(false);

      const sec = morningSection([pastDue, dueToday, dueFuture, noDueDate], TODAY, { origin: "https://boss.test" });
      expect(sec.title).toBe("Your open loops: 4, 1 overdue");
      expect(sec.lines).toHaveLength(1);
      expect(sec.lines[0]!.text).toContain("Sign filing");
      expect(sec.lines[0]!.text).toContain("Sat Dec 12");
    });
  });

  describe("2. skips paused, retired, paused-business, and future-due items", () => {
    it("dutyFailures skips suspended, retired, held, paused-map, and future-due duties", () => {
      const manifest = {
        rows: [
          { id: "live-job", name: "Live job", business: "personal", trigger: { duty: "duty_live" } },
          { id: "paused-manifest", name: "Paused manifest job", paused: "owner pause", business: "personal", trigger: { duty: "duty_paused_manifest" } },
          { id: "t2r-groups", name: "Time-2-Read groups", business: "time-2-read", trigger: { duty: "duty_t2r_groups" } },
          { id: "kdp-publish", name: "KDP publish", business: "spry", brand: "KDP", trigger: { duty: "duty_kdp" } },
        ],
      };
      const runs = [
        { local_job: "live.mjs", duty_id: "duty_live", outcome: "failed", finished_at: NOW - 3600_000, reason: "boom" },
        { local_job: "susp.mjs", duty_id: "duty_susp", outcome: "failed", finished_at: NOW - 3600_000, reason: "boom", suspended: 1 },
        { local_job: "retired.mjs", duty_id: "duty_ret", outcome: "failed", finished_at: NOW - 3600_000, reason: "boom", removed_at: NOW - 86_400_000 },
        { local_job: "held.mjs", duty_id: "duty_held", outcome: "failed", finished_at: NOW - 3600_000, reason: "boom" },
        { local_job: "pm.mjs", duty_id: "duty_paused_manifest", outcome: "failed", finished_at: NOW - 3600_000, reason: "boom" },
        { local_job: "t2r.mjs", duty_id: "duty_t2r_groups", outcome: "failed", finished_at: NOW - 3600_000, reason: "boom" },
        { local_job: "kdp.mjs", duty_id: "duty_kdp", outcome: "failed", finished_at: NOW - 3600_000, reason: "boom" },
        { local_job: "future.mjs", duty_id: "duty_future", outcome: "failed", finished_at: NOW - 3600_000, reason: "boom", due_date: "2026-12-25" },
      ];
      const held = new Map([["duty_held", { until: "manual", why: "paused" }]]);
      const jobs = dutyFailures(runs, { now: NOW, manifest, held, map: BUSINESS_MAP });
      expect(jobs.map((j) => j.label)).toEqual(["duty:duty_live"]);
    });

    it("red-jobs main skips Mac launchd jobs whose manifest row or business is paused/parked", async () => {
      const manifest = {
        rows: [
          { id: "t2r-groups", name: "Time-2-Read groups", business: "time-2-read", trigger: { launchd: ["com.seq.boss-t2r-groups"] } },
          { id: "yt-watch", name: "YouTube watch", business: "spry", brand: "How We Know", trigger: { launchd: ["com.seq.boss-yt-watch"] } },
          { id: "live-job", name: "Live job", business: "personal", trigger: { launchd: ["com.seq.boss-live-job"] } },
        ],
      };
      expect(isPausedRow(manifest.rows[0], BUSINESS_MAP)).toBe(true);
      expect(isPausedRow(manifest.rows[1], BUSINESS_MAP)).toBe(true);
      expect(isPausedRow(manifest.rows[2], BUSINESS_MAP)).toBe(false);

      let written: { title: string; lines: { job?: string }[] } | null = null;
      const rc = await runRedJobs({
        list: () => ["PID\tStatus\tLabel", "-\t1\tcom.seq.boss-t2r-groups", "-\t1\tcom.seq.boss-yt-watch", "-\t1\tcom.seq.boss-live-job"].join("\n"),
        logs: () => [],
        duties: async () => [{ local_job: "ok.mjs", duty_id: "duty_ok", outcome: "ok", finished_at: NOW, reason: null }],
        manifest: () => manifest,
        paused: () => new Map(),
        map: BUSINESS_MAP,
        now: NOW,
        write: (_sec, data) => { written = data; },
        log: () => {},
        err: () => {},
      });
      expect(rc).toBe(0);
      expect(written!.lines.map((l) => l.job)).toEqual(["com.seq.boss-live-job"]);
    });

    it("stallBanners and morningSection skip paused/parked businesses and future-due items", () => {
      const loops = [
        { id: "olp_kdp", status: "open", section: "not_finished", business: "kdp", source_key: "seq23/boss-os#STALLED_KDP", title: "🔴 STOPPED: KDP", next_step: "paused" },
        { id: "olp_t2r", status: "open", section: "not_finished", business: "time-2-read", source_key: "seq23/boss-os#STALLED_T2R", title: "🔴 STOPPED: T2R", next_step: "parked" },
        { id: "olp_fut", status: "open", section: "not_finished", business: "personal", due_date: "2026-12-20", source_key: "seq23/boss-os#STALLED_FUT", title: "🔴 STOPPED: Future", next_step: "later" },
        { id: "olp_live", status: "open", section: "not_finished", business: "personal", due_date: "2026-12-10", source_key: "seq23/boss-os#STALLED_LIVE", title: "🔴 STOPPED: Real stall", next_step: "Fix it" },
      ];
      const banners = stallBanners(loops, { origin: "https://boss.sequoiataylor.com", now: NOW, map: BUSINESS_MAP });
      expect(banners.map((b: { title: string }) => b.title)).toEqual(["STOPPED: Real stall"]);

      const herLoops: Partial<Loop>[] = [
        { id: "olp_p1", title: "Paused KDP item", owner: "sequoia", business: "kdp", section: "not_finished", status: "open", due_date: "2026-12-10" },
        { id: "olp_p2", title: "Live personal item", owner: "sequoia", business: "personal", section: "not_finished", status: "open", due_date: "2026-12-10" },
      ];
      const sec = morningSection(herLoops, TODAY, { origin: "https://boss.test", map: BUSINESS_MAP });
      expect(sec.lines).toHaveLength(1);
      expect(sec.lines[0]!.text).toContain("Live personal item");
    });
  });

  describe("3. deduplicates decisions and Open Loops rows across sections", () => {
    it("collapses dated business-map keys so KET and Walker never appear 3 times across Decide and Still yours", () => {
      expect(canonicalDecisionKey("map:ket:2026-12-11")).toBe("map:ket");
      expect(canonicalDecisionKey("map:walker:2026-12-12")).toBe("map:walker");

      const carried = [
        { id: "decide-ket-11", key: "map:ket:2026-12-11", title: "KET (micro-drama app) is parked; today is the day to decide", days: 3, first_day: "2026-12-11" },
        { id: "decide-ket-12", key: "map:ket:2026-12-12", title: "KET (micro-drama app) is parked; since Fri 11 Dec 2026 is the day to decide", days: 2, first_day: "2026-12-12" },
        { id: "decide-walker-11", key: "map:walker:2026-12-11", title: "Walker is off; today is the day to decide", days: 3, first_day: "2026-12-11" },
        { id: "decide-walker-12", key: "map:walker:2026-12-12", title: "Walker is off; since Fri 11 Dec 2026 is the day to decide", days: 2, first_day: "2026-12-12" },
      ];
      // Even without fresh mapLines, carriedLines collapses duplicates within carried itself.
      const dedupedCarried = carriedLines(carried, { today: TODAY });
      expect(dedupedCarried).toHaveLength(2);

      // With fresh mapLines for Dec 14, KET and Walker each appear at most ONCE in the entire morning email.
      // As the map stood that week: both still open on it (KET was parked to 1 Feb on 18 Dec).
      const map = JSON.parse(JSON.stringify(BUSINESS_MAP));
      const entries = [...map.businesses.flatMap((b: any) => [b, ...(b.units ?? [])]), ...map.agents];
      for (const e of entries) if (e.key === "ket" || e.name === "Walker") Object.assign(e, { status: e.name ? "off" : "parked", until: "2026-12-11", system: undefined }); // as if Boss OS ran both
      const email = buildDay(baseMorning({ mapLines: mapLinesFor(TODAY, map), map, carried }), NOW);
      const ketMatches = [...email.digest.decide, ...email.digest.still_yours].filter((d: any) => /\bKET\b/i.test(d.title));
      const walkerMatches = [...email.digest.decide, ...email.digest.still_yours].filter((d: any) => /\bWalker\b/i.test(d.title));
      expect(ketMatches).toHaveLength(1);
      expect(walkerMatches).toHaveLength(1);
    });

    it("deduplicates Open Loops rows against already-shown decisions by id and normalized title", () => {
      expect(normalizedDecisionTitle("Sign the filing (due Sat Dec 12). Did this happen?")).toBe("sign the filing");
      const email = buildDay(baseMorning({
        approvals: [{ id: "apr_1", title: "Sign the filing", summary: "Ready for your signature." }],
        morning: {
          open_loops: {
            section: "open_loops",
            at: new Date(NOW).toISOString(),
            lines: [
              { key: "sign the filing", text: "Sign the filing (due Sat Dec 12). Did this happen?", links: [{ label: "Open ›", url: "https://boss.sequoiataylor.com/?tab=loops&loop=olp_dup1" }] },
              { key: "unique loop", text: "Send the wire instructions (due Sat Dec 12). Did this happen?", links: [{ label: "Open ›", url: "https://boss.sequoiataylor.com/?tab=loops&loop=olp_u1" }] },
              { key: "unique loop copy", text: "Send the wire instructions (due Sun Dec 13). Did this happen?", links: [{ label: "Open ›", url: "https://boss.sequoiataylor.com/?tab=loops&loop=olp_u1" }] },
            ],
          },
        },
      }), NOW);
      const openLoopsPart = email.text.split("Your open loops")[1] ?? "";
      expect(openLoopsPart).not.toContain("Sign the filing");
      expect(openLoopsPart.match(/Send the wire instructions/g)?.length ?? 0).toBe(1);
    });
  });

  describe("4. Executive Intelligence Report gated on AI availability / not paused", () => {
    it("skips false-alarm failure lines and fix jobs when AI quota is exhausted or duty is paused", () => {
      const quotaBriefing = { for_day: TODAY, status: "failed", recovery_why: "NAMED STOP [FREE_SEARCH_CAP] the free Google allowance for today is used" };
      const pausedBriefing = { for_day: TODAY, status: "failed", suspended: true, recovery_why: "The 06:00 report duty is suspended, so no report will be produced until it is resumed." };
      const flagPaused = { for_day: TODAY, paused: true };
      const flagQuota = { for_day: TODAY, ai_available: false };

      expect(briefingUnavailableReason(quotaBriefing)).toBe("quota");
      expect(briefingUnavailableReason(pausedBriefing)).toBe("paused");
      expect(briefingUnavailableReason(flagPaused)).toBe("paused");
      expect(briefingUnavailableReason(flagQuota)).toBe("quota");

      for (const b of [quotaBriefing, pausedBriefing, flagPaused, flagQuota]) {
        expect(briefingDecision(b, NOW, { inProgress: false })).toBe("send_skipped");
        expect(briefingLateLine(b, NOW)).toBeNull();
        const email = buildDay(baseMorning({ briefing: b }), NOW);
        expect(email.text).not.toMatch(/Briefing late|This morning's briefing \(Camille\)/);
      }
    });

    it("dutyFailures suppresses duty_exec_intel on AI quota exhaustion or pause, but keeps genuine failures", () => {
      expect(isAiQuotaOrPausedStop("FREE_SEARCH_CAP", "")).toBe(true);
      expect(isAiQuotaOrPausedStop("AI_USAGE_EXHAUSTED", "")).toBe(true);
      expect(isAiQuotaOrPausedStop(null, "Google's free tier quota exhausted")).toBe(true);
      expect(isAiQuotaOrPausedStop(null, "TypeError: Cannot read properties of undefined")).toBe(false);

      const manifest = { rows: [{ id: "exec-intel", name: "Executive Intelligence Report", business: "personal", trigger: { duty: "duty_exec_intel" } }] };
      const quotaRun = [{ local_job: "exec-intel", duty_id: "duty_exec_intel", outcome: "failed", finished_at: NOW - 1800_000, reason: "NAMED STOP [FREE_SEARCH_CAP] allowance exhausted" }];
      const pausedRun = [{ local_job: "exec-intel", duty_id: "duty_exec_intel", outcome: "failed", finished_at: NOW - 1800_000, reason: "boom", suspended: 1 }];
      const realBugRun = [{ local_job: "exec-intel", duty_id: "duty_exec_intel", outcome: "failed", finished_at: NOW - 1800_000, reason: "TypeError: bad response shape" }];

      expect(dutyFailures(quotaRun, { now: NOW, manifest, map: BUSINESS_MAP })).toHaveLength(0);
      expect(dutyFailures(pausedRun, { now: NOW, manifest, map: BUSINESS_MAP })).toHaveLength(0);
      expect(dutyFailures(realBugRun, { now: NOW, manifest, map: BUSINESS_MAP })).toHaveLength(1);
    });
  });
});

describe("the morning brief below standard, mornings in a row (hostile review 18 Dec 2026)", async () => {
  const { briefStreak } = await import("../scripts/ops/red-jobs.mjs");
  const NOON = Date.parse("2026-12-18T15:00:00Z");
  it("two or more non-complete mornings ending today or yesterday make one stopped line", () => {
    const out = briefStreak([
      { day_id: "2026-12-18", status: "partial", written_by_label: "OpenRouter free models" },
      { day_id: "2026-12-17", status: "partial" },
      { day_id: "2026-12-16", status: "complete" },
    ], { now: NOON });
    expect(out).toHaveLength(1);
    expect(out![0]!.code).toBe("BRIEF_BELOW_STANDARD");
    expect(out![0]!.text).toContain("2 mornings in a row");
    expect(out![0]!.text).toContain("OpenRouter free models");
  });
  it("one bad morning, a complete today, or a gap in days is not a streak", () => {
    expect(briefStreak([{ day_id: "2026-12-18", status: "partial" }, { day_id: "2026-12-17", status: "complete" }], { now: NOON })).toEqual([]);
    expect(briefStreak([{ day_id: "2026-12-18", status: "complete" }, { day_id: "2026-12-17", status: "failed" }, { day_id: "2026-12-16", status: "failed" }], { now: NOON })).toEqual([]);
    expect(briefStreak([{ day_id: "2026-12-18", status: "failed" }, { day_id: "2026-12-16", status: "failed" }], { now: NOON })).toEqual([]);
  });
  it("before today's row exists, the streak counts back from yesterday", () => {
    expect(briefStreak([{ day_id: "2026-12-17", status: "failed" }, { day_id: "2026-12-16", status: "partial" }], { now: NOON })).toHaveLength(1);
  });
  it("a reply that is not a list is unread, never fine", () => {
    expect(briefStreak(undefined, { now: NOON })).toBeNull();
  });
});

describe("a job below its floor is a fault", () => {
  it("is not hidden because its line names the target", () => {
    expect(isFault("NOT WORKING: Invented job — Signups: 2 (target 5).")).toBe(true);
    expect(isFault({ text: "Invented job: nothing was waiting, which is not a fault.", quiet: true })).toBe(false);
  });
});
