/**
 * GOV DIGEST FEEDS (panel Decision 7). Public notices only; every reader answers a FeedState, and a
 * feed that could not be read is `read: false` with a named stop, never "0 found" (Rule 0).
 *
 * - SAM.gov Opportunities API v2 (docs read 12 Dec 2026: open.gsa.gov/api/get-opportunities-public-api):
 *   postedFrom/postedTo MM/dd/yyyy, limit up to 1000, ptype o,k,p,r. At most SAM_DAILY_CALLS calls a
 *   day, counted in gov_feed_calls BEFORE each call. No key in the Worker = SAM_KEY_MISSING; a refused key (401/403, they expire every 90 days) = SAM_KEY_REFUSED.
 * - NYC City Record Online (Socrata dg92-zbpx, columns read 12 Dec 2026): Procurement solicitations
 *   posted in the last 7 days with a due date ahead.
 * - USAspending spending_by_award (api_contracts v2, read 12 Dec 2026): price evidence per card.
 * - City of Memphis (Beacon, an AWS WAF human check) and Shelby County (a Cloudflare challenge) cannot
 *   be read by a program: NOT_READ every week with where to look, never a CAPTCHA bypass.
 *
 * No model is called here: the gov folder reaches a model only through govWrite.ts.
 */
import type { FeedState, Item, Metro, NoticeType, SetAside } from "../../../shared/boss/gov/core";
import { DAY_MS } from "../../../shared/boss/gov/core";
import type { Award, PriceRead } from "../../../shared/boss/gov/kits";

export const SAM_SEARCH = "https://api.sam.gov/opportunities/v2/search";
export const NYC_RECORD = "https://data.cityofnewyork.us/resource/dg92-zbpx.json";
export const USASPENDING_AWARDS = "https://api.usaspending.gov/api/v2/search/spending_by_award/";
export const SAM_DAILY_CALLS = 10;
export const SAM_PAGE = 1000;
export const MEMPHIS_URL = "https://memphistn.gov/rfp-rfq/";
export const SHELBY_URL = "https://www.shelbycountytn.gov/bids.aspx";

export const NOT_READ_FEEDS: FeedState[] = [
  { source: "memphis", read: false, items: 0, stop: "NOT_READ", why: "it blocks automated checks", look: MEMPHIS_URL },
  { source: "shelby", read: false, items: 0, stop: "NOT_READ", why: "it blocks automated checks", look: SHELBY_URL },
];

/** Public contact details are cut before notice text is stored, so govWrite's private scrub never trips on them. Pure. */
export const scrubContacts = (s: string) => s.replace(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi, "[email]").replace(/\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g, "[phone]");
const stripHtml = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const mdy = (ms: number) => { const d = new Date(ms); return `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}/${d.getUTCFullYear()}`; };
const toMs = (s: unknown): number | null => { if (typeof s !== "string" || !s) return null; const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

const SAM_TYPE: Record<string, NoticeType> = {
  "solicitation": "solicitation", "combined synopsis/solicitation": "solicitation", "presolicitation": "presolicitation",
  "sources sought": "sources_sought", "award notice": "award",
};
/** SAM's set-aside codes (typeOfSetAside) to what a bidder must hold. Pure. */
export function samSetAside(code: unknown): SetAside {
  const c = String(code ?? "").toUpperCase();
  if (!c || c === "NONE") return null;
  if (c === "SBA" || c === "SBP") return "SMALL";
  if (c === "WOSB" || c === "WOSBSS") return "WOSB";
  if (c === "EDWOSB" || c === "EDWOSBSS") return "EDWOSB";
  if (c === "8A" || c === "8AN") return "8A";
  if (c === "HZC" || c === "HZS") return "HUBZONE";
  if (c === "SDVOSBC" || c === "SDVOSBS") return "SDVOSB";
  if (c === "VSA" || c === "VSS") return "VOSB";
  return "SMALL";
}
function metroOf(city: string, state: string): Metro {
  const c = city.toLowerCase(), s = state.toUpperCase();
  if (s === "TN" && /memphis|germantown|collierville|bartlett|millington|cordova/.test(c)) return "memphis";
  if (s === "NY" && /new york|brooklyn|bronx|queens|staten island|manhattan/.test(c)) return "nyc";
  if (!c && !s) return "remote";
  return "other";
}

/** One SAM opportunity to an Item. Pure. */
export function samItem(o: any): Item | null {
  if (!o?.noticeId || !o?.title) return null;
  const type = SAM_TYPE[String(o.type ?? o.baseType ?? "").toLowerCase()] ?? "other";
  const pop = o.placeOfPerformance ?? {};
  const amount = Number(o.award?.amount);
  const title = String(o.title);
  return {
    id: `sam:${o.noticeId}`, source: "sam", title, agency: String(o.fullParentPathName ?? "").split(".")[0] || "Federal agency",
    noticeType: type, proposal: /request for proposal|\brfp\b/i.test(title), naics: o.naicsCode ? String(o.naicsCode) : null, category: null,
    setAside: samSetAside(o.typeOfSetAside), metro: metroOf(String(pop.city?.name ?? ""), String(pop.state?.code ?? "")),
    dueAt: toMs(o.responseDeadLine ?? o.reponseDeadLine), postedAt: toMs(o.postedDate),
    valueCents: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null,
    url: String(o.uiLink ?? `https://sam.gov/opp/${o.noticeId}/view`),
    text: scrubContacts([title, o.fullParentPathName, o.typeOfSetAsideDescription, o.solicitationNumber && `Solicitation ${o.solicitationNumber}`].filter(Boolean).join(". ")),
    needs: "sam",
  };
}

/** One NYC City Record row to an Item. Pure. */
export function nycItem(r: any): Item | null {
  if (!r?.request_id || !r?.short_title) return null;
  const amount = Number(r.contract_amount);
  const method = String(r.selection_method_description ?? "");
  return {
    id: `nyc:${r.request_id}`, source: "nyc", title: String(r.short_title), agency: String(r.agency_name ?? "NYC agency"),
    noticeType: r.type_of_notice_description === "Solicitation" ? "solicitation" : "other", proposal: /proposal/i.test(method),
    naics: null, category: r.category_description ? String(r.category_description) : null, setAside: /M\/?WBE/i.test(`${method} ${r.special_case_reason_description ?? ""}`) ? "MWBE" : null,
    metro: "nyc", dueAt: toMs(r.due_date), postedAt: toMs(r.start_date),
    valueCents: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null,
    url: `https://a856-cityrecord.nyc.gov/RequestDetail/${encodeURIComponent(String(r.request_id))}`,
    text: scrubContacts(stripHtml([r.short_title, r.agency_name, method, r.additional_description_1].filter(Boolean).join(". "))).slice(0, 4000),
    needs: "nyc_passport",
  };
}

type Fetch = typeof fetch;
export interface SamDeps { key: string | undefined; usedToday: () => Promise<number>; countCall: () => Promise<void> }

/** SAM.gov: yesterday's postings, paginated inside the daily call cap. */
export async function readSam(now: number, deps: SamDeps, fetchImpl: Fetch = fetch): Promise<{ state: FeedState; items: Item[] }> {
  if (!deps.key) return { state: { source: "sam", read: false, items: 0, stop: "SAM_KEY_MISSING", why: "no SAM.gov API key is set yet" }, items: [] };
  const day = mdy(now - DAY_MS);
  const items: Item[] = [];
  for (let offset = 0; ; offset += SAM_PAGE) {
    if ((await deps.usedToday()) >= SAM_DAILY_CALLS) {
      return { state: { source: "sam", read: items.length > 0, items: items.length, stop: "SAM_DAILY_CAP", why: `stopped at the ${SAM_DAILY_CALLS}-calls-a-day cap` }, items };
    }
    await deps.countCall();
    const q = new URLSearchParams({ api_key: deps.key, postedFrom: day, postedTo: day, limit: String(SAM_PAGE), offset: String(offset), ptype: "o,k,p,r" });
    let body: any;
    try {
      const r = await fetchImpl(`${SAM_SEARCH}?${q}`, { headers: { accept: "application/json" } });
      // SAM.gov public keys expire every 90 days (its terms): a refused key is a rotation, said so by name.
      if (r.status === 401 || r.status === 403) return { state: { source: "sam", read: false, items: 0, stop: "SAM_KEY_REFUSED", why: `SAM.gov refused the API key (${r.status}); keys expire every 90 days, so make a new one on the SAM.gov account page and save it to the vault as SAM_GOV_API_KEY` }, items: [] };
      if (!r.ok) return { state: { source: "sam", read: false, items: 0, stop: "SAM_UNREAD", why: `SAM.gov answered ${r.status}` }, items: [] };
      body = await r.json();
    } catch (err) {
      return { state: { source: "sam", read: false, items: 0, stop: "SAM_UNREAD", why: `SAM.gov did not answer (${err instanceof Error ? err.message : String(err)})` }, items: [] };
    }
    if (!Array.isArray(body?.opportunitiesData)) return { state: { source: "sam", read: false, items: 0, stop: "SAM_UNREAD", why: "SAM.gov answered without a list" }, items: [] };
    for (const o of body.opportunitiesData) { const it = samItem(o); if (it) items.push(it); }
    const total = Number(body.totalRecords ?? 0);
    if (body.opportunitiesData.length < SAM_PAGE || offset + SAM_PAGE >= total) break;
  }
  return { state: { source: "sam", read: true, items: items.length, stop: null, why: null }, items };
}

/** NYC City Record: Procurement solicitations posted in the last 7 days with a due date ahead. */
export async function readNyc(now: number, fetchImpl: Fetch = fetch): Promise<{ state: FeedState; items: Item[] }> {
  const since = new Date(now - 7 * DAY_MS).toISOString().slice(0, 10); // City Record posts a few days late; ids dedupe
  const today = new Date(now).toISOString().slice(0, 10);
  const where = `section_name='Procurement' AND type_of_notice_description='Solicitation' AND start_date >= '${since}' AND due_date > '${today}'`;
  const q = new URLSearchParams({ $where: where, $limit: "1000", $order: "start_date DESC" });
  try {
    const r = await fetchImpl(`${NYC_RECORD}?${q}`, { headers: { accept: "application/json" } });
    if (!r.ok) return { state: { source: "nyc", read: false, items: 0, stop: "NYC_UNREAD", why: `NYC open data answered ${r.status}` }, items: [] };
    const rows = await r.json();
    if (!Array.isArray(rows)) return { state: { source: "nyc", read: false, items: 0, stop: "NYC_UNREAD", why: "NYC open data answered without a list" }, items: [] };
    const items = rows.map(nycItem).filter((x): x is Item => x !== null);
    return { state: { source: "nyc", read: true, items: items.length, stop: null, why: null }, items };
  } catch (err) {
    return { state: { source: "nyc", read: false, items: 0, stop: "NYC_UNREAD", why: `NYC open data did not answer (${err instanceof Error ? err.message : String(err)})` }, items: [] };
  }
}

/** "HOMELAND SECURITY, DEPARTMENT OF" → "Department of Homeland Security" (USAspending's toptier names). Pure. */
export function toptierName(samAgency: string): string {
  const t = samAgency.trim().toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Of|The|And|For)\b/g, (w) => w.toLowerCase());
  const m = t.match(/^(.+),\s*(Department of|Office of)$/i);
  return m ? `${m[2]![0]!.toUpperCase()}${m[2]!.slice(1)} ${m[1]}` : t;
}

/** Past awards in the item's NAICS, at its agency first, government-wide when the agency name does not match. */
export async function readPrice(item: Item, now: number, fetchImpl: Fetch = fetch): Promise<PriceRead> {
  if (!item.naics) return { read: false, agencyMatched: false, awards: [], why: "the notice has no NAICS code" };
  const start = new Date(now - 3 * 365 * DAY_MS).toISOString().slice(0, 10);
  const ask = async (withAgency: boolean): Promise<{ ok: true; awards: Award[] } | { ok: false; why: string }> => {
    const filters: Record<string, unknown> = {
      award_type_codes: ["A", "B", "C", "D"], naics_codes: { require: [item.naics!.slice(0, 6)] },
      time_period: [{ start_date: start, end_date: new Date(now).toISOString().slice(0, 10) }],
    };
    if (withAgency) filters.agencies = [{ type: "awarding", tier: "toptier", name: toptierName(item.agency) }];
    try {
      const r = await fetchImpl(USASPENDING_AWARDS, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ filters, fields: ["Award ID", "Recipient Name", "Award Amount", "End Date"], limit: 10, sort: "End Date", order: "desc", page: 1 }),
      });
      if (!r.ok) return { ok: false, why: `USAspending answered ${r.status}` };
      const b: any = await r.json();
      if (!Array.isArray(b?.results)) return { ok: false, why: "USAspending answered without results" };
      return { ok: true, awards: b.results.map((x: any) => ({
        recipient: x["Recipient Name"] ? String(x["Recipient Name"]) : null,
        amountCents: Number.isFinite(Number(x["Award Amount"])) ? Math.round(Number(x["Award Amount"]) * 100) : null,
        endDate: x["End Date"] ? String(x["End Date"]).slice(0, 10) : null,
      })) };
    } catch (err) {
      return { ok: false, why: `USAspending did not answer (${err instanceof Error ? err.message : String(err)})` };
    }
  };
  const at = await ask(true);
  if (at.ok && at.awards.length) return { read: true, agencyMatched: true, awards: at.awards, why: null };
  const wide = await ask(false);
  if (wide.ok) return { read: true, agencyMatched: false, awards: wide.awards, why: null };
  return { read: false, agencyMatched: false, awards: [], why: at.ok ? wide.why : at.why };
}
