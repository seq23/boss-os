/**
 * Gov digest step 2, the pure half: feed rows to items, pricing in code, the paste-only kits and the
 * sender's recipient rule (owner, 12 Dec 2026: "camille do all"; panel Decisions 5, 7, 11, 12, 14, 15).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { samItem, nycItem, scrubContacts, toptierName, samSetAside } from "../src/worker/boss/gov/feeds";
import { priceEvidence, wageFloor, tooSimilar, quoteKit, amberKit, amberCloses, kitPage, type GovEntity } from "../src/shared/boss/gov/kits";
import { govMail } from "../scripts/ops/errand-reminders.mjs";
import { employeeMail } from "../scripts/ops/notify.mjs";
import { composeDigest, reminderLayout, amberKitLayout, amberConfirmLayout } from "../src/shared/boss/gov/core";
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
    expect(priceEvidence({ read: true, agencyMatched: true, awards, why: null })).toMatchObject({ incumbent: { read: true, name: "B" }, price: expect.stringMatching(/typical one was \$200; newest to B/) });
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
    const body = JSON.stringify({ happened: "h", decide: [], sections: [], footer: "f" });
    expect(govMail({ lane: "sequoia", kind: "digest", subject: "s", body, to: null }, "owner@example.test")).toMatchObject({ to: "owner@example.test", owner: { layout: "note" } });
    expect(govMail({ lane: "valerie", kind: "digest", subject: "s", body, to: "v@example.test" })).toMatchObject({ to: "v@example.test", subject: "s", layout: { happened: "h" } });
    expect(govMail({ lane: "valerie", kind: "digest", subject: "s", body, to: null })).toBeNull();
    expect(govMail({ lane: "scooter", kind: "digest", subject: "s", body, to: "x@spry.vc" })).toBeNull();
  });
  it("Valerie and Scooter get a way to reach Sequoia (her address at send time); her own lane does not, and no reply to Camille is offered", () => {
    const body = JSON.stringify({ happened: "h", decide: [], sections: [], footer: "f" });
    const help = (m: any) => (m.layout.footerLinks ?? []).find((x: any) => x.url?.startsWith("mailto:"));
    expect(help(govMail({ lane: "valerie", kind: "digest", subject: "s", body, to: "v@example.test" }, "owner@example.test"))?.url).toBe("mailto:owner@example.test");
    expect(help(govMail({ lane: "sequoia", kind: "digest", subject: "s", body, to: null }, "owner@example.test"))).toBeUndefined();
    expect(help(govMail({ lane: "scooter", kind: "digest", subject: "s", body, to: "s@example.test" }, ""))).toBeUndefined();
  });
  it("a body that is not a layout is never sent half-formed", () => {
    expect(govMail({ lane: "valerie", kind: "digest", subject: "s", body: "plain words", to: "v@example.test" })).toBeNull();
    expect(govMail({ lane: "valerie", kind: "digest", subject: "s", body: JSON.stringify({ decide: [] }), to: "v@example.test" })).toBeNull();
  });
  it("no gov file holds a mail transport: email leaves only through the errand-reminders sender", () => {
    for (const f of ["src/worker/boss/gov/run.ts", "src/worker/boss/gov/feeds.ts", "src/shared/boss/gov/kits.ts"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/resend\.com|postEmployeeMail|sendAsEmployee|gmail\.googleapis/i);
    }
  });
});

describe("the sent email, as rendered", () => {
  const DAY = 86_400_000, now = Date.UTC(2026, 11, 14, 13, 30);
  const shift = (ms: number) => { const d = new Date(ms - 6 * 3600_000); return { m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay() }; };
  const sender = { name: "Camille", from: "Camille <camille@example.test>", key: "x" } as any;
  const t = "https://boss.example/tap/gvTEST";
  const html = (subject: string, layout: unknown, lane = "valerie") => (employeeMail(sender, govMail({ lane, kind: "digest", subject, body: JSON.stringify(layout), to: "v@example.test" }, "owner@example.test")!) as { html: string }).html;
  const anchors = (h: string) => [...h.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => ({ url: m[1]!.replace(/&amp;/g, "&"), label: m[2]! }));
  const card = { itemId: "c1", title: "Event tent rental", entityName: "Test Rentals", agency: "VETERANS AFFAIRS, DEPARTMENT OF", score: 80, valueCents: 1_850_000, dueAt: now + 18 * DAY, how: "a quote", why: ["Only small businesses may bid."], steps: [], url: "https://sam.gov/opp/abc/view", setAside: "SMALL" as const, summary: null, incumbent: null, price: null, taps: { yes: `${t}?do=yes`, no: `${t}?do=no`, ask: `${t}?do=ask` } };
  const digest = composeDigest({ lane: "valerie", now, cards: [card], watch: [], dropped: [], entities: [], feeds: [], summarySkipped: null, stopLink: `${t}?do=stop` }, shift);

  for (const lane of ["valerie", "sequoia"]) {
    it(`${lane}: Yes, No, Ask and Stop are four separate buttons, each with its own label and its own tap`, () => {
      const a = anchors(html(digest.subject, digest.layout, lane));
      const tap = (d: string) => a.filter((x) => x.url === `${t}?do=${d}`);
      for (const d of ["yes", "no", "ask", "stop"]) expect(tap(d), d).toHaveLength(1);
      const labels = ["yes", "no", "ask", "stop"].map((d) => tap(d)[0]!.label);
      expect(new Set(labels).size).toBe(4);
      expect(labels[0]).toMatch(/yes/i);
      expect(labels[1]).toMatch(/no/i);
      expect(labels[2]).toMatch(/ask/i);
      expect(labels[3]).toMatch(/stop/i);
    });
  }
  it("the bid card is in the decision box with its money as a sentence; Stop sits apart, below every section", () => {
    const h = html(digest.subject, digest.layout);
    const yesAt = h.indexOf(`${t}?do=yes`), stopAt = h.indexOf(`${t}?do=stop`);
    expect(yesAt).toBeGreaterThan(0);
    expect(stopAt).toBeGreaterThan(h.indexOf("Getting ready"));
    // Stop is a quiet underlined link, never a button the same weight as Yes and No.
    const stopTag = h.slice(h.lastIndexOf("<a ", stopAt), h.indexOf(">", stopAt));
    expect(stopTag).toMatch(/text-decoration:underline/);
    expect(stopTag).not.toMatch(/border:1px solid/);
    expect(h).toMatch(/about \$18,500\./);
    const priced = composeDigest({ lane: "valerie", now, cards: [{ ...card, price: "2 past awards.", typicalCents: 1_420_000 }], watch: [], dropped: [], entities: [], feeds: [], summarySkipped: null, stopLink: `${t}?do=stop` }, shift);
    expect(priced.layout.decide[0]!.details!.join(" ")).toMatch(/below the \$18,500 on this notice/);
    expect(h).toContain("Department of Veterans Affairs");
    expect(h.slice(0, yesAt)).toMatch(/week of December 14/);
  });
  it("every footer link sits on its own line, never joined to the next one", () => {
    const h = html(digest.subject, digest.layout);
    const help = h.indexOf("mailto:owner@example.test"), stop = h.indexOf(`${t}?do=stop`);
    expect(help).toBeGreaterThan(0);
    expect(h.slice(help, stop)).toContain("</p>");
  });
  it("a price comparison from a few past awards states the facts and gives no pricing advice", () => {
    const priced = (typicalCents: number) => composeDigest({ lane: "valerie", now, cards: [{ ...card, price: "4 past awards.", typicalCents }], watch: [], dropped: [], entities: [], feeds: [], summarySkipped: null, stopLink: `${t}?do=stop` }, shift).layout.decide[0]!.details!.find((x) => x.startsWith("Past prices"))!;
    for (const cents of [1_420_000, 2_400_000]) {
      expect(priced(cents)).not.toMatch(/quote (?:near|nearer|around|at)\b|in line with|on the low side|likely to (?:compete|win)|you should/i);
      expect(priced(cents)).toMatch(/rough guide/); // and it says how little a few awards are worth
    }
  });
  it("the news is line 1 on its own; who is writing is the last line, and the Amber emails say grants, not bids", () => {
    const k = amberKitLayout({ entityName: "Test Rentals", month: "2027-02", kitUrl: `${t}?do=kit`, stopUrl: `${t}?do=stop`, held: [] });
    const c = amberConfirmLayout({ entityName: "Test Rentals", month: "2027-02", yesUrl: `${t}?do=yes`, noUrl: `${t}?do=no`, stopUrl: `${t}?do=stop` });
    for (const l of [digest.layout, k.layout, c.layout]) {
      expect(l.lead).toBe(l.happened);
      expect(l.happened).not.toMatch(/Camille/);
      expect((l.leadNotes ?? []).join(" ")).not.toMatch(/Camille/);
      // Her ruling, 1 Jan 2027: never in front, at the very end, under the footer.
      expect(l.aiLine).toMatch(/Camille, an AI assistant/);
      const page = html("s", l);
      const at = page.indexOf(l.aiLine!);
      expect(at).toBeGreaterThan(-1);
      expect(page.slice(at + l.aiLine!.length).replace(/<[^>]+>/g, "").trim()).toBe("");
    }
    for (const l of [k.layout, c.layout]) {
      expect(l.happened).toMatch(/Amber Grant/);
      expect(JSON.stringify(l)).not.toMatch(/\bbids?\b/i);
    }
    // Both monthly Amber emails carry a quiet way out of the series, apart from the eligibility answer; the kit links the real form.
    for (const l of [k, c]) {
      const stop = anchors(html(l.subject, l.layout)).filter((x) => x.url === `${t}?do=stop`);
      expect(stop).toHaveLength(1);
      expect(stop[0]!.label).toMatch(/stop/i);
    }
    expect(anchors(html(k.subject, k.layout)).some((x) => x.url.startsWith("https://ambergrantsforwomen.com/") && /apply/.test(x.url))).toBe(true);
    expect(k.layout.footer).toMatch(/not part of the Amber Grant/);
    // The eligibility check lets her answer No in one tap, as its own button.
    expect(anchors(html(c.subject, c.layout)).find((x) => x.url === `${t}?do=no`)?.label).toMatch(/no/i);
  });
  it("the reminder and the Amber kit each carry their own labelled kit button", () => {
    const r = reminderLayout({ title: "Event tent rental", agency: "NAVY", days: 1, dueAt: now + DAY, entityName: "Test Rentals", kitUrl: `${t}?do=kit`, noticeUrl: "https://sam.gov/opp/abc/view", sentUrl: `${t}?do=sent`, dropUrl: `${t}?do=drop` }, shift);
    expect(r.subject).toMatch(/tomorrow/);
    expect(anchors(html(r.subject, r.layout)).map((x) => x.label)).toEqual(expect.arrayContaining(["Open my kit", "Read the notice"]));
    const k = amberKitLayout({ entityName: "Test Rentals", month: "2027-02", kitUrl: `${t}?do=kit`, stopUrl: `${t}?do=stop`, held: [] });
    expect(k.layout.decide[0]!.title).toMatch(/February 28/);
    expect(anchors(html(k.subject, k.layout)).find((x) => x.url === `${t}?do=kit`)?.label).toBe("Open my kit");
  });
});

describe("the Amber Grant closes at 11:59 PM Eastern, winter and summer", () => {
  it("follows daylight saving time", () => {
    expect(new Date(amberCloses("2026-12")).toISOString()).toBe("2027-01-01T04:59:00.000Z");
    expect(new Date(amberCloses("2027-06")).toISOString()).toBe("2027-07-01T03:59:00.000Z");
  });
});
