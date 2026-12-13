/**
 * LISTS FROM PUBLIC SOURCES ONLY. Two steps, a small slice per tick:
 *
 *   1. READ A PUBLIC LISTING. OpenStreetMap, through the public Overpass API, for one business,
 *      segment and metro: the businesses of that kind in that city that publish a website.
 *   2. READ THE BUSINESS'S OWN WEBSITE. Home, /contact, /about. Keep it only if the site says what
 *      the segment requires (a civil-surgeon page must say civil surgeon or I-693), and take the
 *      business address it publishes. Then verify the address: syntax, not free mail, and an MX
 *      record (DNS over HTTPS). Deduped per business; anything suppressed is never added.
 *
 * Never her network, never client data: nothing here reads a mailbox, a contact list or a sheet.
 */
import { newId } from "../lib/id";
import { pausedBy } from "../../../shared/boss/businessMap.mjs";
import { BUSINESSES, METROS, businessByKey, metrosFor, outreachStateBlock, type Business, type Segment } from "./catalog";
import { isBusinessEmail, isSuppressed, normaliseEmail } from "./suppression";

/** Public Overpass instances, tried in order (the main one refuses some clients with a 406). */
export const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
/** Public instances answer a city-sized query in 10–25 s when busy (measured 9 Oct 2026). */
const OVERPASS_TIMEOUT_MS = 40_000;
/** A slice whose read failed is tried again after this, never parked for the 30-day refresh. */
export const SLICE_RETRY_MS = 2 * 3_600_000;
const UA = "BossOS-Outreach/1.0 (+https://time-2-read.com)";
const PAGE_LIMIT = 400_000;
const TIMEOUT_MS = 10_000;
const CRAWL_PER_TICK = 8;

async function timed(fetchImpl: typeof fetch, url: string, init: RequestInit = {}, ms = TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal, headers: { "user-agent": UA, ...(init.headers ?? {}) } });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A metro read whole is too big for the public instances that answer Cloudflare (measured 9 Oct
 * 2026: 504s and 40 s timeouts on a city, while overpass-api.de refuses Workers outright with a
 * 521). Each metro is read as four quadrants, each a quarter of the work.
 */
export function quadrants(bbox: [number, number, number, number]): [number, number, number, number][] {
  const [s, w, n, e] = bbox;
  const mLat = +((s + n) / 2).toFixed(4);
  const mLon = +((w + e) / 2).toFixed(4);
  return [[s, w, mLat, mLon], [s, mLon, mLat, e], [mLat, w, n, mLon], [mLat, mLon, n, e]];
}

export function overpassQuery(seg: Segment, bbox: [number, number, number, number]): string {
  const box = `(${bbox.join(",")})`;
  // `website` only: adding `contact:website` doubled the work on servers that were already timing out.
  const parts = seg.osm.map((f) => `nwr${f}["website"]${box};`);
  return `[out:json][timeout:25];(${parts.join("")});out tags 150;`;
}

export interface Listed {
  name: string | null;
  website: string;
  email: string | null;
  sourceUrl: string;
}

export function parseOverpass(json: unknown): Listed[] {
  const out: Listed[] = [];
  const seen = new Set<string>();
  for (const e of ((json as { elements?: any[] })?.elements ?? [])) {
    const t = e?.tags ?? {};
    const site = normaliseWebsite(t.website ?? t["contact:website"] ?? "");
    if (!site || seen.has(site)) continue;
    seen.add(site);
    const email = t.email ?? t["contact:email"] ?? null;
    out.push({
      // OSM multi-values are ";"-separated ("Guess;Rifkin Raanan …"); the longest part is the name.
      name: t.name ? String(t.name).split(";").map((x: string) => x.trim()).sort((a: string, b: string) => b.length - a.length)[0] ?? null : null,
      website: site,
      email: email ? normaliseEmail(String(email).split(/[;,]/)[0] ?? "") : null,
      sourceUrl: `https://www.openstreetmap.org/${e.type}/${e.id}`,
    });
  }
  return out;
}

export function normaliseWebsite(raw: string): string | null {
  let s = String(raw).trim().split(/[;\s]/)[0];
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (/facebook\.com|instagram\.com|linkedin\.com|yelp\.com|google\.com|twitter\.com|x\.com/.test(u.hostname)) return null;
    // One business per host: http and https of the same site are the same business.
    return `https://${u.hostname.toLowerCase()}`;
  } catch {
    return null;
  }
}

/** The registrable-ish domain: last two labels (three for co.uk-style). */
export function baseDomain(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  if (parts.length > 2 && (parts[parts.length - 2] ?? "").length <= 3 && (parts[parts.length - 1] ?? "").length === 2) return parts.slice(-3).join(".");
  return parts.slice(-2).join(".");
}

/** Emails a page publishes, from mailto links and from the text. */
export function emailsIn(html: string): string[] {
  const found = new Set<string>();
  for (const m of html.matchAll(/mailto:([^"'?>\s]+)/gi)) found.add(normaliseEmail(decodeURIComponent(m[1] ?? "")));
  const text = html.replace(/<[^>]+>/g, " ").replace(/&#64;|&commat;/g, "@");
  for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g)) found.add(normaliseEmail(m[0]));
  return [...found];
}

const ROLE_ORDER = ["info", "contact", "hello", "office", "frontdesk", "admin", "appointments", "intake", "partners", "team"];

/**
 * The address to write to: a business address on the site's own domain, role addresses first.
 * An address on ANOTHER domain is used only when the public listing itself names it for this
 * business (`listed`). Scraped off-domain addresses are refused: on 9 Oct 2026 the first production
 * run picked a dental website vendor's address (…@dds.cloud) from a practice's footer.
 */
export function pickEmail(emails: string[], website: string, listed?: string | null, preferRoles: readonly string[] = []): string | null {
  const site = baseDomain(new URL(website).hostname);
  const junk = /noreply|no-reply|donotreply|privacy|abuse|webmaster|careers|jobs|billing/i;
  const valid = emails.filter((e) => isBusinessEmail(e) && !junk.test(e));
  const own = valid.filter((e) => baseDomain(e.split("@")[1] ?? "") === site);
  const listedOk = listed && isBusinessEmail(listed) && !junk.test(listed) ? [listed] : [];
  const pool = own.length ? own : listedOk;
  if (!pool.length) return null;
  const order = [...preferRoles, ...ROLE_ORDER];
  pool.sort((a, b) => {
    const ra = order.indexOf(a.split("@")[0] ?? "");
    const rb = order.indexOf(b.split("@")[0] ?? "");
    return (ra === -1 ? 99 : ra) - (rb === -1 ? 99 : rb);
  });
  return pool[0] ?? null;
}

/** An MX record exists for the address's domain (Cloudflare DNS over HTTPS). */
export async function hasMx(domain: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const res = await timed(fetchImpl, `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, {
    headers: { accept: "application/dns-json" },
  });
  if (!res.ok) return false;
  const j = (await res.json()) as { Status?: number; Answer?: { type: number; data: string }[] };
  return j.Status === 0 && (j.Answer ?? []).some((a) => a.type === 15 && !/^0 \.$/.test(a.data.trim()));
}

async function page(fetchImpl: typeof fetch, url: string): Promise<string> {
  try {
    const res = await timed(fetchImpl, url, { redirect: "follow" });
    if (!res.ok || !/html|text/i.test(res.headers.get("content-type") ?? "html")) return "";
    const text = await res.text();
    return text.slice(0, PAGE_LIMIT);
  } catch {
    return "";
  }
}

/** Step 1: read one public listing slice that has not been read in 30 days. */
export async function readNextSlice(db: D1Database, fetchImpl: typeof fetch, now: number, only?: string[]): Promise<{ slice: string; found: number } | null> {
  const done = await db.prepare(`SELECT business_key, segment, metro, fetched_at, found FROM outreach_slices`).all<any>();
  // Fresh = read successfully in the last 30 days, or failed in the last two hours. A failure is
  // never parked for a month: the public servers are busy at times and fine an hour later.
  const fresh = new Set((done.results ?? [])
    .filter((r) => (r.found >= 0 ? now - r.fetched_at < 30 * 86_400_000 : now - r.fetched_at < SLICE_RETRY_MS))
    .map((r) => `${r.business_key}|${r.segment}|${r.metro}`));
  for (const b of BUSINESSES) {
    if (only && !only.includes(b.key)) continue;
    // A business the map holds (jobs.outreach) reads no new prospects until it is live again.
    if (pausedBy("outreach", b.key)) continue;
    // A state-limited offer reads only its directory: a map listing has no state to check.
    if (b.offerStates) continue;
    for (const seg of b.segments) {
      for (const metro of metrosFor(b)) for (const [qi, box] of quadrants(metro.bbox).entries()) {
        const part = `${metro.key}:q${qi + 1}`;
        const id = `${b.key}|${seg.key}|${part}`;
        if (fresh.has(id)) continue;
        const listed = await queryOverpass(fetchImpl, overpassQuery(seg, box));
        let found = 0;
        for (const l of listed.items) {
          const r = await db.prepare(
            `INSERT INTO outreach_candidates (id, business_key, segment, metro, org_name, website, listed_email, source_url, state, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,'pending',?,?) ON CONFLICT(business_key, website) DO NOTHING`,
          ).bind(newId("ocd"), b.key, seg.key, metro.key, l.name, l.website, l.email, l.sourceUrl, now, now).run();
          found += r.meta?.changes ?? 0;
        }
        await db.prepare(
          `INSERT INTO outreach_slices (business_key, segment, metro, fetched_at, found, detail) VALUES (?,?,?,?,?,?)
           ON CONFLICT(business_key, segment, metro) DO UPDATE SET fetched_at = excluded.fetched_at, found = excluded.found, detail = excluded.detail`,
        ).bind(b.key, seg.key, part, now, listed.ok ? found : -1, listed.detail).run();
        return { slice: id, found };
      }
    }
  }
  return null;
}

async function queryOverpass(fetchImpl: typeof fetch, q: string): Promise<{ ok: boolean; items: Listed[]; detail: string }> {
  const errors: string[] = [];
  for (const url of OVERPASS) {
    try {
      // No `accept: application/json`: overpass-api.de answers that header with a 406.
      const res = await timed(fetchImpl, url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: q }).toString(),
      }, OVERPASS_TIMEOUT_MS);
      if (!res.ok) { errors.push(`${new URL(url).hostname} ${res.status}`); continue; }
      const items = parseOverpass(await res.json());
      return { ok: true, items, detail: `${new URL(url).hostname}: ${items.length} listed with a website` };
    } catch (err) {
      errors.push(`${new URL(url).hostname} ${(err as Error).message}`);
    }
  }
  return { ok: false, items: [], detail: `every Overpass instance failed: ${errors.join("; ")}` };
}

/** Step 2: crawl a few pending candidates, qualify them, and admit verified business addresses. */
export async function crawlCandidates(db: D1Database, fetchImpl: typeof fetch, now: number, limit = CRAWL_PER_TICK): Promise<{ crawled: number; admitted: number }> {
  const rows = await db.prepare(
    `SELECT * FROM outreach_candidates WHERE state = 'pending' ORDER BY created_at LIMIT ?`,
  ).bind(limit).all<any>();
  let admitted = 0;
  for (const c of rows.results ?? []) {
    const b = businessByKey(c.business_key);
    const seg = b?.segments.find((s) => s.key === c.segment);
    const metro = METROS.find((m) => m.key === String(c.metro).split(":")[0]);
    if (!b || !seg || !metro) {
      await mark(db, c.id, "failed", "business, segment or metro no longer in the catalog", now);
      continue;
    }
    const blocked = outreachStateBlock(b, c.metro);
    if (blocked) {
      await mark(db, c.id, "failed", `never written to: ${blocked}`, now);
      continue;
    }
    const outcome = await admitCandidate(db, fetchImpl, b, seg, metro.label, c, now);
    if (outcome === "ok") admitted += 1;
  }
  return { crawled: rows.results?.length ?? 0, admitted };
}

async function mark(db: D1Database, id: string, state: string, detail: string, now: number) {
  await db.prepare(`UPDATE outreach_candidates SET state = ?, detail = ?, updated_at = ? WHERE id = ?`).bind(state, detail, now, id).run();
}

async function admitCandidate(
  db: D1Database, fetchImpl: typeof fetch, b: Business, seg: Segment, metroLabel: string, c: any, now: number,
): Promise<string> {
  const pages = [await page(fetchImpl, c.website)];
  for (const p of ["/contact", "/contact-us", "/about"]) {
    if (pages.join("").length > PAGE_LIMIT) break;
    pages.push(await page(fetchImpl, `${c.website}${p}`));
  }
  const html = pages.join("\n");
  if (!html) { await mark(db, c.id, "failed", "the website did not answer", now); return "failed"; }
  if (!seg.qualify.test(html.replace(/<[^>]+>/g, " "))) {
    await mark(db, c.id, "unqualified", `the website does not say ${seg.qualify.source.slice(0, 60)}`, now);
    return "unqualified";
  }
  const email = pickEmail([...(c.listed_email ? [c.listed_email] : []), ...emailsIn(html)], c.website, c.listed_email, seg.preferRoles);
  if (!email) { await mark(db, c.id, "no_email", "no business address published on the site", now); return "no_email"; }
  if (await isSuppressed(db, email)) { await mark(db, c.id, "no_email", "the address is on the do-not-contact list", now); return "suppressed"; }
  const domain = email.split("@")[1] ?? "";
  if (!(await hasMx(domain, fetchImpl))) { await mark(db, c.id, "no_email", `${domain} has no MX record`, now); return "no_mx"; }

  await db.prepare(
    `INSERT INTO outreach_prospects
       (id, business_key, email, email_domain, org_name, segment, metro, website, source, source_url,
        mx_verified_at, state, step, next_due_at, unsub_token, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,'new',0,?,?,?,?)
     ON CONFLICT(business_key, email) DO NOTHING`,
  ).bind(
    newId("opr"), b.key, email, domain, c.org_name, seg.key, metroLabel, c.website,
    "openstreetmap+website", c.source_url, now, now, randomToken(), now, now,
  ).run();
  await mark(db, c.id, "ok", email, now);
  return "ok";
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * THE LICENSED DIRECTORY (13 Oct 2026). A business with `directory` publishes every licensed
 * facility it lists (state licensure registries, the facilities' own sites) as public JSON:
 * `{ facilities: [{ name, city, phone, website, email, license_number, … }] }`. Read once a day
 * (a failed read is retried after SLICE_RETRY_MS, like a listing slice):
 *   · a row whose email is a business address with an MX record becomes a prospect at once;
 *   · a row with only a website (or a free-mail address) goes to the website read, which finds the
 *     role mailbox the way it does for every other listing.
 */
export const DIRECTORY_REFRESH_MS = 86_400_000;
const DIRECTORY_SLICE = "directory";

export interface DirectoryRow {
  name: string;
  website: string | null;
  email: string | null;
  licence: string | null;
  city: string | null;
  /** Two-letter state, upper case; null when the row names none. */
  state: string | null;
}

export function parseDirectory(json: unknown): DirectoryRow[] {
  const rows = Array.isArray(json) ? json : (json as { facilities?: unknown })?.facilities;
  if (!Array.isArray(rows)) return [];
  const out: DirectoryRow[] = [];
  for (const r of rows as any[]) {
    const name = typeof r?.name === "string" ? r.name.trim() : "";
    if (!name) continue;
    const website = r.website ? normaliseWebsite(String(r.website)) : null;
    const email = r.email ? normaliseEmail(String(r.email).split(/[;,]/)[0] ?? "") : null;
    if (!website && !email) continue;
    out.push({
      name, website, email: email || null,
      licence: r.license_number != null && String(r.license_number).trim() ? String(r.license_number).trim() : null,
      city: typeof r.city === "string" ? r.city : null,
      state: typeof r.state === "string" && r.state.trim() ? r.state.trim().toUpperCase() : null,
    });
  }
  return out;
}

/** Read every due directory. Never throws for one business's failure. */
export async function readDirectories(db: D1Database, fetchImpl: typeof fetch, now: number): Promise<{ read: string[]; prospects: number; candidates: number; detail: Record<string, string> }> {
  const res = { read: [] as string[], prospects: 0, candidates: 0, detail: {} as Record<string, string> };
  for (const b of BUSINESSES) {
    if (!b.directory) continue;
    const seg = b.segments[0]!;
    const last = await db.prepare(`SELECT fetched_at, found FROM outreach_slices WHERE business_key = ? AND segment = ? AND metro = ?`)
      .bind(b.key, seg.key, DIRECTORY_SLICE).first<{ fetched_at: number; found: number }>();
    if (last && now - last.fetched_at < (last.found >= 0 ? DIRECTORY_REFRESH_MS : SLICE_RETRY_MS)) continue;
    const r = await readDirectory(db, fetchImpl, now, b, seg);
    res.read.push(b.key);
    res.prospects += r.prospects;
    res.candidates += r.candidates;
    res.detail[b.key] = r.detail;
    await db.prepare(
      `INSERT INTO outreach_slices (business_key, segment, metro, fetched_at, found, detail) VALUES (?,?,?,?,?,?)
       ON CONFLICT(business_key, segment, metro) DO UPDATE SET fetched_at = excluded.fetched_at, found = excluded.found, detail = excluded.detail`,
    ).bind(b.key, seg.key, DIRECTORY_SLICE, now, r.ok ? r.prospects + r.candidates : -1, r.detail).run();
  }
  return res;
}

export async function readDirectory(
  db: D1Database, fetchImpl: typeof fetch, now: number, b: Business, seg: Segment,
): Promise<{ ok: boolean; prospects: number; candidates: number; detail: string }> {
  let rows: DirectoryRow[];
  try {
    const r = await timed(fetchImpl, b.directory!, { headers: { accept: "application/json" } });
    if (!r.ok) return { ok: false, prospects: 0, candidates: 0, detail: `${b.directory} answered ${r.status}` };
    rows = parseDirectory(await r.json());
  } catch (err) {
    return { ok: false, prospects: 0, candidates: 0, detail: `${b.directory} failed: ${(err as Error).message}` };
  }
  if (!rows.length) return { ok: false, prospects: 0, candidates: 0, detail: `${b.directory} listed no facility with a website or email` };
  const metro = metrosFor(b)[0];
  const mx = new Map<string, boolean>();
  let prospects = 0;
  let candidates = 0;
  let outOfState = 0;
  for (const row of rows) {
    if (b.offerStates && !(row.state && b.offerStates.includes(row.state))) { outOfState += 1; continue; }
    const sourceUrl = `${b.directory}#licence-${row.licence ?? encodeURIComponent(row.name)}`;
    const email = row.email && isBusinessEmail(row.email) ? row.email : null;
    if (email && !(await isSuppressed(db, email))) {
      const domain = email.split("@")[1] ?? "";
      if (!mx.has(domain)) mx.set(domain, await hasMx(domain, fetchImpl).catch(() => false));
      if (mx.get(domain)) {
        const ins = await db.prepare(
          `INSERT INTO outreach_prospects
             (id, business_key, email, email_domain, org_name, segment, metro, website, source, source_url,
              mx_verified_at, state, step, next_due_at, unsub_token, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,'licensed_directory',?,?,'new',0,?,?,?,?)
           ON CONFLICT(business_key, email) DO NOTHING`,
        ).bind(newId("opr"), b.key, email, domain, row.name, seg.key, metro?.label ?? null, row.website, sourceUrl, now, now, randomToken(), now, now).run();
        prospects += ins.meta?.changes ?? 0;
        continue;
      }
    }
    if (row.website) {
      const ins = await db.prepare(
        `INSERT INTO outreach_candidates (id, business_key, segment, metro, org_name, website, listed_email, source_url, state, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,'pending',?,?) ON CONFLICT(business_key, website) DO NOTHING`,
      ).bind(newId("ocd"), b.key, seg.key, metro?.key ?? "", row.name, row.website, null, sourceUrl, now, now).run();
      candidates += ins.meta?.changes ?? 0;
    }
  }
  const skipped = outOfState ? `, ${outOfState} outside ${b.offerStates!.join("/")} (no paid offer)` : "";
  return { ok: true, prospects, candidates, detail: `${rows.length} facilities: ${prospects} new prospects, ${candidates} websites to read${skipped}` };
}
