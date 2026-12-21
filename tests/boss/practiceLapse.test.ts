import { env } from "cloudflare:test";
import CONTRACT from "../../docs/boss/A_PLAYER_MODE_OS_CONTRACT.md?raw";
import SENDER from "../../scripts/ops/practice-nudges.mjs?raw";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson, all, insertApproval } from "./helpers";
import {
  lapseTier, lapseVerdict, lapseNotice, lastMorningGate, missedMornings, GATE_COUNT_FROM, goalLine, middayNotice, dueNudges, markNudgeSent, recordEngagement, daysBetween,
} from "../../src/worker/boss/practice/lapse";
import { LINES, BANNED_WORDS } from "../../src/worker/boss/practice/lines";
import { LAWS, COMMITMENTS } from "../../src/worker/boss/today/faculty";
import { cleanGateItems, GATE_DEFAULTS } from "../../src/worker/boss/today/list";
import { ancestralUrgent } from "../../src/worker/boss/practice/ancestralUrgent";
import { dayIdInZone } from "../../src/shared/boss/timezone";

/**
 * THE TOUGH-LOVE EMAILS AND THE NEW TODAY (owner, 31 Oct 2026).
 *
 *   "when i go on long streaks of not opening the boss os app and not doing coaching and not hitting
 *    my gates u should email me … remind me in some clever way that being a A player requires
 *    discipline. I need tough love sometimes and reminders to be consistent."
 *
 * Pinned here: the ladder's thresholds, at most one a day, the reset the moment she engages, nothing
 * she says stored, the line bank (≥20 lines, never body, weight, food or cruelty, no clichés), her
 * own words quoted verbatim, and Today's one list with its one count.
 */

// 10:30 and 08:30 Central on Tuesday 3 Nov 2026 (CST, UTC-6).
const AT_1030 = Date.UTC(2026, 10, 3, 16, 30);
const AT_0830 = Date.UTC(2026, 10, 3, 14, 30);
const TODAY = dayIdInZone(AT_1030);
const minus = (n: number) => dayIdInZone(AT_1030 - n * 86_400_000);
const ORIGIN = "https://boss.example";

async function clean() {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM practice_engagement`),
    env.DB.prepare(`DELETE FROM practice_nudges`),
    env.DB.prepare(`DELETE FROM today_ticks`),
    env.DB.prepare(`DELETE FROM gate_templates`),
    env.DB.prepare(`DELETE FROM gate_days`),
    env.DB.prepare(`UPDATE days SET morning_completed_at = NULL, midday_completed_at = NULL, night_completed_at = NULL`),
  ]);
}
const engagedOn = (day: string, kind = "app_open") =>
  env.DB.prepare(`INSERT INTO practice_engagement (day_id, kind, first_at, last_at) VALUES (?,?,1,1)`).bind(day, kind).run();

describe("the lapse ladder", () => {
  beforeEach(clean);

  const gateClosedOn = (day: string, gate = "morning") =>
    env.DB.prepare(`INSERT INTO days (id, date_ts, created_at, ${gate}_completed_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET ${gate}_completed_at = excluded.${gate}_completed_at`)
      .bind(day, Date.parse(`${day}T12:00:00Z`), 1, 2).run();
  const lapses = async (at: number) => (await dueNudges(env as any, ORIGIN, at)).due.filter((d) => d.kind === "lapse");

  it("climbs on the first missed morning, day 2, day 4, day 7 and every 3 days after, and nowhere else", () => {
    const got = Array.from({ length: 17 }, (_, i) => [i, lapseTier(i)] as const).filter(([, t]) => t);
    expect(got).toEqual([[1, "first"], [2, "firm"], [4, "tough"], [7, "hard"], [10, "hard"], [13, "hard"], [16, "hard"]]);
    expect(daysBetween("2026-10-30", "2026-11-01")).toBe(2);
  });

  it("waits for mid-morning, Central, and never goes at night", () => {
    expect(lapseVerdict(AT_0830, minus(1)).due).toBe(false);
    expect(lapseVerdict(AT_1030, minus(1))).toMatchObject({ due: true, tier: "first", streak_days: 1 });
    expect(lapseVerdict(AT_1030 + 12 * 3_600_000, minus(1)).due).toBe(false);
  });

  it("is its own email, once a day: a claimed send that failed is tried again, a sent one never is", async () => {
    const at = Date.parse("2027-03-10T16:30:00Z"); // 10:30 Central, after the count began
    await gateClosedOn("2027-03-09");
    const first = await lapses(at);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ tier: "first", streak_days: 1, day: "2027-03-10" });
    expect(await lapses(at + 600_000)).toHaveLength(1);
    await markNudgeSent(env as any, "2027-03-10", "lapse");
    expect(await lapses(at + 1_200_000)).toEqual([]);
    // And once today's gate is closed, nothing is due however early in the morning it was asked.
    await env.DB.prepare(`DELETE FROM practice_nudges`).run();
    await gateClosedOn("2027-03-10");
    expect(await lapses(at + 1_800_000)).toEqual([]);
    await env.DB.prepare(`DELETE FROM days WHERE id >= '2027-01-01'`).run();
  });

  it("only a closed MORNING gate stops it: not an app open, a coach talk or another gate", async () => {
    await gateClosedOn(minus(2));
    const base = await lastMorningGate(env as any);
    await recordEngagement(env as any, "app_open", AT_1030 - 3_600_000);
    await recordEngagement(env as any, "coach_morning", AT_1030 - 3_600_000);
    await gateClosedOn(minus(1), "night");
    expect(await lastMorningGate(env as any)).toBe(base);
    const later = "2099-01-05";
    await gateClosedOn(later);
    expect(await lastMorningGate(env as any)).toBe(later);
    expect(lapseVerdict(Date.parse(`${later}T16:30:00Z`), later)).toMatchObject({ due: false, streak_days: 0 });
    await env.DB.prepare(`DELETE FROM days WHERE id = ?`).bind(later).run();
  });

  it("with no gate closed for months it counts from the day the email began, and the morning email's block says the same number", async () => {
    await gateClosedOn("2026-09-01");
    expect(await lastMorningGate(env as any)).toBe(GATE_COUNT_FROM);
    expect(missedMornings(GATE_COUNT_FROM, "2026-12-21")).toBe(8);
    expect(missedMornings("2026-12-21", "2026-12-21")).toBe(0);
    const r = await apiJson("/api/practice/lapse-line");
    expect(r.status).toBe(200);
    expect(r.body.data.missed).toBe(missedMornings(GATE_COUNT_FROM, dayIdInZone(Date.now())));
  });

  it("stores THAT she talked to the coach, never what she said", async () => {
    const marker = `zq-${Math.random().toString(36).slice(2)}-my-private-words`;
    // An exit phrase is a talk that happened, and reaches no model.
    const r = await apiJson("/api/today/coaching/turn", { method: "POST", body: { text: "I'm ready", turn: 1, phase: "evening" } });
    expect(r.status).toBe(200);
    // And words that would go to a model: with consent, whatever the model does, nothing keeps them.
    await apiJson("/api/today/coaching/consent", { method: "POST", body: { backend_id: "bk_workers_ai" } });
    await apiJson("/api/today/coaching/turn", { method: "POST", body: { text: marker, turn: 1 } }).catch(() => null);

    const kinds = (await all<{ kind: string }>(`SELECT kind FROM practice_engagement ORDER BY kind`)).map((k) => k.kind);
    expect(kinds).toContain("coach_evening");
    expect((await all<{ name: string }>(`PRAGMA table_info(practice_engagement)`)).map((c) => c.name)).toEqual(["day_id", "kind", "first_at", "last_at"]);
    const tables = await all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'`);
    expect(tables.length).toBeGreaterThan(50); // Rule 0: the scan read the database
    const holding: string[] = [];
    for (const t of tables) {
      const rows = await all(`SELECT * FROM "${t.name}"`).catch(() => []);
      if (JSON.stringify(rows).includes(marker)) holding.push(t.name);
    }
    expect(holding, "tables holding her coaching words").toEqual([]);
    await env.DB.prepare(`DELETE FROM coaching_consent`).run();
  });
});

describe("the line bank and the email", () => {
  const every = Object.values(LINES).flat();
  const banned = (text: string) => BANNED_WORDS.filter((w) => new RegExp(`\\b${w.replace(/\s+/g, "\\s+")}\\b`, "i").test(text));

  it("holds at least 20 lines, at least 6 a tier, none repeated", () => {
    expect(every.length).toBeGreaterThanOrEqual(20);
    for (const t of ["first", "firm", "tough", "hard"] as const) expect(LINES[t].length).toBeGreaterThanOrEqual(6);
    expect(new Set(every).size).toBe(every.length);
  });

  it("never says a word about body, weight or food, never shames, never reaches for a hustle cliché", () => {
    expect(BANNED_WORDS).toEqual(expect.arrayContaining(["keto", "weight", "body", "food", "diet", "lazy", "pathetic", "hustle", "grind"]));
    const hits = every.flatMap((l) => banned(l).map((w) => `${w}: ${l}`));
    expect(hits).toEqual([]);
  });

  it("quotes HER words verbatim: every commitment is still in her contract, every law in faculty.ts", () => {
    const contract = String(CONTRACT);
    for (const c of COMMITMENTS) expect(contract).toContain(`**${c.title}** = ${c.text}`);
    const theirs = [...LAWS.map((l) => l.text), ...COMMITMENTS.map((c) => c.text[0]!.toUpperCase() + c.text.slice(1))];
    for (const [tier, streak] of [["first", 1], ["firm", 2], ["tough", 4], ["hard", 7], ["hard", 10]] as const) {
      for (const day of ["2026-11-03", "2026-11-04"]) {
        const n = lapseNotice(tier, streak, day, ORIGIN, { decide: 3, owed: 1 });
        const all = [n.subject, n.happened, ...n.details, n.decide[0]!.title, n.decide[0]!.body].join(" ");
        const quoted = /"(.+)"$/.exec(n.details[n.details.length - 1]!)?.[1];
        expect(theirs, `${tier}: the quote is hers`).toContain(quoted);
        expect(LINES[tier]).toContain(n.details[0]);
        expect(all).toContain(goalLine());
        expect(all).toContain("3 decisions and 1 reply");
        if (streak > 1) expect(n.happened).toContain(String(streak));
        // One thing to do, and it works from the email with no login.
        expect(n.decide).toHaveLength(1);
        expect(n.decide[0]!.buttons).toHaveLength(1);
        expect(n.decide[0]!.buttons[0]!.url).toBe(`${ORIGIN}/?view=gate&gate=morning`);
        expect(n.decide[0]!.body).toContain('reply "gate done"');
        expect(banned(all)).toEqual([]);
        // What is waiting is said only when it was read.
        expect(lapseNotice(tier, streak, day, ORIGIN).details.join(" ")).not.toMatch(/Waiting on you/);
      }
    }
    expect(middayNotice(LAWS[3]!, ORIGIN).decide[0]!.buttons[0]!.url).toBe(`${ORIGIN}/?view=gate&gate=midday`);
  });

  it("counts what waits by the morning email's own rule: a failed payment or an invitation is never called a reply (21 Dec 2026)", async () => {
    const at = Date.parse("2026-12-22T16:05:00Z"); // 10:05 CT, a day-10 morning
    const row = (id: string, title: string, key: string | null = null) => ({ id, title, key });
    const payload = { decide: [], still_yours: [row("decide-a1", "Dana Example answered Camille's email", "reply:pnp:1"), row("decide-a2", "Example TV could not take a payment"), row("decide-a3", "Go? call", "invite:i1:first"), row("decide-a4", "Renew example.com?")] };
    await env.DB.prepare(`INSERT OR REPLACE INTO morning_digests (day, payload, sent_at, created_at, updated_at) VALUES ('2026-12-22', ?, NULL, ?, ?)`).bind(JSON.stringify(payload), at, at).run();
    const n = (await dueNudges(env as any, ORIGIN, at)).due.find((d) => d.kind === "lapse")!;
    expect(n.notice.details.join(" ")).toContain("Waiting on you and nobody else: 1 reply and 3 other things, in this morning's email.");
  });

  it("goes to her only: the Mac sender addresses OWNER_TO and nothing else", () => {
    const src = String(SENDER);
    expect(src).toMatch(/to: OWNER_TO/);
    expect(src).not.toMatch(/notice\.to|\bcc\b|\bbcc\b/);
  });
});

describe("Today's one list", () => {
  beforeEach(clean);

  it("opens on the Morning gate, ends on the Night gate, and its count is the rows that need her", async () => {
    const appr = await insertApproval({ title: "Approve the example letter" });
    const r = await apiJson("/api/practice/list");
    expect(r.status).toBe(200);
    const rows = r.body.data.rows as { key: string; needs_you: boolean }[];
    expect(rows[0]!.key).toBe("gate:morning");
    expect(rows[rows.length - 1]!.key).toBe("gate:night");
    expect(rows.map((x) => x.key)).toContain("gate:midday");
    expect(rows.map((x) => x.key)).toContain(`approval:${appr}`);
    expect(r.body.data.needs_you).toBe(rows.filter((x) => x.needs_you).length);
    expect(r.body.data.needs_you).toBeGreaterThanOrEqual(1);
    await env.DB.prepare(`DELETE FROM approvals WHERE id = ?`).bind(appr).run();
  });

  it("ticks an item and keeps the time; the law's tick is one tick wherever it is pressed", async () => {
    const t = await apiJson("/api/practice/tick", { method: "POST", body: { key: "morning:law" } });
    expect(t.body.data.ticks["morning:law"]).toBeGreaterThan(0);
    const undo = await apiJson("/api/practice/tick", { method: "POST", body: { key: "morning:law", done: false } });
    expect(undo.body.data.ticks["morning:law"]).toBeUndefined();
    expect((await apiJson("/api/practice/tick", { method: "POST", body: { key: "DROP TABLE" } })).status).toBe(400);
  });

  it("keeps the default gates, lets her save her own as the default, and never loses a required item", async () => {
    // Today v4 (owner, 31 Oct 2026): gratitude, meditation, movement, medicine, the blood pressure tea,
    // then morning coaching ALWAYS last. Food left the Midday gate for its own 15:00 row.
    expect(GATE_DEFAULTS.morning.map((i) => i.kind)).toEqual(["gratitude", "practice", "move", "water", "bp_tea", "agree", "coach"]);
    expect(GATE_DEFAULTS.midday.map((i) => i.kind)).toEqual(["water_mid", "stand", "law_check", "what_changed"]);
    expect(GATE_DEFAULTS.night.map((i) => i.kind)).toEqual(["coach_evening", "floors", "attention", "law_reflect", "grateful", "tomorrow"]);
    const cleaned = cleanGateItems("morning", [{ key: "law" }, { key: "custom:abcd1234", label: "Light the candle" }]);
    expect(Array.isArray(cleaned) && cleaned.map((i) => i.key)).toEqual(["law", "custom:abcd1234", "agree"]);

    const saved = await apiJson("/api/practice/gates/morning", { method: "PUT", body: { scope: "default", items: [{ key: "law" }, { key: "water" }] } });
    const gate = saved.body.data.rows.find((x: any) => x.key === "gate:morning").gate;
    expect(gate.is_default).toBe(false);
    expect(gate.saved_default).toBe(true);
    expect(gate.items.map((i: any) => i.key)).toEqual(["law", "water", "agree"]);
    const reset = await apiJson("/api/practice/gates/morning", { method: "PUT", body: { scope: "reset" } });
    expect(reset.body.data.rows.find((x: any) => x.key === "gate:morning").gate.is_default).toBe(true);
  });

  it("records an app open as a day and a time, nothing more", async () => {
    expect((await apiJson("/api/practice/opened", { method: "POST", body: {} })).status).toBe(200);
    const rows = await all<{ kind: string }>(`SELECT kind FROM practice_engagement`);
    expect(rows.map((x) => x.kind)).toEqual(["app_open"]);
  });
});

describe("the ancestral hour, dangerously close", () => {
  // 31 Oct 2026 is the last day of the month; Central is UTC-5 (CDT) that day.
  const at = (h: number, m = 0) => Date.UTC(2026, 9, 31, h + 5, m);
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM ancestral_hour_reminders`),
      env.DB.prepare(`DELETE FROM ancestor_entries WHERE month = '2026-10'`),
      env.DB.prepare(`DELETE FROM practice_nudges`),
    ]);
  });

  it("sends one short urgent email on the last day from 6pm Central while the hour is not done", async () => {
    expect(await ancestralUrgent(env as any, at(17, 30), ORIGIN)).toEqual([]);
    const due = await ancestralUrgent(env as any, at(18, 10), ORIGIN);
    expect(due).toHaveLength(1);
    expect(due[0]!.kind).toBe("ancestral_urgent");
    expect(due[0]!.notice.subject).toMatch(/hours left in October/);
    expect(await ancestralUrgent(env as any, Date.UTC(2026, 9, 30, 23, 30), ORIGIN)).toEqual([]); // not the last day
  });

  it("reuses the reminder's Done tap, stays quiet when that reminder just went, and stops once done", async () => {
    await env.DB.prepare(`INSERT INTO ancestral_hour_reminders (day, month, kind, tap_token, claimed_at, sent_at, created_at) VALUES ('2026-10-31','2026-10','last','ancTESTTOKENabcdefghijklmnop',1,?,1)`).bind(at(10)).run();
    const due = await ancestralUrgent(env as any, at(18, 10), ORIGIN);
    expect(due[0]!.notice.decide[0]!.buttons[0]!.url).toBe(`${ORIGIN}/tap/ancTESTTOKENabcdefghijklmnop?do=done`);
    await env.DB.prepare(`UPDATE ancestral_hour_reminders SET sent_at = ?`).bind(at(18, 5)).run();
    expect(await ancestralUrgent(env as any, at(18, 20), ORIGIN)).toEqual([]);
    await env.DB.prepare(`UPDATE ancestral_hour_reminders SET sent_at = ?`).bind(at(10)).run();
    await env.DB.prepare(`INSERT INTO ancestor_entries (id, ts, month, who, relation, kind, minutes, note, created_at) VALUES ('anc_t1', 1, '2026-10', 'My ancestors', NULL, 'ritual', 60, 'test', 1)`).run();
    expect(await ancestralUrgent(env as any, at(19), ORIGIN)).toEqual([]);
  });

  it("goes once: the claim table holds one per day", async () => {
    const first = await dueNudges(env as any, ORIGIN, at(18, 10), (e, t) => ancestralUrgent(e, t, ORIGIN));
    expect(first.due.filter((d) => d.kind === "ancestral_urgent")).toHaveLength(1);
    await markNudgeSent(env as any, "2026-10-31", "ancestral_urgent");
    const again = await dueNudges(env as any, ORIGIN, at(18, 40), (e, t) => ancestralUrgent(e, t, ORIGIN));
    expect(again.due.filter((d) => d.kind === "ancestral_urgent")).toEqual([]);
  });
});
