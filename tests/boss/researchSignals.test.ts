import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { composePersonalPrompt } from "../../src/worker/boss/duties/briefingGrade";
import { lastIssueNotes } from "../../src/worker/boss/duties/briefingReader";
import { deliverSignals, MAX_SIGNALS, readSignals, recentSignalLines, SIGNAL_REPEAT_DAYS } from "../../src/worker/boss/duties/researchSignals";
import { DEPARTMENTS } from "../../src/shared/boss/departments.mjs";
import { mapEntries } from "../../src/shared/boss/businessMap.mjs";

/** Camille's signals reach whoever should act on them, once (1 Jan 2027). Every headline below is invented. */
const DAY = "2027-01-04";
const NOW = Date.UTC(2027, 0, 4, 12);
const businesses = (mapEntries() as unknown as Array<Record<string, string>>).filter((e) => e.kind === "business");
const LIVE = businesses.find((b) => b.status === "live")!.label;
const OFF = businesses.find((b) => b.status !== "live")!.label;
const SOURCES = [{ url: "https://example.com/a" }, { url: "https://example.com/b" }, { name: "no link" }];
const sig = (over: Record<string, unknown> = {}) => ({
  title: "TEST a browser drops a feature our pages use", business: LIVE, department: "engineering", why: "pages could break",
  against: "the change may slip", action: "check the pages", confidence: "high", review_by: "2027-01-11", source: 1, ...over,
});
const send = (signals: unknown, now = NOW) =>
  deliverSignals(env as never, { signals, sources: SOURCES, forDay: DAY, taskId: "tsk_report_test", now });
const task = async (id: string) => (await env.DB.prepare("SELECT employee_id, title, input, intake_kind, status FROM tasks WHERE id = ?").bind(id).first<Record<string, string>>())!;
const clear = () => env.DB.prepare("DELETE FROM tasks WHERE title LIKE 'Signal for %'").run().catch(() => env.DB.prepare("UPDATE tasks SET created_at = 0 WHERE title LIKE 'Signal for %'").run());

beforeEach(clear);
afterEach(clear);

describe("which signals are worth sending", () => {
  it("keeps a whole one and refuses each bad one by name", () => {
    const { signals, refused } = readSignals([
      sig(), sig({ title: "a", why: "" }), sig({ title: "b", department: "marketing" }), sig({ title: "c", business: "Nobody Inc" }),
      sig({ title: "d", business: OFF }), sig({ title: "e", source: 3 }), sig({ title: "f", source: 99 }),
      sig({ title: "g", review_by: "soon" }), sig({ title: "h", review_by: "2026-12-31" }), null,
    ], SOURCES, DAY);
    expect(signals.map((s) => [s.owner, s.source_url])).toEqual([["emp_repo", "https://example.com/a"]]);
    expect(refused).toEqual(["2: SIGNAL_INCOMPLETE", "3: NO_SUCH_DEPARTMENT", "4: NO_SUCH_BUSINESS", "5: BUSINESS_NOT_LIVE", "6: NO_SOURCE",
      "7: NO_SOURCE", "8: NO_REVIEW_DATE", "9: NO_REVIEW_DATE", "10: SIGNAL_INCOMPLETE"]);
  });
  it("sends at most three, and nothing on a quiet day", () => {
    expect(readSignals(Array.from({ length: 6 }, (_, i) => sig({ title: `t${i}` })), SOURCES, DAY).signals).toHaveLength(MAX_SIGNALS);
    for (const quiet of [[], null, undefined, "none", {}]) expect(readSignals(quiet, SOURCES, DAY)).toEqual({ signals: [], refused: [] });
  });
  it("finds every live business by the name her file shows, cut to 80 characters, and no agent passes as one", () => {
    const live = businesses.filter((b) => b.status === "live");
    expect(live.some((b) => b.label!.length > 80)).toBe(true);
    for (const b of live) expect(readSignals([sig({ business: b.label!.slice(0, 80) })], SOURCES, DAY).refused, b.label).toEqual([]);
    const agents = (mapEntries() as unknown as Array<Record<string, string>>).filter((e) => e.kind === "agent" && e.status === "live");
    expect(agents.length).toBeGreaterThan(0);
    for (const a of agents) expect(readSignals([sig({ business: a.label })], SOURCES, DAY).refused, a.label).toEqual(["1: NO_SUCH_BUSINESS"]);
  });
  it("takes every person's name out of every field, and refuses text marked confidential without repeating it", () => {
    const names = { title: "TEST Jennifer Morgan backs a browser rule", why: "Jennifer Morgan told us", against: "Robert Ellis disagrees", action: "ask Jennifer Morgan" };
    const [s] = readSignals([sig(names)], SOURCES, DAY).signals;
    expect(JSON.stringify(s)).not.toMatch(/Jennifer|Morgan|Robert|Ellis/);
    expect(s!.title).toContain("a named person backs a browser rule");
    // A company the public headline names keeps its name; a person it does not name still loses theirs.
    const [firm] = readSignals([sig({ title: "TEST Charles Schwab opens a desk", why: "Jennifer Morgan told us" })], [{ url: "https://example.com/a", name: "Charles Schwab opens a secondaries desk" }], DAY).signals;
    expect(firm!.title).toBe("TEST Charles Schwab opens a desk");
    expect(firm!.why).toBe("a named person told us");
    // Judged whole: a headline that shares one word with a private person never keeps half their name.
    for (const [headline, why, reads] of [["Morgan Stanley opens a secondaries desk", "Jennifer Morgan told us", "a named person told us"], ["Charles Schwab opens a desk", "Robert Charles passed on this", "a named person passed on this"], ["Charles Schwab's desk opens", "Charles Schwab opens a desk", "Charles Schwab opens a desk"]])
      expect(readSignals([sig({ why })], [{ url: "https://example.com/a", name: headline }], DAY).signals[0]!.why).toBe(reads);
    for (const field of ["title", "why", "against", "action"]) expect(readSignals([sig({ [field]: "x <!-- confidential --> y" })], SOURCES, DAY)).toEqual({ signals: [], refused: ["1: PRIVATE_TEXT"] });
  });
});

describe("each signal becomes one decision for the right person", () => {
  it("goes to the department's owner, as a decision, whatever words the headline uses", async () => {
    const { sent } = await send([sig({ title: "TEST shares in a repo host fall, deploy paused" })]);
    expect(sent).toHaveLength(1);
    const t = await task(sent[0]!);
    expect(t.employee_id).toBe("emp_repo");
    expect(t.intake_kind).toBe("decision_support");
    expect(t.status).not.toBe("awaiting_approval");
    const input = JSON.parse(t.input!);
    expect(input.prompt).toContain("ACT, DEFER, REJECT or HOLD");
    expect(input.repo_change).toBeUndefined();
  });
  it("is never sent twice for the same source and department, but a later development is", async () => {
    expect((await send([sig()])).sent).toHaveLength(1);
    expect(await send([sig({ title: "TEST same thing said again" })])).toMatchObject({ sent: [], refused: ["1: ALREADY_SENT"] });
    expect((await send([sig({ source: 2 })])).sent).toHaveLength(1);
  });
  it("knows the same page behind a tracking tail, asks a second department, and may ask again after the wait", async () => {
    await send([sig()]);
    const tail = (day: string, now: number, over = {}) => deliverSignals(env as never, { signals: [sig({ review_by: "2027-03-01", ...over })], sources: [{ url: "https://example.com/a?utm_source=x#top" }], forDay: day, taskId: "t", now });
    expect((await tail("2027-01-05", NOW)).refused).toEqual(["1: ALREADY_SENT"]);
    expect((await tail("2027-01-05", NOW, { department: "growth" })).sent).toHaveLength(1);
    const later = Date.now() + (SIGNAL_REPEAT_DAYS + 1) * 86_400_000;
    expect((await tail("2027-01-25", later)).sent).toHaveLength(1);
  });
  it("sends three in one day however many times the morning is delivered", async () => {
    const many = (from: number) => deliverSignals(env as never, { signals: [0, 1].map((i) => sig({ title: `TEST ${from + i}`, source: i + 1 })), sources: [{ url: `https://example.com/${from}` }, { url: `https://example.com/${from + 1}` }], forDay: DAY, taskId: "t", now: NOW });
    expect((await many(10)).sent).toHaveLength(2);
    expect(await many(20)).toMatchObject({ sent: [expect.any(String)], refused: ["2: OVER_THE_LIMIT"] });
  });
  it("is private and carries the briefing's stamp, so finishing it never emails her", async () => {
    const { sent } = await send([sig()]);
    const t = (await env.DB.prepare("SELECT sensitivity, input FROM tasks WHERE id = ?").bind(sent[0]!).first<Record<string, string>>())!;
    expect(t.sensitivity).toBe("private");
    expect(JSON.parse(t.input!).duty_id).toBe("duty_exec_intel");
  });
  it("goes to Simone when the owner works only in the trading lane, and says why", async () => {
    const dept = DEPARTMENTS.find((d) => d.owner === "emp_risk")!;
    const t = await task((await send([sig({ department: dept.id })])).sent[0]!);
    expect(t.employee_id).toBe("emp_chief");
    expect(JSON.parse(t.input!).prompt).toContain("works only in the trading lane");
  });
  it("leaves a line every morning, warns when the writer left the list out, and never logs a headline", async () => {
    const last = async () => (await env.DB.prepare("SELECT level, detail FROM system_events WHERE event = 'research_signals' ORDER BY ts DESC, rowid DESC LIMIT 1").first<Record<string, string>>())!;
    await send([]);
    expect(await last()).toMatchObject({ level: "info", detail: expect.stringContaining('"named":0') });
    await send(undefined);
    expect(await last()).toMatchObject({ level: "warn", detail: expect.stringContaining("FIELD_MISSING") });
    await send([sig({ title: "TEST secret headline", why: "" })]);
    expect((await last()).detail).toContain("1: SIGNAL_INCOMPLETE");
    expect((await last()).detail).not.toContain("secret headline");
  });
  it("goes to Simone when the owner is switched off, and says so", async () => {
    const { sent } = await send([sig({ department: "growth" })]);
    const t = await task(sent[0]!);
    expect(t.employee_id).toBe("emp_chief");
    expect(JSON.parse(t.input!).prompt).toContain("Noelle is off");
  });
  it("never throws when the database is down, so the briefing still lands", async () => {
    const broken = { ...env, DB: { prepare() { throw new Error("down"); } } };
    const r = await deliverSignals(broken as never, { signals: [sig()], sources: SOURCES, forDay: DAY, taskId: "t", now: NOW });
    expect(r.sent).toEqual([]);
    expect(r.refused[0]).toContain("NOT_ADMITTED");
  });
});

describe("the writer knows the rules", () => {
  it("is told to keep her file's people and figures out, and told when the sent list could not be read", async () => {
    expect(composePersonalPrompt()).toContain("name no person, client, investor, deal size or figure");
    expect((await recentSignalLines({ DB: { prepare() { throw new Error("down"); } } } as never, DAY)).join()).toContain("could not be read");
  });
  it("is given every department and told what was already sent", async () => {
    const p = composePersonalPrompt();
    for (const d of DEPARTMENTS) expect(p).toContain(`${d.id} (`);
    await send([sig()], Date.now());
    await env.DB.prepare("INSERT OR REPLACE INTO executive_reports (id, day_id, generated_at, status, summary, sections, gaps, sources) VALUES ('xrp_sig_test', '2026-12-30', 0, 'complete', 's', '[]', '[]', '[]')").run();
    const today = new Date().toISOString().slice(0, 10);
    expect(await lastIssueNotes(env as never, today > "2026-12-30" ? today : DAY)).toContain("Signal already sent to engineering: TEST a browser");
    await env.DB.prepare("DELETE FROM executive_reports WHERE id = 'xrp_sig_test'").run();
  });
});
