/**
 * SOMETHING OF HERS THAT ALREADY EXPIRED IS HER DECISION, NEVER A RECEIPT (expert read, 21 Dec 2026: "[Action Required] Your
 * Squarespace Domain has expired" sat under "6 new receipts" for ten days). Invented data.
 */
import { describe, expect, it } from "vitest";
import { LET_GO, isLetGo, lapsedReadings, noticeReadings, planRisk, settledTitles } from "../scripts/ops/risk-watch.mjs";
import { appendToSection } from "../src/shared/boss/mail/morningSections.mjs";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const mail = (id: string, over: object) => ({ id, at: NOW - 10 * 86_400_000, date: "2026-12-11", kind: "renewal", from_domain: "registrar.test", vendor: "Registrar", subject: "Action required", detail: "Domain example.com expired on Dec 11, 2026", ...over });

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
    expect(lapsedReadings([mail("a", { detail: "Domain example.com renews on Jan 9, 2027", subject: "Your renewal" }), mail("b", { kind: "receipt", detail: "Paid $20" }), mail("c", { detail: "Domain example.com expires on Jan 9, 2027", subject: "Coming up" })])).toEqual([]);
  });
  it("a reading that is ok again settles its own card, and one still alerting does not", () => {
    expect(settledTitles({ "cloudflare-overage": "ok", "renewal:example.com": "ok", "renewal:example.org": "alert" })).toEqual([...letGoTitles, "Cloudflare is heading past your $10 this month", "Renew example.com?"]);
    expect(settledTitles({ "cloudflare-overage": "alert" })).toEqual(letGoTitles);
  });
});
