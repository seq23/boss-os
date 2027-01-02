/** Porch & Party's money in: payments less refunds; a kept deposit was already counted when it came in (1 Jan 2027). Invented amounts. */
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import manifest from "../src/shared/boss/scorecard/manifest.json";
import { asCounted, summarize } from "../src/shared/boss/growth/scoreboard.mjs";
import { numbersLine } from "../src/shared/boss/growth/ledger.mjs";

const measure: any = manifest.scoreboard.measures.find((m: any) => m.id === "pnp-money");
const received = (rows: unknown[][]) => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE payments (kind TEXT, amount_cents INTEGER, voided_at TEXT, received_on TEXT, created_at TEXT)");
  for (const r of rows) db.prepare("INSERT INTO payments VALUES (?,?,?,?,'2026-12-20 10:00:00')").run(...(r as any));
  return (db.prepare(measure.params.sql).get({ since_iso: "2026-12-05T00:00:00Z" }) as any).n;
};

describe("Porch & Party money in", () => {
  it("takes a refund away and never counts a kept deposit twice", () => {
    const paid = ["payment", 10000, null, "2026-12-20"];
    expect(received([paid, ["refund", 3000, null, "2026-12-21"]])).toBe(70);
    expect(received([paid, ["deposit_kept", 2000, null, "2026-12-21"]])).toBe(100);
    expect(received([paid, ["refund", 3000, "2026-12-22", "2026-12-21"], ["payment", 900, null, "2026-11-01"]])).toBe(100);
    expect(received([["refund", 3000, null, "2026-12-21"]])).toBe(-30);
    expect(received([])).toBe(0);
  });

  it("does not use a reading from before the correction, or one with no day", () => {
    const on = (day?: string) => asCounted(measure, { measure: "pnp-money", ...(day ? { day } : {}), value: 100, unread: null } as any);
    expect(on("2027-01-02").value).toBe(100);
    for (const day of ["2027-01-01", undefined]) expect(on(day)).toMatchObject({ value: null, unread: "not read: before 2027-01-02 it counted refunds as money in" });
    const pnp: any = summarize(manifest, [{ measure: "pnp-money", day: "2027-01-03", value: 70, unread: null }], [{ measure: "pnp-money", day: "2026-12-04", value: 100, unread: null }], "2027-01-03").find((b: any) => b.key === "porch-and-party");
    expect(pnp.channels.find((c: any) => c.measure === "pnp-money")).toMatchObject({ value: 70, before: null });
  });

  it("writes a refund-heavy window with the minus sign before the dollar", () => {
    expect(numbersLine({ totals: { money: -30 } })).toBe("-$30 in");
  });
});
