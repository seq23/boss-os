/**
 * IMANI'S SUNDAY LIFE REVIEW, THE REST GUARD AND THE MONDAY HOURS RE-MEASURE (overhaul plan week 4, 4 Dec 2026).
 * Every fixture here is invented: no real name, bill, date or message of hers is in this file.
 */
import { mkdtempSync, existsSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readAnyModel } from "../scripts/ops/lib/any-model.mjs";
import CHAINS from "../src/shared/models/chains.json";
import { personalIds } from "../scripts/ops/lib/toni-mail.mjs";
import { lifeReview, taxDatesWithin, SECTION_TITLE as LIFE_TITLE } from "../scripts/ops/life-review.mjs";
import { restGuard, restHoldActive, REST_HOURS, REST_SENDER } from "../scripts/ops/rest-guard.mjs";
import { SEAT_ADDRESSES } from "../src/shared/boss/seats/office.mjs";
import { keptForRest } from "../scripts/ops/task-notices.mjs";
import { hoursMeasure, lastWeek, readBatch, hoursLines } from "../scripts/ops/hours-measure.mjs";
import { MORNING_SECTION_SPECS } from "../src/shared/boss/mail/morningSections.mjs";
import { buildDay } from "../scripts/ops/your-day.mjs";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "rest-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

// A Central-time instant: hour h on day d (CST is UTC-6 in December).
const at = (d: string, h: number, m = 5) => Date.parse(`${d}T00:00:00Z`) + (h + 6) * 3_600_000 + m * 60_000;

describe("the private reader never reaches a free lane", () => {
  // Every lane of every kind, all out except the ones a case turns on. `mac: true` so the Mac-only seats are tried.
  const lanesWith = (over: Record<string, any>) => {
    const out: Record<string, any> = {};
    for (const id of Object.keys(CHAINS.lanes)) out[id] = vi.fn(() => ({ why: "out in this test" }));
    return { ...out, ...over };
  };
  const deps = (lanes: any) => ({ lanes, mac: true, log: () => {}, agyUsage: () => ({}), now: () => Date.now() });
  const freeIds = Object.keys(CHAINS.lanes).filter((id) => ["gemini_free", "workers_ai_cf2", "workers_ai_main", "openrouter_free"].includes(id));

  it("a private read on the reading kind (free lanes first) never calls a free lane, and is unavailable when nothing else answers", async () => {
    const free = vi.fn(() => ({ text: "free answer" }));
    const lanes = lanesWith(Object.fromEntries(freeIds.map((id) => [id, free])));
    const r = await readAnyModel({ instruction: "x", source: "calendar text", kind: 3, private: true } as any, {}, undefined, deps(lanes) as any);
    expect(free).not.toHaveBeenCalled();
    expect(r.status).not.toBe("ok");
  });
  it("the same read without `private` does use the free lane (the guard is what stops it)", async () => {
    const free = vi.fn(() => ({ text: "free answer" }));
    const lanes = lanesWith(Object.fromEntries(freeIds.map((id) => [id, free])));
    const r = await readAnyModel({ instruction: "x", source: "y", kind: 3 } as any, {}, undefined, deps(lanes) as any);
    expect(free).toHaveBeenCalled();
    expect(r.status).toBe("ok");
  });
  it("kind 5 private: her seat answers, and the capped API answers when the seats cannot", async () => {
    const seat = await readAnyModel({ instruction: "x", source: "y", kind: 5, private: true } as any, {}, undefined, deps(lanesWith({ claude_seat: () => ({ text: "seat" }) })) as any);
    expect(seat).toMatchObject({ status: "ok", text: "seat" });
    const api = await readAnyModel({ instruction: "x", source: "y", kind: 5, private: true } as any, {}, undefined, deps(lanesWith({ claude_api: () => ({ text: "api" }) })) as any);
    expect(api).toMatchObject({ status: "ok", text: "api" });
  });
});

describe("Imani's Sunday life review", () => {
  const cal = { read: 2, events: [
    { title: "Dentist cleaning", scheduled_at: Date.parse("2026-12-15T15:00:00Z"), all_day: false },
    { title: "Aunt Example's birthday", scheduled_at: Date.parse("2026-12-18T00:00:00Z"), all_day: true },
  ] };
  const mail = { messages: [
    { from: "Example Power Co <billing@power.example>", subject: "Your December bill is ready: due Dec 20", at: Date.parse("2026-12-11T12:00:00Z") },
    { from: "Streamy <no-reply@streamy.example>", subject: "Your annual plan renews on Dec 22", at: Date.parse("2026-12-10T12:00:00Z") },
  ] };
  const answer = JSON.stringify({
    money: [{ text: "Example Power Co bill due", due: "2026-12-20" }, { text: "Streamy annual plan renews", due: "2026-12-22" }],
    people: [{ text: "Aunt Example's birthday", due: "2026-12-18" }],
    admin: [{ text: "Dentist cleaning on Tuesday" }],
  });

  it("sends calendar and mail to the PRIVATE reader only and writes three parts plus the tax date; a date already past is dropped", async () => {
    const read = vi.fn(async (input: any) => ({ status: "ok", provider: "claude-seat", text: answer }));
    const res = await lifeReview({ today: "2026-12-20", readCalendar: async () => cal, readMail: async () => mail, read });
    expect(read).toHaveBeenCalledTimes(1);
    const input = (read.mock.calls[0] as any[])[0];
    expect(input.private).toBe(true);
    expect(input.kind).toBe(5);
    expect(input.source).toContain("Dentist cleaning");
    expect(input.source).toContain("Your December bill is ready");
    expect(res.code).toBe(0);
    expect(res.lines).toEqual([
      "Money: Example Power Co bill due (Sun, Dec 20).",
      "Money: Streamy annual plan renews (Tue, Dec 22).",
      "Life admin: Dentist cleaning on Tuesday.",
      "Life admin: Fri, Jan 15: the last estimated tax payment for last year is due.",
    ]);
  });

  it("the real default reader is the private one: a run with no seats answering never calls a free model", async () => {
    // lifeReview's default `read` is readAnyModel; here its lanes are all out, so a free lane would be the only answer.
    const free = vi.fn(() => ({ text: answer }));
    const lanes: Record<string, any> = {};
    for (const id of Object.keys(CHAINS.lanes)) lanes[id] = ["gemini_free", "workers_ai_cf2", "workers_ai_main", "openrouter_free"].includes(id) ? free : () => ({ why: "out in this test" });
    const read = (input: any) => readAnyModel({ ...input, kind: 3 }, {}, undefined, { lanes, mac: true, log: () => {}, agyUsage: () => ({}), now: () => Date.now() } as any);
    const res = await lifeReview({ today: "2026-12-20", readCalendar: async () => cal, readMail: async () => mail, read });
    expect(free).not.toHaveBeenCalled();
    expect(res.code).toBe(3);
    expect(res.stop).toMatch(/LIFE_REVIEW_NO_PRIVATE_MODEL/);
    expect(res.lines!.join(" ")).toMatch(/Not read this week/);
  });

  it("nothing read is a named stop with no section; one source unread is said in a line", async () => {
    const read = vi.fn(async () => ({ status: "ok", provider: "claude-seat", text: answer }));
    const none = await lifeReview({ today: "2026-12-20", readCalendar: async () => { throw new Error("down"); }, readMail: async () => ({ why: "the read-only grant is not set up" }), read });
    expect(none).toMatchObject({ code: 2, lines: null });
    expect(read).not.toHaveBeenCalled();
    const half = await lifeReview({ today: "2026-12-20", readCalendar: async () => cal, readMail: async () => ({ why: "Google refused the saved grant" }), read });
    expect(half.code).toBe(4);
    expect(half.lines!.at(-1)).toMatch(/^Not read this week: your personal email \(Google refused the saved grant\)/);
  });

  it("an unusable answer is not read, never an empty all clear", async () => {
    const res = await lifeReview({ today: "2026-12-20", readCalendar: async () => cal, readMail: async () => mail, read: async () => ({ status: "ok", provider: "claude-seat", text: "{\"money\": []}" }) });
    expect(res.code).toBe(3);
  });

  it("her personal mail is listed by id only, paged, and stops at the cap", async () => {
    const urls: string[] = [];
    const readJson = async (url: string) => { urls.push(url); const n = urls.length; return { messages: Array.from({ length: 100 }, (_, i) => ({ id: `m${n}_${i}` })), nextPageToken: `p${n}` }; };
    const ids = await personalIds("newer_than:8d", "tok", 250, readJson);
    expect(ids).toHaveLength(250);
    expect(urls).toHaveLength(3);
    expect(urls[1]).toContain("pageToken=p1");
    expect(urls.every((u) => !/format=|full|raw/.test(u))).toBe(true);
  });

  it("tax dates: inside 30 days is listed, the day after is not (boundary)", () => {
    expect(taxDatesWithin("2026-12-16").map((t: any) => t.due)).toEqual(["2027-01-15"]);
    expect(taxDatesWithin("2026-12-15").map((t: any) => t.due)).toEqual([]);
    expect(taxDatesWithin("2027-01-15").map((t: any) => t.due)).toEqual(["2027-01-15"]);
  });

  it("is Sunday's expected morning section and renders as its own block in the morning email", () => {
    expect(MORNING_SECTION_SPECS.find((s: any) => s.name === "life_review")).toMatchObject({ expect: ["Sunday"] });
    expect(MORNING_SECTION_SPECS.find((s: any) => s.name === "hours")).toMatchObject({ expect: ["Monday"] });
    const mailOut = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] },
      morning: { life_review: { title: LIFE_TITLE, lines: ["Money: Example Power Co bill due (Sun, Dec 20)."] } } }, Date.parse("2026-12-20T12:40:00Z"));
    expect(mailOut.text).toContain("At home this week, from Imani");
    expect(mailOut.text).toContain("Money: Example Power Co bill due (Sun, Dec 20).");
  });
});

describe("the rest guard", () => {
  const day = "2026-12-14";
  const typing = (hours: number) => Array.from({ length: hours }, (_, i) => ({ at: at(day, 8 + i), text: "a message" }));
  const now = at(day, 22, 50);

  it("a quiet day is a day checked (census >= 1), never an OK that made nothing; unread logs print no census", async () => {
    const lines: string[] = [];
    await restGuard({ now, dir: tmp(), read: async () => [], send: vi.fn(async () => ({ ok: true })), log: (l) => lines.push(l) });
    const census = lines.map((l) => /^OUTPUT (\d+) /.exec(l)).find(Boolean);
    expect(Number(census?.[1])).toBeGreaterThanOrEqual(1);
    const unread: string[] = [];
    await restGuard({ now, dir: tmp(), read: async () => null, send: vi.fn(async () => ({ ok: true })), log: (l) => unread.push(l) });
    expect(unread.some((l) => /^OUTPUT /.test(l))).toBe(false);
  });

  it("the note is signed by the seat that owns duty_rest_guard (Imani since 0410), from her own routed address", () => {
    const sql = readFileSync(join(__dirname, "..", "migrations", "0410_boss_offices_zora_imani.sql"), "utf8");
    const owner = /\('duty_rest_guard',\s*'[^']*',\s*'(emp_[a-z_]+)'/.exec(sql)?.[1];
    expect(owner).toBeTruthy();
    expect(SEAT_ADDRESSES[owner!]).toBe(REST_SENDER.toLowerCase());
  });

  it(`under ${REST_HOURS} active hours: no hold and no note`, async () => {
    const dir = tmp(); const send = vi.fn(async () => ({ ok: true }));
    const r = await restGuard({ now, dir, read: async () => typing(REST_HOURS - 1), send, log: () => {} });
    expect(r).toMatchObject({ code: 0, hours: 11, held: false, told: false });
    expect(send).not.toHaveBeenCalled();
    expect(restHoldActive({ dir, now })).toBe(false);
  });

  it(`at ${REST_HOURS}: one note from Imani a day, and the hold for the rest of that day only`, async () => {
    const dir = tmp(); const send = vi.fn(async () => ({ ok: true }));
    const first = await restGuard({ now, dir, read: async () => typing(REST_HOURS), send, log: () => {} });
    expect(first).toMatchObject({ code: 0, held: true, told: true });
    const again = await restGuard({ now: now + 3_600_000 - 120_000, dir, read: async () => typing(REST_HOURS + 1), send, log: () => {} });
    expect(again).toMatchObject({ held: true, told: false });
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0] as any)[0].subject).toBe("12 hours with Claude today");
    expect(restHoldActive({ dir, now })).toBe(true);
    expect(restHoldActive({ dir, now: at("2026-12-15", 4, 5) })).toBe(false);
  });

  it("logs it cannot read are unknown: a named stop, no hold, no note", async () => {
    const dir = tmp(); const send = vi.fn(async () => ({ ok: true }));
    const r = await restGuard({ now, dir, read: async () => null, send, log: () => {} });
    expect(r).toMatchObject({ code: 2, held: false, told: false });
    expect(send).not.toHaveBeenCalled();
  });

  it("a refused note is a named stop and is tried again next hour", async () => {
    const dir = tmp();
    const r = await restGuard({ now, dir, read: async () => typing(13), send: async () => ({ ok: false, error: "403" }), log: () => {} });
    expect(r.code).toBe(5);
    expect(existsSync(join(dir, `told-${day}`))).toBe(false);
    const send = vi.fn(async () => ({ ok: true }));
    await restGuard({ now: now + 3_000_000, dir, read: async () => typing(13), send, log: () => {} });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("the drain keeps asks while she rests, and never an answer to work she asked for", () => {
    const on = { active: () => true }; const off = { active: () => false };
    for (const kind of ["stopped", "could_not_do", "missing_secret", "stop:SEAT_OUT", "some_new_kind"]) expect(keptForRest({ kind }, on), kind).toBe(true);
    for (const kind of ["simone_result", "done#3", "done"]) expect(keptForRest({ kind }, on), kind).toBe(false);
    expect(keptForRest({ kind: "stopped" }, off)).toBe(false);
  });
});

describe("the Monday hours re-measure", () => {
  it("last week is Monday to Sunday before the run", () => {
    expect(lastWeek("2026-12-14")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(lastWeek("2026-12-16")[0]).toBe("2026-12-07");
  });

  it("a batch answer missing a line, or repeating one, is not read", () => {
    const ok = JSON.stringify({ items: [{ n: 1, area: "system", correction: true }, { n: 2, area: "brokerage", correction: false }] });
    expect(readBatch(ok, 2)).toEqual([{ area: "system", correction: true }, { area: "brokerage", correction: false }]);
    expect(readBatch(JSON.stringify({ items: [{ n: 1, area: "system", correction: true }] }), 2)).toBeNull();
    expect(readBatch(JSON.stringify({ items: [{ n: 1, area: "system", correction: true }, { n: 1, area: "system", correction: true }] }), 2)).toBeNull();
  });

  it("counts the week, reads meaning through the private reader, and says the baseline", async () => {
    const days = lastWeek("2026-12-14");
    const msgs = days.flatMap((d: string) => Array.from({ length: 10 }, (_, i) => ({ at: at(d, 9 + i), text: `msg ${d} ${i}` })));
    const outside = [{ at: at("2026-12-14", 5), text: "today, not last week" }];
    const reader = vi.fn(async (input: any) => {
      const n = input.source.split("\n").length;
      return { status: "ok", provider: "claude-seat", text: JSON.stringify({ items: Array.from({ length: n }, (_, i) => ({ n: i + 1, area: i % 2 ? "brokerage" : "system", correction: i % 5 === 0 })) }) };
    });
    const res = await hoursMeasure({ today: "2026-12-14", read: async () => [...msgs, ...outside], reader, now: at("2026-12-14", 5, 50) });
    expect(reader.mock.calls.every((c: any) => c[0].private === true && c[0].kind === 5)).toBe(true);
    expect(res.code).toBe(0);
    expect(res.count).toBe(70);
    expect(res.lines![0]).toMatch(/^Last week \(Mon, Dec 7 to Sun, Dec 13\): 10 typed messages a day \(baseline about 180, 20–30 Nov\), typing in 10 different hours a day/);
    expect(res.lines![1]).toMatch(/^Corrections: \d+% of your messages \(baseline 19%; the target is under 10%\)\.$/);
    expect(res.lines![2]).toMatch(/^Where they went: (Running the AI system itself|Spry Ventures) \d+%, /);
  });

  it("unreadable logs stop with no section; no reader answering keeps the counts and says not read", async () => {
    expect(await hoursMeasure({ today: "2026-12-14", read: async () => null })).toMatchObject({ code: 2, lines: null });
    const days = lastWeek("2026-12-14");
    const res = await hoursMeasure({ today: "2026-12-14", read: async () => [{ at: at(days[0]!, 10), text: "a" }], reader: async () => ({ status: "unavailable" }) as any, now: at("2026-12-14", 6) });
    expect(res.code).toBe(3);
    expect(res.lines!.join(" ")).toMatch(/not read this week/);
  });

  it("an empty week is said, and is a named stop (the reader may be missing her sessions)", async () => {
    const res = await hoursMeasure({ today: "2026-12-14", read: async () => [], now: at("2026-12-14", 6) });
    expect(res.code).toBe(4);
    expect(res.lines![0]).toMatch(/no typed messages were found/);
    expect(hoursLines({ days: lastWeek("2026-12-14"), messages: [], labels: [] })).toHaveLength(1);
  });
});
