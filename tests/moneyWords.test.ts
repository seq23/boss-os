/** One money figure reads the same everywhere she sees it, and every read number reaches the Growth page (2 Jan 2027). Invented amounts. */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { moneyWords } from "../src/shared/boss/growth/moneyWords.mjs";
import { numbersLine, floorValues, fortnightReport } from "../src/shared/boss/growth/ledger.mjs";
// @ts-expect-error plain .mjs
import { headline } from "../src/shared/boss/growth/weekNumbers.mjs";
import { valueWords, floorWords } from "../src/shared/boss/scorecard/scorecard.mjs";
import { numberTrigger } from "../src/shared/boss/growth/focus.mjs";
import { Business } from "../src/client/boss/pages/Growth";
import manifest from "../src/shared/boss/scorecard/manifest.json";

const channel = (measure: string, value: number, kind = "requests", label = measure) =>
  ({ measure, label, channel: "all", language: "en", kind, value, before: null, unread: null, hold: null, note: null });

const page = (channels: unknown[]) =>
  renderToStaticMarkup(createElement(Business as any, { b: { key: "porch-and-party", label: "Porch & Party", onRoster: true, paused: null, upcoming: { cards: [], todos: [] }, happening: { board: { state: "live", channels }, decision: null, last: null }, happened: { decisions: [], done: [], answered: [] }, queue: null, ai: null, fields: [] } }));

describe("one way to write money", () => {
  it("puts the minus before the dollar, shows cents only when there are cents, and never writes -$0", () => {
    expect([1795, -30, 12.5, 0, -0.004, -0.5].map(moneyWords)).toEqual(["$1,795", "-$30", "$12.50", "$0", "$0", "-$0.50"]);
  });

  it("is the same figure on the Growth page, in the fortnight line, the Monday headline, the Scorecard and the focus line", () => {
    const v = -1030.5;
    const want = "-$1,030.50";
    expect(page([channel("pnp-money", v, "money")])).toContain(want);
    expect(numbersLine({ totals: { money: v } })).toBe(`${want} in`);
    expect(headline([{ id: "pnp-money", name: "Porch & Party", label: "money in, less refunds", money: true, now: v, before: 100 }])).toContain(want);
    expect(valueWords({ unit: "$" }, v)).toBe(want);
    const fired = numberTrigger({ key: "porch-and-party", channels: [channel("pnp-money", v, "money", "dollars received")] }, { "pnp-money": 100 }).fired;
    expect(fired).toBe(`a number moved: dollars received $100 → ${want}`);
  });

  it("writes the Scorecard floor and the report's floor line with the dollar in front", () => {
    expect(floorWords({ unit: "$", floor: { op: ">=", value: 1000 } })).toBe("$1,000");
    expect(floorWords({ unit: "%", floor: { op: ">=", value: 40 } })).toBe("40%");
    const row = (manifest as any).rows.find((r: any) => r.real?.label?.startsWith("money in across"));
    const report = fortnightReport({ today: "2027-01-15", summaries: [{ key: "porch-and-party", label: "Porch & Party", totals: { money: -30 } }], scorecard: { ...row, start: "2027-01-02" } as any, origin: "https://example.test", at: 0 } as any);
    const text = JSON.stringify(report);
    expect(text).toContain("-$30 of $1,000");
    expect(text).not.toContain("$-30");
    expect(floorValues([{ key: "a", totals: { money: -30 } }]).real).toBe(-30);
  });
});

describe("the Growth page", () => {
  it("shows every number it read, so money seventh in the list is not cut off", () => {
    const requests = ["all", "untagged", "instagram", "tiktok", "facebook", "google"].map((c) => channel(`pnp-requests-${c}`, 1));
    const html = page([...requests, channel("pnp-money", 730, "money", "dollars received, less refunds"), channel("pnp-search", 4, "visits", "search clicks")]);
    expect(html).toContain("dollars received, less refunds: $730");
    expect(html).toContain("search clicks: 4");
  });
});
