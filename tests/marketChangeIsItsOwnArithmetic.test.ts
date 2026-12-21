/** A row's change is the arithmetic of the two prices it prints (21 Dec 2026: a coin's 24-hour move sat beside a prior close). Invented prices. */
import { describe, expect, it } from "vitest";
import { quoteFromYahoo } from "../scripts/ops/market-snapshot.mjs";

const body = (meta: object, close: number[]) => JSON.stringify({ chart: { result: [{ meta: { regularMarketTime: 1_797_877_278, ...meta }, indicators: { quote: [{ close }] } }] } });
const entry = { symbol: "TEST-USD", label: "Test coin", kind: "crypto", session_note: "spot, 24h" };

describe("the change beside two prices", () => {
  it("is worked out from them, whatever percentage the feed sends", () => {
    const q = quoteFromYahoo(entry as any, "https://example.test", body({ regularMarketPrice: 965, regularMarketChangePercent: -4.393 }, [990, 1000, 965]), "2026-12-21T18:21:22Z") as any;
    expect(q.previous_close).toBe(1000);
    expect(q.change_pct).toBe(-3.5);
  });
  it("uses the feed's percentage only when there is no earlier close to compare with", () => {
    const q = quoteFromYahoo(entry as any, "https://example.test", body({ regularMarketPrice: 965, regularMarketChangePercent: -4.393 }, []), "2026-12-21T18:21:22Z") as any;
    expect(q.change_pct).toBe(-4.393);
  });
});
