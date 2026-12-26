/**
 * THE GOVERNMENT CONTRACTS DIGEST, THE PURE HALF (her go 12 Dec 2026; rule gov-free-only; panel
 * ~/Work/tasks/panel-gov-contracts.md, Decisions 1-19). Camille owns it. Nothing here reads a network,
 * a database or a model: every decision about an opportunity is made here, in code, so it can be tested.
 *
 *   - `hardFilter`: the design's hard filter, against ONE bidder record. Unknown means not held.
 *   - `scoreItem`: 0-100 (win odds 30, fit 25, value 20, time to prepare 15, relationship 10).
 *     70+ is a card, 55-69 the watch list, below that dropped and counted.
 *   - `composeDigest`: the Monday email for one lane. It always has words: a run with 0 cards still
 *     says why, the top drop reasons, the setup step that would unlock the most dropped dollars, and
 *     the free APEX Accelerator.
 *   - `claimProblems` / `brokerageProblems`: the counsel's two code stops on any text that leaves.
 *
 * Bidder facts, recipients and answers are runtime data in D1 (`gov_entities`, settings), never in this
 * public repo. Tests use fixtures.
 */

export const CARD_SCORE = 70;
export const WATCH_SCORE = 55;
export const LANE_MAX: Record<Lane, number> = { sequoia: 5, valerie: 3, scooter: 5 };
export const WATCH_MAX = 5;
/** FAR thresholds effective 1 Oct 2025: micro-purchase and simplified acquisition. */
export const MICRO_PURCHASE_CENTS = 15_000_00;
export const SAT_CENTS = 350_000_00;
export const DAY_MS = 86_400_000;
export const APEX_URL = "https://www.apexaccelerators.us/";
/** SBA Small Business Search (dsbs.sba.gov redirects here since it replaced Dynamic Small Business Search). */
export const SBS_URL = "https://search.certifications.sba.gov/";
export const KILL_WEEKS = 26;

export const LANES = ["sequoia", "valerie", "scooter"] as const;
export type Lane = (typeof LANES)[number];
export const isLane = (v: unknown): v is Lane => typeof v === "string" && (LANES as readonly string[]).includes(v);

export type Source = "sam" | "nyc" | "memphis" | "shelby";
export type NoticeType = "solicitation" | "presolicitation" | "sources_sought" | "forecast" | "award" | "other";
export type Metro = "memphis" | "nyc" | "remote" | "other";
/** Set-asides by what the bidder must hold. null = unrestricted. */
export type SetAside = null | "SMALL" | "WOSB" | "EDWOSB" | "8A" | "HUBZONE" | "SDVOSB" | "VOSB" | "MWBE";

export interface Item {
  id: string;
  source: Source;
  title: string;
  agency: string;
  noticeType: NoticeType;
  /** RFP-style (proposal) items need 10 days; quotes and bids need 7. */
  proposal: boolean;
  naics: string | null;
  /** A local category when the feed has no NAICS (NYC City Record: "Goods", "Services (other than human services)"). */
  category: string | null;
  setAside: SetAside;
  metro: Metro;
  dueAt: number | null;
  postedAt: number | null;
  valueCents: number | null;
  url: string;
  /** The public notice text, the only text ever sent to free Gemini. */
  text: string;
  /** Federal items need an active SAM registration; local ones a free portal registration. */
  needs: "sam" | "nyc_passport" | "memphis_beacon" | "shelby_vendor";
}

export interface Cert { kind: Exclude<SetAside, null | "SMALL">; issuer: string; expires: string | null; proof: string; confirmedAt: string }
export interface Registration { activeThrough: string | null; proof?: string | null }

/** One bidder record (Decision 6). Every field is optional because unknown means not held. */
export interface Entity {
  id: string;
  lane: Lane;
  name: string;
  naics?: string[];
  /** NAICS of work this entity has actually done (fit 25 instead of 18). */
  pastNaics?: string[];
  categories?: string[];
  metros?: Metro[];
  small?: boolean;
  registrations?: Partial<Record<Item["needs"], Registration>>;
  certs?: Cert[];
  /** Does at least half of service work with its own people (FAR 52.219-14); unknown = no. */
  selfPerform?: boolean;
  references?: { name: string; naics?: string; okOnFile: boolean }[];
  knownAgencies?: string[];
  /** The entity's own mailbox for its submit email; never a relative's or a brokerage address. */
  mailbox?: string | null;
}

export type DropReason =
  | "naics" | "place" | "no_sam" | "set_aside_status" | "not_small" | "pass_through"
  | "too_soon" | "past_due" | "too_large" | "low_score" | "award_notice" | "no_entity";

export const DROP_WORDS: Record<DropReason, string> = {
  naics: "not work you do",
  place: "outside the areas you serve",
  no_sam: "needing a SAM registration",
  set_aside_status: "set aside for a status you don't hold",
  not_small: "small-business only, with your size not on record",
  pass_through: "needing you to do at least half the work yourselves",
  too_soon: "due too soon to bid well",
  past_due: "already closed",
  too_large: "over $350,000, too big to lead",
  low_score: "a weak fit",
  award_notice: "already awarded",
  no_entity: "with no bidder record to match",
};

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const activeOn = (r: Registration | undefined, at: number) => Boolean(r) && (r!.activeThrough === null || r!.activeThrough >= ymd(at));
const naicsMatch = (list: string[] | undefined, code: string | null, digits = 6) =>
  Boolean(code && list?.some((n) => n.slice(0, digits) === code.slice(0, digits)));

/** A status counts only with proof, an owner-confirmed date, and an expiry after the offer date. */
export function holds(e: Entity, kind: Cert["kind"], at: number): boolean {
  return (e.certs ?? []).some((c) => c.kind === kind && Boolean(c.proof) && Boolean(c.confirmedAt) && (c.expires === null || c.expires >= ymd(at)));
}

export type Filtered =
  | { pass: true; watchOnly: boolean; steps: string[] }
  | { pass: false; reason: DropReason };

/** The hard filter, in the design's order, for one item and one bidder. */
export function hardFilter(item: Item, e: Entity, now: number): Filtered {
  if (item.noticeType === "award") return { pass: false, reason: "award_notice" };
  if (item.dueAt !== null && item.dueAt <= now) return { pass: false, reason: "past_due" };
  const fits = item.naics ? naicsMatch(e.naics, item.naics, 4) : Boolean(item.category && e.categories?.includes(item.category));
  if (!fits) return { pass: false, reason: "naics" };
  if (item.metro !== "remote" && !(e.metros ?? []).includes(item.metro)) return { pass: false, reason: "place" };
  const offerAt = item.dueAt ?? now;
  const steps: string[] = [];
  // 1. Registered where the buyer requires by the due date. SAM takes weeks, so it must already be held;
  //    a free local portal registration can be done in time when 10+ days are left.
  const reg = e.registrations?.[item.needs];
  if (item.needs === "sam") {
    if (!activeOn(reg, offerAt)) return { pass: false, reason: "no_sam" };
  } else if (!activeOn(reg, offerAt)) {
    steps.push(`Register ${e.name} on ${PORTAL_WORDS[item.needs]} (free) first.`);
  }
  // 2. The set-aside matches a status held on the offer date.
  if (item.setAside === "SMALL" && e.small !== true) return { pass: false, reason: "not_small" };
  if (item.setAside && item.setAside !== "SMALL" && !holds(e, item.setAside, offerAt)) return { pass: false, reason: "set_aside_status" };
  // 4. Half the services work done by the bidder itself (or a same-status sub, which needs a person).
  if (e.selfPerform !== true) return { pass: false, reason: "pass_through" };
  // 7. Micro-purchase up to the simplified acquisition threshold to start.
  if (item.valueCents !== null && item.valueCents > SAT_CENTS) return { pass: false, reason: "too_large" };
  // 6. Real solicitations with time to do them; the rest go on the watch list.
  const watchOnly = item.noticeType !== "solicitation";
  if (!watchOnly && item.dueAt !== null && item.dueAt - now < (item.proposal ? 10 : 7) * DAY_MS) return { pass: false, reason: "too_soon" };
  return { pass: true, watchOnly: watchOnly || item.dueAt === null, steps };
}

export const PORTAL_WORDS: Record<Item["needs"], string> = {
  sam: "SAM.gov",
  nyc_passport: "NYC PASSPort",
  memphis_beacon: "Beacon, the City of Memphis bid site",
  shelby_vendor: "the Shelby County vendor list",
};

export interface Score { total: number; parts: { winOdds: number; fit: number; value: number; time: number; relationship: number }; why: string[] }

/** The rubric. `incumbent` is the USAspending read: null when not read, a name when one was found. */
export function scoreItem(item: Item, e: Entity, now: number, incumbent: { read: boolean; name: string | null } = { read: false, name: null }): Score {
  const why: string[] = [];
  let winOdds = item.setAside && item.setAside !== "SMALL" ? 15 : item.setAside === "SMALL" ? 10 : 4;
  if (item.setAside && item.setAside !== "SMALL") why.push(`Set aside for ${SET_ASIDE_WORDS[item.setAside]}, which ${e.name} holds.`);
  else if (item.setAside === "SMALL") why.push("Only small businesses may bid.");
  if (incumbent.read && !incumbent.name) { winOdds += 5; why.push("No incumbent found on USAspending."); }
  const local = (item.metro === "memphis" || item.metro === "nyc") && (e.metros ?? []).includes(item.metro);
  if (local) { winOdds += 6; why.push(`The work is in ${item.metro === "nyc" ? "New York City" : "Memphis"}, inside the area you serve.`); }
  if ((e.references ?? []).some((r) => r.okOnFile && naicsMatch(r.naics ? [r.naics] : [], item.naics))) winOdds += 4;
  winOdds = Math.min(30, winOdds);
  const fit = naicsMatch(e.pastNaics, item.naics) ? 25 : naicsMatch(e.naics, item.naics) ? 18 : item.naics ? 12 : 10;
  if (fit === 25) why.push(`${e.name} has done this exact kind of work.`);
  const v = item.valueCents;
  const value = v === null ? 10 : v <= MICRO_PURCHASE_CENTS ? 8 : v <= 100_000_00 ? 16 : 20;
  const days = item.dueAt === null ? 0 : (item.dueAt - now) / DAY_MS;
  const time = days >= 21 ? 15 : days >= 14 ? 12 : days >= 10 ? 9 : 5;
  const relationship = (e.knownAgencies ?? []).some((a) => a.toLowerCase() === item.agency.toLowerCase()) ? 10 : 0;
  if (relationship) why.push(`We already know ${item.agency}.`);
  return { total: winOdds + fit + value + time + relationship, parts: { winOdds, fit, value, time, relationship }, why: why.slice(0, 3) };
}

export const SET_ASIDE_WORDS: Record<Exclude<SetAside, null>, string> = {
  SMALL: "small businesses",
  WOSB: "WOSB, a women-owned small business set-aside",
  EDWOSB: "EDWOSB, an economically disadvantaged women-owned set-aside",
  "8A": "8(a), the SBA's disadvantaged business program",
  HUBZONE: "HUBZone, a historically underutilized business zone set-aside",
  SDVOSB: "SDVOSB, a service-disabled veteran-owned set-aside",
  VOSB: "VOSB, a veteran-owned set-aside",
  MWBE: "M/WBE, a city-certified minority- or women-owned business",
};

export type Band = "card" | "watch" | "drop";
export interface Verdict { itemId: string; entityId: string | null; lane: Lane; band: Band; score: number | null; reason: DropReason | null; why: string[]; steps: string[] }

/**
 * Every item against every bidder: the best bidder wins the item. An item no bidder can take is dropped
 * once, under the reason of the bidder that got furthest, and its value counts toward that reason.
 */
export function judge(items: Item[], entities: Entity[], now: number, incumbents: Record<string, { read: boolean; name: string | null }> = {}): { verdicts: Verdict[]; dropped: { reason: DropReason; entityId: string | null; lane: Lane | null; valueCents: number | null }[] } {
  const verdicts: Verdict[] = [];
  const dropped: { reason: DropReason; entityId: string | null; lane: Lane | null; valueCents: number | null }[] = [];
  const depth: DropReason[] = ["award_notice", "past_due", "naics", "place", "no_sam", "not_small", "set_aside_status", "pass_through", "too_large", "too_soon", "low_score"];
  for (const item of items) {
    let best: Verdict | null = null;
    let furthest: { reason: DropReason; e: Entity | null } = { reason: entities.length ? "naics" : "no_entity", e: null };
    for (const e of entities) {
      const f = hardFilter(item, e, now);
      if (!f.pass) {
        if (depth.indexOf(f.reason) > depth.indexOf(furthest.reason)) furthest = { reason: f.reason, e };
        continue;
      }
      const s = scoreItem(item, e, now, incumbents[item.id]);
      const band: Band = f.watchOnly ? (s.total >= WATCH_SCORE ? "watch" : "drop") : s.total >= CARD_SCORE ? "card" : s.total >= WATCH_SCORE ? "watch" : "drop";
      if (band === "drop") {
        if (depth.indexOf("low_score") >= depth.indexOf(furthest.reason)) furthest = { reason: "low_score", e };
        continue;
      }
      const v: Verdict = { itemId: item.id, entityId: e.id, lane: e.lane, band, score: s.total, reason: null, why: s.why, steps: f.steps };
      if (!best || (v.band === "card" && best.band !== "card") || (v.band === best.band && (v.score ?? 0) > (best.score ?? 0))) best = v;
    }
    if (best) verdicts.push(best);
    else dropped.push({ reason: furthest.reason, entityId: furthest.e?.id ?? null, lane: furthest.e?.lane ?? null, valueCents: item.valueCents });
  }
  return { verdicts, dropped };
}

// ─── Words that leave: the counsel's code stops ────────────────────────────────────────────────

/** Status words that may appear only when the bidder's record backs them (Decision 12). */
const CLAIMS: { kind: Cert["kind"] | "CERTIFIED" | "INSURED" | "LICENSED"; re: RegExp }[] = [
  { kind: "EDWOSB", re: /\bEDWOSB\b/i },
  { kind: "WOSB", re: /(?<!ED)\bWOSB\b/i },
  { kind: "SDVOSB", re: /\bSDVOSB\b/i },
  { kind: "VOSB", re: /(?<!SD)\bVOSB\b/i },
  { kind: "8A", re: /\b8\s*\(\s*a\s*\)/i },
  { kind: "HUBZONE", re: /\bHUB\s*Zone\b/i },
  { kind: "MWBE", re: /\bM\/?WBE\b/i },
  { kind: "CERTIFIED", re: /\bcertified\b/i },
  { kind: "INSURED", re: /\binsured\b/i },
  { kind: "LICENSED", re: /\blicensed\b/i },
];

/**
 * Fail closed: every status word in `text` must be backed by the bidder's record on `at`. "Certified"
 * needs at least one held certification; "insured" and "licensed" are never placed by Boss OS (R-ADV-09),
 * so they always fail. A named reference must have its written OK on file.
 */
export function claimProblems(text: string, e: Entity, at: number): string[] {
  const out: string[] = [];
  for (const c of CLAIMS) {
    if (!c.re.test(text)) continue;
    if (c.kind === "INSURED" || c.kind === "LICENSED") out.push(`says "${c.kind.toLowerCase()}", which Boss OS never claims for a bidder`);
    else if (c.kind === "CERTIFIED") { if (!(e.certs ?? []).some((x) => holds(e, x.kind, at))) out.push(`says "certified" but ${e.name} holds no certification on record`); }
    else if (!holds(e, c.kind, at)) out.push(`claims ${c.kind} but ${e.name}'s record does not hold it with proof on the offer date`);
  }
  for (const r of e.references ?? []) if (!r.okOnFile && r.name && text.includes(r.name)) out.push(`names a reference (${r.name}) with no written OK on file`);
  return out;
}

/** The brokerage firewall (Decision 14, R-SEC-11): no gov sender, signature, recipient or kit text may name it. */
export const BROKERAGE = [/spry\.vc/i, /spry\s+ventures/i, /brokerage/i];
export function brokerageProblems(...texts: (string | null | undefined)[]): string[] {
  const hits = texts.filter((t): t is string => typeof t === "string").flatMap((t) => BROKERAGE.filter((re) => re.test(t)).map((re) => re.source));
  return [...new Set(hits)].map((h) => `names the brokerage (${h}); gov work never touches it`);
}

/** Fields that never go to a model and are never pre-filled in a kit (Decision 11). */
export const OWNER_ONLY = ["certify", "sign", "password", "bank", "ein", "pay"] as const;

/**
 * Only public text goes to free Gemini (Decision 17). Private fields are dropped by their flag; any
 * structured private value that slipped into a public field (an EIN, an SSN, a bank routing number)
 * refuses the call instead of sending it. An email address is taken out and the call goes on: a public notice
 * carries its contracting officer's address, and refusing every such notice left it unsummarised (#884 finding);
 * the address never reaches the model either way.
 */
const EMAIL_IN_TEXT = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi;
export function publicOnly(fields: { text: string; private?: boolean }[]): { ok: true; text: string } | { ok: false; why: string } {
  const text = fields.filter((f) => !f.private).map((f) => f.text).join("\n\n").replace(EMAIL_IN_TEXT, "[email removed]").trim();
  const stop: [RegExp, string][] = [
    [/\b\d{2}-\d{7}\b/, "an EIN"], [/\b\d{3}-\d{2}-\d{4}\b/, "a Social Security number"],
    [/\b(?:routing|account)\s*(?:number|no\.?|#)?\s*:?\s*\d{6,}/i, "a bank number"],
  ];
  for (const [re, what] of stop) if (re.test(text)) return { ok: false, why: `the text holds ${what}, which never goes to a free model` };
  if (!text) return { ok: false, why: "no public text to write from" };
  return { ok: true, text };
}

// ─── The Monday email ──────────────────────────────────────────────────────────────────────────

export interface CardView {
  itemId: string; title: string; entityName: string; agency: string; score: number;
  valueCents: number | null; dueAt: number | null; how: string; why: string[]; steps: string[]; url: string;
  setAside: SetAside; summary: string | null; incumbent: string | null; price: string | null;
  /** The typical past award (USAspending median), when read: compared with the notice's amount in words. */
  typicalCents?: number | null;
  taps: { yes: string; no: string; ask: string };
}
export interface FeedState { source: Source | "usaspending"; read: boolean; items: number; stop: string | null; why: string | null; look?: string | null }
export interface LaneDigestInput {
  lane: Lane; now: number; cards: CardView[]; watch: { title: string; agency: string; dueAt: number | null; url: string; why: string }[];
  dropped: { reason: DropReason; entityId: string | null; valueCents: number | null }[];
  entities: Entity[]; feeds: FeedState[]; summarySkipped: string | null; otherLanes?: { lane: Lane; cards: number; note: string }[];
  health?: string | null; asks?: { title: string; question: string; answer: string | null }[]; paused?: string | null; stopLink: string;
}

export const money = (cents: number | null) => cents === null ? "value not posted" : `$${Math.round(cents / 100).toLocaleString("en-US")}`;
type ZoneShift = (ms: number) => { m: number; d: number; dow: number; y?: number; h?: number; min?: number };
const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ymdWords = (s: string) => { const [y, m, d] = s.split("-").map(Number); return `${MONTHS[m! - 1]} ${d}, ${y}`; };
/** "Friday, January 1" in Central time. */
export function dayWords(at: number, zoneShift: ZoneShift): string {
  const w = zoneShift(at);
  return `${DOW[w.dow]}, ${MONTHS[w.m - 1]} ${w.d}`;
}
/** "2:00 PM Central", or "" when the clock gives no time or the notice posted a bare date (midnight). */
export function timeWords(at: number, zoneShift: ZoneShift): string {
  const w = zoneShift(at);
  if (w.h === undefined || (w.h === 0 && !w.min)) return "";
  return `${w.h % 12 || 12}:${String(w.min ?? 0).padStart(2, "0")} ${w.h < 12 ? "AM" : "PM"} Central`;
}
/** Fixed-date federal holidays: a deadline on one is worth checking against the notice. */
const HOLIDAYS = new Set(["1-1", "6-19", "7-4", "11-11", "12-25"]);
export function onHoliday(at: number, zoneShift: ZoneShift): boolean {
  const w = zoneShift(at);
  return HOLIDAYS.has(`${w.m}-${w.d}`);
}
export function dueWords(dueAt: number | null, zoneShift: ZoneShift): string {
  return dueAt === null ? "no due date posted" : `due ${dayWords(dueAt, zoneShift)}`;
}
/** "VETERANS AFFAIRS, DEPARTMENT OF" reads as "Department of Veterans Affairs"; a mixed-case name is kept. */
export function agencyWords(agency: string): string {
  const a = agency.trim();
  if (/[a-z]/.test(a)) return a;
  const flipped = a.replace(/^(.+?),\s*(DEPARTMENT OF( THE)?)$/i, "$2 $1").replace(/^DEPT\b\.?/i, "DEPARTMENT");
  return flipped.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Of|The|And|For)\b/g, (m) => m.toLowerCase()).replace(/^(of|the)\b/, (m) => m[0]!.toUpperCase() + m.slice(1));
}

/** The single setup step that would have unlocked the most dropped dollars (Decision 8). */
export function unlockStep(dropped: LaneDigestInput["dropped"], entities: Entity[]): string | null {
  const steps = new Map<string, { n: number; cents: number; words: string }>();
  for (const d of dropped) {
    const e = entities.find((x) => x.id === d.entityId);
    if (!e) continue;
    const words = d.reason === "no_sam" ? `SAM registration for ${e.name}` : d.reason === "not_small" ? `recording ${e.name}'s small-business size` : null;
    if (!words) continue;
    const s = steps.get(words) ?? { n: 0, cents: 0, words };
    s.n += 1; s.cents += d.valueCents ?? 0;
    steps.set(words, s);
  }
  const top = [...steps.values()].sort((a, b) => b.cents - a.cents || b.n - a.n)[0];
  if (!top) return null;
  return `${top.words[0]!.toUpperCase()}${top.words.slice(1)} would have let you quote ${top.n} item${top.n === 1 ? "" : "s"}${top.cents ? ` worth about ${money(top.cents)}` : ""}.`;
}

export function topReasons(dropped: { reason: DropReason }[], n = 3): { reason: DropReason; count: number }[] {
  const c = new Map<DropReason, number>();
  for (const d of dropped) c.set(d.reason, (c.get(d.reason) ?? 0) + 1);
  return [...c.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count).slice(0, n);
}

/**
 * What one gov email hands to the shared layout (src/shared/boss/mail/plain.mjs `layoutEmail`): stored as
 * JSON in gov_outbox.body and laid out at send time, so every gov email gets the house look: a line that
 * says who it is from and what it is, the decision with real buttons, then headed sections.
 */
export interface GovButton { label: string; url: string }
export interface GovLayout {
  /** `happened` is the news alone; `lead` repeats it as the bold line 1 and `leadNotes` says who is writing, unbolded, just under it. */
  happened: string; lead?: string; leadNotes?: string[]; decideTitle?: string; maxDecide?: number;
  decide: { title: string; body?: string; details?: string[]; buttons: GovButton[] }[];
  sections: { title: string; note?: string; items?: (string | { text: string; links: GovButton[] })[]; link?: GovButton; empty?: null; tone?: "done" | "decide"; textLinks?: boolean }[];
  footer: string; footerLinks?: GovButton[];
}
/** Who is writing, said once just under the news (round-7 review: one bold block read as a wall). Amber is a grant, not a bid. */
const ME = (what: "bids" | "grants") => `This is Camille, Sequoia Taylor's AI ${what} assistant.`;
const opener = (news: string, note: string) => ({ happened: news, lead: news, leadNotes: [note] });
/** "Riverbend Party Rentals'" / "Test Decor LLC's". */
const poss = (name: string) => /s$/i.test(name) ? `${name}'` : `${name}'s`;
/** The Amber Grant's own rules (https://ambergrantsforwomen.com/grant-rules/, read 12 Dec 2026). */
const AMBER_RULES = "https://ambergrantsforwomen.com/grant-rules/";
/** Its own application form (linked from the rules page, read 13 Dec 2026), so the reader can reach the real form without our link. */
const AMBER_APPLY = "https://ambergrantsforwomen.com/get-an-amber-grant/apply-now/";
const AMBER_AWARD = "The Amber Grant rules say judges choose three $15,000 grants each month, so entering does not guarantee one.";
const AMBER_NOT_US = "Camille and Sequoia Taylor are not part of the Amber Grant. Nothing is submitted or paid for you.";
const PROVENANCE = "Every number here comes from the notice, SAM.gov or USAspending. Nothing is signed, certified or submitted for you.";

/** One lane's Monday email: who it is from and which week, the verdict, the bids with their taps, then the headed sections. */
export function composeDigest(x: LaneDigestInput, zoneShift: ZoneShift): { subject: string; verdict: string; layout: GovLayout } {
  const cards = x.cards.slice(0, LANE_MAX[x.lane]);
  const soon = cards.filter((c) => c.dueAt !== null && c.dueAt - x.now <= 5 * DAY_MS).length;
  const w = zoneShift(x.now);
  const week = `${MONTHS[w.m - 1]} ${w.d}`;
  const verdict = x.paused
    ? `Paused: ${x.paused}`.slice(0, 80)
    : cards.length
      ? `${cards.length === 1 ? "1 bid" : `${cards.length} bids`} worth a Yes${soon ? `, ${soon} due within 5 days` : ""}`
      : "nothing to bid on, and what would change that";
  const said = x.paused
    ? `This lane is paused: ${x.paused}.`
    : cards.length
      ? cards.length === 1
        ? `One bid is worth a Yes this week${cards[0]!.dueAt !== null ? `, due ${dayWords(cards[0]!.dueAt, zoneShift)}` : ""}.`
        : `${cards.length} bids are worth a Yes this week${soon ? `, and ${soon === 1 ? "one is" : `${soon} are`} due within 5 days` : ""}.`
      : "Nothing is worth bidding on this week. Below is what I'm watching and the one step that would change that.";
  const intro = `This is Camille, Sequoia Taylor's AI bids assistant, with your government bids for the week of ${week}.`;

  const decide = cards.map((c) => {
    const thing = c.how.replace(/^a /, "");
    let due = `No due date is posted for the ${thing}.`;
    if (c.dueAt !== null) {
      const at = timeWords(c.dueAt, zoneShift);
      const days = Math.max(0, Math.round((c.dueAt - x.now) / DAY_MS));
      due = `Your ${thing} is due ${dayWords(c.dueAt, zoneShift)}${at ? ` at ${at}` : ""}, ${days === 0 ? "today" : days === 1 ? "tomorrow" : `${days} days from now`}.`;
      if (onHoliday(c.dueAt, zoneShift)) due += " That is a federal holiday, so check the date and time on the notice.";
    }
    const worth = c.valueCents === null ? "The notice posts no dollar amount." : `The notice puts it at about ${money(c.valueCents)}.`;
    return {
      title: `${c.title}, ${agencyWords(c.agency)}`,
      body: [`Bid as ${c.entityName}. ${worth} ${due}`, c.summary ?? "", "Say Yes and I'll build your copy-paste kit. You send it yourself."].filter(Boolean).join(" "),
      details: [
        ...c.why,
        ...(c.incumbent ? [`Who has this work now: ${c.incumbent}.`] : []),
        // Facts and what they are worth, never a price to quote: a handful of past awards is too few to advise on (round-7 review).
        ...(c.price ? [`Past prices: ${c.price}${c.typicalCents && c.valueCents ? `${c.typicalCents < c.valueCents ? ` That is below the ${money(c.valueCents)} on this notice.` : c.typicalCents > c.valueCents ? ` That is above the ${money(c.valueCents)} on this notice.` : ` That matches the amount on this notice.`} Past awards are only a rough guide, so the price is yours to set.` : ""}`] : []),
        ...c.steps,
      ],
      buttons: [
        { label: "Yes, build my kit", url: c.taps.yes },
        { label: "No, skip it", url: c.taps.no },
        { label: "Ask Camille", url: c.taps.ask },
        { label: "Read the notice", url: c.url },
      ],
    };
  });

  const sections: GovLayout["sections"] = [];
  if (x.summarySkipped) sections.push({ title: "Short summaries", items: [`The plain-English summaries were left out this week: ${x.summarySkipped}.`], empty: null });
  if (x.asks?.length) {
    sections.push({ title: "Your questions", empty: null, items: x.asks.map((a) => `${a.title}: you asked "${a.question}" ${a.answer ? `My answer: ${a.answer}` : "I'll answer when the free allowance is back."}`) });
  }
  if (x.watch.length) {
    sections.push({ title: "Watching", empty: null, items: x.watch.slice(0, WATCH_MAX).map((v) => ({
      text: `${v.title}, ${agencyWords(v.agency)}, ${dueWords(v.dueAt, zoneShift)}${v.dueAt !== null && timeWords(v.dueAt, zoneShift) ? ` at ${timeWords(v.dueAt, zoneShift)}` : ""}. ${v.why[0]!.toUpperCase()}${v.why.slice(1).replace(/\.?$/, ".")}`,
      links: [{ label: "Read the notice", url: v.url }],
    })) });
  }
  const notRead = x.feeds.filter((f) => !f.read);
  if (notRead.length) {
    sections.push({ title: "Not read this week", empty: null, textLinks: true, items: notRead.map((f) => ({
      text: `I couldn't read ${f.look ? `the ${FEED_WORDS[f.source]} bids page` : FEED_WORDS[f.source]} this week: ${f.why ?? f.stop ?? "it did not answer"}.`,
      links: f.look ? [{ label: `Check the ${FEED_WORDS[f.source]} bids yourself`, url: f.look }] : [],
    })) });
  }
  const reasons = topReasons(x.dropped);
  sections.push({ title: "Skipped", empty: null, items: [x.dropped.length
    ? `I skipped ${x.dropped.length} notice${x.dropped.length === 1 ? "" : "s"}. Why: ${reasons.map((r) => `${DROP_WORDS[r.reason]} (${r.count})`).join(", ")}.`
    : "Nothing was skipped this week."] });
  const ready: (string | { text: string; links: GovButton[] })[] = [];
  const unlock = unlockStep(x.dropped, x.entities);
  if (unlock) ready.push(unlock);
  for (const e of x.entities) {
    const sam = e.registrations?.sam;
    ready.push(sam && activeOn(sam, x.now)
      ? `${e.name} is registered on SAM.gov${sam.activeThrough ? ` through ${ymdWords(sam.activeThrough)}` : ""}.`
      : `${e.name} has no SAM.gov registration on record, so it counts as not registered.`);
  }
  if (!x.entities.length) ready.push("No bidder record is set up for this lane yet, so nothing could be matched.");
  ready.push({ text: "Free help with SAM registration, certifications and finding bids comes from your local APEX Accelerator counselor.", links: [{ label: "Find your APEX counselor", url: APEX_URL }] });
  const allRegistered = x.entities.length > 0 && x.entities.every((e) => activeOn(e.registrations?.sam, x.now));
  const sbs = { label: "See how you show in SBA Small Business Search", url: SBS_URL };
  ready.push(allRegistered
    ? { text: "You're registered, so check how your business shows in SBA Small Business Search, where bigger contractors look for subcontractors.", links: [sbs] }
    : { text: "Once SAM registration is done, check how your business shows in SBA Small Business Search, where bigger contractors look for subcontractors.", links: [sbs] });
  sections.push({ title: "Getting ready", empty: null, items: ready });
  if (x.otherLanes?.length) {
    sections.push({ title: "Other lanes", empty: null, items: x.otherLanes.map((o) => `${o.lane[0]!.toUpperCase()}${o.lane.slice(1)}: ${o.cards} bid${o.cards === 1 ? "" : "s"} worth a Yes${o.note ? `, ${o.note}` : ""}.`) });
  }
  if (x.health) sections.push({ title: "Health", empty: null, items: [x.health] });

  const subject = `Government bids, week of ${week}: ${verdict}`.slice(0, 120);
  return { subject, verdict, layout: { ...opener(said, intro), decideTitle: "Bid this week", maxDecide: LANE_MAX[x.lane], decide, sections, footer: PROVENANCE, footerLinks: [{ label: "Stop this weekly email", url: x.stopLink }] } };
}

/** The T-3 / T-1 reminder after a Yes: which bid, when it closes (day, time, year), the kit and the notice. */
export function reminderLayout(r: { title: string; agency: string; days: number; dueAt: number; entityName: string; kitUrl: string; noticeUrl: string; sentUrl: string; dropUrl: string; metro?: Metro }, zoneShift: ZoneShift): { subject: string; layout: GovLayout } {
  const when = r.days === 1 ? "tomorrow" : `in ${r.days} days`;
  const w = zoneShift(r.dueAt);
  const at = timeWords(r.dueAt, zoneShift);
  return {
    subject: `Due ${when}: ${r.title}`,
    layout: {
      ...opener(`Your quote for “${r.title}” is due ${when}: ${dayWords(r.dueAt, zoneShift)}${w.y ? `, ${w.y}` : ""}${at ? ` at ${at}` : ""}.`, ME("bids")),
      decideTitle: `Bid as ${r.entityName}`, decide: [{
        title: "Copy your answers and send them before the deadline",
        body: `It is for the ${agencyWords(r.agency).replace(/^the /i, "")}${r.metro === "memphis" ? ", with the work in Memphis" : r.metro === "nyc" ? ", with the work in New York City" : r.metro === "remote" ? ", and the work can be done remotely" : ""}. Your kit has every answer ready to copy. You send them from your own email or the agency's portal; the notice names where they go.`,
        // Already sent / Not bidding record the answer and cancel any reminder still to come (run.ts govTapPost).
        buttons: [{ label: "Open my kit", url: r.kitUrl }, { label: "Already sent", url: r.sentUrl }, { label: "Not bidding", url: r.dropUrl }, { label: "Read the notice", url: r.noticeUrl }],
      }],
      sections: [],
      footer: `${r.days === 1 ? "This is the last reminder." : "One more reminder comes the day before it closes, unless you tap Already sent or Not bidding."} I never submit anything for you: if no quote goes in, the job goes to someone else.`,
    },
  };
}

const lastDay = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y!, m!, 0)).getUTCDate(); };
const monthWords = (month: string) => { const [y, m] = month.split("-").map(Number); return `${MONTHS[m! - 1]} ${y}`; };
const monthName = (month: string) => MONTHS[Number(month.slice(5)) - 1]!;
const amberDeadline = (month: string) => `11:59 PM Eastern on ${monthName(month)} ${lastDay(month)}`;

/** Valerie's monthly check before her Amber kit is written: is the business still at least half owned by women? */
export function amberConfirmLayout(a: { entityName: string; month: string; yesUrl: string; noUrl: string; stopUrl: string }): { subject: string; layout: GovLayout } {
  return {
    subject: `Amber Grant for ${a.entityName}: still eligible in ${monthName(a.month)}?`,
    layout: {
      // Who is writing and why, at the top (round-10 review: the relationship only sat in the small print).
      ...opener(`One question before I write your ${monthName(a.month)} Amber Grant kit for ${a.entityName}.`, `${ME("grants")} Sequoia set up monthly Amber Grant kits for you.`),
      decideTitle: `Amber Grant · closes ${monthName(a.month)} ${lastDay(a.month)}`, decide: [{
        title: `Is ${a.entityName} still at least 50% women-owned?`,
        body: `That is the grant's rule, for businesses in the US or Canada. If it still holds, tap Yes and your copy-paste kit comes by email. If not, tap No and I'll stop writing kits for your business. This month's grant closes at ${amberDeadline(a.month)}.`,
        buttons: [{ label: "Yes, write my kit", url: a.yesUrl }, { label: "No, not anymore", url: a.noUrl }],
      }],
      sections: [],
      footer: `Camille and Sequoia are not part of the Amber Grant. Nothing is submitted or paid for you: you apply yourself, and the $15 fee is paid on the grant's own form.`,
      footerLinks: [{ label: "Stop these Amber Grant emails", url: a.stopUrl }],
    },
  };
}

/** The Amber kit is ready (or held, with why): how many answers, the kit button and the month's deadline. */
export function amberKitLayout(a: { entityName: string; month: string; kitUrl: string; stopUrl: string; held: string[]; answers?: number }): { subject: string; layout: GovLayout } {
  const held = a.held.length > 0;
  const n = a.answers ?? 0;
  return {
    subject: held ? `Your Amber Grant kit for ${monthWords(a.month)} is on hold: ${a.entityName}` : `Amber Grant: apply by ${monthName(a.month)} ${lastDay(a.month)} (answers ready for ${a.entityName})`,
    layout: {
      ...(held
        ? opener(`Your Amber Grant kit for ${a.entityName} is on hold this month because ${a.held.join("; ")}.`, ME("grants"))
        : opener(`Your ${n ? `${n} Amber Grant answer${n === 1 ? "" : "s"}` : `${monthName(a.month)} Amber Grant kit`} for ${a.entityName} ${n > 1 ? "are" : "is"} ready to paste.`, `${ME("grants")}${n ? " Each answer is on your kit page with a Copy button." : ""} Nothing is entered yet: you paste, pay and submit on the official form.`)),
      decideTitle: held ? "What is on hold" : "What you do", decide: [{
        title: held ? "See what is on hold and what I need" : `Apply by ${amberDeadline(a.month)}`,
        body: held
          ? "Your kit page shows what stopped it. Once that is fixed, the kit is written again."
          : `Paste the answers into the official application form, pay the $15 entry fee on that form (the rules say it is non-refundable, whatever the outcome), and submit. ${AMBER_AWARD} It is open to businesses at least 50% women-owned in the US or Canada, and you told me yours qualifies.`,
        buttons: held ? [{ label: "See my kit", url: a.kitUrl }] : [{ label: "Open my kit", url: a.kitUrl }, { label: "Official application form", url: AMBER_APPLY }],
      }],
      sections: [], footer: AMBER_NOT_US, footerLinks: [{ label: "Read the Amber Grant rules", url: AMBER_RULES }, { label: "Stop these Amber Grant emails", url: a.stopUrl }],
    },
  };
}

export const FEED_WORDS: Record<FeedState["source"], string> = {
  sam: "SAM.gov", nyc: "NYC City Record", memphis: "City of Memphis", shelby: "Shelby County", usaspending: "USAspending",
};

/** The weekly health line for her copy and the "did I miss anything" check (Decision 18). */
/** `queued` and `held` are this run's lanes; `earlier` is what the mail provider really accepted of the digests before it. */
export function healthLine(h: { feeds: FeedState[]; seen: number; kept: number; dropped: number; queued: number; held: number; earlier: { day: string; queued: number; sent: number } | null; skippedForAllowance: number }): string {
  const read = h.feeds.filter((f) => f.read).length;
  return `${read} of ${h.feeds.length} sources read; ${h.seen} notices seen, ${h.kept} kept and ${h.dropped} skipped; ${h.queued} digest${h.queued === 1 ? "" : "s"} queued to send${h.held ? `, ${h.held} lane${h.held === 1 ? "" : "s"} held` : ""}; ${h.earlier ? `of the ${h.earlier.day} digests, ${h.earlier.sent} of ${h.earlier.queued} sent; ` : ""}${h.skippedForAllowance} summar${h.skippedForAllowance === 1 ? "y" : "ies"} left out for the free allowance.`;
}

// ─── When things are due (Central) ─────────────────────────────────────────────────────────────

/** The daily scan runs on the first hourly tick at or after 05:00 Central; the digest on Monday's from 07:00. */
export function whatIsDue(w: { h: number; dow: number }): { scan: boolean; digest: boolean } {
  return { scan: w.h >= 5, digest: w.dow === 1 && w.h >= 7 };
}

/** The 6-month kill rule (Decision 9): a lane with 26 weeks of digests and no card is paused. */
export function killRule(weeksSent: number, weeksSinceCard: number | null): boolean {
  return weeksSent >= KILL_WEEKS && (weeksSinceCard === null || weeksSinceCard >= KILL_WEEKS);
}
