import { describe, expect, it } from "vitest";

import { lookAheadSection, LOOK_AHEAD_TITLE } from "../src/shared/boss/mail/lookAhead.mjs";
import { isPausedBusiness, mapEntries } from "../src/shared/boss/businessMap.mjs";
import { HER } from "../src/shared/boss/openLoops/openLoops.mjs";
import { readFileSync } from "node:fs";
import { buildDay, markSent, sayWeekAhead } from "../scripts/ops/your-day.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * THE WEEK AHEAD, FROM SIMONE (27 Dec 2026): one section of Monday's morning email. What it must never do:
 * turn a source it could not read into silence, show paused work, stop the email, or move a row into or out
 * of a week because the clocks changed. Every name here is invented.
 */

const ME = "owner@example.test";
const at = (iso: string) => Date.parse(iso);
let n = 0;
const loop = (over: Record<string, unknown> = {}) => ({
  id: `olp_${(n += 1)}`, title: `Placeholder row ${n}`, business: "personal", owner: "claude", section: "not_finished",
  status: "open", due_date: null, next_date: null, blocked_by: null, is_check: 0, source_key: null,
  created_at: at("2026-01-05T12:00:00Z"), closed_at: null, ...over,
});

const section = (over: Record<string, unknown> = {}) => lookAheadSection({
  facts: { tasks: [], loops: [] }, events: [], calendarFailed: 0, today: "2027-03-15",
  shown: { loopIds: new Set(), saidTitle: () => false }, decideCount: 0, her: [ME], time: () => "2 pm CT",
  guestName: (a: any) => a.name ?? a.email, origin: "https://boss.example.test", ...over,
} as any);
const lines = (s: any) => (s?.items ?? []).map((i: any) => i.text) as string[];

describe("the week ahead: what it says", () => {
  it("orders what only she can do, what is due, the meetings, then what changed", () => {
    const s = section({
      facts: {
        tasks: [{ id: "tsk_1", title: "File the sample form", status: "queued", employee_name: "Kendra", due: "2027-03-18" }],
        loops: [
          loop({ title: "Sign the sample lease", owner: HER, due_date: "2027-03-17" }),
          loop({ title: "Choose a sample venue", owner: HER, section: "decide" }),
          loop({ title: "Ship the sample page", due_date: "2027-03-19" }),
          loop({ title: "Old sample job", status: "closed", closed_at: at("2027-03-10T18:00:00Z") }),
          loop({ title: "Fresh sample idea", created_at: at("2027-03-11T18:00:00Z") }),
        ],
      },
      events: [{ title: "Sample intro", scheduled_at: at("2027-03-16T19:00:00Z"), attendees: [{ email: "guest@example.test", name: "Sample Guest" }] }],
      decideCount: 2,
    });
    expect(s!.title).toBe(LOOK_AHEAD_TITLE);
    expect(lines(s)).toEqual([
      "Only you: the 2 decisions at the top of this email.",
      "Only you, Wed: Sign the sample lease.",
      "Only you, needs your call: Choose a sample venue.",
      "Due Thu: File the sample form (Kendra).",
      "Due Fri: Ship the sample page.",
      "Meeting Tue 2 pm CT: Sample intro with Sample Guest.",
      "Closed last week: Old sample job.",
      "New last week: Fresh sample idea.",
    ]);
    expect(s!.link).toEqual({ label: "Open your list ›", url: "https://boss.example.test/?tab=loops" });
  });

  it("lists every dated job with its link, and says so when other lines were cut for room", () => {
    const six = [1, 2, 3, 4, 5, 6];
    const s = section({ facts: {
      tasks: six.map((i) => ({ id: `tsk_${i}`, title: `Sample job ${i}`, status: "queued", employee_name: null, due: "2027-03-18" })),
      loops: six.map((i) => loop({ title: `Sample page ${i}`, due_date: "2027-03-19" })),
    } });
    const jobs = s!.items.filter((i: any) => i.text.includes("Sample job"));
    expect(jobs.map((i: any) => i.links[0].url)).toEqual(six.map((i) => `https://boss.example.test/?task=tsk_${i}`));
    expect(lines(s).filter((t) => t.includes("Sample page"))).toHaveLength(5);
    expect(lines(s)).toContain("There is more on your list than fits here.");
  });

  it("is no section at all when everything was read and there is nothing to say", () => {
    expect(section()).toBeNull();
    expect(section({ decideCount: 3 })).toBeNull();
  });

  it("leaves out parked, unproven, check, blocked, paused-business and already-shown rows", () => {
    const paused = mapEntries().map((e: any) => e.key).find((k: string) => isPausedBusiness(k))!;
    expect(paused).toBeTruthy();
    const blocker = loop({ title: "Sample blocker", business: "personal" });
    const shownRow = loop({ title: "Sample row shown above", owner: HER, due_date: "2027-03-16" });
    const s = section({
      facts: { tasks: [], loops: [
        loop({ title: "Parked sample", section: "parked", owner: HER, due_date: "2027-03-16" }),
        loop({ title: "Unproven sample", section: "proving", owner: HER, due_date: "2027-03-16" }),
        loop({ title: "Check sample", is_check: 1, owner: HER, due_date: "2027-03-16" }),
        loop({ title: "Paused sample", business: paused, owner: HER, due_date: "2027-03-16" }),
        loop({ title: "Blocked sample", owner: HER, due_date: "2027-03-16", blocked_by: blocker.id }),
        blocker, shownRow,
        loop({ title: "Titled sample shown above", owner: HER, due_date: "2027-03-16" }),
      ] },
      shown: { loopIds: new Set([shownRow.id]), saidTitle: (t: string) => t === "Titled sample shown above" },
    });
    expect(s).toBeNull();
  });
});

describe("the week ahead: a source that was not read is said, never shown as nothing", () => {
  it.each([
    [{ facts: null }, "Your jobs and Open Loops list could not be read for the week ahead, so treat them as unknown."],
    [{ facts: { tasks: null, loops: [] } }, "Jobs with due dates could not be read, so one may be missing."],
    [{ facts: { tasks: [], loops: null } }, "Your Open Loops list could not be read, so what is due and what changed may be missing."],
    [{ events: null }, "Your calendars could not be read, so meetings are missing here."],
    [{ calendarFailed: 1 }, "At least one of your calendars could not be read, so a meeting may be missing."],
  ])("%o", (over, said) => {
    expect(lines(section(over))).toEqual([said]);
  });
});

describe("the week ahead: Central calendar days across the clock change (14 Mar 2027)", () => {
  const closedAt = (title: string, iso: string) => loop({ title, status: "closed", closed_at: at(iso) });
  const facts = { tasks: [], loops: [
    closedAt("Sunday night sample", "2027-03-14T23:30:00-05:00"),
    closedAt("First Monday sample", "2027-03-08T00:30:00-06:00"),
    closedAt("The week before sample", "2027-03-07T23:30:00-06:00"),
    loop({ title: "Seventh day sample", owner: HER, due_date: "2027-03-21" }),
    loop({ title: "Eighth day sample", owner: HER, due_date: "2027-03-22" }),
  ] };

  it("takes last week by Central days and the next seven days, today included", () => {
    expect(lines(section({ facts }))).toEqual([
      "Only you, Sun: Seventh day sample.",
      "Closed last week: Sunday night sample.",
      "Closed last week: First Monday sample.",
    ]);
  });

  it("never tells a closed row on two Mondays", () => {
    const next = lines(section({ facts, today: "2027-03-22" }));
    expect(next.filter((t) => t.startsWith("Closed"))).toEqual([]);
  });
});

describe("the week ahead in the morning email", () => {
  const base = {
    tasks: [], approvals: [], repoChanges: [], morning: {}, waiting: [], carried: [], settings: [], calendar: [], herAddresses: [ME],
    weekAhead: { tasks: [{ id: "tsk_1", title: "File the sample form", status: "queued", employee_name: "Kendra", due: "2027-03-18" }], loops: [] },
  };
  const MONDAY = at("2027-03-15T12:00:00Z");

  it("is on Monday's email once, and on no other day", () => {
    const monday = buildDay(base, MONDAY);
    expect(monday.text.toLowerCase().split(LOOK_AHEAD_TITLE.toLowerCase()).length - 1).toBe(1);
    expect(monday.text).toContain("Due Thu: File the sample form (Kendra).");
    expect(JSON.stringify(buildDay(base, at("2027-03-16T12:00:00Z")))).not.toContain("File the sample form (Kendra)");
  });

  it("says it on Monday when nothing was read for it", () => {
    const day = buildDay({ ...base, weekAhead: null }, MONDAY);
    expect(day.text).toContain("could not be read for the week ahead");
  });

  it("a section that breaks says so, and the email is still built", () => {
    const day = buildDay({ ...base, weekAhead: { tasks: [], loops: [null] } }, MONDAY);
    expect(day.text).toContain("The week ahead could not be put together today, so treat it as unknown.");
  });

  it("the Monday run logs a count, and a broken section fails the run by name", () => {
    const run = (data: unknown, now: number) => {
      const said: string[] = [];
      const proc: { exitCode?: number } = {};
      sayWeekAhead(buildDay(data as any, now).weekAhead, { log: (t: string) => said.push(t), error: (t: string) => said.push(t) } as any, proc as any);
      return { said, exitCode: proc.exitCode };
    };
    expect(run(base, MONDAY)).toEqual({ said: [expect.stringMatching(/^your-day: week ahead: [1-9]\d* lines$/)], exitCode: undefined });
    expect(run({ ...base, weekAhead: { tasks: [], loops: [] } }, MONDAY)).toEqual({ said: ["your-day: week ahead: 0 lines"], exitCode: undefined });
    expect(run({ ...base, weekAhead: { tasks: [], loops: [null] } }, MONDAY))
      .toEqual({ said: [expect.stringContaining("NAMED STOP [WEEK_AHEAD_NOT_BUILT]")], exitCode: 1 });
    expect(run(base, at("2027-03-16T12:00:00Z"))).toEqual({ said: [], exitCode: undefined });
    // The send path says it, after the email has gone.
    expect(readFileSync("scripts/ops/your-day.mjs", "utf8")).toMatch(/outputLine\(1, "emails sent"\)\);\n  sayWeekAhead\(email\.weekAhead\);/);
  });

  // The real script, on the later tick: both emails already sent, so it reaches no network at all.
  const laterTick = (weekAhead: { broke: boolean } | null) => {
    const home = mkdtempSync(join(tmpdir(), "your-day-"));
    try {
      const dir = join(home, ".boss-os", "your-day");
      // Today and tomorrow in Central time, so a run across midnight reads the same.
      for (const t of [Date.now(), Date.now() + 86_400_000]) {
        const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(t);
        markSent(join(dir, `sent-${day}`), t, weekAhead);
        markSent(join(dir, `brief-${day}`), t, null);
      }
      const r = spawnSync(process.execPath, ["scripts/ops/your-day.mjs"], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: home, BOSS_PASSCODE: "test-only", BOSS_OS_ORIGIN: "http://127.0.0.1:9" },
      });
      return { status: r.status, out: r.stdout, err: r.stderr };
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  };

  it("a later tick stays failed by name when the sent email lacked the week ahead", () => {
    const tick = laterTick({ broke: true });
    expect(tick.out).toContain("your-day: already sent for ");
    expect(tick.err).toContain("NAMED STOP [WEEK_AHEAD_NOT_BUILT] the email went without the week ahead; the log of the run that sent it says why");
    expect(tick.status).toBe(1);
  });

  it("a later tick ends ok when the sent email was whole", () => {
    for (const weekAhead of [{ broke: false, lines: 3 }, null]) {
      const tick = laterTick(weekAhead);
      expect(tick.out).toContain("your-day: already sent for ");
      expect(tick.err).toBe("");
      expect(tick.status).toBe(0);
    }
    // The send path writes what the send lacked into the marker.
    expect(readFileSync("scripts/ops/your-day.mjs", "utf8")).toMatch(/\n  markSent\(marker, now, email\.weekAhead\);\n\}/);
  });
});
