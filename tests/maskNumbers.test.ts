// SSN, card and bank account SHAPES are blanked before any free lane reads her text (1 Jan 2027). Invented numbers only.
import { describe, expect, it } from "vitest";
import { blankNumbers, maskNames } from "../src/shared/boss/mail/maskNames.mjs";
import { labelThreads } from "../scripts/ops/inbox-tidy.mjs";

const OUT = "[number removed]";

describe("numbers shaped like an SSN, card or account", () => {
  it.each([
    ["SSN with dashes", "000-12-3456"],
    ["SSN with spaces", "000 12 3456"],
    ["SSN unbroken", "000123456"],
    ["card in fours", "4111 1111 1111 1111"],
    ["card with dashes", "4111-1111-1111-1111"],
    ["card unbroken", "4111111111111111"],
    ["card 4-6-5", "3782 822463 10005"],
    ["card 4-6-4", "3056 930902 5904"],
    ["routing number", "021000021"],
    ["account number, eight digits", "12345678"],
    ["IBAN", "GB82 WEST 1234 5698 7654 32"],
  ])("blanks %s", (_name, number) => {
    expect(blankNumbers(`Use ${number}, thanks.`)).toBe(`Use ${OUT}, thanks.`);
  });

  it.each([
    "$12345678", "12,500,000", "12345678.50", "1,234.567890123", "(555) 010-2000", "555-010-2000", "1234567", "2027-01-01",
    "12345-6789", "tsk_123456789", "ref A123456789B",
  ])("leaves %s as it is", (text) => {
    expect(blankNumbers(`See ${text} today`)).toBe(`See ${text} today`);
  });

  it("is part of the name mask, in plain text, in JSON and in the instruction, and is never put back", () => {
    for (const source of ["My SSN is 000-12-3456.", JSON.stringify({ her_words: "My SSN is 000-12-3456." })]) {
      const sent = maskNames({ instruction: "Card 4111 1111 1111 1111 is quoted.", source });
      expect(sent.source).toContain(OUT);
      expect(sent.source + sent.instruction).not.toMatch(/000-12-3456|4111/);
      expect(sent.restore(sent.source)).not.toContain("000-12-3456");
    }
  });

  it("is blanked in the inbox preview the tidy sends to be sorted", async () => {
    let sent = "";
    await labelThreads([{ id: "t1", subject: "Your card 4111111111111111", snippet: "SSN 000-12-3456", messages: [{ from: "someone@example.com" }], firstTime: false }], {
      read: async (input: { source: string }) => { sent = input.source; return { status: "unavailable" }; },
    } as never);
    expect(sent).toContain(`Subject: Your card ${OUT} | Snippet: SSN ${OUT}`);
  });
});
