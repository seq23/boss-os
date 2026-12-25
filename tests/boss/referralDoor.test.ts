/**
 * THE PARTNER SALE DOORS (25 Dec 2026). A product's site, which has no session, posts a sale or a refund with
 * its own key. HOW IT BREAKS, each through the real worker and the real D1: a wrong or missing key, another
 * product's code, a replayed sale, a refund over the sale, a refund before the sale, a refund after the payout
 * was computed, negative or huge figures, a buyer's name or address. Every name and figure here is invented.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import { BUSINESSES } from "../../src/worker/boss/outreach/catalog";
import { computePeriod, ensurePartner, runMonthlyPayouts } from "../../src/worker/boss/outreach/referrals";

const KEY = "test-only-key-0123456789abcdef0123456789";
const BASE = "https://boss.sequoiataylor.com/api/boss";
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;
const withKey = { ...outer, DW_REFERRAL_TOKEN: KEY } as unknown as Env;

const business = (key: string) => BUSINESSES.find((b) => b.key === key)!;
const SEPT = Date.UTC(2026, 8, 10);
let wed: { id: string; code: string };
let t2r: { id: string; code: string };

const post = (door: string, body: unknown, key: string | null = KEY, e: Env = withKey) =>
  handleRequest(new Request(`${BASE}/outreach/referrals/${door}`, {
    method: "POST", headers: { "content-type": "application/json", ...(key === null ? {} : { authorization: `Bearer ${key}` }) },
    body: JSON.stringify(body),
  }), e);
const sale = (order_ref: string, amount_cents: number, over: Record<string, unknown> = {}) =>
  post("conversions", { code: wed.code, order_ref, amount_cents, occurred_at: SEPT, ...over });
const refund = (order_ref: string, refunded_cents: number, over: Record<string, unknown> = {}) =>
  post("reversals", { code: wed.code, order_ref, refunded_cents, occurred_at: SEPT, ...over });

const sales = async () => (await env.DB.prepare(`SELECT order_ref, business_key, amount_cents, refunded_cents, customer_ref FROM referral_conversions ORDER BY order_ref`).all<any>()).results;
const payouts = async () => (await env.DB.prepare(`SELECT period, amount_cents, lines, state FROM referral_payouts ORDER BY period`).all<any>())
  .results.map((r: any) => ({ period: r.period, cents: r.amount_cents, state: r.state, lines: Object.fromEntries(JSON.parse(r.lines).map((l: any) => [l.order_ref, l.cents])) }));

beforeEach(async () => {
  for (const t of ["referral_partners", "referral_conversions", "referral_payouts"]) await env.DB.prepare(`DELETE FROM ${t}`).run();
  wed = await ensurePartner(env.DB, business("weddingchecklist"), { id: "opr_w", email: "planner@partner.example", org_name: "Invented Planner" }, SEPT);
  t2r = await ensurePartner(env.DB, business("time2read"), { id: "opr_t", email: "reader@partner.example", org_name: "Invented School" }, SEPT);
});

describe("who the doors open to", () => {
  const body = () => ({ code: wed.code, order_ref: "pi_1", amount_cents: 900, occurred_at: SEPT });

  it("stays shut while no key is set, or a short one is", async () => {
    expect((await post("conversions", body(), KEY, outer)).status).toBe(401);
    expect((await post("conversions", body(), "short", { ...outer, DW_REFERRAL_TOKEN: "short" } as unknown as Env)).status).toBe(401);
    expect(await sales()).toEqual([]);
  });

  it("refuses a wrong key and no key on both doors, and writes nothing", async () => {
    for (const door of ["conversions", "reversals"]) {
      expect((await post(door, body(), `${KEY.slice(0, -1)}x`)).status).toBe(401);
      expect((await post(door, body(), null)).status).toBe(401);
    }
    expect(await sales()).toEqual([]);
    expect((await post("conversions", body())).status).toBe(200);
    expect(await sales()).toHaveLength(1);
  });

  it("opens those two posts and nothing else", async () => {
    const headers = { authorization: `Bearer ${KEY}` };
    const call = (path: string, method: string) => handleRequest(new Request(`${BASE}${path}`, { method, headers }), withKey);
    expect((await call("/outreach/referrals", "GET")).status).toBe(401);
    expect((await call("/outreach/referrals/conversions", "GET")).status).toBe(401);
    expect((await call("/outreach/referrals/conversions/", "POST")).status).toBe(401);
    expect((await call("/outreach/tick", "POST")).status).toBe(401);
    expect((await call("/outreach/settings", "POST")).status).toBe(401);
  });

  it("writes only its own product's rows, and says of another product's code what it says of no code", async () => {
    const other = await sale("pi_2", 900, { code: t2r.code });
    const unknown = await sale("pi_3", 900, { code: "WED-NOBODY" });
    expect([other.status, unknown.status]).toEqual([400, 400]);
    expect((await other.json<any>()).error).toBe(`No partner holds the code ${t2r.code}.`);
    expect(await sales()).toEqual([]);
    // A sale the owner recorded for another product is out of this key's reach, to write over or to refund.
    await env.DB.prepare(`INSERT INTO referral_conversions (id, code, business_key, order_ref, amount_cents, occurred_at, recorded_at) VALUES ('rfc_t', ?, 'time2read', 'pi_t2r', 500, ?, ?)`).bind(t2r.code, SEPT, SEPT).run();
    expect((await sale("pi_t2r", 900)).status).toBe(409);
    expect((await refund("pi_t2r", 500)).status).toBe(409);
    expect((await refund("pi_t2r", 500, { code: t2r.code })).status).toBe(400);
    expect(await sales()).toEqual([{ order_ref: "pi_t2r", business_key: "time2read", amount_cents: 500, refunded_cents: 0, customer_ref: null }]);
  });

  it("takes nothing about the buyer", async () => {
    for (const extra of [{ name: "A Buyer" }, { email: "buyer@buyer.example" }, { customer_email: "buyer@buyer.example" }, { customer_ref: "c1" }]) {
      expect((await sale("pi_4", 900, extra)).status).toBe(400);
      expect((await refund("pi_4", 900, extra)).status).toBe(400);
    }
    expect((await sale("buyer@buyer.example", 900)).status).toBe(400);
    expect((await sale("A Buyer", 900)).status).toBe(400);
    expect(await sales()).toEqual([]);
  });

  // RevenueCat's transaction id is the store's own, and its sample events show a Google Play one with dots.
  it("takes every shape of payment id, and nothing shaped like an address or a name", async () => {
    const taken = ["2000000000000001", "rcb_MadeUp-01", "GPA.1234-1234-1234-12345", "GPA.1234-1234-1234-12345..0"];
    for (const ref of taken) expect((await sale(ref, 900)).status, ref).toBe(200);
    expect((await refund("GPA.1234-1234-1234-12345..0", 900)).status).toBe(200);
    const refused = ["jane.doe", "jane.doe@buyer.example", "Jane Doe", "GPA.jane.doe", "xGPA.1234-1234-1234-12345",
      "GPA.1234-1234-1234-12345.doe", "GPA.1234-1234-1234-12345@buyer.example", "GPA.1234-1234-1234-12345..0 Jane"];
    for (const ref of refused) expect((await sale(ref, 900)).status, ref).toBe(400);
    expect((await sales()).map((r: any) => r.order_ref).sort()).toEqual([...taken].sort());
  });
});

describe("one key per product", () => {
  const APM_KEY = "test-only-apm-key-0123456789abcdef012345";
  const both = { ...withKey, APM_REFERRAL_TOKEN: APM_KEY } as unknown as Env;
  let apm: { id: string; code: string };
  beforeEach(async () => {
    apm = await ensurePartner(env.DB, business("aplayermode"), { id: "opr_a", email: "coach@partner.example", org_name: "Invented Coach" }, SEPT);
  });
  const send = (door: "conversions" | "reversals", code: string, order_ref: string, key: string, e: Env = both) =>
    post(door, { code, order_ref, [door === "conversions" ? "amount_cents" : "refunded_cents"]: 900, occurred_at: SEPT }, key, e);

  it("writes its own product's rows with its own key, in both directions, and no other product's", async () => {
    expect((await send("conversions", apm.code, "apm_1", APM_KEY)).status).toBe(200);
    expect((await send("conversions", wed.code, "wed_1", KEY)).status).toBe(200);
    for (const door of ["conversions", "reversals"] as const) {
      expect((await send(door, wed.code, "wed_1", APM_KEY)).status, `the APM key with a WED code, ${door}`).toBe(400);
      expect((await send(door, apm.code, "apm_1", KEY)).status, `the DW key with an APM code, ${door}`).toBe(400);
    }
    expect((await sales()).map((r: any) => [r.order_ref, r.business_key, r.refunded_cents]))
      .toEqual([["apm_1", "aplayermode", 0], ["wed_1", "weddingchecklist", 0]]);
    expect((await send("reversals", apm.code, "apm_1", APM_KEY)).status).toBe(200);
  });

  it("opens neither door when both keys hold the same value", async () => {
    const same = { ...withKey, APM_REFERRAL_TOKEN: KEY } as unknown as Env;
    for (const door of ["conversions", "reversals"] as const) {
      for (const code of [wed.code, apm.code]) expect((await send(door, code, "x_1", KEY, same)).status).toBe(401);
    }
    expect(await sales()).toEqual([]);
  });
});

describe("sales and refunds", () => {
  it("records a replayed sale once and keeps what was refunded", async () => {
    expect((await (await sale("pi_1", 900)).json<any>()).data.recorded).toBe(true);
    expect((await refund("pi_1", 400)).status).toBe(200);
    const again = await sale("pi_1", 900);
    expect([again.status, (await again.json<any>()).data.recorded]).toEqual([200, false]);
    expect(await sales()).toEqual([{ order_ref: "pi_1", business_key: "weddingchecklist", amount_cents: 900, refunded_cents: 400, customer_ref: null }]);
  });

  it("asks for a refund again until its sale is here, then takes the highest total once", async () => {
    expect((await refund("pi_1", 400)).status).toBe(409);
    await sale("pi_1", 900);
    const applied = async (n: number) => (await (await refund("pi_1", n)).json<any>()).data.applied;
    expect(await applied(400)).toBe(true);
    expect(await applied(400)).toBe(false);
    expect(await applied(100)).toBe(false);
    expect((await sales())[0]).toMatchObject({ refunded_cents: 400 });
    expect(await applied(900)).toBe(true);
    expect((await sales())[0]).toMatchObject({ refunded_cents: 900 });
  });

  it("refuses a refund bigger than its sale", async () => {
    await sale("pi_1", 900);
    expect((await refund("pi_1", 901)).status).toBe(400);
    expect((await sales())[0]).toMatchObject({ refunded_cents: 0 });
  });

  it("refuses negative, broken, huge and future figures", async () => {
    for (const bad of [-1, 9.5, "900", null, 1_000_001, 9e15]) {
      expect((await sale("pi_bad", bad as number)).status).toBe(400);
    }
    for (const at of [-1, 1.5, Date.now() + 3 * 86_400_000]) expect((await sale("pi_bad", 900, { occurred_at: at })).status).toBe(400);
    expect(await sales()).toEqual([]);
    await sale("pi_1", 1_000_000);
    for (const bad of [-1, 9.5, 1_000_001]) expect((await refund("pi_1", bad)).status).toBe(400);
    expect((await sales())[0]).toMatchObject({ refunded_cents: 0 });
  });
});

/**
 * The requests exactly as the product site's sender builds them (its partner outbox): these headers, these
 * four field names per door, a Stripe payment or session id as the order, milliseconds, and a refund as the
 * running total off the amount it reported.
 */
describe("the site's own requests", () => {
  const send = (kind: "conversions" | "reversals", body: unknown) =>
    handleRequest(new Request(`${BASE}/outreach/referrals/${kind}`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` }, body: JSON.stringify(body),
    }), withKey);

  it("are taken as sent, and an unknown code is answered in the words the site stops on", async () => {
    // The site drops any code that is not this shape before it ever sends.
    expect(wed.code).toMatch(/^WED-[A-HJKMNP-Z2-9]{6}$/);
    const order_ref = "cs_test_a1MadeUpSession";
    const first = { code: wed.code, order_ref, amount_cents: 2900, occurred_at: SEPT };
    expect((await send("conversions", first)).status).toBeLessThan(300);
    expect((await send("conversions", first)).status).toBeLessThan(300);
    for (const refunded_cents of [1000, 2900]) {
      expect((await send("reversals", { code: wed.code, order_ref, refunded_cents, occurred_at: Date.now() })).status).toBeLessThan(300);
    }
    expect(await sales()).toEqual([{ order_ref, business_key: "weddingchecklist", amount_cents: 2900, refunded_cents: 2900, customer_ref: null }]);
    const unknown = await send("conversions", { ...first, code: "WED-ZZZZZZ", order_ref: "pi_3MadeUpIntent" });
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain("No partner holds the code");
  });
});

describe("payouts after a refund", () => {
  const OCT = Date.UTC(2026, 9, 10);
  const NOV = Date.UTC(2026, 10, 10);

  it("takes a refund made before the month is computed off that month", async () => {
    await sale("pi_1", 1000);
    await refund("pi_1", 500);
    await computePeriod(env.DB, "2026-09", OCT);
    expect(await payouts()).toEqual([{ period: "2026-09", cents: 150, state: "computed", lines: { pi_1: 150 } }]);
  });

  it("nets a later refund off the next payouts, never below zero and never touching a written one", async () => {
    await sale("pi_1", 1000);
    await computePeriod(env.DB, "2026-09", OCT);
    await refund("pi_1", 1000);
    await sale("pi_2", 334, { occurred_at: OCT });
    await computePeriod(env.DB, "2026-10", NOV);
    await computePeriod(env.DB, "2026-10", NOV);
    await sale("pi_3", 834, { occurred_at: NOV });
    await computePeriod(env.DB, "2026-11", Date.UTC(2026, 11, 10));
    expect(await payouts()).toEqual([
      { period: "2026-09", cents: 300, state: "computed", lines: { pi_1: 300 } },
      // 100 earned, 300 owed back: nothing is paid, and 200 is still owed back.
      { period: "2026-10", cents: 0, state: "computed", lines: { pi_1: -300, pi_2: 100 } },
      { period: "2026-11", cents: 50, state: "computed", lines: { pi_3: 250 } },
    ]);
  });

  it("pays a sale that arrives after its month was computed with the next payout, once", async () => {
    await sale("pi_1", 1000);
    await computePeriod(env.DB, "2026-09", OCT);
    await sale("pi_late", 1000);
    await computePeriod(env.DB, "2026-09", OCT);
    await computePeriod(env.DB, "2026-10", NOV);
    await computePeriod(env.DB, "2026-11", Date.UTC(2026, 11, 10));
    expect((await payouts()).map((p) => [p.period, p.cents, p.lines])).toEqual([
      ["2026-09", 300, { pi_1: 300 }],
      ["2026-10", 300, { pi_late: 300 }],
    ]);
  });

  const cards = async () => (await env.DB.prepare(`SELECT title, summary FROM approvals WHERE title LIKE '%referral payout%' ORDER BY title`).all<any>()).results;
  const titles = async () => (await cards()).map((c: any) => c.title);
  const DEC = Date.UTC(2026, 11, 10);

  it("lists each order on the first card, and raises none when everything was refunded", async () => {
    await sale("pi_back", 1000);
    await refund("pi_back", 1000);
    await runMonthlyPayouts(env as never, OCT);
    expect(await cards()).toEqual([]);
    await sale("pi_kept", 900, { occurred_at: OCT });
    await runMonthlyPayouts(env as never, NOV);
    const [card] = await cards();
    expect(card.title).toBe("First referral payout run: 2026-10");
    expect(card.summary).toContain("pi_kept $2.70");
    expect(card.summary).toContain("Stripe");
    expect(card.summary).toContain("ask each one how they want to be paid");
    expect((await payouts()).at(-1)).toMatchObject({ cents: 270, state: "surfaced" });
  });

  it("raises a card for every later month that owes money, and none for a month that owes nothing", async () => {
    await sale("pi_1", 1000);
    await runMonthlyPayouts(env as never, OCT);
    await sale("pi_2", 900, { occurred_at: OCT });
    await runMonthlyPayouts(env as never, NOV);
    expect(await titles()).toEqual(["First referral payout run: 2026-09", "Referral payouts to make: 2026-10"]);
    const second = (await cards()).at(-1)!.summary;
    expect(second).toContain("pi_2 $2.70");
    expect(second).not.toContain("first affiliate payouts");
    await refund("pi_2", 900);
    await runMonthlyPayouts(env as never, DEC);
    expect((await payouts()).at(-1)).toMatchObject({ period: "2026-11", cents: 0 });
    expect(await titles()).toHaveLength(2);
  });

  it("never raises a month twice, even when marking it failed after the card was raised", async () => {
    await sale("pi_1", 1000);
    await runMonthlyPayouts(env as never, OCT);
    await runMonthlyPayouts(env as never, OCT);
    await env.DB.prepare(`UPDATE referral_payouts SET state = 'computed'`).run();
    await runMonthlyPayouts(env as never, OCT);
    expect(await titles()).toEqual(["First referral payout run: 2026-09"]);
    expect((await payouts())[0]).toMatchObject({ state: "surfaced" });
  });

  it("raises on the next run a card that failed to raise", async () => {
    await sale("pi_1", 1000);
    const down = { ...env, DB: { prepare: env.DB.prepare.bind(env.DB), batch: () => Promise.reject(new Error("D1 is down")) } };
    await expect(runMonthlyPayouts(down as never, OCT)).rejects.toThrow("D1 is down");
    expect(await cards()).toEqual([]);
    expect(await payouts()).toMatchObject([{ period: "2026-09", state: "computed" }]);
    await runMonthlyPayouts(env as never, OCT);
    expect(await titles()).toEqual(["First referral payout run: 2026-09"]);
    expect(await payouts()).toMatchObject([{ period: "2026-09", state: "surfaced" }]);
  });

  it("raises an earlier month that was computed and never reached a card", async () => {
    await sale("pi_1", 1000);
    await computePeriod(env.DB, "2026-09", OCT);
    await sale("pi_2", 900, { occurred_at: OCT });
    await runMonthlyPayouts(env as never, NOV);
    expect(await titles()).toEqual(["First referral payout run: 2026-09", "Referral payouts to make: 2026-10"]);
    expect((await payouts()).map((p) => p.state)).toEqual(["surfaced", "surfaced"]);
  });
});
