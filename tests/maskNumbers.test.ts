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

// The shapes the #1323 review still found readable, and the numbers it found blanked for nothing. One row each.
describe("shapes split, labelled or linked", () => {
  it.each([
    ["SSN split by slashes", "000/12/3456", OUT],
    ["SSN split by underscores", "000_12_3456", OUT],
    ["SSN split by commas", "000,12,3456", OUT],
    ["SSN split by commas and spaces", "000, 12, 3456", OUT],
    ["card split by slashes", "4111/1111/1111/1111", OUT],
    ["card split by underscores", "4111_1111_1111_1111", OUT],
    ["card split by commas", "4111,1111,1111,1111", OUT],
    ["card 4-6-5 split by slashes", "3782/822463/10005", OUT],
    ["card grouped in fours with no checksum", "1234/5678/9012/3456", OUT],
    ["card in an uneven split that passes the checksum", "411111/11111/11111", OUT],
    ["card after another number", "12/411111/11111/11111", `12/${OUT}`],
    ["card split by middle dots", "4111·1111·1111·1111", OUT],
    ["card quoted over two mail lines", "4111 1111\n> 1111 1111", OUT],
    ["card with soft hyphens", "4111\u00ad1111\u00ad1111\u00ad1111", OUT],
    ["acct_ number", "acct_12345678", `acct_${OUT}`],
    ["EIN", "12-3456789", OUT],
    ["EIN with an en dash", "12–3456789", OUT],
    ["EIN split by a slash", "12/3456789", OUT],
    ["seven-digit account", "account 1234567", `account ${OUT}`],
    ["account number with a colon", "Account number: 1234567", `Account number: ${OUT}`],
    ["account hash", "Acct #123-4567", `Acct #${OUT}`],
    ["routing said with is", "routing no. is 123 4567", `routing no. is ${OUT}`],
    ["account said after the number", "1234567 is my checking account", `${OUT} is my checking account`],
    ["account in pairs after a label", "acct no. 12 34 56 78", "acct no. [number removed]"],
    ["spaced EIN after its label", "EIN 12 3456789", "EIN [number removed]"],
    ["plural account numbers", "account numbers 1234567", "account numbers [number removed]"],
    ["account in brackets", "account (1234567)", "account ([number removed])"],
    ["account number a few words on", "account number for the wire is 1234567", "account number for the wire is [number removed]"],
    ["account number then a colon", "account number at Example Bank: 1234567", "account number at Example Bank: [number removed]"],
    ["account said in brackets", "1234567 (my account)", "[number removed] (my account)"],
    ["account at a named bank", "my account at Example Bank is 1234567", "my account at Example Bank is [number removed]"],
    ["account after a note and a colon", "Account (checking, Example Bank): 1234567", "Account (checking, Example Bank): [number removed]"],
    ["account said to be a named one", "1234567 is my Example checking account", "[number removed] is my Example checking account"],
    ["card after a number that fails the checksum", "2027/411111/11111/11111", `2027/${OUT}`],
    ["camel-case account in a query", "bankAccountNumber=1234567", `bankAccountNumber=${OUT}`],
    ["SSN inside a link", "https://example.com/f?n=000-12-3456&x=1", `https://example.com/f?n=${OUT}&x=1`],
    ["SSN encoded inside a link", "https://example.com/f?n=000%2012%203456", `https://example.com/f?n=${OUT}`],
    ["unbroken SSN inside a link", "https://example.com/u/000123456/edit", `https://example.com/u/${OUT}/edit`],
    ["labelled account inside a link", "https://example.com/?acct=1234567", `https://example.com/?acct=${OUT}`],
    ["card inside a link", "https://example.com/?c=4111111111111111", `https://example.com/?c=${OUT}`],
    ["plus card", "+4111 1111 1111 1111", OUT],
    ["plus card unbroken", "+4111111111111111", OUT],
    ["plus card that fails the checksum", "+4111111111111112", OUT],
    ["card before a currency", "4111111111111111 USD", `${OUT} USD`],
    ["SSN before a share count word", "000123456 shares", `${OUT} shares`],
    ["spaced digits that are no phone", "123 456 7890", OUT],
    ["dashed phone said to be the account number", "account number is 901-555-0142", `account number is ${OUT}`],
    ["account in a link path", "https://x.example/acct/12345678", `https://x.example/acct/${OUT}`],
    ["account in a table", "|Account|1234567|", `|Account|${OUT}|`],
    ["account after a bold label", "**Account:** 1234567", `**Account:** ${OUT}`],
    ["account behind crosses", "Account Number: XXXX1234567", `Account Number: XXXX${OUT}`],
    ["nine digits in five and four said to be an SSN", "12345-6789 is my SSN", `${OUT} is my SSN`],
    ["SSN with mixed marks", "123.45 6789", OUT],
    ["SSN before a dollar amount", "Jane Doe 123456789 $1,250.00", `Jane Doe ${OUT} $1,250.00`],
    ["wired account before a dollar amount", "Wire to 1234567890 $5,000.00", `Wire to ${OUT} $5,000.00`],
    ["checking account before a dollar amount", "Checking 12345678 $125.00", `Checking ${OUT} $125.00`],
    ["labelled account before a currency code", "Account 12345678 USD", `Account ${OUT} USD`],
    ["labelled ten-digit account before a currency code", "Acct 1234567890 EUR", `Acct ${OUT} EUR`],
    ["labelled SSN before a currency code", "SSN 123456789 USD", `SSN ${OUT} USD`],
    ["routing number before a currency code", "Routing 121000021 USD", `Routing ${OUT} USD`],
    ["account a few words on before a currency code", "account for the wire is 12345678 USD", `account for the wire is ${OUT} USD`],
    ["account at a named bank before a currency code", "account at Example Bank: 12345678 USD", `account at Example Bank: ${OUT} USD`],
    ["SSN before a signed amount", "Jane Doe 123456789 $-1,250.00", `Jane Doe ${OUT} $-1,250.00`],
    ["SSN before an amount led by its currency code", "Jane Doe 123456789 USD 1,250.00", `Jane Doe ${OUT} USD 1,250.00`],
    // A currency mark before an oddly written amount opens that amount: the number before it is not money.
    ["number before a currency code and a dollar amount", "Jane 123456789 USD $1,250.00", `Jane ${OUT} USD $1,250.00`],
    ["number before a plus-signed amount", "Jane 123456789 $+1,250.00", `Jane ${OUT} $+1,250.00`],
    ["number before an amount that starts with its dot", "Jane 123456789 $.50", `Jane ${OUT} $.50`],
    ["number before a currency code and a colon", "Jane 123456789 USD: 1,250.00", `Jane ${OUT} USD: 1,250.00`],
    ["number before a column of amounts far to the right", "Jane 123456789 USD        1,250.00", `Jane ${OUT} USD        1,250.00`],
    ["number before a dollar sign with its country", "Jane 123456789 USD US$1,250.00", `Jane ${OUT} USD US$1,250.00`],
    ["number before a signed amount two marks on", "Jane 123456789 USD = +1,250.00", `Jane ${OUT} USD = +1,250.00`],
    ["number before an amount in the next table cell", "Jane 123456789 USD | 1,250.00", `Jane ${OUT} USD | 1,250.00`],
    // What looks like two phones, a phone after a ZIP, a phone or a tracking number, but could be something else.
    ["pair of ten-digit groups that are no phones", "123-456-7890 123-456-7890", OUT],
    ["run of phones with more digits after it", "901-555-0142 901-555-0199 4111", OUT],
    ["pair of phone shapes said to be an account", "account 901-555-0142 901-555-0199", `account ${OUT}`],
    ["spaced digits on the line after a ZIP", "38103\n901 555 0142", OUT],
    ["three phone shapes said to be an account", "account 901-555-0142 901-555-0199 901-555-0123", `account ${OUT}`],
    ["phone shape under a number said to be an account", "account 38103\n901-555-0142", `account ${OUT}`],
    ["long number before two phones", "123456789 901-555-0142 901-555-0199", OUT],
    ["ten digits after a margin call", "margin call 2345678901", `margin call ${OUT}`],
    ["ten digits after account and phone together", "account/phone: 9015550142", `account/phone: ${OUT}`],
    ["ten digits after phone that are no phone number", "phone: 1234567890", `phone: ${OUT}`],
    ["twelve digits after phone", "phone: 901555014277", `phone: ${OUT}`],
    ["ten digits after a word that only ends in phone", "saxophone 9015550142", `saxophone ${OUT}`],
    ["ten digits with no label", "9015550142", OUT],
    ["twelve digits with no label", "123456789012", OUT],
    ["twelve digits after account and tracking", "account tracking number: 123456789012", `account tracking number: ${OUT}`],
    ["thirteen digits after tracking", "tracking number: 1234567890123", `tracking number: ${OUT}`],
    ["tracking number that goes on", "tracking 123456789012 3456", `tracking ${OUT}`],
    ["row of three, two and four digits, an SSN's shape", "Chairs 150 25 3750", `Chairs ${OUT}`],
  ])("blanks a %s", (_shape, text, want) => {
    expect(blankNumbers(`Ref ${text} ok`)).toBe(`Ref ${want} ok`);
  });

  it.each([
    "12500000 shares", "12500000 common shares", "shares: 12500000", "25000000 USD", "25 000 000 EUR", "25000000€",
    "12345678 options", "901 555 0142", "(901) 555 0142", "1 901 555 0142", "2024, 2025, 2026, 2027", "2024/2025",
    "opened account 2027-01-01", "accounting code is 123456", "account balance: $250000", "For account help, phone: 901 555 0142", "Account review, shares: 12500000", "the account holds: 12500000 shares", "social media budget is 250000", "account 2027", "card ending 1111", "35.149534, -90.048981",
    "https://example.com/j/12345678901",
  ])("keeps %s", (text) => {
    expect(blankNumbers(`See ${text} today`)).toBe(`See ${text} today`);
  });

  // Invented statement, invoice, CSV and address rows: nothing in them is private.
  it.each([
    "02/17/2027 6,523.66 31,397.29", "2027-07-06, 2027-05-02", "2027-06-09 8,859.97 25,086.44", "2027-06-09 89.00 7,879.28",
    "INV 5897 2027-07-11 41,405.34", "41442 2027-03-04", "93833-921 79,428,333", "151 23330.76", "9501-51093.21-71088.88",
    "970.51 2027-02-18", "435.43 1489.21", "6299, 810, 788, 465", "55470, 1453, 5152", "289 521 3105/720 855 3654",
    "TX 70212 862-555-0142", "78701-1234 901-555-0142", "2027-01-15 901-555-0142", "02/15/2027 901 555 0142",
    "+1 901 555 0142 2027-01-15", "balance in account: 125000.50", "account 250000 USD", "account is 901-555-0142",
    "card: 901.555.0142",
    // A label does not reach past other words to a number of its own.
    "Account: Acme Corp, Invoice #: 482913", "Accounts receivable: 250000", "Account balance: 1234567",
    "Account information: 1234567",
    // After the words that may open the gap: a social page, a share count, a short amount and an amount with cents.
    "the social for May is 1234567", "account for shares: 12500000", "account for May is 250000 USD", "the account for May is 125000.50",
    // Two or more phones in a row.
    "901-555-0142 901-555-0199", "415 555 0142 415 555 0199", "901.555.0142\n901.555.0199", "901-555-0142 - 901-555-0199",
    "(901) 555-0142 901-555-0199 901-555-0123",
    // A phone on the line after a ZIP.
    "38103\n901-555-0142", "38103-1234\n(901) 555-0142", "Memphis, TN 38103,\r\n901.555.0142",
    // Ten digits the words right before them call a phone, twelve they call a tracking number.
    "phone: 9015550142", "Tel 9015550142", "Mobile #9015550142", "call me at 19015550142", "Phone number is 9015550142",
    "tracking number: 123456789012", "Tracking # 123456789012", "tracking 123456789012",
  ])("keeps the row %s", (text) => {
    expect(blankNumbers(`See ${text} today`)).toBe(`See ${text} today`);
  });

  it("changes nothing but the number, so a quote of the rest still matches", () => {
    const around = (middle: string) => `“Smart”… Acme™ ½ off,\u00a0ｆｕｌｌ cafe\u0301 𝟒\r\n\t${middle} — done…`;
    expect(blankNumbers(around("000-12-3456"))).toBe(around(OUT));
    expect(blankNumbers(around("４１１１１１１１１１１１１１１１"))).toBe(around(OUT));
    expect(blankNumbers(around("𝟎𝟎𝟎-𝟏𝟐-𝟑𝟒𝟓𝟔"))).toBe(around(OUT));
  });

  it.each([
    ["a share count", { shares: 12500001 }],
    ["an amount", { amountUsd: 25000001 }],
    ["a round figure under any key", { target: 50000000 }],
    ["a time", { createdAt: 1735689600123 }],
    ["an account balance", { account_balance: 12345678 }],
    ["a tax", { tax: 250000 }],
  ])("keeps %s a JSON source stores as a number", (_what, json) => {
    expect(blankSource(JSON.stringify(json))).toBe(JSON.stringify(json));
  });

  it.each([
    ["account number", { accountNumber: 1234567 }],
    ["round account number", { account: 12345000 }],
    ["SSN", { ssn: 123456789 }],
    ["tax id", { tax_id: 123456000 }],
    ["number under an account", { account: { number: 1234567 } }],
    ["value under an account", { bank: { account: { value: 123456789 } } }],
    ["card in a list", { values: [4111111111111111] }],
    ["number too long to hold exactly", { n: 41111111111111110000 }],
    ["number nothing names", { ref: 123456789 }],
    ["account written as text", { account: "1234567" }],
  ])("blanks a JSON %s", (_what, json) => {
    const out = blankSource(JSON.stringify(json));
    expect(out).toContain(OUT);
    expect(out).not.toMatch(/\d{6}/);
  });

  it("does not hang on a very long text", () => {
    const long = [
      "a".repeat(100_000), "1".repeat(100_000), `1${" ".repeat(100_000)}1`, "2000 ".repeat(20_000), "123 ".repeat(25_000),
      "1 000 ".repeat(20_000), "account ".repeat(12_000), "4111/".repeat(20_000), "a1".repeat(50_000),
      `https://example.com/${"=123456789".repeat(10_000)}`, "é…".repeat(50_000),
    ];
    const started = Date.now();
    for (const text of long) blankNumbers(text);
    // Well under a second when every repeat is bounded; a quadratic pattern takes minutes.
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 30_000);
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
