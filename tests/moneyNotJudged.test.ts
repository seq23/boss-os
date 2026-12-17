/**
 * MONEY IS NOT JUDGED BEFORE 1 JUL 2027 (owner, 4 Dec 2026: "do not judge money until after 1H of 2027").
 * Every row of the real Scorecard manifest is judged with its money floors far below their floor on every
 * Monday from now to 30 Jun 2027: none may switch to version B, pause or raise an alarm because of money.
 * The numbers are still read and shown. From 1 Jul 2027 money is judged again.
 */
import { describe, expect, it } from "vitest";
import manifest from "../src/shared/boss/scorecard/manifest.json";
import { judge, judgesMoney, alarmTargets, MONEY_JUDGED_FROM, addDays } from "../src/shared/boss/scorecard/scorecard.mjs";

type Row = (typeof manifest.rows)[number] & Record<string, any>;
const rows = manifest.rows as Row[];
const RED = ["Trying version B", "Pause proposed", "Paused"];
// A reading far past any activity floor, and money at zero.
const reading = (row: Row) => {
  const r: Record<string, { raw: number }> = {};
  for (const k of ["first", "real"] as const) r[k] = { raw: judgesMoney(row[k]) ? 0 : 1e9 };
  return r;
};
const mondays = (() => {
  const out: string[] = [];
  for (let d = "2026-12-07"; d < MONEY_JUDGED_FROM; d = addDays(d, 7)) out.push(d);
  return [...out, "2027-06-30"];
})();

describe("money is read but never judged before 1 Jul 2027", () => {
  it("the rows she named read money on at least one floor", () => {
    for (const id of ["industry-guides-leads", "kdp-batch1-keepmyproof", "kdp-batch1-aplayermode", "kdp-batch1-time2read", "kdp-batch1-wedding", "kdp-batch1-uscisexam"]) {
      const row = rows.find((r) => r.id === id)!;
      expect(row, id).toBeTruthy();
      expect(judgesMoney(row.real), id).toBe(true);
      expect(judgesMoney(row.first), id).toBe(false);
    }
  });

  it("floors that count money through a generic reader say so, and are held too (independent review, 16 Dec 2026)", () => {
    const flagged: Record<string, Array<"first" | "real">> = {
      "growth-director": ["real"], "dw-full-plan-card": ["first", "real"], "ap-credit-starter": ["real"], "keepmyproof-app": ["first", "real"],
      "ap-threads": ["real"], "t2r-parent-signups": ["real"], "ap-phone-app": ["first", "real"], "dw-phone-app": ["first", "real"],
    };
    for (const [id, keys] of Object.entries(flagged)) {
      const row = rows.find((r) => r.id === id)!;
      expect(row, id).toBeTruthy();
      for (const k of keys) expect(judgesMoney(row[k]), `${id} ${k}`).toBe(true);
    }
    expect(judgesMoney({ reader: "d1", label: "paid orders", money: true } as any)).toBe(true);
    expect(judgesMoney({ reader: "d1", label: "paid orders" } as any)).toBe(false); // the reader alone cannot tell: the flag does
  });

  it("no row of the manifest turns red on money on any Monday before 1 Jul 2027", () => {
    const moneyRows = rows.filter((r) => judgesMoney(r.first) || judgesMoney(r.real));
    expect(moneyRows.length).toBeGreaterThanOrEqual(6);
    for (const row of moneyRows) {
      for (const today of mondays) {
        // A fresh record, and one already on version B for a missed money floor.
        for (const record of [null, { start: row.start, bOn: addDays(today, -40), missed: "real" }]) {
          const res = judge({ row, record, reading: reading(row), today, defaults: manifest.defaults });
          expect(RED, `${row.id} ${today} ${res.note}`).not.toContain(res.state);
          expect(res.actions, `${row.id} ${today}`).toEqual([]);
        }
      }
    }
  });

  it("the money numbers are still read and shown", () => {
    const row = rows.find((r) => r.id === "spry-kdp")!; // both floors read money
    const res = judge({ row, record: null, reading: { first: { raw: 3 }, real: { raw: 2 } }, today: "2027-03-01", defaults: manifest.defaults });
    expect(res.state).toBe("Too early");
    expect(res.note).toMatch(/Money is not judged until 1 Jul/);
    expect(res.values.real.value).toBe(2);
  });

  it("an On-track row is never an alarm target on its money floor before the day", () => {
    const row = rows.find((r) => r.id === "industry-guides-leads")!;
    const state = { rows: { [row.id]: { state: "On track", record: { start: row.start, history: [] } } } };
    const targets = alarmTargets([row], state, "2027-02-01");
    expect(targets.map((t: any) => t.key)).not.toContain("real");
  });

  it("from 1 Jul 2027 a missed money floor is judged again (the boundary)", () => {
    const row = rows.find((r) => r.id === "industry-guides-leads")!;
    const res = judge({ row, record: null, reading: reading(row), today: MONEY_JUDGED_FROM, defaults: manifest.defaults });
    expect(res.state).toBe("Trying version B");
    const dayBefore = judge({ row, record: null, reading: reading(row), today: addDays(MONEY_JUDGED_FROM, -1), defaults: manifest.defaults });
    expect(dayBefore.state).toBe("On track");
  });
});
