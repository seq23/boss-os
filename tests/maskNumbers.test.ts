// SSN, card and bank account SHAPES are blanked before any free lane reads her text (1 Jan 2027). Invented numbers only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { blankNumbers, blankSource } from "../src/shared/boss/mail/blankNumbers.mjs";
import { maskNames } from "../src/shared/boss/mail/maskNames.mjs";
import { PRODUCTION_LANES, readAnyModel } from "../scripts/ops/lib/any-model.mjs";
import { govWrite } from "../src/worker/boss/gov/govWrite";
import { readWorkerSource, resetFreeLanes } from "../src/worker/boss/router/freeModel";

const OUT = "[number removed]";

describe("numbers shaped like an SSN, card or account", () => {
  it.each([
    ["SSN with dashes", "000-12-3456"],
    ["SSN with spaces", "000 12 3456"],
    ["SSN unbroken", "000123456"],
    ["SSN with en dashes", "000–12–3456"],
    ["SSN with non-breaking hyphens", "000‑12‑3456"],
    ["SSN with non-breaking spaces", "000\u00a012\u00a03456"],
    ["SSN with dots", "000.12.3456"],
    ["SSN with spaced dashes", "000 - 12 - 3456"],
    ["SSN with double spaces", "000  12  3456"],
    ["SSN over a line break", "000-12-\n3456"],
    ["card in fours", "4111 1111 1111 1111"],
    ["card with dashes", "4111-1111-1111-1111"],
    ["card with en dashes", "4111–1111–1111–1111"],
    ["card with non-breaking spaces", "4111\u00a01111\u00a01111\u00a01111"],
    ["card with dots", "4111.1111.1111.1111"],
    ["card with double spaces", "4111  1111  1111  1111"],
    ["card over line breaks", "4111 1111\n1111 1111"],
    ["card unbroken", "4111111111111111"],
    ["card 4-6-5", "3782 822463 10005"],
    ["card 4-6-4", "3056 930902 5904"],
    ["card in two eights", "41111111 11111111"],
    ["card in six and ten", "411111 1111111111"],
    ["card and a year after it", "4111 1111 1111 1111 2027"],
    ["full-width card", "４１１１１１１１１１１１１１１１"],
    ["routing number", "021000021"],
    ["routing number in threes", "021 000 021"],
    ["account number, eight digits", "12345678"],
    ["account, four and six", "1234-567890"],
    ["account, four, four and two", "0012 3456 78"],
    ["account, three, three and four with spaces", "123 456 7890"],
    ["IBAN", "GB82 WEST 1234 5698 7654 32"],
    ["lower-case IBAN", "gb82 west 1234 5698 7654 32"],
  ])("blanks %s", (_name, number) => {
    expect(blankNumbers(`Use ${number}, thanks.`)).toBe(`Use ${OUT}, thanks.`);
  });

  it.each(["SSN000-12-3456", "ssn_000-12-3456", "acct12345678"])("blanks a number a label touches: %s", (text) => {
    expect(blankNumbers(`Use ${text}, thanks.`)).toBe(`Use ${text.replace(/[\d-]+$/u, "")}${OUT}, thanks.`);
  });

  it.each([
    "$12345678", "$ 12 500 000", "USD 12 500 000", "12,500,000", "12345678.50", "1,234.567890123", "(555) 010-2000", "555-010-2000",
    "555–010–2000", "+1 555 010 2000", "1234567", "2027-01-01", "01.02.2027", "2027-01-01 2027-01-02", "2024 2025 2026",
    "12345-6789", "tsk_123456789", "ref A123456789B", "18c2f000123456789a", "550e8400-e29b-41d4-a716-446655440000",
    "https://example.com/j/12345678901", "FY26 plan with budget",
  ])("leaves %s as it is", (text) => {
    expect(blankNumbers(`See ${text} today`)).toBe(`See ${text} today`);
  });

  it("blanks a number a JSON source stores as a number, and leaves ids and untouched JSON alone", () => {
    expect(JSON.parse(blankSource(JSON.stringify({ account: 123456789012, internalDate: 1735689600000, count: 12 }))))
      .toEqual({ account: OUT, internalDate: 1735689600000, count: 12 });
    const spaced = '{ "threadId": "18000000000001", "note": "nothing here" }';
    expect(blankSource(spaced)).toBe(spaced);
  });

  it("is part of the name mask, in plain text, in JSON and in the instruction, and is never put back", () => {
    for (const source of ["My SSN is 000-12-3456.", JSON.stringify({ her_words: "My SSN is 000-12-3456.", account: 123456789012 })]) {
      const sent = maskNames({ instruction: "Card 4111 1111 1111 1111 is quoted.", source });
      expect(sent.source).toContain(OUT);
      expect(sent.source + sent.instruction).not.toMatch(/000-12-3456|4111|123456789012/);
      expect(sent.restore(sent.source)).not.toContain("000-12-3456");
    }
  });
});

describe("the free door: no read reaches a free lane with its numbers in", () => {
  const answer = () => Response.json({ candidates: [{ content: { parts: [{ text: "sorted" }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } });
  const key = { GEMINI_API_KEY: "fixture-google" };
  const preview = "From: someone@example.com | Subject: Your card 4111111111111111 | Snippet: SSN 000–12–3456";
  const asked = { worker: "toni", instruction: "Sort this. Account 1234-567890.", source: preview, maxOutputTokens: 50 } as const;

  afterEach(() => { vi.unstubAllGlobals(); resetFreeLanes(); });
  const provider = () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => answer());
    vi.stubGlobal("fetch", fetch);
    return () => String(fetch.mock.calls.at(-1)?.[1]?.body ?? "");
  };

  it("on the Worker's free walk", async () => {
    const sent = provider();
    await expect(readWorkerSource(asked, key)).resolves.toMatchObject({ status: "ok" });
    expect(sent()).toContain(`Subject: Your card ${OUT} | Snippet: SSN ${OUT}`);
    expect(sent()).not.toMatch(/4111|3456|567890/);
  });

  it("on a Mac read that is not marked masked, a mailbox preview included", async () => {
    const sent = provider();
    await expect(readAnyModel({ ...asked, onlyLanes: ["gemini_free"], keepNumbers: true } as never, key, undefined, { lanes: PRODUCTION_LANES })).resolves.toMatchObject({ status: "ok" });
    expect(sent()).toContain(`Subject: Your card ${OUT} | Snippet: SSN ${OUT}`);
    expect(sent()).not.toMatch(/4111|3456|567890/);
  });

  it("but public government text keeps its bid and solicitation numbers", async () => {
    const sent = provider();
    const wrote = await govWrite(key, { instruction: "Summarise the notice.", fields: [{ text: "Solicitation 12345678 closes on 2027-01-01." }] });
    expect(wrote).toMatchObject({ ok: true });
    expect(sent()).toContain("Solicitation 12345678");
  });
});
