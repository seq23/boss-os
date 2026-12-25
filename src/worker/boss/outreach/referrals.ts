/**
 * REFERRAL CODES AND THE MONTHLY PAYOUT LEDGER (affiliates: 30% of the referred customer's first
 * year of revenue).
 *
 * ─── How a sale reaches the ledger ──────────────────────────────────────────
 * A partner shares `https://<product>/?ref=<CODE>`. The product's Stripe Checkout carries the code
 * as `metadata[ref]`, beside the `metadata[sku]` ApprovalPrep already writes, and the sale is posted
 * here (`POST /api/boss/outreach/referrals/conversions`, one row per order, idempotent on the order). A
 * refund is posted to `.../referrals/reversals` as the total taken off that order.
 *
 * ─── Payouts are never sent by code ─────────────────────────────────────────
 * On the 1st (America/Chicago) last month's rows are computed into `referral_payouts` as
 * 'computed'. The FIRST time any payout exists, a card goes in front of the owner; nothing here
 * moves money, and no route does either.
 */
import type { Env } from "../env";
import { safeEqual } from "../auth";
import { newId, sha256Hex } from "../lib/id";
import { badRequest, conflict } from "../lib/http";
import type { Business } from "./catalog";
import { chicagoParts, DAY_MS } from "./brakes";

const PREFIX: Record<string, string> = {
  time2read: "T2R", aplayermode: "APM", approvalprep: "AP", weddingchecklist: "WED",
};
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function makeCode(businessKey: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const tail = [...bytes].map((x) => ALPHABET[x % ALPHABET.length]).join("");
  return `${PREFIX[businessKey] ?? "REF"}-${tail}`;
}

export async function ensurePartner(db: D1Database, b: Business, p: { id: string; email: string; org_name?: string | null }, now: number) {
  const existing = await db.prepare(`SELECT * FROM referral_partners WHERE business_key = ? AND email = ?`).bind(b.key, p.email).first<any>();
  if (existing) return existing as { id: string; code: string };
  for (let i = 0; i < 5; i++) {
    const code = makeCode(b.key);
    const r = await db.prepare(
      `INSERT INTO referral_partners (id, business_key, prospect_id, email, name, code, share_bps, created_at)
       VALUES (?,?,?,?,?,?,3000,?) ON CONFLICT DO NOTHING`,
    ).bind(newId("rfp"), b.key, p.id, p.email, p.org_name ?? null, code, now).run();
    if ((r.meta?.changes ?? 0) > 0) return (await db.prepare(`SELECT * FROM referral_partners WHERE code = ?`).bind(code).first<any>()) as { id: string; code: string };
  }
  throw new Error("Could not mint a unique referral code in five tries.");
}

export interface ConversionInput {
  code: string;
  order_ref: string;
  customer_ref?: string | null;
  amount_cents: number;
  occurred_at?: number;
}

/** No sale this large is sold: a bigger figure is a mistake or a forgery. */
export const MAX_SALE_CENTS = 1_000_000;
const cents = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= MAX_SALE_CENTS;

/**
 * THE MACHINE DOOR (a product's site, which has no session): `Authorization: Bearer <its key>` on these two
 * POSTs and nothing else. One key per product, and it writes that product's rows only. A key that is not set
 * (or is shorter than 32 characters) matches nothing, and a value held by two keys opens neither door.
 */
export const REFERRAL_DOOR_PATHS: ReadonlySet<string> = new Set(["/api/outreach/referrals/conversions", "/api/outreach/referrals/reversals"]);
const DOORS = [
  { secret: "DW_REFERRAL_TOKEN", business: "weddingchecklist" },
  { secret: "APM_REFERRAL_TOKEN", business: "aplayermode" },
] as const;
/** A payment id: letters, digits, _ and -, or a Google Play order id (GPA.1234-1234-1234-12345, renewals ..0). No @, no space, no other dot. */
const ORDER_REF = /^(?:[A-Za-z0-9_-]{1,200}|GPA\.\d{4}-\d{4}-\d{4}-\d{5}(?:\.\.\d{1,4})?)$/;

export const bearer = (authorization: string | undefined): string | null => /^Bearer\s+(\S+)$/.exec(authorization ?? "")?.[1] ?? null;

/** True when this request carries its own key: the session gate leaves it to the route, which checks it. */
export function referralMachineRequest(method: string, path: string, authorization: string | undefined): boolean {
  return method === "POST" && REFERRAL_DOOR_PATHS.has(path) && bearer(authorization) !== null;
}

/** The product this key opens, or null. Digests are compared, in constant time. */
export async function referralBusiness(env: Env, token: string): Promise<string | null> {
  const given = await sha256Hex(token);
  const opens: string[] = [];
  for (const d of DOORS) {
    const want = env[d.secret] ?? "";
    if (want.length >= 32 && safeEqual(given, await sha256Hex(want))) opens.push(d.business);
  }
  // Two keys set to one value would let either site write under either product: neither opens.
  return opens.length === 1 ? opens[0]! : null;
}

/** What a site may send, and nothing more: a buyer's name or address is refused, not ignored. */
export function machineBody(body: unknown, amountField: "amount_cents" | "refunded_cents"): ConversionInput & { refunded_cents?: number } {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest(`Send JSON: { code, order_ref, ${amountField} }.`);
  const allowed = ["code", "order_ref", amountField, "occurred_at"];
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length) throw badRequest(`Only ${allowed.join(", ")} are taken: nothing about the buyer. Refused: ${extra.join(", ").slice(0, 100)}.`);
  const b = body as ConversionInput;
  // A payment id, never an email address or a name.
  if (typeof b.order_ref !== "string" || !ORDER_REF.test(b.order_ref)) throw badRequest("order_ref is the payment id: letters, digits, _ and - only, or a Google Play GPA order id.");
  const at = b.occurred_at;
  if (at !== undefined && (!Number.isInteger(at) || at <= 0 || at > Date.now() + DAY_MS)) throw badRequest("occurred_at is a time in milliseconds, not in the future.");
  return b;
}

/** The partner who holds `code`; a code of another product than `only` reads the same as an unknown one. */
async function partnerFor(db: D1Database, raw: unknown, only?: string) {
  const code = String(raw ?? "").trim().toUpperCase();
  const partner = await db.prepare(`SELECT * FROM referral_partners WHERE code = ?`).bind(code).first<any>();
  // The site treats these words, and only these, as final.
  if (!partner || (only && partner.business_key !== only)) throw badRequest(`No partner holds the code ${code.slice(0, 40)}.`);
  return { code, business_key: partner.business_key as string };
}

export async function recordConversion(db: D1Database, c: ConversionInput, now = Date.now(), only?: string) {
  const { code, business_key } = await partnerFor(db, c.code, only);
  if (!c.order_ref || !cents(c.amount_cents)) throw badRequest(`A conversion needs order_ref and an integer amount_cents from 0 to ${MAX_SALE_CENTS}.`);
  const r = await db.prepare(
    `INSERT INTO referral_conversions (id, code, business_key, order_ref, customer_ref, amount_cents, occurred_at, recorded_at)
     VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(order_ref) DO NOTHING`,
  ).bind(newId("rfc"), code, business_key, c.order_ref, c.customer_ref ?? null, c.amount_cents, c.occurred_at ?? now, now).run();
  const recorded = (r.meta?.changes ?? 0) > 0;
  if (!recorded) {
    const held = await db.prepare(`SELECT business_key FROM referral_conversions WHERE order_ref = ?`).bind(c.order_ref).first<any>();
    if (held?.business_key !== business_key) throw conflict("That order_ref is already held.");
  }
  return { recorded, business_key };
}

/**
 * A refund. `refunded_cents` is the total to take off the sale, never a delta, so the same or a smaller
 * figure changes nothing. A sale not here yet is a 409: the site keeps the refund and sends it again.
 */
export async function recordReversal(db: D1Database, c: { code?: string; order_ref?: string; refunded_cents?: number }, only?: string) {
  const { code, business_key } = await partnerFor(db, c.code, only);
  if (!c.order_ref || !cents(c.refunded_cents)) throw badRequest(`A reversal needs order_ref and an integer refunded_cents from 0 to ${MAX_SALE_CENTS}.`);
  const sale = await db.prepare(`SELECT amount_cents FROM referral_conversions WHERE order_ref = ? AND code = ? AND business_key = ?`)
    .bind(c.order_ref, code, business_key).first<any>();
  if (!sale) throw conflict("No sale with that order_ref under that code yet. Send it again later.");
  if (c.refunded_cents > sale.amount_cents) throw badRequest("refunded_cents is more than the sale.");
  const r = await db.prepare(`UPDATE referral_conversions SET refunded_cents = ? WHERE order_ref = ? AND refunded_cents < ?`)
    .bind(c.refunded_cents, c.order_ref, c.refunded_cents).run();
  return { applied: (r.meta?.changes ?? 0) > 0, business_key };
}

/** "2026-10" for the Chicago month containing `now`, and the month before it. */
export function months(now: number): { current: string; previous: string } {
  const day = chicagoParts(now).day;
  const [y = 1970, m = 1] = day.split("-").map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return { current: `${y}-${String(m).padStart(2, "0")}`, previous: prev };
}

export interface PayoutLine { order_ref: string; cents: number }

/**
 * A partner's payout for a period is what they are owed on every sale up to it (30% of the amount less
 * refunds, within the customer's first year) less every payout already written. So a refund that lands
 * after its month was computed comes off the next payout, a sale that arrives late is paid with the next
 * one, and a payout never goes below zero: what is still owed back stays off the ones after. A written
 * payout is never changed.
 */
export async function computePeriod(db: D1Database, period: string, now: number) {
  const rows = (await db.prepare(
    `SELECT c.*, p.id AS partner_id, p.share_bps FROM referral_conversions c JOIN referral_partners p ON p.code = c.code
     ORDER BY c.occurred_at, c.order_ref`,
  ).all<any>()).results ?? [];
  const prior = (await db.prepare(`SELECT partner_id, period, amount_cents, lines FROM referral_payouts`).all<any>()).results ?? [];

  const written_for = new Set<string>(prior.filter((p) => p.period === period).map((p) => p.partner_id));
  const paid = new Map<string, number>();
  const listed = new Map<string, number>();
  for (const p of prior) {
    paid.set(p.partner_id, (paid.get(p.partner_id) ?? 0) + p.amount_cents);
    for (const l of JSON.parse(p.lines ?? "[]") as PayoutLine[]) listed.set(l.order_ref, (listed.get(l.order_ref) ?? 0) + l.cents);
  }

  const firstSeen = new Map<string, number>();
  const byPartner = new Map<string, { owed: number; lines: PayoutLine[] }>();
  for (const r of rows) {
    const k = `${r.code}|${r.customer_ref ?? r.order_ref}`;
    const first = firstSeen.get(k) ?? r.occurred_at;
    firstSeen.set(k, first);
    if (months(r.occurred_at).current > period || r.occurred_at - first >= 365 * DAY_MS) continue;
    const owed = Math.floor(((r.amount_cents - r.refunded_cents) * r.share_bps) / 10_000);
    const acc = byPartner.get(r.partner_id) ?? { owed: 0, lines: [] };
    acc.owed += owed;
    const change = owed - (listed.get(r.order_ref) ?? 0);
    if (change !== 0) acc.lines.push({ order_ref: r.order_ref, cents: change });
    byPartner.set(r.partner_id, acc);
  }

  let partners = 0;
  let written = 0;
  for (const [partner, v] of byPartner) {
    const amount = Math.max(0, v.owed - (paid.get(partner) ?? 0));
    if (written_for.has(partner) || (amount === 0 && v.lines.length === 0)) continue;
    partners += 1;
    const r = await db.prepare(
      `INSERT INTO referral_payouts (id, partner_id, period, amount_cents, conversions, lines, state, created_at)
       VALUES (?,?,?,?,?,?,'computed',?) ON CONFLICT(partner_id, period) DO NOTHING`,
    ).bind(newId("rpo"), partner, period, amount, v.lines.filter((l) => l.cents > 0).length, JSON.stringify(v.lines), now).run();
    written += r.meta?.changes ?? 0;
  }
  return { period, partners, written };
}

/** The orders behind a payout, for the look-up in Stripe before she pays. */
export function payoutOrders(amountCents: number, lines: PayoutLine[], most = 50): string {
  const money = (n: number) => `${n < 0 ? "-" : ""}$${(Math.abs(n) / 100).toFixed(2)}`;
  const parts = lines.slice(0, most).map((l) => `${l.order_ref} ${money(l.cents)}`);
  if (lines.length > most) parts.push(`and ${lines.length - most} more on the Outreach screen`);
  const carried = amountCents - lines.reduce((t, l) => t + l.cents, 0);
  if (carried !== 0) parts.push(`carried from earlier refunds ${money(carried)}`);
  return parts.join(", ");
}

export async function runMonthlyPayouts(env: Env, now: number) {
  const db = env.DB;
  const { previous } = months(now);
  const done = await db.prepare(`SELECT COUNT(*) AS n FROM referral_payouts WHERE period = ?`).bind(previous).first<any>();
  const anyConv = await db.prepare(`SELECT COUNT(*) AS n FROM referral_conversions`).first<any>();
  const computed = (done?.n ?? 0) > 0 || (anyConv?.n ?? 0) === 0
    ? { skipped: true, reason: (anyConv?.n ?? 0) === 0 ? "no conversions recorded yet" : `${previous} already computed` }
    : await computePeriod(db, previous, now);
  await raisePayoutCards(env, now);
  return computed;
}

/**
 * One card for every month that owes money. A month stays 'computed' until its card exists, so a card
 * that failed to raise is raised by the next run, and no month gets two.
 */
async function raisePayoutCards(env: Env, now: number) {
  const db = env.DB;
  const rows = (await db.prepare(
    `SELECT y.period, y.amount_cents, y.lines, p.code FROM referral_payouts y JOIN referral_partners p ON p.id = y.partner_id
      WHERE y.state = 'computed' ORDER BY y.period, p.code`,
  ).all<any>()).results ?? [];
  for (const period of new Set<string>(rows.map((r) => r.period))) {
    const owed = rows.filter((r) => r.period === period && r.amount_cents > 0);
    // Nothing to pay is nothing to decide.
    if (!owed.length) continue;
    const cards = await db.prepare(
      `SELECT COUNT(*) AS n, SUM(json_extract(resume_detail, '$.period') = ?) AS same FROM judgement_calls WHERE resume_kind = 'outreach_first_payout'`,
    ).bind(period).first<any>();
    if (!cards?.same) {
      const first = !cards?.n;
      const total = owed.reduce((t, r) => t + r.amount_cents, 0);
      const orders = owed.map((r) => `${r.code} $${(r.amount_cents / 100).toFixed(2)}: ${payoutOrders(r.amount_cents, JSON.parse(r.lines ?? "[]"))}`).join(". ");
      const { raiseJudgementCall } = await import("../approvals/raise");
      await raiseJudgementCall(env, {
        title: first ? `First referral payout run: ${period}` : `Referral payouts to make: ${period}`,
        question:
          `Monique computed the ${first ? "first " : ""}affiliate payouts for ${period}: ${owed.length} partner(s), $${(total / 100).toFixed(2)} in total ` +
          `(30% of each referred customer's first-year revenue). Nothing has been paid; payouts are never sent automatically. ` +
          `Boss OS holds no payment details for partners: ask each one how they want to be paid. ` +
          `Before paying, look up each order in Stripe: a buyer who is the partner, a dispute or a chargeback is not caught by code. ` +
          `Approve to mark this run as reviewed; pay partners from the business account yourself. Orders: ${orders}.`,
        resumeKind: "outreach_first_payout",
        employeeId: "emp_relationship",
        lane: "ops",
        risk: "medium",
        resumeDetail: { period },
      }, now);
    }
    await db.prepare(`UPDATE referral_payouts SET state = 'surfaced' WHERE period = ?`).bind(period).run();
  }
}
