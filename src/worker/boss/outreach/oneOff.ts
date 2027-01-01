/**
 * THE APPROVED LIST OF A ONE-OFF CAMPAIGN, loaded once (catalog.ts `OneOff`). The list is private:
 * it arrives in the request from her Mac (scripts/ops/outreach-load.mjs) and is never in this repo.
 *
 * Every row is checked again at load time. A suppressed address, an address another campaign already
 * holds, a repeat, a malformed address or a domain with no mail record is left out and counted. A
 * mail-record lookup that fails leaves the row out too (unsure is never "yes"); loading again later
 * adds only what is missing. The answer holds counts, never addresses.
 */
import { newId } from "../lib/id";
import type { Business } from "./catalog";
import { hasMx, randomToken } from "./lists";
import { isSuppressed, normaliseEmail, validSyntax } from "./suppression";

export interface ListRow { email?: string; organisation?: string; group?: string; url?: string }

export interface ListLoad {
  received: number;
  loaded: number;
  already: number;
  repeated: number;
  invalid: number;
  suppressed: number;
  elsewhere: number;
  no_mx: number;
  total: number;
}

export async function loadApprovedList(db: D1Database, b: Business, rows: ListRow[], now: number, fetchImpl: typeof fetch): Promise<ListLoad> {
  if (!b.oneOff) throw new Error(`Refused: ${b.brand} takes no loaded list.`);
  const out: ListLoad = { received: rows.length, loaded: 0, already: 0, repeated: 0, invalid: 0, suppressed: 0, elsewhere: 0, no_mx: 0, total: 0 };
  const held = await db.prepare(`SELECT email FROM outreach_prospects WHERE business_key = ? AND source != 'test_recipient'`)
    .bind(b.key).all<{ email: string }>();
  const mine = new Set((held.results ?? []).map((r) => r.email));
  const seen = new Set<string>();
  const add: Array<{ email: string; row: ListRow }> = [];
  for (const row of rows) {
    const email = normaliseEmail(String(row?.email ?? ""));
    if (!validSyntax(email)) { out.invalid += 1; continue; }
    if (seen.has(email)) { out.repeated += 1; continue; }
    seen.add(email);
    if (await isSuppressed(db, email)) { out.suppressed += 1; continue; }
    if (mine.has(email)) { out.already += 1; continue; }
    const other = await db.prepare(
      `SELECT 1 AS x FROM outreach_prospects WHERE email = ? AND business_key != ? AND source != 'test_recipient' LIMIT 1`,
    ).bind(email, b.key).first();
    if (other) { out.elsewhere += 1; continue; }
    add.push({ email, row });
  }
  // THE CAP IS ON WHAT WOULD BE HELD, decided before anything is written.
  if (mine.size + add.length > b.oneOff.maxRows) {
    throw new Error(`Refused: this would make ${mine.size + add.length} addresses and the approved list is ${b.oneOff.maxRows}. Nothing was loaded.`);
  }
  const writes: D1PreparedStatement[] = [];
  for (const { email, row } of add) {
    const domain = email.split("@")[1]!;
    if (!(await hasMx(domain, fetchImpl).catch(() => false))) { out.no_mx += 1; continue; }
    const url = String(row.url ?? "").trim();
    writes.push(db.prepare(
      `INSERT INTO outreach_prospects (id, business_key, email, email_domain, org_name, segment, metro, website, source, source_url, mx_verified_at, state, step, unsub_token, created_at, updated_at)
       VALUES (?,?,?,?,?,?,NULL,?,'approved-list',?,?,'new',0,?,?,?) ON CONFLICT(business_key, email) DO NOTHING`,
    ).bind(newId("opr"), b.key, email, domain, String(row.organisation ?? "").trim() || null,
      String(row.group ?? "").trim() || "list", url || null, url, now, randomToken(), now, now));
  }
  if (writes.length) await db.batch(writes);
  out.loaded = writes.length;
  out.total = mine.size + writes.length;
  return out;
}
