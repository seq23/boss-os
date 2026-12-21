import { describe, expect, it } from "vitest";
import { dashboardFromMarketData, spacexStatus, reconciledChange, isLiveQuote, MARKET_WATCHLIST, type MarketQuote } from "@worker/boss/duties/briefingSpec";

/**
 * ITEM 6 (21 Dec 2026): the dashboard's change column is recomputed from each quote's own prior close, a live quote
 * is labelled live, and a figure that does not reconcile is blank. Invented numbers only.
 */
const idx = MARKET_WATCHLIST.find((w) => w.symbol === "^GSPC")!;
const y10 = MARKET_WATCHLIST.find((w) => w.symbol === "US10Y")!;
const NOW = Date.parse("2026-12-21T15:00:00Z");
const q = (over: Partial<MarketQuote>, e = idx): MarketQuote => ({
  symbol: e.symbol, label: e.label, kind: e.kind, value: 5100, change_pct: 2, previous_close: 5000,
  as_of: "2026-12-18T21:00:00Z", session_note: e.session_note, source_url: "https://example.test/q", fetched_at: "2026-12-21T12:00:00Z", ...over,
});

describe("the change is recomputed from the quote's own prior close", () => {
  it("prints the recomputed percentage when the feed's own figure agrees", () => {
    expect(reconciledChange(q({}), idx)).toEqual({ text: "+2.00%", reason: null });
    expect(reconciledChange(q({ value: 4900, change_pct: -2 }), idx).text).toBe("−2.00%");
  });
  it("blanks a printed change that belongs to a different prior close", () => {
    const r = reconciledChange(q({ change_pct: 0.4 }), idx);
    expect(r.text).toBe("—");
    expect(r.reason).toMatch(/does not match its prior close/);
  });
  it("blanks when there is no prior close, a zero one, or a series that names another one", () => {
    expect(reconciledChange(q({ previous_close: null }), idx).text).toBe("—");
    expect(reconciledChange(q({ previous_close: 0, change_pct: null }), idx).text).toBe("—");
    const r = reconciledChange(q({ closes: [4800, 4700, 5100] }), idx);
    expect(r.text).toBe("—");
    expect(r.reason).toMatch(/series disagree/);
    expect(reconciledChange(q({ closes: [4800, 5000, 5100] }), idx).text).toBe("+2.00%");
  });
  it("reads a yield in basis points from its own prior value", () => {
    const y = q({ value: 4.35, previous_close: 4.3, change_pct: 0.05 }, y10);
    expect(reconciledChange(y, y10).text).toBe("+5 bp");
    expect(reconciledChange({ ...y, change_pct: 0.2 }, y10).text).toBe("—");
  });
});

describe("a live quote is labelled live", () => {
  it("uses the feed's market state first, and the age of the quote when it gave none", () => {
    expect(isLiveQuote(q({ market_state: "REGULAR" }), idx)).toBe(true);
    expect(isLiveQuote(q({ market_state: "CLOSED", as_of: "2026-12-21T11:59:00Z" }), idx)).toBe(false);
    expect(isLiveQuote(q({ as_of: "2026-12-21T11:55:00Z" }), idx)).toBe(true);
    expect(isLiveQuote(q({}), idx)).toBe(false);
    expect(isLiveQuote(q({ market_state: "REGULAR" }, y10), y10)).toBe(false);
  });
  it("shows 'live quote ... not a close' in the session column and records the blanked rows", () => {
    const quotes = MARKET_WATCHLIST.map((w) => q({ symbol: w.symbol, label: w.label, kind: w.kind, session_note: w.session_note, market_state: w.symbol === "^GSPC" ? "REGULAR" : "CLOSED", as_of: "2026-12-21T14:40:00Z", change_pct: w.symbol === "^DJI" ? 9 : 2 }, w));
    const built = dashboardFromMarketData({ fetched_at: "2026-12-21T14:41:00Z", quotes, consulted: [] }, NOW);
    const sp = built.table.rows.find((r) => r[0] === "S&P 500")!;
    expect(sp[3]).toMatch(/^live quote at .* CT, not a close$/);
    expect(built.table.rows.find((r) => r[0] === "Nasdaq Composite")![3]).toMatch(/index close/);
    const dow = built.table.rows.find((r) => r[0] === "Dow Jones Industrial")!;
    expect(dow[2]).toBe("—");
    expect(built.unreconciled.join(" ")).toMatch(/Dow Jones Industrial: the printed change does not match/);
  });
});

describe("the SpaceX line carries the same label as its table row (21 Dec 2026: a live 10:58 quote was printed as a close)", () => {
  const spcx = MARKET_WATCHLIST.find((w) => w.symbol === "SPCX")!;
  const md = (over: Partial<MarketQuote>) => ({ quotes: [q({ value: 151.95, previous_close: 154, change_pct: -1.33, ...over }, spcx)] }) as never;
  it("says live, with its own time, when the market was open", () => {
    const line = spacexStatus(md({ market_state: "REGULAR", as_of: "2026-12-21T16:58:00Z", fetched_at: "2026-12-21T16:58:30Z" })).line;
    expect(line).toMatch(/live quote at .* CT, not a close/);
    expect(line).not.toMatch(/regular-session close/);
  });
  it("says close only when the quote is a close", () => {
    expect(spacexStatus(md({ market_state: "CLOSED" })).line).toMatch(/regular-session close/);
  });
});
