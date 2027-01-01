import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { composePersonalPrompt } from "../../src/worker/boss/duties/briefingGrade";
import { lastIssueNotes } from "../../src/worker/boss/duties/briefingReader";
import { deliverSignals, MAX_SIGNALS, readSignals } from "../../src/worker/boss/duties/researchSignals";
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
    expect(refused).toEqual(["a: SIGNAL_INCOMPLETE", "b: NO_SUCH_DEPARTMENT", "c: NO_SUCH_BUSINESS", "d: BUSINESS_NOT_LIVE", "e: NO_SOURCE",
      "f: NO_SOURCE", "g: NO_REVIEW_DATE", "h: NO_REVIEW_DATE", "untitled: SIGNAL_INCOMPLETE"]);
  });
  it("sends at most three, and nothing on a quiet day", () => {
    expect(readSignals(Array.from({ length: 6 }, (_, i) => sig({ title: `t${i}` })), SOURCES, DAY).signals).toHaveLength(MAX_SIGNALS);
    for (const quiet of [[], null, undefined, "none", {}]) expect(readSignals(quiet, SOURCES, DAY)).toEqual({ signals: [], refused: [] });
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
    expect(await send([sig({ title: "TEST same thing said again" })])).toMatchObject({ sent: [], refused: ["TEST same thing said again: ALREADY_SENT"] });
    expect((await send([sig({ source: 2 })])).sent).toHaveLength(1);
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
