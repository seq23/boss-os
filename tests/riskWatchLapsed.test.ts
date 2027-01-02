/**
 * SOMETHING OF HERS THAT ALREADY EXPIRED IS HER DECISION, NEVER A RECEIPT (expert read, 21 Dec 2026: "[Action Required] Your
 * Squarespace Domain has expired" sat under "6 new receipts" for ten days). Invented data.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BILLING_MAIL, LET_GO, calledOff, isLetGo, lapseCards, lapseCount, lapsedReadings, noticeReadings, planRisk, settledTitles, unreadKeys } from "../scripts/ops/risk-watch.mjs";
import { classifyToniThread, mailboxReading, scanToniConnector, scanToniMailbox } from "../scripts/ops/lib/toni-mail.mjs";
import { appendToSection } from "../src/shared/boss/mail/morningSections.mjs";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const mail = (id: string, over: object) => ({ id, at: NOW - 10 * 86_400_000, date: "2026-12-11", kind: "renewal", lapsed: "yes", from_domain: "registrar.test", vendor: "Registrar", subject: "Action required", detail: "Domain example.com expired on Dec 11, 2026", ...over });

const letGoTitles = [...LET_GO].flatMap((d) => [`Renew ${d}?`, `${d} has expired`]);

describe("a lapsed domain", () => {
  it("an address she moved off and let go is never raised, and a card already carried for it leaves (her words, 21 Dec 2026)", () => {
    const old = [...LET_GO][0]!;
    expect(LET_GO.has("heygetonmylevel.com")).toBe(true);
    expect(lapsedReadings([mail("a", { detail: `Domain ${old} expired on Dec 11, 2026`, subject: `Your domain ${old} has expired` })])).toEqual([]);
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
  const ids = JSON.parse(input.source).messages.map((m: { id: string }) => m.id);
  const text = input.json?.name === "toni_triage"
    ? { messages: ids.map((id: string) => ({ id, worth: true })) }
    : { notices: ids.map((id: string) => ({ id, kind: "renewal", vendor: "Registrar", detail, ...(lapsed === undefined ? {} : { lapsed }) })) };
  return { status: "ok", provider: "fake", text: JSON.stringify(text) };
};
const scan = (read: unknown, previous: object = {}) => scanToniMailbox({
  token: async () => "fixture", rule: BILLING_MAIL, now: NOW, previous,
  list: async () => [["t1", new Set(["m1"])]] as [string, Set<string>][],
  load: async () => { throw new Error("no thread is opened"); },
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
    const said = { detail: "Your domains have expired", vendor: "Registrar" };
    const notices = [mail("a", said)];
    const title = planRisk(lapsedReadings(notices).map((r: any) => ({ ...r, was: "none" }))).decide[0]!.title;
    expect(title).toBe("Something at Registrar has expired");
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
    expect(source).toMatch(/lapse_cards = lapseCards\([^;]*prev\.lapse_cards\)/);
    expect(source).toMatch(/toMorning\("risk",[^;]*settledTitles\([^;]*lapse_cards\)/);
    // an unread or capped mailbox posts no card as settled, a retired one included
    expect(source).toContain("heldBoxes.size ? {} : lapse_cards");
    expect(source).toMatch(/saveState\("risk-watch", \{[^;]*\blapse_cards\b/);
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
