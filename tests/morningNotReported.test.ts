import { describe, expect, it } from "vitest";
import SCHEDULE from "../src/shared/boss/schedule/manifest.json";
import { buildDay, notReportedRepairs } from "../scripts/ops/your-day.mjs";
import { sectionsNotReported, morningEmailSlot, heldSections, MORNING_SECTION_SPECS } from "../src/shared/boss/mail/morningSections.mjs";

/**
 * A SECTION THAT DID NOT REPORT IN IS SAID AND REPAIRED (rule 0, 1 Nov 2026). A Mac job whose post
 * failed used to leave its section silently out of Simone's morning email. Now every section the
 * registry expects that day with no copy from the last 24 hours is one thin line near the top and
 * one repair; a section that reported in (even an empty "all clear") is neither.
 */
const NOW = Date.parse("2026-11-03T12:40:00Z"); // Tuesday 06:40 Central
const fresh = (section: string, hoursAgo = 2) => ({ section, at: new Date(NOW - hoursAgo * 3_600_000).toISOString(), decide: [], rows: [], lines: [] });
const everyExpected = () => Object.fromEntries(MORNING_SECTION_SPECS.filter((s) => s.expect?.includes("Tuesday")).map((s) => [s.name, fresh(s.name)]));

describe("morning sections that did not report in", () => {
  it("a section whose business is off is not missing (Noelle's daily check, 21 Dec 2026); the same one switched on is", () => {
    const sections: Record<string, any> = everyExpected();
    delete sections.growth_daily;
    const names = (paused: Set<string>) => sectionsNotReported(sections, { weekday: "Tuesday", now: NOW, paused }).missing.map((m) => m.name);
    expect(names(new Set(["growth_daily"]))).toEqual([]);
    expect(names(new Set())).toEqual(["growth_daily"]);
  });

  it("every expected section present (an empty all clear counts) → no line, no repair", () => {
    const r = sectionsNotReported(everyExpected(), { weekday: "Tuesday", now: NOW });
    expect(Object.keys(everyExpected()).length).toBeGreaterThan(3);
    expect(r.missing).toEqual([]);
    const email = buildDay({ morning: r.sections, notReported: r.missing }, NOW);
    expect(email.text).not.toContain("Not in today's email");
    expect(notReportedRepairs(r.missing, [])).toEqual([]);
  });

  it("a missing section and yesterday's copy are flagged, dropped, said once near the top, and repaired once", () => {
    const sections: Record<string, any> = everyExpected();
    delete sections.lp;
    sections.risk = fresh("risk", 25); // yesterday's copy must not pass for today's
    sections.risk.lines = ["yesterday's line"];
    const r = sectionsNotReported(sections, { weekday: "Tuesday", now: NOW });
    expect(r.missing.map((m) => m.name).sort()).toEqual(["lp", "risk"]);
    expect(r.sections.risk).toBeUndefined();
    const email = buildDay({ morning: r.sections, notReported: r.missing }, NOW);
    // The team's note goes to the Updates page, never her email (7 Nov 2026); the run posts it.
    expect(email.text).not.toContain("Not in today's email");
    expect(email.teamNotes.join(" ")).toContain("Not in today's email: LP updates and Toni's money and mail check");
    expect(email.text).not.toContain("yesterday's line");
    expect(email.problems).toEqual([]);
    const repairs = notReportedRepairs(r.missing, []);
    expect(repairs.map((x) => x.title)).toEqual(r.missing.map((m) => `The morning section "${m.name}" did not report in`));
    // A repair still open for a section is not opened again the next morning.
    expect(notReportedRepairs(r.missing, [{ title: repairs[0]!.title, status: "queued" }])).toHaveLength(1);
  });

  // 3 Nov 2026: this prompt sent a repair to "~/.boss-os/logs", which does not exist — the real
  // producer logs are ~/Library/Logs/boss-duty (a local_job's own dated run) and ~/Library/Logs/
  // boss-agent (the launchd chain it ran inside). A prompt that names an empty directory wastes the
  // whole repair run, so this is pinned negatively.
  it("the repair prompt points at the real log directories, never the one that does not exist", () => {
    const sections: Record<string, any> = everyExpected();
    delete sections.lp;
    const r = sectionsNotReported(sections, { weekday: "Tuesday", now: NOW });
    const [repair] = notReportedRepairs(r.missing, []);
    expect(repair!.prompt).toContain("~/Library/Logs/boss-duty/");
    expect(repair!.prompt).toContain("~/Library/Logs/boss-agent/");
    expect(repair!.prompt).not.toContain("~/.boss-os/logs");
  });

  it("a Saturday safety tick gives the same prospect result as the scheduled email", () => {
    const slot = Date.parse("2026-11-21T12:40:00Z");
    const late = Date.parse("2026-11-21T19:47:08Z");
    for (const now of [slot, late]) {
      const prospects = { ...fresh("prospects"), at: "2026-11-20T15:31:12.590Z" };
      const result = sectionsNotReported({ prospects }, { weekday: "Saturday", now, held: new Set() });
      expect(result.sections.prospects).toEqual(prospects);
      expect(notReportedRepairs(result.missing, []).map((repair) => repair.title))
        .not.toContain('The morning section "prospects" did not report in');

      const old = { ...prospects, at: "2026-11-19T15:31:12.590Z" };
      const missing = sectionsNotReported({ prospects: old }, { weekday: "Saturday", now, held: new Set() });
      expect(missing.sections.prospects).toBeUndefined();
      expect(missing.missing.map((section) => section.name)).toContain("prospects");
    }
  });

  it.each([
    ["2026-07-18T02:00:00Z", "2026-07-17T11:40:00Z"],
    ["2026-11-01T06:00:00Z", "2026-11-01T12:40:00Z"],
    ["2026-12-18T02:00:00Z", "2026-12-17T12:40:00Z"],
  ])("finds the Central email slot for %s", (now, expected) => {
    expect(morningEmailSlot(Date.parse(now))).toBe(Date.parse(expected));
  });

  it("a weekly section is expected only on its day", () => {
    expect(sectionsNotReported({}, { weekday: "Monday", now: NOW }).missing.map((m) => m.name)).toContain("scorecard");
    expect(sectionsNotReported({}, { weekday: "Tuesday", now: NOW }).missing.map((m) => m.name)).not.toContain("scorecard");
  });

  describe("a section whose every job is held on the Schedule (rc_maewa6s74kdn8h1e)", () => {
    const rows = (SCHEDULE as any).rows as Array<{ id: string; paused?: string }>;
    const heldIds = new Set(rows.filter((r) => typeof r.paused === "string" && r.paused.trim()).map((r) => r.id));
    const names = (weekday: string, extra: object = {}) =>
      sectionsNotReported({}, { weekday, now: NOW, ...extra }).missing.map((m) => m.name);
    const without = (id: string) => ({ ...SCHEDULE, rows: rows.map((r) => (r.id === id ? { ...r, paused: undefined } : r)) });

    it("a held job's section is not reported missing, and no repair opens for it", () => {
      for (const [section, id, day] of [["prospects", "prospects", "Saturday"], ["archive", "archive-audit", "Saturday"], ["hours", "hours-measure", "Monday"]] as const) {
        if (!heldIds.has(id)) continue;
        expect(names(day)).not.toContain(section);
        expect(notReportedRepairs(sectionsNotReported({}, { weekday: day, now: NOW }).missing, []).map((r) => r.title)).not.toContain(`The morning section "${section}" did not report in`);
        expect(names(day, { held: heldSections(undefined, without(id) as any) })).toContain(section);
      }
      expect(names("Saturday")).toContain("lp");
      expect(names("Saturday")).toContain("risk");
    });

    it("one live job keeps the section expected; an unknown row holds nothing", () => {
      const specs = [{ name: "x", label: "X", expect: ["Monday"], jobs: ["prospects", "lp-daily"] }, { name: "y", label: "Y", expect: ["Monday"], jobs: ["no-such-row"] }];
      expect([...heldSections(specs as any, { rows: [{ id: "prospects", paused: "held" }, { id: "lp-daily" }] } as any)]).toEqual([]);
      expect([...heldSections(specs as any, { rows: [{ id: "prospects", paused: "held" }, { id: "lp-daily", paused: "held" }] } as any)]).toEqual(["x"]);
    });

    it("a held section's stale copy is dropped; its fresh copy is kept", () => {
      const held = new Set(["prospects"]);
      const stale = { ...fresh("prospects"), at: new Date(NOW - 72 * 3_600_000).toISOString() };
      expect(sectionsNotReported({ prospects: stale }, { weekday: "Saturday", now: NOW, held }).sections.prospects).toBeUndefined();
      expect(sectionsNotReported({ prospects: fresh("prospects") }, { weekday: "Saturday", now: NOW, held }).sections.prospects).toBeDefined();
    });

    it("every expected section names its jobs, and each is a real Schedule row", () => {
      const ids = new Set(rows.map((r) => r.id));
      for (const s of MORNING_SECTION_SPECS.filter((x) => x.expect)) {
        expect(Array.isArray((s as any).jobs), s.name).toBe(true);
        for (const id of (s as any).jobs) expect(ids.has(id), `${s.name} -> ${id}`).toBe(true);
      }
    });
  });
});
