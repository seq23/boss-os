/**
 * SOMETHING OF HERS THAT ALREADY EXPIRED IS HER DECISION, NEVER A RECEIPT (expert read, 21 Dec 2026: "[Action Required] Your
 * Squarespace Domain has expired" sat under "6 new receipts" for ten days). Invented data.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { BILLING_MAIL, LET_GO, NOT_WATCHED, WATCHED, askLater, calledOff, closeRenewed, oncePerLapse, readRenewals, unreadRenewal, rdapUrl, unproved, isLetGo, keepRenewals, lapseCards, lapseCount, lapsedReadings, noticeReadings, planRisk, renewalDomains, renewalHeld, renewalReading, saidToday, settledTitles, unasked, unreadKeys } from "../scripts/ops/risk-watch.mjs";
import { classifyToniThread, mailboxReading, scanToniConnector, scanToniMailbox } from "../scripts/ops/lib/toni-mail.mjs";
import { appendToSection } from "../src/shared/boss/mail/morningSections.mjs";
import { GRID } from "../src/shared/boss/grid.mjs";
import domainMap from "../src/shared/boss/maps/domains.json";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const mail = (id: string, over: object) => ({ id, at: NOW - 10 * 86_400_000, date: "2026-12-11", kind: "renewal", lapsed: "yes", from_domain: "registrar.test", vendor: "Registrar", subject: "Action required", detail: "Domain example.com expired on Dec 11, 2026", domains: ["example.com"], ...over });

const letGoTitles = [...LET_GO].flatMap((d) => [`Renew ${d}?`, `${d} has expired`, `Could not tell if ${d} has already expired`]);

describe("a lapsed domain", () => {
  it("an address she moved off and let go is never raised, and a card already carried for it leaves (her words, 21 Dec 2026)", () => {
    const old = [...LET_GO][0]!;
    expect(LET_GO.has("heygetonmylevel.com")).toBe(true);
    expect(lapsedReadings([mail("a", { detail: `Domain ${old} expired on Dec 11, 2026`, subject: `Your domain ${old} has expired`, domains: [old] })])).toEqual([]);
    expect(isLetGo(`www.${old}`)).toBe(true);
    expect(isLetGo("time-2-read.com")).toBe(false);
    expect(settledTitles({})).toContain(`${old} has expired`);
  });
  it("what is settled reaches the kept section, and a later append that says nothing about it keeps it", () => {
    const one = appendToSection(null, "risk", { lines: ["a"], settled: ["Renew example.com?"] }, NOW) as any;
    expect(one.settled).toEqual(["Renew example.com?"]);
    expect((appendToSection(one, "risk", { lines: ["b"] }, NOW + 1000) as any).settled).toEqual(["Renew example.com?"]);
  });
  it("is one decision however many notices came, looked for past the receipts' two days, and never a receipt", () => {
    const rows = noticeReadings([mail("a", {}), mail("b", { date: "2026-12-14" }), mail("c", { at: NOW, date: "2026-12-21" })], "her mail", "charges:x", NOW) as any[];
    expect(rows.filter((r) => r.key.startsWith("charge:"))).toEqual([]);
    expect(rows.filter((r) => r.key.startsWith("lapsed:")).map((r) => r.key)).toEqual(["lapsed:example.com"]);
    const plan = planRisk(rows.filter((r) => r.key.startsWith("lapsed:")).map((r) => ({ ...r, was: null })));
    expect(plan.decide).toHaveLength(1);
    expect(plan.decide[0]!.title).toBe("example.com has expired");
    expect(plan.lines).toEqual([]);
  });
  it("an expired domain stays lapsed when the notice also says when the grace period expires", () => {
    const got = lapsedReadings([mail("a", { subject: "Your domain has expired", detail: "example.com has expired; the redemption period expires 5 Jan" })]);
    expect(got.map((r: any) => r.key)).toEqual(["lapsed:example.com"]);
  });
  it("a renewal that has not lapsed and a plain receipt stay what they were", () => {
    expect(lapsedReadings([mail("a", { lapsed: "no", detail: "Domain example.com renews on Jan 9, 2027", subject: "Your renewal" }), mail("b", { kind: "receipt", detail: "Paid $20" }), mail("c", { lapsed: "no", detail: "Domain example.com expires on Jan 9, 2027", subject: "Coming up" })])).toEqual([]);
  });
  it("a reading that is ok again settles its own card, and one still alerting does not", () => {
    expect(settledTitles({ "cloudflare-overage": "ok", "renewal:example.com": "ok", "renewal:example.org": "alert" })).toEqual([...letGoTitles, "Cloudflare is heading past your $30 this month", "Cloudflare is heading past your $10 this month", "Renew example.com?"]);
    expect(settledTitles({ "cloudflare-overage": "alert" })).toEqual(letGoTitles);
  });
});

/**
 * WHAT THE WORDS MEAN IS THE MODEL'S ANSWER, NEVER A WORD MATCH (26 Dec 2026). The fake reader below stands for the
 * model; every mail is invented.
 */
const AFTER = "example.com expires 5 Jan; after it has expired a fee applies";
const headerRow = { id: "m1", from: "Registrar <notices@registrar.test>", subject: "About your domain", at: NOW - 3_600_000, snippet: AFTER };
const answering = (lapsed: string | undefined, detail = AFTER) => async (input: { source: string; json?: { name: string } }) => {
  const source = JSON.parse(input.source);
  const ids: string[] = source.targets ?? source.messages.map((m: { id: string }) => m.id);
  const text = input.json?.name === "toni_triage"
    ? { messages: ids.map((id: string) => ({ id, worth: true })) }
    : { notices: ids.map((id: string) => ({ id, kind: "renewal", vendor: "Registrar", detail, domains: ["example.com"], ...(lapsed === undefined ? {} : { lapsed }) })) };
  return { status: "ok", provider: "fake", text: JSON.stringify(text) };
};
const scan = (read: unknown, previous: object = {}) => scanToniMailbox({
  token: async () => "fixture", rule: BILLING_MAIL, now: NOW, previous,
  list: async () => [["t1", new Set(["m1"])]] as [string, Set<string>][],
  load: async () => [{ id: "m1", internalDate: NOW - 3_600_000, headers: { from: headerRow.from, subject: headerRow.subject }, body: "x" }],
  headers: async () => [headerRow], read: read as never,
});
const cards = (notices: unknown[]) => planRisk((noticeReadings(notices as any[], "her mail", "charges:x", NOW) as any[])
  .filter((r) => r.key.startsWith("lapse")).map((r) => ({ ...r, was: null }))).decide.map((d: any) => d.title);

describe("whether something has expired is read by a model", () => {
  it("a sentence about what happens after an expiry is never an expiry (her mail, end to end)", async () => {
    const got = await scan(answering("no"));
    expect(got.why).toBeNull();
    expect(cards(got.notices)).toEqual([]);
    // still the charge notice it was
    expect((noticeReadings(got.notices as any[], "her mail", "charges:x", NOW) as any[]).map((r) => r.key)).toContain("charge:m1");
  });
  it("a real expiry is reported however it is worded, with no word for code to match", async () => {
    const got = await scan(answering("yes", "example.com is no longer registered to you since 11 Dec"));
    expect(got.why).toBeNull();
    expect(cards(got.notices)).toEqual(["example.com has expired"]);
  });
  it("an unsure, missing or unknown answer is 'could not tell', never expired and never dropped", async () => {
    for (const lapsed of ["unsure", undefined, "maybe"]) {
      const got = await scan(answering(lapsed));
      expect(cards(got.notices), String(lapsed)).toEqual(["Could not tell if example.com has already expired"]);
      expect((noticeReadings(got.notices as any[], "her mail", "charges:x", NOW) as any[]).filter((r) => r.key.startsWith("charge:"))).toEqual([]);
    }
  });
  it("the model is asked for the answer, in the words and in the shape, by every reader", async () => {
    const asked: any[] = [];
    await scan(async (input: any) => { asked.push(input); return answering("no")(input); });
    const preview = asked.find((i) => i.json.name === "toni_preview_notices");
    expect(preview.json.schema.properties.notices.items.required).toContain("lapsed");
    expect(preview.instruction).toContain("set lapsed to");
    const thread = [{ id: "m1", internalDate: NOW, headers: { from: "a@registrar.test", subject: "s" }, body: AFTER }];
    let full: any = null;
    const [row] = await classifyToniThread(thread, ["m1"], BILLING_MAIL, (async (input: any) => {
      full = input;
      return { status: "ok", text: JSON.stringify({ notices: [{ id: "m1", kind: "renewal", vendor: "R", detail: AFTER, lapsed: "yes" }] }) };
    }) as never);
    expect(full.json.schema.properties.notices.items.required).toContain("lapsed");
    expect(row!.lapsed).toBe("yes");
    let prompt = "";
    const viaConnector = scanToniConnector({ rule: BILLING_MAIL, now: NOW, ask: (p: string) => { prompt = p; return { ok: true, json: [{ id: "m1", kind: "renewal", subject: "s", detail: AFTER, lapsed: "yes" }] }; } });
    expect(prompt).toContain('"lapsed"');
    expect(prompt).toContain('"unpaid_domains"');
    expect(prompt).toContain('"domain_seller"');
    expect(viaConnector.notices[0]!.lapsed).toBe("yes");
  });
  it("a rule that does not ask (the lock check) gets no new field", async () => {
    const thread = [{ id: "m1", internalDate: NOW, headers: { from: "a@registrar.test", subject: "s" }, body: "x" }];
    let full: any = null;
    const [row] = await classifyToniThread(thread, ["m1"], { days: 7, kinds: ["locked", "other"], instruction: "Sort." }, (async (input: any) => {
      full = input;
      return { status: "ok", text: JSON.stringify({ notices: [{ id: "m1", kind: "locked", vendor: "R", detail: "d" }] }) };
    }) as never);
    expect(full.json.schema.properties.notices.items.required).toEqual(["id", "kind", "vendor", "detail"]);
    expect(row).not.toHaveProperty("lapsed");
  });
  it("a renewal saved before the model answered is read again, not decided from its words", async () => {
    const old = { id: "m1", at: headerRow.at, kind: "renewal", subject: "s", detail: "example.com has expired", date: "2026-12-21" };
    const got = await scan(answering("no"), { receipts: { m1: old } });
    expect(got.notices.map((n: any) => n.lapsed)).toEqual(["no"]);
  });
  it("no model is 'could not check': no card either way, and an earlier one is held, not cleared", async () => {
    const old = { id: "m1", at: headerRow.at, kind: "renewal", subject: "s", detail: "example.com has expired", date: "2026-12-21" };
    const got = await scan(async () => ({ status: "unavailable", provider: "fake", why: "503" }), { receipts: { m1: old } });
    expect(cards(got.notices)).toEqual([]);
    const line = mailboxReading("charges:x", { label: "her mail", ...got });
    expect(line.state).toBe("stop");
    expect(unreadKeys({ "lapsed:example.com": "alert", "lapse-check:example.org": "alert" }, {}, new Set(["personal"]))).toEqual(["lapsed:example.com", "lapse-check:example.org"]);
  });
  it("a 'has expired' card leaves only when the message it was made from is now read as not expired", () => {
    const cards = lapseCards([mail("a", {})]);
    const corrected = mail("a", { lapsed: "no", detail: AFTER });
    expect(calledOff([corrected], cards)).toEqual(["example.com has expired"]);
    expect(settledTitles({}, [corrected], cards)).toContain("example.com has expired");
    // a second notice that says it has expired keeps the card, even after the first is corrected
    expect(calledOff([corrected, mail("b", {})], lapseCards([mail("b", {})], cards))).not.toContain("example.com has expired");
    // no message read at all (the mailbox went unread) clears nothing
    expect(calledOff([], cards)).toEqual([]);
  });
  it("a settled message is retired, so a later corrected card for the same domain still clears (#1230 review)", () => {
    const first = lapseCards([mail("old", {})]);
    const answered = lapseCards([mail("old", { lapsed: "no" })], first);
    // it stays settled after its mail is gone, for a morning that was not sent
    expect(calledOff([], answered)).toEqual(["example.com has expired"]);
    const again = lapseCards([mail("new", {})], answered);
    expect(calledOff([mail("new", {})], again)).not.toContain("example.com has expired");
    expect(calledOff([], again)).toEqual([]);
    const corrected = [mail("new", { lapsed: "no" })];
    expect(calledOff(corrected, lapseCards(corrected, again))).toEqual(["example.com has expired"]);
  });
  it("one of two messages settled is retired alone; the other still holds the card", () => {
    const both = lapseCards([mail("a", {}), mail("b", {})]);
    const half = lapseCards([mail("a", { lapsed: "no" }), mail("b", {})], both);
    expect(calledOff([mail("b", {})], half)).not.toContain("example.com has expired");
    const rest = [mail("b", { lapsed: "no" })];
    expect(calledOff(rest, lapseCards(rest, half))).toEqual(["example.com has expired"]);
  });
  it("a 'could not tell' card answered or replaced retires its message too", () => {
    const title = "Could not tell if example.com has already expired";
    const first = lapseCards([mail("old", { lapsed: "unsure" })]);
    for (const over of [mail("old", { lapsed: "no" }), mail("y", {})]) {
      const again = lapseCards([mail("new", { lapsed: "unsure" })], lapseCards([over], first));
      expect(calledOff([], again), over.id).toEqual([]);
      const corrected = [mail("new", { lapsed: "no" })];
      expect(calledOff(corrected, lapseCards(corrected, again)), over.id).toContain(title);
    }
  });
  it("the expired mail leaving the 14-day window never takes the card with it, whatever a later notice says", () => {
    const cards = lapseCards([mail("a", {})]);
    const later = mail("z", { lapsed: "no", detail: "Another plan for example.com renews on Jan 9, 2027", date: "2026-12-28" });
    expect(calledOff([later], cards)).toEqual([]);
    expect(settledTitles({}, [later], lapseCards([later], cards))).not.toContain("example.com has expired");
  });
  it("a card with no domain is settled by the same title it was made with", () => {
    const said = { detail: "Your domains have expired", vendor: "Registrar", domains: [] };
    const notices = [mail("a", said)];
    const title = planRisk(lapsedReadings(notices).map((r: any) => ({ ...r, was: "none" }))).decide[0]!.title;
    expect(title).toBe("Something at Registrar (email of Fri 11 Dec, 6:00 AM CT) has expired");
    expect(settledTitles({}, [mail("a", { ...said, lapsed: "no" })], lapseCards(notices))).toContain(title);
  });
  it("a 'could not tell' card leaves once its own message is read yes or no, or the domain is said to have expired", () => {
    const title = "Could not tell if example.com has already expired";
    const cards = lapseCards([mail("a", { lapsed: "unsure" })]);
    for (const lapsed of ["yes", "no"]) expect(calledOff([mail("a", { lapsed })], cards), lapsed).toContain(title);
    expect(calledOff([mail("a", { lapsed: "unsure" })], cards)).toEqual([]);
    expect(calledOff([mail("b", { lapsed: "no" })], cards)).toEqual([]);
    expect(calledOff([mail("b", {})], cards)).toEqual([title]);
  });
  it("the run keeps what each card was made from and hands it to what is settled", () => {
    const source = readFileSync(new URL("../scripts/ops/risk-watch.mjs", import.meta.url), "utf8");
    expect(source).toContain("const lapse_cards = lapseCards(closed.notices, closed.cards);");
    expect(source).toMatch(/toMorning\("risk",[^;]*settledTitles\([^;]*lapse_cards\)/);
    // an unread or capped mailbox posts no card as settled, a retired one included
    expect(source).toContain("heldBoxes.size ? {} : lapse_cards");
    expect(source).toMatch(/saveState\("risk-watch", \{[^;]*\blapse_cards\b/);
    // the due date and the map date are handed back in and saved, a past name is said, an unasked one is not saved
    expect(source).toMatch(/renewalHeld\(d, prev\.renewals, notices\)/);
    expect(source).toMatch(/saveState\("risk-watch", \{ at: [^;]*states: unasked\(states, now\)[^;]*renewals: keepRenewals\(prev\.renewals, readings\)/);
    expect(source).toMatch(/planRisk\(oncePerLapse\(saidToday\(readings, moved\), now\)/);
    // a renewal proved this run is taken out of the notices before anything reads them, and its card is closed
    expect(source).toMatch(/closed = closeRenewed\(notices, prev\.lapse_cards, readings\)/);
    expect(source).toMatch(/noticeReadings\(closeRenewed\(box\.notices, closed\.cards, readings\)\.notices/);
    expect(source).toContain("settled: [...closed.titles, ...settledTitles(");
  });

  it("her personal Gmail is searched for something that expired or lapsed", () => {
    const lapseClause = /newer_than:14d[^)]*subject:\(([^)]*)\)/.exec(BILLING_MAIL.connectorQuery!)![1]!.split(" OR ");
    expect(lapseClause).toEqual(expect.arrayContaining(["expired", "lapsed"]));
  });
  it("a yes is never displaced by a newer unsure, and the log says how many were judged", () => {
    const rows = [mail("a", { date: "2026-12-11" }), mail("b", { date: "2026-12-20", lapsed: "unsure" })];
    expect(lapsedReadings(rows).map((r: any) => r.key)).toEqual(["lapsed:example.com"]);
    expect(lapseCount([...rows, mail("c", { kind: "receipt" })])).toBe("LAPSE-CHECK: 2 renewal notice(s) judged by a model: 1 expired, 1 could not tell.");
  });
});

/** A registry moves an expiry on by itself (RFC 3915, auto-renew grace), so a later date is never proof of payment. */
const day = (d: string) => Date.parse(`${d}T12:00:00Z`);
const name = "example.com";
const at = (registry: string, today: string, held: object = {}) => renewalReading(name, day(registry), day(today), held) as any;

describe("a renewal date", () => {
  const owed = { due: "2027-01-07" };
  it("moved before the day it was due is a renewal", () => {
    const r = at("2028-01-07", "2027-01-02", owed);
    expect(r.state).toBe("ok");
    expect(r.held.due).toBe("2028-01-07");
  });
  it("moved on or after that day proves nothing, and stays past on every later run", () => {
    const first = at("2028-01-07", "2027-01-07", owed);
    expect(first.state).toBe("past");
    expect(first.held.due).toBe("2027-01-07");
    expect(first.line).toContain("check the registrar");
    const later = at("2028-01-07", "2027-03-01", first.held);
    expect(later.state).toBe("past");
    expect(later.held.due).toBe("2027-01-07");
  });
  it("a payment read clears it, and that receipt never pays for the year after", () => {
    const receipts = [day("2027-01-10")];
    const paid = at("2028-01-07", "2027-01-11", { ...owed, receipts });
    expect(paid.state).toBe("ok");
    expect(paid.held.due).toBe("2028-01-07");
    expect(at("2029-01-07", "2028-01-07", { ...paid.held, receipts }).state).toBe("past");
  });
  it("a payment read before the registry moved is remembered until it does", () => {
    const early = at("2027-01-07", "2027-01-02", { ...owed, receipts: [day("2027-01-01")] });
    expect(early.state).toBe("alert");
    expect(early.line).toContain("not counted as renewed yet");
    const moved = at("2028-01-07", "2027-01-20", early.held);
    expect(moved.state).toBe("ok");
    expect(moved.held.due).toBe("2028-01-07");
    expect(moved.held.paid).toBeUndefined();
  });
  it("the domain map's expires, moved on a year, clears it; a few days of difference does not", () => {
    const past = at("2028-01-07", "2027-01-08", { ...owed, listed: "2027-01-07" });
    expect(past.state).toBe("past");
    expect(past.held.mapped).toBe("2027-01-07");
    expect(at("2028-01-07", "2027-01-09", { ...past.held, listed: "2028-01-07" }).state).toBe("ok");
    expect(at("2028-01-07", "2027-01-09", { ...past.held, listed: "2027-01-20" }).state).toBe("past");
  });
  it("a state saved before the due date was kept: the map's date is what was owed", () => {
    expect(at("2028-01-07", "2027-01-08", { listed: "2027-01-07" }).state).toBe("past");
    expect(at("2028-01-07", "2027-01-08").state).toBe("ok");
    expect(at("2027-01-07", "2027-01-08").state).toBe("past");
  });
  it("an unreadable registry is 'could not check' and keeps what was known", () => {
    const r = renewalReading(name, null, day("2027-01-08"), owed) as any;
    expect(r.state).toBe("stop");
    expect(keepRenewals({ [name]: { due: "2027-01-07" } }, [r])).toEqual({ [name]: { due: "2027-01-07" } });
    expect(keepRenewals({ [name]: { due: "2027-01-07" } }, [at("2028-01-07", "2027-01-02", owed)])[name]!.due).toBe("2028-01-07");
  });
  it("only a domain purchase receipt that names the domain counts", () => {
    const got = renewalHeld(name, { [name]: { due: "2027-01-07" } }, [
      mail("a", { kind: "receipt", domain_purchase: true, domain_seller: true, domains: [`www.${name}`] }),
      mail("b", { kind: "receipt", domains: [name] }),
      mail("c", { kind: "receipt", domain_purchase: true, domain_seller: true, domains: ["example.org"] }),
      mail("d", {}),
    ]) as any;
    expect(got.due).toBe("2027-01-07");
    expect(got.receipts).toHaveLength(1);
  });
  it("past is said every morning, never as a card, and 'back to normal' only once it is ok", () => {
    const past = at("2028-01-07", "2027-01-09", owed);
    const said = saidToday([past], []);
    expect(said).toHaveLength(1);
    const plan = planRisk(said.map((r: any) => ({ ...r, was: "past" })));
    expect(plan.lines).toEqual([past.line]);
    expect(plan.decide).toEqual([]);
    const back = planRisk([{ key: `renewal:${name}`, state: "ok", was: "past", line: "x" }]).lines;
    expect(back).toHaveLength(1);
    expect(back[0]).toMatch(/is back to normal/);
  });
});

describe("a name she let go", () => {
  const rows = JSON.parse(readFileSync(new URL("../src/shared/boss/maps/domains.json", import.meta.url), "utf8")).rows;
  const retired = rows.filter((r: any) => r.tier === "retire").map((r: any) => r.domain) as string[];
  it("every retired row is silent: not asked of a registry, not carded, and leaving the list says nothing", () => {
    expect(retired.length).toBeGreaterThan(0);
    for (const d of retired) {
      expect(renewalDomains([d, `www.${d}`]), d).toEqual([]);
      expect(lapsedReadings([mail("a", { domains: [d] })]), d).toEqual([]);
      expect(planRisk([{ key: `renewal:${d}`, state: "cleared", was: "alert", line: "x" }]).lines, d).toEqual([]);
    }
  });
});

describe("a name already on her list for a later day", () => {
  const d = "theaccidentguides.com";
  const alert = { key: `renewal:${d}`, state: "alert", was: "ok", line: `${d} renews in 0 days.` };
  it("is stated and not asked until that day, and is still unasked in the saved state", () => {
    expect(askLater(alert.key, day("2027-01-07"))).toBe(true);
    expect(askLater(alert.key, day("2027-01-08"))).toBe(false);
    const before = planRisk([alert], { now: day("2027-01-07") });
    expect(before.lines).toEqual([alert.line]);
    expect(before.decide).toEqual([]);
    const states = { [alert.key]: "alert", [`renewal:${name}`]: "alert" };
    expect(unasked(states, day("2027-01-07"))).toEqual({ [`renewal:${name}`]: "alert" });
    expect(unasked(states, day("2027-01-08"))).toEqual(states);
    expect(planRisk([alert], { now: day("2027-01-08") }).decide).toHaveLength(1);
  });
});

describe("a notice that names no domain", () => {
  const reader = (full: object[] | null) => (async (input: { source: string; json?: { name: string } }) => {
    const source = JSON.parse(input.source);
  const ids: string[] = source.targets ?? source.messages.map((m: { id: string }) => m.id);
    if (input.json?.name === "toni_triage") return { status: "ok", provider: "fake", text: JSON.stringify({ messages: ids.map((id: string) => ({ id, worth: true })) }) };
    const preview = input.json?.name === "toni_preview_notices";
    if (!preview && full === null) return { status: "unavailable", provider: "fake", why: "503" };
    const domains = preview ? [] : full!.map((x: any) => x.domain);
    return { status: "ok", provider: "fake", text: JSON.stringify({ notices: ids.map((id: string) => ({ id, kind: "renewal", vendor: "Registrar", detail: "Your domains have expired", lapsed: "yes", domains })) }) };
  }) as never;

  it("is read in full, and one card is raised for each domain she still holds", async () => {
    const got = await scan(reader([{ domain: "example.com" }, { domain: "example.org" }, { domain: [...LET_GO][0] }]));
    expect(got.why).toBeNull();
    expect(cards(got.notices)).toEqual(["example.com has expired", "example.org has expired"]);
  });
  it("with no model for the full read it is 'could not check', never a settled answer", async () => {
    const got = await scan(reader(null));
    const line = mailboxReading("charges:x", { label: "her mail", ...got });
    expect(line.state).toBe("stop");
  });
  it("saved before the domains were read, it is read in full now", async () => {
    const saved = { id: "m1", at: headerRow.at, kind: "renewal", subject: "s", detail: "Your domains have expired", date: "2026-12-21", lapsed: "yes", vendor: "Registrar", from_domain: "registrar.test" };
    const got = await scan(reader([{ domain: "example.com" }]), { receipts: { m1: saved } });
    expect(cards(got.notices)).toEqual(["example.com has expired"]);
  });
});

describe("a second expiry from the same company", () => {
  const unnamed = (id: string, over: object = {}) => mail(id, { domains: [], ...over });
  it("raises its own card", () => {
    const keys = lapsedReadings([unnamed("a"), unnamed("b", { at: NOW - 86_400_000 })]).map((r: any) => r.key);
    expect(keys).toEqual(["lapsed:msg:a", "lapsed:msg:b"]);
  });
  it("a card made under the company's name stays with its own message, and a card she closed is not raised again", () => {
    const old = { "lapsed:registrar.test": { titles: ["Something at Registrar has expired"], ids: ["a"] } };
    const got = lapsedReadings([unnamed("a"), unnamed("b")], old) as any[];
    expect(got.map((r) => r.key)).toEqual(["lapsed:registrar.test", "lapsed:msg:b"]);
    expect(got[0].thing).toBe("Something at Registrar");
  });
  it("the old card settles once its message is read with names, and the names carry it", () => {
    const old = { "lapsed:registrar.test": { titles: ["Something at Registrar has expired"], ids: ["a"] } };
    const named = [mail("a", {})];
    const next = lapseCards(named, old);
    expect(calledOff(named, next)).toContain("Something at Registrar has expired");
    expect(calledOff(named, next)).not.toContain("example.com has expired");
    expect(next["lapsed:example.com"]!.ids).toEqual(["a"]);
    expect(calledOff([], lapseCards([], next))).toEqual(["Something at Registrar has expired"]);
  });
});

describe("a payment that did not stick", () => {
  const owed = { due: "2027-01-07" };
  const receipts = [day("2027-01-10")];
  const paid = () => at("2028-01-07", "2027-01-11", { ...owed, receipts });
  it("a refund after it takes it back for good, and a newer payment clears it", () => {
    const refunds = [day("2027-01-15")];
    const undone = at("2028-01-07", "2027-01-20", { ...paid().held, receipts, refunds });
    expect(undone.state).toBe("past");
    expect(undone.held.due).toBe("2027-01-07");
    expect(undone.line).toContain("failed or was refunded");
    expect(undone.line).not.toContain("renewed;");
    expect(at("2028-01-07", "2027-03-01", { ...undone.held, receipts, refunds }).state).toBe("past");
    expect(at("2028-01-07", "2027-01-22", { ...undone.held, receipts: [...receipts, day("2027-01-21")], refunds }).state).toBe("ok");
  });
  it("refunded before the date it was for, that date is still owed after the registry has moved", () => {
    const first = [day("2027-01-01")];
    const early = at("2028-01-07", "2027-01-02", { ...owed, receipts: first });
    const refunded = at("2028-01-07", "2027-01-04", { ...early.held, receipts: first, refunds: [day("2027-01-03")] });
    expect(refunded.held.due).toBe("2027-01-07");
    expect(at("2028-01-07", "2027-01-07", { ...refunded.held, receipts: first, refunds: [day("2027-01-03")] }).state).toBe("past");
  });
  it("a refund months later is about something else", () => {
    expect(at("2028-01-07", "2027-06-02", { ...paid().held, receipts, refunds: [day("2027-06-01")] }).state).toBe("ok");
  });
  it("a payment saved with nothing to date it is not believed over a refund", () => {
    const r = at("2027-01-07", "2027-01-02", { ...owed, paid: true, refunds: [day("2027-01-01")] });
    expect(r.state).toBe("alert");
    expect(r.line).toContain("failed or was refunded");
  });
  it("paid for, and the registry never moved: after three days it is not renewed", () => {
    const early = { ...owed, receipts: [day("2027-01-01")] };
    expect(at("2027-01-07", "2027-01-09", early).line).toContain("not counted as renewed yet");
    const late = at("2027-01-07", "2027-01-10", early);
    expect(late.state).toBe("past");
    expect(late.line).toContain("has not been renewed");
  });
  const bought = (id: string, over: object = {}) => mail(id, { kind: "receipt", lapsed: "no", domain_purchase: true, domain_seller: true, domains: [name], unpaid_domains: [], ...over });
  it("only a charge that stuck is a receipt, and that is answered per name", () => {
    const got = renewalHeld(name, {}, [
      bought("a", { unpaid_domains: [name] }),
      mail("b", { kind: "payment_failed", unpaid_domains: [`www.${name}`] }),
      bought("c", { domains: [name, "example.org"], unpaid_domains: ["example.org"] }),
    ]) as any;
    expect(got.receipts).toHaveLength(1);
    expect(got.refunds).toHaveLength(2);
  });
  it("a preview is not proof, and neither is mail from someone who does not sell domains", () => {
    const preview = renewalHeld(name, {}, [bought("a", { full: false })]) as any;
    expect(preview.receipts).toHaveLength(0);
    expect(preview.unread).toBe(true);
    const r = at("2028-01-07", "2027-01-08", { ...owed, ...preview });
    expect(r.state).toBe("past");
    expect(r.line).toContain("couldn't be checked");
    expect((renewalHeld(name, {}, [bought("b", { domain_seller: false })]) as any).receipts).toHaveLength(0);
    expect((renewalHeld(name, {}, [bought("c", { full: true })]) as any).receipts).toHaveLength(1);
  });
  it("a receipt and its refund read together are not a renewal, in either order, before or after the day", () => {
    const pair = [bought("a", { at: day("2027-01-01") }), mail("b", { kind: "receipt", unpaid_domains: [name], at: day("2027-01-02") })];
    for (const notices of [pair, [...pair].reverse()]) {
      const early = at("2028-01-07", "2027-01-03", { ...owed, ...renewalHeld(name, {}, notices) });
      expect(early.state).toBe("alert");
      expect(early.held.due).toBe("2027-01-07");
      expect(early.held.proved).toBeUndefined();
      expect(early.renewed).toBeUndefined();
      expect(early.line).toContain("failed or was refunded");
      const late = at("2028-01-07", "2027-01-08", { ...owed, ...renewalHeld(name, {}, notices) });
      expect(late.state).toBe("past");
      // both mails have left the window: the refusal is still remembered
      expect(at("2028-01-07", "2027-01-04", early.held).state).toBe("alert");
      expect(at("2028-01-07", "2027-03-01", early.held).line).toContain("failed or was refunded");
    }
  });
  it("a refund only a preview showed is said, and writes nothing over a proof", () => {
    const proof = paid();
    const doubted = at("2028-01-07", "2027-01-20", { ...proof.held, receipts, refunds: [day("2027-01-15")], unread: true });
    expect(doubted.state).toBe("past");
    expect(doubted.held.proved).toEqual(proof.held.proved);
    expect(doubted.held.reversed).toBeUndefined();
    expect(at("2028-01-07", "2027-03-01", doubted.held).state).toBe("ok");
  });
  it("a payment made long before the day is saved, so a later refund takes it back", () => {
    const first = at("2028-01-07", "2026-11-01", { ...owed, receipts: [day("2026-11-01")] });
    expect(first.held.proved.owed).toBe("2027-01-07");
    const undone = at("2028-01-07", "2026-12-01", { ...first.held, refunds: [day("2026-11-20")] });
    expect(undone.held.due).toBe("2027-01-07");
    expect(undone.state).toBe("alert");
  });
  it("a name that cannot be looked up keeps saying it is past", async () => {
    expect(unreadRenewal(name, "RDAP unreachable").state).toBe("stop");
    vi.stubGlobal("fetch", async () => { throw new Error("down"); });
    const [down] = await readRenewals([name], day("2027-01-09"), () => ({ past: "2027-01-07" }));
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const [gone] = await readRenewals([name], day("2027-01-09"), () => ({ past: "2027-01-07" }));
    vi.unstubAllGlobals();
    for (const r of [down!, gone!]) {
      expect(r.state).toBe("past");
      expect(r.line).toContain("2027-01-07");
    }
  });
  it("the model is asked for transfers, renewals and refunds, and its refund answer is kept", async () => {
    expect(BILLING_MAIL.instruction).toMatch(/transfer/);
    expect(BILLING_MAIL.instruction).toContain("unpaid_domains");
    expect(BILLING_MAIL.instruction).toContain("domain_seller");
    expect(BILLING_MAIL.connectorQuery).toMatch(/transferred/);
    expect(BILLING_MAIL.connectorQuery).toMatch(/refunded/);
    const thread = [{ id: "m1", internalDate: NOW, headers: { from: "a@registrar.test", subject: "s" }, body: "x" }];
    let full: any = null;
    const [row] = await classifyToniThread(thread, ["m1"], BILLING_MAIL, (async (input: any) => {
      full = input;
      return { status: "ok", text: JSON.stringify({ notices: [{ id: "m1", kind: "receipt", vendor: "R", detail: "d", lapsed: "no", domains: [name], unpaid_domains: [`www.${name}`, "not a domain"], domain_seller: true }] }) };
    }) as never);
    expect(full.json.schema.properties.notices.items.required).toEqual(expect.arrayContaining(["unpaid_domains", "domain_seller"]));
    expect((row as any).unpaid_domains).toEqual([`www.${name}`]);
    expect((row as any).domain_seller).toBe(true);
    // anything but a plain yes from the model is not a seller
    for (const domain_seller of [false, "yes", undefined]) {
      const [other] = await classifyToniThread(thread, ["m1"], BILLING_MAIL, (async () => ({ status: "ok", text: JSON.stringify({ notices: [{ id: "m1", kind: "receipt", vendor: "R", detail: "d", lapsed: "no", domains: [name], unpaid_domains: [], domain_seller }] }) })) as never);
      expect((other as any).domain_seller).toBe(false);
    }
  });
});

describe("what the past line may claim", () => {
  it("with a mailbox unread it says it could not check, not that no payment was read", () => {
    const r = at("2027-01-07", "2027-01-08", { unchecked: ["her Gmail"] });
    expect(r.line).toContain("couldn't be checked: her Gmail was not read in full");
    expect(r.line).not.toContain("no payment");
    expect(at("2027-01-07", "2027-01-08").line).toContain("no payment for it has been read");
    expect(at("2027-01-07", "2027-01-08", { unchecked: ["her Gmail", "spry.vc"] }).line).toContain("her Gmail and spry.vc were not read");
  });
  it("a receipt sorted from its preview is read in full while a renewal waits on a payment", async () => {
    const saved = { id: "m1", at: headerRow.at, kind: "receipt", subject: "s", detail: "order", date: "2026-12-21", vendor: "Registrar", from_domain: "registrar.test", lapsed: "no", domains: ["example.org"] };
    let reads = 0;
    const read = (async (input: { json?: { name: string } }) => {
      if (input.json?.name === "toni_triage") return { status: "ok", provider: "fake", text: JSON.stringify({ messages: [{ id: "m1", worth: true }] }) };
      reads += 1;
      return { status: "ok", provider: "fake", text: JSON.stringify({ notices: [{ id: "m1", kind: "receipt", vendor: "Registrar", detail: "transfer completed", lapsed: "no", domains: [name], domain_purchase: true, domain_seller: true }] }) };
    }) as never;
    const run = (rule: object) => scanToniMailbox({
      token: async () => "fixture", rule: rule as never, now: NOW, previous: { receipts: { m1: saved } },
      list: async () => [["t1", new Set(["m1"])]] as [string, Set<string>][],
      load: async () => [{ id: "m1", internalDate: NOW - 3_600_000, headers: { from: headerRow.from, subject: headerRow.subject }, body: "x" }],
      headers: async () => [headerRow], read,
    } as never);
    await run(BILLING_MAIL);
    expect(reads).toBe(0);
    const got = await run({ ...BILLING_MAIL, receiptsInFull: true }) as any;
    expect(renewalHeld(name, {}, got.notices).receipts).toHaveLength(1);
  });
  it("a domain payment saved before each name and the sender were answered is read again", async () => {
    const saved = { id: "m1", at: headerRow.at, kind: "receipt", subject: "s", detail: "order", date: "2026-12-21", vendor: "Registrar", from_domain: "registrar.test", lapsed: "no", domains: [name], domain_purchase: true, full: true };
    const got = await scanToniMailbox({
      token: async () => "fixture", rule: BILLING_MAIL as never, now: NOW, previous: { receipts: { m1: saved } },
      list: async () => [["t1", new Set(["m1"])]] as [string, Set<string>][],
      load: async () => [{ id: "m1", internalDate: NOW - 3_600_000, headers: { from: headerRow.from, subject: headerRow.subject }, body: "x" }],
      headers: async () => [headerRow],
      read: (async (input: { json?: { name: string } }) => input.json?.name === "toni_triage"
        ? { status: "ok", provider: "fake", text: JSON.stringify({ messages: [{ id: "m1", worth: true }] }) }
        : { status: "ok", provider: "fake", text: JSON.stringify({ notices: [{ id: "m1", kind: "receipt", vendor: "Registrar", detail: "refunded", lapsed: "no", domains: [name], domain_purchase: true, unpaid_domains: [name], domain_seller: true }] }) }) as never,
    } as never) as any;
    const held = renewalHeld(name, {}, got.notices);
    expect(held.receipts).toHaveLength(0);
    expect(held.refunds).toHaveLength(1);
  });
  it("a domain purchase seen in a preview is read in full, and counts only when that read answers", async () => {
    const row = (domain: string) => ({ id: "m1", kind: "receipt", vendor: "Registrar", detail: "d", lapsed: "no", domains: [domain], domain_purchase: true, domain_seller: true });
    const read = (full: string) => (async (input: { json?: { name: string } }) => {
      if (input.json?.name === "toni_triage") return { status: "ok", provider: "fake", text: JSON.stringify({ messages: [{ id: "m1", worth: true }] }) };
      const preview = input.json?.name === "toni_preview_notices";
      if (!preview && full === "down") return { status: "unavailable", provider: "fake", why: "503" };
      return { status: "ok", provider: "fake", text: JSON.stringify({ notices: [row(preview ? "example.org" : full)] }) };
    }) as never;
    const got = await scan(read(name)) as any;
    expect(renewalHeld(name, {}, got.notices).receipts).toHaveLength(1);
    const down = await scan(read("down")) as any;
    const held = renewalHeld("example.org", {}, down.notices);
    expect(held.receipts).toHaveLength(0);
    expect(held.unread).toBe(true);
  });
  it("a name waits on a payment from its date until one is proved", () => {
    const saved = { "a.com": { due: "2027-01-01" }, "b.com": { due: "2027-01-01", paid: true }, "c.com": { due: "2027-02-01" } };
    expect(unproved(saved, ["a.com", "b.com", "c.com"], day("2027-01-02"))).toEqual(["a.com"]);
  });
});

describe("a lapse until it ends", () => {
  const past = { key: `renewal:${name}`, state: "past", line: "p" };
  const card = { key: `lapsed:${name}`, state: "alert", line: "c" };
  it("a card never silences the past line, on the morning it is made or any later one", () => {
    for (const today of ["2027-01-09", "2027-01-12", "2027-03-01"]) {
      expect(oncePerLapse(saidToday([past, card] as any, [card] as any), day(today)), today).toContain(past);
      expect(oncePerLapse(saidToday([past] as any, []), day(today)), today).toEqual([past]);
    }
  });
  it("before the day it was put on her list for, the past line says it and the notice does not", () => {
    const later = { key: "lapsed:dentistryguides.com", state: "alert", line: "c" };
    const line = { key: "renewal:dentistryguides.com", state: "past", line: "p" };
    expect(oncePerLapse([line, later] as any, day("2027-01-05"))).toEqual([line]);
  });
});

describe("a renewed name is not also called expired", () => {
  const expired = mail("a", { at: day("2027-01-05") });
  const cards = lapseCards([expired]);
  const renewedOn = (today: string, receipt: string) => at("2028-01-07", today, { due: "2027-01-07", receipts: [day(receipt)] });
  it("its notice and its card end when the renewal is proved", () => {
    expect(cards[`lapsed:${name}`]!.titles).toEqual([`${name} has expired`]);
    const r = renewedOn("2027-01-09", "2027-01-08");
    const closed = closeRenewed([expired], cards, [r]);
    expect(closed.notices).toEqual([]);
    expect(closed.cards).toEqual({});
    expect(closed.titles).toContain(`${name} has expired`);
    expect(closed.titles).toContain(`Could not tell if ${name} has already expired`);
    expect(noticeReadings(closed.notices, "her mail", "charges:x", day("2027-01-09"), undefined, closed.cards).filter((x: any) => x.key.startsWith("lapsed:"))).toEqual([]);
    // the next morning the renewal is still remembered, the old notice still in the window
    const next = at("2028-01-07", "2027-01-10", r.held);
    expect(closeRenewed([expired], cards, [next]).notices).toEqual([]);
  });
  it("another name on the same notice stays expired", () => {
    const both = mail("b", { at: day("2027-01-05"), domains: [name, "example.org"] });
    const closed = closeRenewed([both], lapseCards([both]), [renewedOn("2027-01-09", "2027-01-08")]);
    expect(closed.notices.map((m: any) => m.domains)).toEqual([["example.org"]]);
    expect(Object.keys(closed.cards)).toEqual(["lapsed:example.org"]);
    expect(closed.titles).not.toContain("example.org has expired");
  });
  it("a notice sent after the payment still counts, and an unproved name keeps its card", () => {
    const newer = mail("c", { at: day("2027-01-09") });
    const after = closeRenewed([newer], lapseCards([newer]), [renewedOn("2027-01-10", "2027-01-08")]);
    expect(after.notices).toEqual([newer]);
    expect(after.titles).toEqual([]);
    const unproved = closeRenewed([expired], cards, [at("2028-01-07", "2027-01-09", { due: "2027-01-07" })]);
    expect(unproved.notices).toEqual([expired]);
    expect(unproved.cards).toEqual(cards);
    expect(unproved.titles).toEqual([]);
  });
});

describe("which names are watched", () => {
  const rows = (domainMap as any).rows as Array<{ domain: string }>;
  it("every name in the register is watched or has its reason not to be", () => {
    expect(WATCHED.length + NOT_WATCHED.size).toBe(rows.length);
    for (const { domain } of rows) expect(WATCHED.includes(domain) !== NOT_WATCHED.has(domain), domain).toBe(true);
    expect(WATCHED).toContain("heyscootertaylor.com");
    expect(renewalDomains(["westpeek.live", name])).toEqual([name]);
  });
  it("no site the old list named has dropped out of the register", () => {
    const known = new Set(rows.map((r) => r.domain));
    for (const d of GRID.flatMap((p: any) => p.domains ?? [])) expect(known.has(d.replace(/^www\./, "").split(".").slice(-2).join(".")), d).toBe(true);
  });
  it("the two suffixes the public bootstrap cannot answer go to their registries", () => {
    expect(rdapUrl("spry.vc")).toBe("https://rdap.identitydigital.services/rdap/domain/spry.vc");
    expect(rdapUrl("westpeek.co")).toBe("https://rdap.registry.co/co/domain/westpeek.co");
  });
  it("runs before her 06:40 email, on the names and mail the run really uses", () => {
    const installer = readFileSync(new URL("../scripts/ops/install-agent-launchd.sh", import.meta.url), "utf8");
    const slot = /<string>\$RISK_LABEL<\/string>[\s\S]*?<key>Hour<\/key><integer>(\d+)<\/integer>/.exec(installer);
    expect(slot).not.toBeNull();
    expect(Number(slot![1])).toBeLessThan(6);
    const source = readFileSync(new URL("../scripts/ops/risk-watch.mjs", import.meta.url), "utf8");
    expect(source).toMatch(/const domains = \[\.\.\.WATCHED, \.\.\.senderDomains\]/);
    expect(source).toMatch(/readToniMail\(\{ \.\.\.BILLING_MAIL, receiptsInFull \}/);
    expect(source).toMatch(/renewalHeld\(d, prev\.renewals, notices\), unchecked/);
  });
});
