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
  naics: "not work any of our businesses does",
  place: "outside Memphis, NYC or remote",
  no_sam: "no SAM registration",
  set_aside_status: "set aside for a status we do not hold",
  not_small: "small-business set-aside, size not on record",
  pass_through: "we would not do half the work ourselves",
  too_soon: "due too soon to bid well",
  past_due: "already closed",
  too_large: "over $350,000, too big to prime",
  low_score: "scored under 55",
  award_notice: "already awarded",
  no_entity: "no bidder record yet",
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
  if (local) { winOdds += 6; why.push(`Local work for a ${item.metro === "nyc" ? "New York" : "Memphis"} business.`); }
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
 * structured private value that slipped into a public field (an EIN, an SSN, a bank routing number, an
 * email address) refuses the call instead of sending it.
 */
export function publicOnly(fields: { text: string; private?: boolean }[]): { ok: true; text: string } | { ok: false; why: string } {
  const text = fields.filter((f) => !f.private).map((f) => f.text).join("\n\n").trim();
  const stop: [RegExp, string][] = [
    [/\b\d{2}-\d{7}\b/, "an EIN"], [/\b\d{3}-\d{2}-\d{4}\b/, "a Social Security number"],
    [/\b(?:routing|account)\s*(?:number|no\.?|#)?\s*:?\s*\d{6,}/i, "a bank number"],
    [/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i, "an email address"],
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
  taps: { yes: string; no: string; ask: string };
}
export interface FeedState { source: Source | "usaspending"; read: boolean; items: number; stop: string | null; why: string | null }
export interface LaneDigestInput {
  lane: Lane; now: number; cards: CardView[]; watch: { title: string; agency: string; dueAt: number | null; url: string; why: string }[];
  dropped: { reason: DropReason; entityId: string | null; valueCents: number | null }[];
  entities: Entity[]; feeds: FeedState[]; summarySkipped: string | null; otherLanes?: { lane: Lane; cards: number; note: string }[];
  health?: string | null; asks?: { title: string; question: string; answer: string | null }[]; paused?: string | null; stopLink: string;
}

export const money = (cents: number | null) => cents === null ? "value not posted" : `$${Math.round(cents / 100).toLocaleString("en-US")}`;
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function dueWords(dueAt: number | null, zoneShift: (ms: number) => { m: number; d: number; dow: number }): string {
  if (dueAt === null) return "no due date posted";
  const w = zoneShift(dueAt);
  return `due ${DOW[w.dow]} ${w.m}/${w.d}`;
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

/** One lane's Monday email: a verdict line in the first 80 characters, then cards, watch, drops, readiness. */
export function composeDigest(x: LaneDigestInput, zoneShift: (ms: number) => { m: number; d: number; dow: number }): { subject: string; verdict: string; text: string } {
  const cards = x.cards.slice(0, LANE_MAX[x.lane]);
  const soon = cards.filter((c) => c.dueAt !== null && c.dueAt - x.now <= 5 * DAY_MS).length;
  const verdict = x.paused
    ? `Paused: ${x.paused}`.slice(0, 80)
    : cards.length
      ? `${cards.length} you can bid this week${soon ? ` · ${soon} due within 5 days` : ""}`
      : "0 you can bid this week: here's what would change that";
  const lines: string[] = [verdict, ""];
  const notRead = x.feeds.filter((f) => !f.read);
  cards.forEach((c, i) => {
    lines.push(`${i + 1}. Bid as ${c.entityName}: ${c.title}`);
    lines.push(`   ${money(c.valueCents)} · ${dueWords(c.dueAt, zoneShift)} · ${c.how}`);
    if (c.setAside) lines.push(`   ${SET_ASIDE_WORDS[c.setAside]}.`);
    if (c.summary) lines.push(`   ${c.summary}`);
    for (const w of c.why) lines.push(`   - ${w}`);
    if (c.incumbent) lines.push(`   Incumbent: ${c.incumbent}.`);
    if (c.price) lines.push(`   Price evidence: ${c.price}`);
    lines.push("   What you do:");
    [...c.steps, `Tap Yes and Camille builds the copy-paste kit; ${c.entityName}'s owner submits it from their own mailbox or portal.`].forEach((s, j) => lines.push(`   ${j + 1}) ${s}`));
    lines.push(`   Official notice: ${c.url}`);
    lines.push(`   Yes, build my kit: ${c.taps.yes}`);
    lines.push(`   No: ${c.taps.no}`);
    lines.push(`   Ask Camille: ${c.taps.ask}`, "");
  });
  if (x.summarySkipped) lines.push(`Plain-words summary skipped: ${x.summarySkipped}.`, "");
  if (x.asks?.length) {
    lines.push("Your questions:");
    for (const a of x.asks) lines.push(`- ${a.title}: "${a.question}" ${a.answer ? `Camille: ${a.answer}` : "Camille answers when the free allowance is back."}`);
    lines.push("");
  }
  if (x.watch.length) {
    lines.push("Watch list (not biddable yet):");
    for (const w of x.watch.slice(0, WATCH_MAX)) lines.push(`- ${w.title} (${w.agency}, ${dueWords(w.dueAt, zoneShift)}): ${w.why} ${w.url}`);
    lines.push("");
  }
  const reasons = topReasons(x.dropped);
  lines.push(x.dropped.length
    ? `Dropped this week: ${x.dropped.length}, mostly ${reasons.map((r) => `${DROP_WORDS[r.reason]} (${r.count})`).join(", ")}.`
    : "Dropped this week: 0.");
  if (notRead.length) lines.push(`Not read this week: ${notRead.map((f) => `${FEED_WORDS[f.source]} (${f.why ?? f.stop ?? "no answer"})`).join("; ")}. Those sources were not checked, so this is not "nothing found" for them.`);
  lines.push("");
  lines.push("Getting ready:");
  const unlock = unlockStep(x.dropped, x.entities);
  if (unlock) lines.push(`- ${unlock}`);
  for (const e of x.entities) {
    const sam = e.registrations?.sam;
    lines.push(`- ${e.name}: SAM ${sam && activeOn(sam, x.now) ? `active${sam.activeThrough ? ` through ${sam.activeThrough}` : ""}` : "not on record (counted as not registered)"}.`);
  }
  if (!x.entities.length) lines.push("- No bidder record is set up for this lane yet, so nothing could be matched.");
  lines.push(`- Free help with SAM registration, certifications and bid matching: your local APEX Accelerator counselor, ${APEX_URL}`);
  lines.push("- When SAM registration is done, fill in the SBA Dynamic Small Business Search profile in the same sitting: it is how prime contractors find subcontractors.");
  if (x.otherLanes?.length) {
    lines.push("", "Other lanes:");
    for (const o of x.otherLanes) lines.push(`- ${o.lane[0]!.toUpperCase()}${o.lane.slice(1)}: ${o.cards} card${o.cards === 1 ? "" : "s"}${o.note ? `, ${o.note}` : ""}`);
  }
  if (x.health) lines.push("", x.health);
  lines.push("", "Camille finds these in public notices; every number is from the notice or USAspending. Nothing is signed, certified or submitted for you.");
  lines.push(`Stop these emails: ${x.stopLink}`);
  const subject = `Contracts this week: ${verdict}`.slice(0, 120);
  return { subject, verdict, text: lines.join("\n") };
}

export const FEED_WORDS: Record<FeedState["source"], string> = {
  sam: "SAM.gov", nyc: "NYC City Record", memphis: "City of Memphis", shelby: "Shelby County", usaspending: "USAspending",
};

/** The weekly health line for her copy and the "did I miss anything" check (Decision 18). */
export function healthLine(h: { feeds: FeedState[]; seen: number; kept: number; dropped: number; sent: number; skippedForAllowance: number }): string {
  const read = h.feeds.filter((f) => f.read).length;
  return `Health: ${read} of ${h.feeds.length} feeds read; ${h.seen} seen, ${h.kept} kept, ${h.dropped} dropped; ${h.sent} digests sent; ${h.skippedForAllowance} write-ups skipped for free allowance.`;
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
