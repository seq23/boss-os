/**
 * Gov digest step 2, the pure half: feed rows to items, pricing in code, the paste-only kits and the
 * sender's recipient rule (owner, 12 Dec 2026: "camille do all"; panel Decisions 5, 7, 11, 12, 14, 15).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { samItem, nycItem, scrubContacts, toptierName, samSetAside } from "../src/worker/boss/gov/feeds";
import { priceEvidence, wageFloor, tooSimilar, quoteKit, amberKit, amberCloses, kitPage, type GovEntity } from "../src/shared/boss/gov/kits";
import { govMail } from "../scripts/ops/errand-reminders.mjs";
import type { Item } from "../src/shared/boss/gov/core";

const E: GovEntity = { id: "rrh", lane: "sequoia", name: "Test Holdings", certs: [] };
const ITEM: Item = {
  id: "sam:1", source: "sam", title: "Janitorial", agency: "GSA", noticeType: "solicitation", proposal: false, naics: "561720", category: null,
  setAside: null, metro: "memphis", dueAt: Date.UTC(2027, 0, 20), postedAt: null, valueCents: null, url: "https://sam.gov/opp/1/view", text: "Janitorial", needs: "sam",
};

describe("feed rows become items, with public contacts cut", () => {
  it("SAM: set-aside codes, metro, due date, amount, link", () => {
    const it = samItem({ noticeId: "n1", title: "Mowing", fullParentPathName: "AGRICULTURE, DEPARTMENT OF.FS", type: "Combined Synopsis/Solicitation", typeOfSetAside: "SBA",
      responseDeadLine: "2027-01-10T17:00:00-05:00", naicsCode: "561730", placeOfPerformance: { city: { name: "Memphis" }, state: { code: "TN" } }, award: { amount: "1200.50" } })!;
    expect(it).toMatchObject({ id: "sam:n1", noticeType: "solicitation", setAside: "SMALL", metro: "memphis", valueCents: 120050, agency: "AGRICULTURE, DEPARTMENT OF", url: "https://sam.gov/opp/n1/view" });
    expect(it.dueAt).toBe(Date.parse("2027-01-10T22:00:00Z"));
    expect(samSetAside("NONE")).toBeNull();
    expect(samSetAside("SDVOSBC")).toBe("SDVOSB");
    expect(samItem({ title: "no id" })).toBeNull();
  });
  it("NYC: category, PASSPort, request page; emails and phones are cut before the text is stored", () => {
    const it = nycItem({ request_id: "2026", short_title: "Soap", agency_name: "DCAS", type_of_notice_description: "Solicitation", category_description: "Goods",
      selection_method_description: "Competitive Sealed Bids", due_date: "2027-01-13T10:30:00.000", additional_description_1: "<p>Ask jane@nyc.gov or 212-555-0100</p>" })!;
    expect(it).toMatchObject({ source: "nyc", category: "Goods", needs: "nyc_passport", url: "https://a856-cityrecord.nyc.gov/RequestDetail/2026" });
    expect(it.text).not.toMatch(/@|555-0100|<p>/);
    expect(scrubContacts("a@b.co (901) 555-1234")).toBe("[email] [phone]");
  });
  it("SAM agency names become USAspending toptier names", () => {
    expect(toptierName("HOMELAND SECURITY, DEPARTMENT OF")).toBe("Department of Homeland Security");
    expect(toptierName("GENERAL SERVICES ADMINISTRATION")).toBe("General Services Administration");
  });
});

describe("pricing in code", () => {
  it("an unread USAspending is said by name, never 'no incumbent'", () => {
    const p = priceEvidence({ read: false, agencyMatched: false, awards: [], why: "USAspending answered 500" });
    expect(p.incumbent).toEqual({ read: false, name: null });
    expect(p.price).toMatch(/^not read \(USAspending answered 500\)/);
  });
  it("names the incumbent only at the same agency; government-wide gives a price line only", () => {
    const awards = [{ recipient: "A", amountCents: 100_00, endDate: "2025-01-01" }, { recipient: "B", amountCents: 300_00, endDate: "2026-01-01" }, { recipient: "C", amountCents: 200_00, endDate: "2024-01-01" }];
    expect(priceEvidence({ read: true, agencyMatched: true, awards, why: null })).toMatchObject({ incumbent: { read: true, name: "B" }, price: expect.stringMatching(/middle amount \$200; newest to B/) });
    expect(priceEvidence({ read: true, agencyMatched: false, awards, why: null }).incumbent.name).toBeNull();
  });
  it("the wage floor is the lowest printed rate, blank with a reason when none is printed", () => {
    expect(wageFloor("WD 2015-4301 Rev 30. 11150 - Janitor 16.10 11210 - Laborer, Grounds 17.02").floor).toMatch(/WD 2015-4301.*\$16\.10\/hour \(Janitor\)/);
    expect(wageFloor("Wage Determination No. 2015-4301 applies.")).toEqual({ floor: null, why: expect.stringMatching(/2015-4301 is cited but its rates are not in the notice/) });
    expect(wageFloor("Mowing").why).toBe("no wage determination printed in the notice");
  });
});

describe("kits are paste-only and fail closed", () => {
  it("a submit email claiming a status the record does not back holds the kit with the reason", () => {
    const k = quoteKit({ item: ITEM, entity: E, email: "We are a certified HUBZone firm.", price: null, floor: null, floorWhy: "none" });
    expect(k.refused.join(" ")).toMatch(/HUBZONE/);
    expect(kitPage(k)).toContain("This kit is held");
    expect(kitPage(k)).not.toContain("<textarea");
  });
  it("the brokerage in the bidder's mailbox holds the kit", () => {
    expect(quoteKit({ item: ITEM, entity: { ...E, mailbox: "desk@spry.vc" }, email: null, price: null, floor: null, floorWhy: null }).refused.join(" ")).toMatch(/brokerage/);
  });
  it("sign, certify, bank, EIN and payment are never pre-filled", () => {
    const k = quoteKit({ item: ITEM, entity: E, email: null, price: "p", floor: null, floorWhy: null });
    for (const f of k.fields.filter((x) => /sign|certif|bank|EIN|payment|price/i.test(x.label))) expect(f).toMatchObject({ owner: true, value: "" });
    const a = amberKit({ entity: E, month: "2026-12", about: "x", money: "y", why: null });
    expect(a.fields.filter((f) => f.owner).map((f) => f.label)).toEqual(["Full Name", "Email Address", "Payment ($15 fee)"]);
  });
  it("Amber closes at 23:59 Eastern on the month's last day, never earlier", () => {
    expect(amberCloses("2026-12")).toBe(Date.UTC(2027, 0, 1, 4, 59));
    expect(amberCloses("2026-02")).toBe(Date.UTC(2026, 2, 1, 4, 59));
  });
  it("an answer too close to last month's is caught; a fresh one passes", () => {
    const last = "We design paper planners for busy small business owners who want calmer weeks and clearer goals.";
    expect(tooSimilar(`${last} Thank you.`, last)).toBe(true);
    expect(tooSimilar("This year we will open a pop-up shop downtown and hire our first part-time helper for the holidays.", last)).toBe(false);
    expect(tooSimilar(null, last)).toBe(false);
  });
});

describe("the sender's recipient rule", () => {
  it("her lane is a Note to her own address; other lanes go plain to their own; the brokerage is refused", () => {
    expect(govMail({ lane: "sequoia", kind: "digest", subject: "s", body: "b", to: null }, "owner@example.test")).toMatchObject({ to: "owner@example.test", owner: { layout: "note" } });
    expect(govMail({ lane: "valerie", kind: "digest", subject: "s", body: "b", to: "v@example.test" })).toEqual({ to: "v@example.test", subject: "s", text: "b" });
    expect(govMail({ lane: "valerie", kind: "digest", subject: "s", body: "b", to: null })).toBeNull();
    expect(govMail({ lane: "scooter", kind: "digest", subject: "s", body: "b", to: "x@spry.vc" })).toBeNull();
  });
  it("no gov file holds a mail transport: email leaves only through the errand-reminders sender", () => {
    for (const f of ["src/worker/boss/gov/run.ts", "src/worker/boss/gov/feeds.ts", "src/shared/boss/gov/kits.ts"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/resend\.com|postEmployeeMail|sendAsEmployee|gmail\.googleapis/i);
    }
  });
});
