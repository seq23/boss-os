/**
 * MONIQUE'S OUTREACH: THE ONE LIST OF BUSINESSES (owner, 9 Oct 2026: "u do it all").
 *
 * Every business, its sending address, its offer, who it writes to, where those addresses are read
 * from, and the two emails it sends (the first and one follow-up). The database holds only STATE keyed by `key`
 * (`outreach_domain_state`, `outreach_prospects`), so this file and the tables can never disagree
 * about which businesses exist.
 *
 * Rules carried here, not remembered:
 *   · how-we-know is absent on purpose: no outreach until about 1,000 subscribers.
 *   · heygetonmylevel.com is NEVER an outreach business (owner, 9 Oct 2026: "skip this for
 *     outreach"). It is a free bonus for Time2Read subscribers, not a product sold on its own, so
 *     it has no sender, no domain setup and no referral code. `NEVER_OUTREACH_DOMAINS` below, and
 *     `assertSenderAllowed` refuses it. Its grid, health and heartbeat monitoring are unaffected.
 *   · Outreach never sends through, or needs a permission in, West Peek's Google Workspace
 *     (westpeek.ventures; owner, 9 Oct 2026). The side businesses are Spry's.
 *     `assertOutreachMailboxAllowed` guards the impersonated `sub`; `assertOutreachSetupTarget`
 *     guards `npm run outreach:domains`.
 *   · Spry and West Peek stay separate: no sender below is on westpeek.ventures, spry.vc or
 *     sequoiataylor.com, and `assertSenderAllowed` refuses one at send time.
 *   · Sources are PUBLIC listings and the businesses' own websites. Never her network, never
 *     client data (memory: client-data-never-feeds-west-peek).
 *   · Side businesses are signed by the brand's team, never by a person (the Kindle front-door rule).
 *     The local guides are the exception: GUIDES_SIGNER signs them (owner, 16 Oct 2026).
 */

/**
 * THE COMPANY BEHIND THE INDUSTRY GUIDES (owner, 12 Oct 2026). The local-guide businesses in this
 * catalog (USCIS Exam Guides, The Dentistry Guides, Hormone Optimization Guides, Neuro Evaluation
 * Guides, The Accident Guides and, since 13 Oct 2026, Memphis Senior Care Homes) are properties of ONE company, and the CAN-SPAM footer
 * names it. The only copy of the name in the code; pinned by tests/boss/moniqueOutreach.test.ts.
 */
export const UMBRELLA_COMPANY = "The Industry Guides";
/** The one contact for the whole company, printed on the footer's company line (owner, 12 Oct 2026). */
export const UMBRELLA_CONTACT = "hello@theindustryguides.com";
/**
 * ONE SENDER FOR EVERY GUIDE (owner, 13 Oct 2026). Every local guide sends From the umbrella
 * address with Reply-To the same, so the Worker proves ONE route that all of them share. The five
 * per-site hello@ aliases are retired from outreach (they stay in the Workspace, unused). A future
 * guide sends from here too; `assertSenderAllowed` refuses anything else. Side businesses keep their own.
 */
export const GUIDES_SENDER = UMBRELLA_CONTACT;
/**
 * WHO SIGNS THE GUIDES' OUTREACH (owner, 16 Oct 2026: "it should always be S.L. Taylor"). Every
 * local guide's email, every step and both seat pitches, is signed by this person over the umbrella
 * company and the guide's domain (compose.ts `signatureFor`). Side businesses keep "— The {brand} team".
 */
export const GUIDES_SIGNER = "S.L. Taylor";


import { FOLLOW_UP_AFTER_DAYS, GROUPS_KEY, NEW_GROUPS_PER_WEEKDAY } from "../../../shared/boss/t2rGroups/rules.mjs";
import { sideInbox } from "../../../shared/boss/settings/ownerAddresses.mjs";
import * as CADENCE from "../../../shared/boss/outreach/cadence.mjs";
import { T2R_LOGO } from "./partnerLogos";
import { STAGGER_DAYS as CAMPAIGN_STAGGER_DAYS } from "../../../shared/boss/outreach/campaign.mjs";

/** The Time-2-Read partner sequence's business key (outreach/campaign.ts builds its prospects). */
export const PARTNERS_KEY = "time2read_partners";

export type BusinessKind = "local_guide" | "affiliate" | "direct";

export interface Metro {
  key: string;
  label: string;
  /** south, west, north, east */
  bbox: [number, number, number, number];
  /** Every US state the box touches; a business that may not write to one of them never reads the metro. */
  states: string[];
}

export const METROS: Metro[] = [
  { key: "nyc", label: "New York City", bbox: [40.49, -74.26, 40.92, -73.7], states: ["NY", "NJ"] },
  { key: "la", label: "Los Angeles", bbox: [33.7, -118.67, 34.34, -118.15], states: ["CA"] },
  { key: "chicago", label: "Chicago", bbox: [41.64, -87.94, 42.02, -87.52], states: ["IL", "IN"] },
  { key: "dallas", label: "Dallas", bbox: [32.62, -97.0, 33.02, -96.55], states: ["TX"] },
  { key: "houston", label: "Houston", bbox: [29.52, -95.79, 30.11, -95.01], states: ["TX"] },
  /*
   * Memphis: Shelby County TN, plus the second ring, DeSoto County MS (south) and Crittenden County
   * AR (west, across the river). Read ONLY for the businesses that name it in `metros`.
   */
  { key: "memphis", label: "Memphis", bbox: [34.75, -90.5, 35.45, -89.63], states: ["TN", "MS", "AR"] },
];

/** The metros a business reads when it names none: the five national metros, never a regional one. */
export const NATIONAL_METROS = ["nyc", "la", "chicago", "dallas", "houston"] as const;

/**
 * PERSONAL-INJURY LAW FIRMS: STATES OUTREACH NEVER WRITES TO (owner, 1 Nov 2026; spry brain,
 * "Accident guides / PI law firms"; research file pi-states-2026-11-01.md, not legal advice).
 * THE ONE LIST: `metrosFor` never reads a metro touching one of these, and `outreachStateBlock`
 * refuses a queued prospect in one before any email is composed (engine.ts drops it, logged).
 */
export const PI_NO_OUTREACH_STATES: Readonly<Record<string, string>> = {
  CA: "California: a for-profit service referring clients must be State-Bar-certified (B&P 6155, SB 37)",
  CO: "Colorado: selling leads to lawyers is a deceptive trade practice (SB26-174, since 12 Aug 2026)",
  KY: "Kentucky: lawyers may pay only a not-for-profit referral service (SCR 3.130(7.20))",
  MI: "Michigan: a per-lead fee is paying for a recommendation (Op. RI-365)",
  RI: "Rhode Island: a for-profit per-lead service violates Rule 7.2(c) (Op. 2019-03)",
  TX: "Texas: a for-profit site forwarding inquiries is a prohibited referral (Op. 561; barratry)",
  FL: "Florida: not until the annual Florida Bar reporting for paid directories is set up (Rule 4-7.22)",
};

/**
 * WE KEEP YOU SPRY: ALL 50 STATES ALLOWED (owner ruling 7 Dec 2026; replaces the 5 Dec CA/NJ/ME
 * geographic block). One universal rule applies everywhere instead of state bans:
 *   1. Never impersonate a human with an autonomous bot.
 *   2. Human/team B2B email (including PumpGTM or AI-drafted emails where replies go to a real
 *      person) needs only standard CAN-SPAM footer + opt-out.
 *   3. Autonomous AI-agent outreach/replies include 1 plain disclosure line everywhere.
 *   4. No cold AI voice calls or cold SMS.
 */
export const WKYS_STATE_BLOCKED = "WKYS_STATE_BLOCKED";
export const WKYS_NO_OUTREACH_STATES: Readonly<Record<string, string>> = {};
const WKYS_DOMAIN = "wekeepyouspry.com";
const onWkys = (raw: string | undefined): boolean => {
  const host = String(raw ?? "").trim().toLowerCase().replace(/^.*@/, "").replace(/^https?:\/\//, "").split(/[/:?#>]/)[0] ?? "";
  return host === WKYS_DOMAIN || host.endsWith("." + WKYS_DOMAIN);
};
/** Is `b` a We Keep You Spry entry, by key, site, sending address or offer link? */
export function isWkys(b: Pick<Business, "key" | "domain" | "sender" | "offerUrl">): boolean {
  return b.key === "wkys" || onWkys(b.domain) || onWkys(b.sender) || onWkys(b.offerUrl);
}

/** Every state `b` may never write to: its own list plus any non-empty brand list. Null when none. */
export function noOutreachStatesOf(b: Business): Readonly<Record<string, string>> | null {
  const brand = isWkys(b) && Object.keys(WKYS_NO_OUTREACH_STATES).length > 0 ? WKYS_NO_OUTREACH_STATES : null;
  if (!brand) return b.noOutreachStates ?? null;
  return { ...(b.noOutreachStates ?? {}), ...brand };
}

/** Why `b` may not write to a prospect in `metro` (a key, "key:qN" or label), or null when it may. Unknown metro = refused. */
export function outreachStateBlock(b: Business, metro: string | null | undefined): string | null {
  const barred = noOutreachStatesOf(b);
  if (!barred) return null;
  const m = METROS.find((x) => x.key === String(metro ?? "").split(":")[0] || x.label === metro);
  if (!m) return `metro "${metro ?? ""}" is not in the catalog, so its state cannot be checked`;
  const hit = m.states.find((s) => s in barred);
  return hit ? `${m.label} is in ${hit}. ${barred[hit]}` : null;
}

/** The metros this business's public listings are read in: never one in a state it may not write to. */
export function metrosFor(b: Business): Metro[] {
  const keys: readonly string[] = b.metros ?? NATIONAL_METROS;
  return METROS.filter((m) => keys.includes(m.key) && !outreachStateBlock(b, m.key));
}

export interface Segment {
  key: string;
  label: string;
  /** OpenStreetMap tag filters, each one `["k"~"v"]` clause set; unioned. Public data (ODbL). */
  osm: string[];
  /** The business's own website must say this, or it is not who we are writing to. */
  qualify: RegExp;
  /** Role mailboxes to write to first, ahead of the shared role order (e.g. "admissions"). */
  preferRoles?: string[];
}

/**
 * UP TO THREE FOLLOW-UPS, EVERY BUSINESS (owner ruling 6 Nov 2026, risk brain R-EML-04; replaces "one
 * follow-up" of 1 Nov): the first email and at most three follow-ups, on day 3, 7 and 14, then never
 * again (src/shared/boss/outreach/cadence.mjs). The engine stops every sequence here and compose
 * refuses a later step. Emails 3 and 4 (steps 2 and 3) carry `approvalKey` and go only once she has
 * approved those words on a Decide card (engine.ts `laterWordsApproved`); until then a sequence waits
 * at email 2.
 */
export const MAX_FOLLOW_UPS: number = CADENCE.MAX_FOLLOW_UPS;

export interface Step {
  /** Days after the previous step. Step 0 is 0; follow-ups are `CADENCE.afterDaysFor(n)` (3, 4, 7). */
  afterDays: number;
  subject: string;
  body: string;
  /** Steps 2 and 3 only: the key of the Decide card on which she approved these words. */
  approvalKey?: string;
}

/** A sequence: the first email, one approved follow-up, and up to two more she approves first. */
export type Steps = [Step, Step, ...Step[]];

/**
 * WHY AN AFFILIATE BRAND'S COLD EMAIL MAY NOT GO (25 Dec 2026). Its emails offer 30% of tracked sales,
 * and without the tracking no sale through a partner's link is recorded or paid. Null = it may go.
 */
export function trackingHold(b: Pick<Business, "kind" | "brand" | "tracksPartners">): string | null {
  return b.kind === "affiliate" && !b.tracksPartners
    ? `Held: partner links for ${b.brand} are not tracked yet, so an email offering a share of sales cannot go.`
    : null;
}

/**
 * ONE APPROVED EMAIL TO ONE APPROVED LIST ("yes to memphis emails", 23 Dec 2026). The words go exactly
 * as written (no sign-off is appended: it is in them), the list is loaded once by outreach/oneOff.ts and
 * is never refilled (no segments, no directory, no bounce replacement), and a reply gets no offer.
 */
export interface OneOff {
  /** The From name, quoted in the header. */
  fromName: string;
  /** Why this reader got it, above the unsubscribe link. */
  footerWhy: string;
  /** Nothing goes before this moment (ISO with offset), whatever the pause says. null = no send date: nothing goes. */
  notBefore: string | null;
  /** The spare domain this list sends from, never a main one. null = not picked: nothing goes. */
  sendingDomain: string | null;
  /** The approved list's size: a load that would pass it is refused whole. */
  maxRows: number;
}

/** WHY A ONE-OFF CAMPAIGN MAY NOT GO YET. Null = its start has passed. An unreadable start holds. */
export function startHold(b: Pick<Business, "oneOff">, now: number): string | null {
  if (!b.oneOff) return null;
  if (!b.oneOff.notBefore) return "Held: no send date is set for this campaign.";
  if (now >= Date.parse(b.oneOff.notBefore)) return null;
  const at = new Date(b.oneOff.notBefore).toLocaleString("en-US", {
    timeZone: "America/Chicago", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  });
  return `Held until ${at} Central, the start of this campaign.`;
}

/** "We have new domains for all emails so we dont burn my good domains" (1 Jan 2027): a list never sends from these. */
export const MAIN_DOMAINS = ["theindustryguides.com", "memphisseniorcarehomes.com"];

/** WHY A ONE-OFF LIST'S SENDER MAY NOT SEND. Null = it is on the campaign's own spare domain. */
export function sendingDomainStop(b: Pick<Business, "oneOff" | "sender" | "brand">): string | null {
  if (!b.oneOff) return null;
  const domain = b.oneOff.sendingDomain;
  if (!domain) return `NAMED STOP [SENDING_DOMAIN_UNSET]: ${b.brand}'s list has no sending domain, so nothing is sent.`;
  if (onDomain(domain, MAIN_DOMAINS) || onDomain(b.sender, MAIN_DOMAINS)) {
    return `NAMED STOP [SENDING_DOMAIN_MAIN]: ${b.sender} is on a main domain, and this list never sends from one.`;
  }
  if (b.sender.split("@")[1]?.toLowerCase() !== domain) return `NAMED STOP [SENDER_OFF_DOMAIN]: ${b.sender} is not on the list's sending domain, ${domain}.`;
  return null;
}

export interface Business {
  key: string;
  domain: string;
  brand: string;
  kind: BusinessKind;
  sender: string;
  offerUrl: string;
  /** Where a partner's own link lands (`?ref=CODE`) when that is not `offerUrl`, which outreach also uses. */
  partnerUrl?: string;
  /**
   * An affiliate brand whose partner link is read AND recorded as a sale. Without it no link, code or
   * share of sales is offered to anyone (`trackingHold`). Turned on only once the product reports sales.
   */
  tracksPartners?: boolean;
  /** One line, used on Monique's card. */
  offer: string;
  segments: Segment[];
  /**
   * Placeholders: {org} {metro} {brand} {offer_url} {ref_link} {code}. TWO emails: the first and ONE
   * follow-up (her standing rule, risk brain R-EML-04, 1 Nov 2026). The engine never sends past
   * `MAX_FOLLOW_UPS` whatever this array holds (engine.ts `lastStepOf`, compose.ts refuses).
   */
  steps: Steps;
  /** At most this many FIRST emails a weekday, on top of the ramp (Time-2-Read groups: 10). */
  newPerDay?: number;
  /** What the owner's card suggests when someone says yes. */
  nextStep: string;
  /** Metro keys whose listings are read for this business. Absent = the five national metros. */
  metros?: string[];
  /**
   * TWO PITCHES, CHOSEN AT SEND TIME (seat.ts). The site publishes whether its one exclusive seat
   * is taken at `url` ({"active": false} or {"active": true, "end": "YYYY-MM-DD"}). Seat open →
   * `steps` (pitch A, the seat). Seat taken → `taken` (pitch B, the open round). Placeholder
   * {seat_end_month} is the seat's end, e.g. "March 2027".
   */
  seat?: { url: string; taken: Steps };
  /**
   * A licensed-facility directory the business's own site publishes (public JSON, $0): ONE list,
   * kept in one place. Read daily by lists.ts: a row with a public business email becomes a
   * prospect; a row with only a website goes to the usual website read.
   */
  directory?: string;
  /** States this business never writes to, each with its reason (PI_NO_OUTREACH_STATES). */
  noOutreachStates?: Readonly<Record<string, string>>;
  /**
   * The only states its paid offer may go to (an allow-list; R-LEAD-09, health-care counsel,
   * 12 Dec 2026). A business with one reads only its `directory`, whose rows carry a state: map
   * listings carry none, so they are never read, and a directory row with no state is refused.
   */
  offerStates?: readonly string[];
  /**
   * A PARTNER SEQUENCE TO NAMED PEOPLE AT ONE COMPANY (owner, 8 Nov 2026), built from her email by
   * outreach/campaign.ts, never from public listings. Placeholders also {first} {angle_line}
   * {onepager_url}. Several people at one company go `staggerDays` apart, each in their own thread;
   * any human reply from anyone there stops every sequence at that company and goes to her.
   */
  partner?: PartnerSequence;
  /** An approved email to an approved list (OneOff). */
  oneOff?: OneOff;
}

export type PartnerAngle = "brand" | "distribution" | "alliance";

export interface PartnerSequence {
  /** The brand her email must name for this sequence to be chosen ("time 2 read" matches). */
  forBrand: string;
  staggerDays: number;
  /** One sentence per angle, {org} filled; chosen per person from their title and her note. */
  angles: Readonly<Record<PartnerAngle, string>>;
  /** The one-pager, rendered at /api/boss/outreach/p/<token> (routes/outreach.ts), {org} filled. */
  page: PartnerPage;
}

export interface PartnerPage {
  /** The brand's mark for the header band (a data URI, so the public page needs no hosting). */
  logo?: string;
  /** One short line beside the mark. */
  tagline?: string;
  title: string;
  intro: string;
  /**
   * What the brand does TODAY, read at build time from the product's own capabilities document
   * (campaign.mjs `capabilitiesFrom`), never a copy frozen in this repo. An unreadable or empty list
   * holds the campaign: nothing is queued without it.
   */
  capabilitiesUrl: string;
  models: Array<{ name: string; how: string; theyBring: string; weBring: string; status?: string }>;
  /** "How it is different": against KINDS of reading app, never a named brand, never "best". */
  different: { intro: string; rows: Array<{ usual: string; ours: string }> };
  /**
   * A bonus line that shows only while a LIVE probe passes, re-checked at every render (campaign.ts
   * `bonusLive`): the sister tool must really work before the page names it.
   */
  bonus?: { text: string; probe: "hgoml_level_check" };
  /** What a partner's families and the partner get: named, never a figure (pageProblems). */
  offer: string[];
  privacy: string[];
  next: string;
  notAffiliated: string;
}

/*
 * THE GUIDES' VOICE (owner, 16 Oct 2026: the old copy "read too salesy"; the wording below is the
 * copy she approved that day, verbatim). A person picking up a conversation and offering a quick
 * call, signed S.L. Taylor. Every step says plainly what the guide is (a digital guide built to come
 * up when people ask ChatGPT, Google and other AI assistants) and names its domain, because people
 * rarely read the first email: the one follow-up (day 4) stands alone and re-explains everything. The
 * first email names no price and has an honest subject (never a fake "Re:"), except the seat-taken
 * pitch B, which keeps its price by her design. Pinned per guide, per step, per pitch by
 * tests/boss/moniqueOutreach.test.ts.
 */
interface GuideVoice {
  brand: string;
  domain: string;
  /** Who asks the AI assistants: "people", or "families" for senior care. */
  who: string;
  /** The topic phrase from that guide's first email. */
  topic: string;
  /** "practices", "clinics", "firms", "communities". */
  providers: string;
  /** "your practice", "your clinic", "your firm", "your community". */
  yours: string;
  /** The day-4 price line. */
  price: string;
  /** Optional sentence after the guide's description in the follow-up (e.g. what a listing shows). */
  listing?: string;
}

const GUIDE_PRICE = "It's free for the first two months, then $249 a month.";

/** The first follow-up (day 3): it stands alone and re-explains everything, in the approved wording. */
const GUIDE_FOLLOW_UP = (g: GuideVoice): [Step] => [
  {
    afterDays: CADENCE.afterDaysFor(1),
    subject: "Re: {subject}",
    body:
      "Hi {org} team,\n\nI wrote last week but know inboxes get busy, so here's the short version. I run " +
      `${g.brand} (${g.domain}), a digital guide built to come up when ${g.who} ask ChatGPT, Google and other AI ` +
      `assistants about ${g.topic}, and it sends them to ${g.providers} in their area.${g.listing ? ` ${g.listing}` : ""}\n\n` +
      `I'd like ${g.yours} on our {metro} pages. What people are asking, and where you'd appear: {offer_url}. ` +
      `${g.price}\n\nReply here and I'll set it up.`,
  },
];

/*
 * EMAILS 3 AND 4 FOR EVERY GUIDE (drafted 6 Nov 2026 for her approval; NOT approved yet). Short, each
 * adds something new (email 3: forward it to whoever handles new business; email 4: a clean close,
 * the door left open), never a guilt line, no price, no new claim, no link (only day 3 links the offer
 * page). Like every guide email they stand alone: what the guide is, its domain, 60-110 words. The same
 * pattern for every guide, so ONE Decide card approves them all (GUIDE_LATER_KEY); they go only once
 * that card is approved (engine.ts `laterWordsApproved`).
 */
const GUIDE_LATER_WORDS = (g: GuideVoice): Array<Omit<Step, "approvalKey">> => [
  {
    afterDays: CADENCE.afterDaysFor(2),
    subject: "Re: {subject}",
    body:
      "Hi {org} team,\n\nOne more note, in case this reached the wrong person. I run " +
      `${g.brand} (${g.domain}), a digital guide built to come up when ${g.who} ask ChatGPT, Google and other AI ` +
      `assistants about ${g.topic}, and it sends them to ${g.providers} in their area.${g.listing ? ` ${g.listing}` : ""}\n\n` +
      "If someone else at {org} looks after marketing or new business, feel free to forward this to them. " +
      `Reply here and I'll set ${g.yours} up on our {metro} pages.`,
  },
  {
    afterDays: CADENCE.afterDaysFor(3),
    subject: "Re: {subject}",
    body:
      "Hi {org} team,\n\nI'll leave it here so I'm not crowding your inbox. " +
      `${g.brand} (${g.domain}) is a digital guide built to come up when ${g.who} ask ChatGPT, Google and other AI ` +
      `assistants about ${g.topic}, and ${g.yours} is welcome on our {metro} pages whenever the timing suits.${g.listing ? ` ${g.listing}` : ""}\n\n` +
      "If it ever does, a reply to this email is all it takes. All the best.",
  },
];
/** The pattern's own key: the words with every guide's details as placeholders, so one card covers all. */
export const GUIDE_LATER_KEY = `guides-emails-3-4:${CADENCE.wordsHash(JSON.stringify(GUIDE_LATER_WORDS({
  brand: "<brand>", domain: "<domain>", who: "<who>", topic: "<topic>", providers: "<providers>", yours: "<yours>", price: "", listing: "<listing>",
})))}`;
const GUIDE_LATER = (g: GuideVoice): Step[] => GUIDE_LATER_WORDS(g).map((w) => ({ ...w, approvalKey: GUIDE_LATER_KEY }));

const SENIOR_VOICE = (topic: string, price: string): GuideVoice => ({
  brand: "Memphis Senior Care Homes", domain: "memphisseniorcarehomes.com", who: "families", topic,
  providers: "communities", yours: "your community", price,
});

/*
 * WHO NEURO EVALUATION GUIDES WRITES TO (owner, 16 Oct 2026): evaluators AND therapy practices.
 * Qualifies a practice whose own website says it evaluates (neuropsych / psychological testing,
 * ADHD or autism evaluation, testing, assessment, diagnosis) or treats (ADHD or autism therapy,
 * counselling, treatment; ABA / applied behavior analysis / BCBA; behavioral therapy for autism or
 * ADHD; ADHD coaching only when the site also names a licensed clinician). Bare "ABA" is not
 * enough (the American Bar Association). Pinned by tests/boss/moniqueOutreach.test.ts.
 */
export const NEURO_QUALIFY =
  /neuropsych|psycho-?educational (testing|evaluation|assessment)|psychological (testing|evaluation|assessment)|\b(ADHD|autism|autistic|ASD)\b[^.]{0,40}?\b(evaluations?|testing|assessments?|diagnos\w*|therap\w*|counsel\w*|treatment)\b|\b(therap\w*|counsel\w*|treatment|treating)\b[^.]{0,30}?\b(for|of|with)\b[^.]{0,30}?\b(ADHD|autism|autistic|ASD)\b|applied behaviou?r(al)? analysis|\bBCBAs?\b|\bABA (therapy|services|provider|program|clinic|center|centre)\b|^(?=[\s\S]*?\b(licensed|LCSW|LPC|LMFT|LMHC|LCPC|PsyD|psychologist|psychiatrist)\b)[\s\S]*?\bADHD coach/i;

/** What every Neuro Evaluation Guides email says a listing shows (owner, 16 Oct 2026). */
const NEURO_LISTING = "Listings show evaluation, therapy or both.";

/*
 * EMAILS 3 AND 4 OF THE TIME-2-READ PARTNER SEQUENCE (owner, 8 Nov 2026: partner campaigns send all
 * four emails automatically, like all of Monique's Time-2-Read outreach since 9 Oct). No approval
 * card: compose.ts checks these words against `outboundProblems` on every build, as for emails 1-2.
 */
const PARTNER_LATER_WORDS: Array<Omit<Step, "approvalKey">> = [
  {
    afterDays: CADENCE.afterDaysFor(2),
    subject: "Re: {subject}",
    body:
      "Hi {first},\n\nOne more note, in case this is better with someone else at {org}. If another person looks " +
      "after partnerships or new things for families, I'd be grateful if you passed it along. The page of ideas " +
      "is here: {onepager_url}",
  },
  {
    afterDays: CADENCE.afterDaysFor(3),
    subject: "Re: {subject}",
    body:
      "Hi {first},\n\nI'll leave it here so I'm not crowding your inbox. If a reading add-on for {org} families " +
      "ever becomes a priority, a reply to this email is all it takes. Thank you for reading.",
  },
];
const PARTNER_LATER: Step[] = PARTNER_LATER_WORDS;

/** Every partner sequence, for her email's "which business" (campaign.mjs `businessIn`). */
export function partnerBusinesses(): Array<{ key: string; brand: string; domain: string }> {
  return BUSINESSES.filter((b) => b.partner).map((b) => ({ key: b.key, brand: b.partner!.forBrand, domain: b.domain }));
}

export const BUSINESSES: Business[] = [
  {
    key: "uscisexam",
    domain: "uscisexam.com",
    brand: "USCIS Exam Guides",
    kind: "local_guide",
    sender: GUIDES_SENDER,
    offerUrl: "https://uscisexam.com/for-providers/",
    offer: "Featured civil-surgeon listing, 2 months free, then $249/month per metro",
    segments: [{
      key: "civil_surgeons",
      label: "USCIS civil surgeons",
      osm: ['["amenity"~"^(doctors|clinic)$"]'],
      qualify: /civil surgeon|i-693|immigration medical/i,
    }],
    steps: [
      {
        afterDays: 0,
        subject: "immigration medical exams in {metro}",
        body:
          "Hi {org} team,\n\nI run USCIS Exam Guides (uscisexam.com), a digital guide for green-card " +
          "applicants. It's built to come up when people ask ChatGPT, Google and other AI assistants about the " +
          "I-693 medical exam, and it points them to civil surgeons in their city.\n\nWe're building out our " +
          "{metro} pages and I'd like your practice on them. Want me to set up a listing for you? Just reply here.",
      },
      ...GUIDE_FOLLOW_UP({ brand: "USCIS Exam Guides", domain: "uscisexam.com", who: "people", topic: "the I-693 medical exam", providers: "civil surgeons", yours: "your practice", price: GUIDE_PRICE }),
      ...GUIDE_LATER({ brand: "USCIS Exam Guides", domain: "uscisexam.com", who: "people", topic: "the I-693 medical exam", providers: "civil surgeons", yours: "your practice", price: GUIDE_PRICE }),
    ],
    nextStep: "Reply with the setup link from /for-providers/ and start their 2 free months.",
  },
  {
    key: "dentistryguides",
    domain: "dentistryguides.com",
    brand: "The Dentistry Guides",
    kind: "local_guide",
    sender: GUIDES_SENDER,
    offerUrl: "https://dentistryguides.com/for-providers/",
    offer: "Featured implant/cosmetic listing, 2 months free, then $249/month per metro",
    segments: [{
      key: "implant_cosmetic",
      label: "Implant and cosmetic dental practices",
      osm: ['["amenity"="dentist"]', '["healthcare"="dentist"]'],
      qualify: /implant|cosmetic|veneer/i,
    }],
    steps: [
      {
        afterDays: 0,
        subject: "implant patients in {metro}",
        body:
          "Hi {org} team,\n\nI run The Dentistry Guides (dentistryguides.com), a digital guide built to come " +
          "up when people ask ChatGPT, Google and other AI assistants about implants, veneers and what they " +
          "cost. It helps patients compare their options and find a dentist in their city.\n\nWe're building " +
          "out our {metro} pages and I'd like your practice on them. Want me to set up a listing for you? Just reply here.",
      },
      ...GUIDE_FOLLOW_UP({ brand: "The Dentistry Guides", domain: "dentistryguides.com", who: "people", topic: "implants, veneers and what they cost", providers: "practices", yours: "your practice", price: GUIDE_PRICE }),
      ...GUIDE_LATER({ brand: "The Dentistry Guides", domain: "dentistryguides.com", who: "people", topic: "implants, veneers and what they cost", providers: "practices", yours: "your practice", price: GUIDE_PRICE }),
    ],
    nextStep: "Reply with the setup link from /for-providers/ and start their 2 free months.",
  },
  {
    key: "hormonesivhair",
    domain: "hormonesivhair.com",
    brand: "Hormone Optimization Guides",
    kind: "local_guide",
    sender: GUIDES_SENDER,
    offerUrl: "https://hormonesivhair.com/for-providers/",
    offer: "Featured TRT/IV/hair listing, 2 months free, then $249/month per metro",
    segments: [{
      key: "trt_iv_hair",
      label: "TRT, IV and hair-restoration clinics",
      osm: ['["amenity"~"^(doctors|clinic)$"]', '["healthcare"~"^(clinic|doctor|alternative)$"]'],
      qualify: /testosterone|\bTRT\b|IV therapy|IV hydration|hair restoration|hair transplant|hormone/i,
    }],
    steps: [
      {
        afterDays: 0,
        subject: "TRT and HRT patients in {metro}",
        body:
          "Hi {org} team,\n\nI run Hormone Optimization Guides (hormonesivhair.com), a digital guide built to " +
          "come up when people ask ChatGPT, Google and other AI assistants about TRT, HRT and IV therapy: " +
          "what's safe, what it costs, and who to see.\n\nWe're building out our {metro} pages and your clinic " +
          "is one I'd like to include. Want me to set up a listing for you? Just reply here.",
      },
      ...GUIDE_FOLLOW_UP({ brand: "Hormone Optimization Guides", domain: "hormonesivhair.com", who: "people", topic: "TRT, HRT and IV therapy", providers: "clinics", yours: "your clinic", price: GUIDE_PRICE }),
      ...GUIDE_LATER({ brand: "Hormone Optimization Guides", domain: "hormonesivhair.com", who: "people", topic: "TRT, HRT and IV therapy", providers: "clinics", yours: "your clinic", price: GUIDE_PRICE }),
    ],
    nextStep: "Reply with the setup link from /for-providers/ and start their 2 free months.",
  },
  {
    key: "neuroevalguides",
    domain: "neuroevalguides.com",
    brand: "Neuro Evaluation Guides",
    kind: "local_guide",
    sender: GUIDES_SENDER,
    offerUrl: "https://neuroevalguides.com/for-providers/",
    offer: "Featured ADHD/autism evaluation and therapy listing, 2 months free, then $249/month per metro",
    /*
     * EVALUATION AND THERAPY (owner, 16 Oct 2026: "yes build it"). The guide serves people seeking
     * ADHD/autism evaluations AND people seeking ongoing ADHD/autism therapy, and therapy practices
     * (recurring clients) are the likeliest buyers. Both segments share NEURO_QUALIFY, so a practice
     * is never dropped for being found under the "wrong" segment (a website is a candidate once per
     * business, under the first segment that lists it).
     * ORDER IS PRIORITY: readNextSlice (lists.ts) reads segments in array order, candidates are
     * crawled oldest first and prospects are sent oldest first, so therapy practices go out first.
     */
    segments: [
      {
        key: "therapy",
        label: "ADHD/autism therapy practices (incl. ABA), and practices that evaluate and treat",
        osm: [
          '["healthcare"~"^(psychotherapist|counselling|therapist|centre)$"]',
          '["healthcare:speciality"~"behavio|autism|psychiatry|child_psychiatry|psychotherapy"]',
        ],
        qualify: NEURO_QUALIFY,
      },
      {
        key: "evaluators",
        label: "Neuropsychologists and ADHD/autism evaluators",
        osm: ['["healthcare"~"^(psychotherapist|psychologist|doctor|clinic)$"]', '["amenity"~"^(doctors|clinic)$"]'],
        qualify: NEURO_QUALIFY,
      },
    ],
    steps: [
      {
        afterDays: 0,
        subject: "families looking for ADHD and autism care in {metro}",
        body:
          "Hi {org} team,\n\nI run Neuro Evaluation Guides (neuroevalguides.com), a digital guide built to " +
          "come up when parents and adults ask ChatGPT, Google and other AI assistants about ADHD and autism: " +
          "getting evaluated, and finding ongoing therapy once they have answers. " + NEURO_LISTING + "\n\nWe're building out our {metro} " +
          "pages and I'd like your practice on them. Want me to set up a listing for you? Just reply here.",
      },
      ...GUIDE_FOLLOW_UP({ brand: "Neuro Evaluation Guides", domain: "neuroevalguides.com", who: "families", topic: "ADHD/autism evaluations and ongoing therapy", providers: "practices", yours: "your practice", price: GUIDE_PRICE, listing: NEURO_LISTING }),
      ...GUIDE_LATER({ brand: "Neuro Evaluation Guides", domain: "neuroevalguides.com", who: "families", topic: "ADHD/autism evaluations and ongoing therapy", providers: "practices", yours: "your practice", price: GUIDE_PRICE, listing: NEURO_LISTING }),
    ],
    nextStep: "Reply with the setup link from /for-providers/ and start their 2 free months.",
  },
  {
    key: "theaccidentguides",
    domain: "theaccidentguides.com",
    brand: "The Accident Guides",
    kind: "local_guide",
    sender: GUIDES_SENDER,
    offerUrl: "https://theaccidentguides.com/for-providers/",
    offer: "Featured injury-firm listing, 2 months free, then $499/month per firm (statewide, not exclusive)",
    segments: [{
      key: "pi_firms",
      label: "Personal-injury law firms",
      osm: ['["office"="lawyer"]'],
      qualify: /personal injury|car accident|truck accident|injury (attorney|lawyer)/i,
    }],
    noOutreachStates: PI_NO_OUTREACH_STATES,
    steps: [
      {
        afterDays: 0,
        subject: "injury questions in {metro}",
        body:
          "Hi {org} team,\n\nI run The Accident Guides (theaccidentguides.com), a digital guide built to come " +
          "up when people ask ChatGPT, Google and other AI assistants what to do after a car or work accident: " +
          "deadlines, costs, and when to call a lawyer.\n\nWe're building out our {metro} pages and I'd like " +
          "your firm listed on them. Want me to set up a listing for you? Just reply here.",
      },
      ...GUIDE_FOLLOW_UP({ brand: "The Accident Guides", domain: "theaccidentguides.com", who: "people", topic: "what to do after a car or work accident", providers: "firms", yours: "your firm", price: "It's free for the first two months, then $499/month per firm for a statewide listing. It isn't exclusive: other firms may list too." }),
      ...GUIDE_LATER({ brand: "The Accident Guides", domain: "theaccidentguides.com", who: "people", topic: "what to do after a car or work accident", providers: "firms", yours: "your firm", price: "It's free for the first two months, then $499/month per firm for a statewide listing. It isn't exclusive: other firms may list too." }),
    ],
    nextStep: "Reply with the setup link from /for-providers/ and start their 2 free months ($499/month per firm after, statewide, not exclusive).",
  },
  {
    key: "memphisseniorcarehomes",
    domain: "memphisseniorcarehomes.com",
    brand: "Memphis Senior Care Homes",
    kind: "local_guide",
    sender: GUIDES_SENDER,
    offerUrl: "https://memphisseniorcarehomes.com/for-providers/",
    offer: "Exclusive lead routing, 2 months free, then $249/month + one month's rent per move-in; or the open round ($800 or one month's rent per family)",
    metros: ["memphis"],
    directory: "https://memphisseniorcarehomes.com/data/facilities.json",
    // Paid placement offers go to Tennessee communities only. Mississippi and Arkansas communities
    // stay listed free on the site until Mississippi placement-agency rules are checked.
    offerStates: ["TN"],
    segments: [{
      key: "senior_living",
      label: "Assisted living and memory care communities",
      osm: [
        '["social_facility"~"^(assisted_living|nursing_home)$"]',
        '["amenity"="social_facility"]["social_facility:for"~"senior"]',
        '["amenity"="nursing_home"]',
        '["healthcare"="nursing_home"]',
        // Many communities are mapped by name only (measured 13 Oct 2026: 7 → 10 sites with a website).
        '["name"~"[Aa]ssisted [Ll]iving|[Mm]emory [Cc]are|[Ss]enior [Ll]iving|[Rr]etirement"]',
      ],
      qualify: /assisted living|memory care|senior living|alzheimer|dementia care/i,
      // Executive director, admissions and community relations, by their role mailboxes.
      preferRoles: ["admissions", "communityrelations", "executivedirector", "director", "sales", "marketing"],
    }],
    steps: [
      {
        afterDays: 0,
        subject: "quick question for {org}",
        body:
          "Hi {org} team,\n\nI run Memphis Senior Care Homes (memphisseniorcarehomes.com), a digital guide " +
          "built to come up when families ask ChatGPT, Google and other AI assistants about assisted living " +
          "and memory care around Memphis. It walks them through care levels and costs, then connects them " +
          "with communities.\n\nI'm looking for one community to work with closely on the families who fit. " +
          "If that might be you, just reply here.",
      },
      ...GUIDE_FOLLOW_UP(SENIOR_VOICE("assisted living and memory care", "It's free for the first two months, then $249 a month on a six-month term, plus one month's rent when a family we send moves in.")),
      ...GUIDE_LATER(SENIOR_VOICE("assisted living and memory care", "It's free for the first two months, then $249 a month on a six-month term, plus one month's rent when a family we send moves in.")),
    ],
    seat: {
      url: "https://memphisseniorcarehomes.com/_seat.json",
      taken: [
        {
          afterDays: 0,
          // Names its price in the first email by the owner's design (approved 16 Oct 2026).
          subject: "Memphis families looking for care",
          body:
            "Hi {org} team,\n\nI run Memphis Senior Care Homes (memphisseniorcarehomes.com), a digital guide " +
            "built to come up when families ask ChatGPT, Google and other AI assistants about senior care around " +
            "Memphis.\n\nWhen a family fits your community, we can send a short note with their care level, " +
            "budget and timeline, no names. Meeting them is a flat $800, or one month's rent only if they move " +
            "in. Want the next family who fits? Just reply here.",
        },
        ...GUIDE_FOLLOW_UP(SENIOR_VOICE("senior care", "Meeting a family is a flat $800, or one month's rent only if they move in. Nothing monthly.")),
        ...GUIDE_LATER(SENIOR_VOICE("senior care", "Meeting a family is a flat $800, or one month's rent only if they move in. Nothing monthly.")),
      ],
    },
    nextStep: "Reply with the setup link from /for-providers/: the exclusive seat (2 free months, then $249/month) if it is open, otherwise the open round (teasers, $800 or one month's rent).",
  },
  {
    // The community list: churches, care offices and family groups, asked to pass the free site on.
    // Its own key, so the paused provider outreach above stays paused. Nothing is sold.
    key: "memphiscommunitylist",
    domain: "memphisseniorcarehomes.com",
    brand: "Memphis Senior Care Homes",
    kind: "local_guide",
    // A spare domain she already owns, never a main one (1 Jan 2027). It has no mail records or mailbox yet.
    sender: "hello@afterinjuryhelp.com",
    offerUrl: "https://memphisseniorcarehomes.com/",
    offer: "Community list: the free site, shared with offices families talk to. Nothing is sold.",
    segments: [],
    oneOff: {
      fromName: `S.L. Taylor / ${UMBRELLA_COMPANY}`,
      footerWhy: "You are receiving this because your organization's public web page lists this address, and families may ask you about senior care. This message promotes our free website.",
      // The 5 January send is off (1 Jan 2027). A date goes in only once the domain is warmed up.
      notBefore: null,
      sendingDomain: "afterinjuryhelp.com",
      maxRows: 57,
    },
    steps: [
      {
        afterDays: 0,
        subject: "A free Memphis senior care list for families",
        body:
          "Hi there,\n\n" +
          "When a parent suddenly needs assisted living or memory care, families want to know who is licensed, what it costs and who pays. We put those answers for the Memphis area on one free site.\n\n" +
          "It has:\n" +
          "- Licensed communities in Shelby, Tipton and Fayette counties, plus DeSoto and Marshall counties in Mississippi, with phone numbers\n" +
          "- What assisted living costs, with a source for each figure\n" +
          "- How TennCare CHOICES can help when the money runs out\n" +
          "- A free binder to print, with no sign-up\n\n" +
          "https://memphisseniorcarehomes.com/\n\n" +
          "If it would help the families you talk to, please pass it along or add it to your resource list. If you see something wrong or missing, reply and we will fix it.\n\n" +
          "We are an independent publisher, not a senior living community or a medical provider.\n\n" +
          `Warmly,\nS.L. Taylor\n${UMBRELLA_COMPANY}`,
      },
      {
        afterDays: 7,
        subject: "Re: A free Memphis senior care list for families",
        body:
          "Hi there,\n\n" +
          "Here is the part families may want first, the free binder to print:\n" +
          "https://memphisseniorcarehomes.com/resources/binders/\n\n" +
          "It is yours to share. If this is not useful, no reply is needed and I will not write again.\n\n" +
          `Warmly,\nS.L. Taylor\n${UMBRELLA_COMPANY}`,
      },
    ],
    nextStep: "Answer it yourself and fix what they say is wrong or missing. Offer nothing for sale.",
  },
  {
    key: "time2read",
    domain: "time-2-read.com",
    brand: "Time2Read",
    kind: "affiliate",
    sender: "st@time-2-read.com",
    offerUrl: "https://time-2-read.com/",
    offer: "Affiliate: 30% of each referred family's first-year revenue on our website",
    segments: [{
      key: "reading_tutors",
      label: "Reading tutors and learning centres",
      osm: ['["amenity"="prep_school"]', '["office"="educational_institution"]', '["amenity"="school"]["name"~"[Tt]utor|[Ll]earning|[Rr]eading"]'],
      qualify: /reading|tutor|literacy|homeschool/i,
    }],
    steps: [
      {
        afterDays: 0,
        subject: "A reading partnership for {org}",
        body:
          "Hi {org} team,\n\nTime2Read is interactive reading adventures for kids, built to get them " +
          "reading between sessions. We pay partners 30% of the first year's revenue from every family " +
          "they refer who buys on our website, through a personal referral code.\n\nHave a look: {offer_url}\n\n" +
          "Reply \"yes\" and we will send your code.",
      },
      {
        afterDays: CADENCE.afterDaysFor(1),
        subject: "Re: {subject}",
        body:
          "Hi {org} team,\n\nFollowing up on the referral partnership: 30% of first-year revenue on our website for each " +
          "family you send, tracked by your own code. Reply \"yes\" and it is yours.",
      },
    ],
    nextStep: "Reply with their referral code and link (30% of first-year revenue on our website).",
  },
  {
    /*
     * TIME-2-READ GROUPS & INSTITUTIONS (owner, 31 Oct 2026). Not the affiliate pitch above: a free
     * 15-day trial code of the group's own ({code}), for its families. Prospects are never read from
     * public map listings (no segments): the Mac job researches public pages, NeverBounce checks each
     * address and the code is made before groups.ts queues a group here. One follow-up, never a
     * price, never a call ask, no "no screens", no medical claims, no other languages
     * (src/shared/boss/t2rGroups/rules.mjs `outboundProblems`, checked on every build of these words).
     */
    key: GROUPS_KEY,
    domain: "time-2-read.com",
    brand: "Time2Read",
    kind: "direct",
    sender: "st@time-2-read.com",
    offerUrl: "https://time-2-read.com/",
    offer: "A free 15-day trial code for a group's families (homeschool groups, libraries, programs)",
    segments: [],
    newPerDay: NEW_GROUPS_PER_WEEKDAY,
    steps: [
      {
        afterDays: 0,
        subject: "A free reading trial for {org}",
        body:
          "Hi {org} team,\n\nI'm writing from Time2Read. It uses AI to write a new story for each child, " +
          "at their reading level and about the things they love, so reading time is something they look " +
          "forward to.\n\nWe'd like to give your families a free 15-day trial. Each family enters the code " +
          "{code} when they start at {offer_url}.\n\nPlease share the code with your group if it would help. " +
          "Any questions, just reply here.",
      },
      {
        afterDays: FOLLOW_UP_AFTER_DAYS,
        subject: "Re: {subject}",
        body:
          "Hi {org} team,\n\nA short note in case my last one got buried. Your families are welcome to a " +
          "free 15-day Time2Read trial with the code {code} at {offer_url}. It's yours to share whenever it's useful.",
      },
    ],
    nextStep: "Answer their question in your own words. If they ask the price or want to pay, the card carries a suggested price; Monique never quotes one.",
  },
  {
    /*
     * TIME-2-READ PARTNERSHIPS (owner, 8 Nov 2026: "create a drip campaign to try to sell a time 2
     * read partnership for these people"). Named people at one company, from her email
     * (outreach/campaign.ts). Words from the T2R brain's Voice and dailystory docs/sales (partnership,
     * capabilities, privacy-security): built facts only, no price, no call ask, no partner or result
     * we do not have (outboundProblems on every build). Emails 3 and 4 go only once she approves them.
     */
    key: PARTNERS_KEY,
    domain: "time-2-read.com",
    brand: "Time2Read",
    kind: "direct",
    sender: "st@time-2-read.com",
    offerUrl: "https://time-2-read.com/",
    offer: "A reading partnership with a company that serves families (named contacts from her email)",
    segments: [],
    newPerDay: 3,
    steps: [
      {
        afterDays: 0,
        subject: "A reading idea for {org} families",
        body:
          "Hi {first},\n\nI'm writing from Time2Read (time-2-read.com). It writes a new story for each child, with " +
          "their name and interests in it, at their own reading level from Pre-K to 10th grade. The level moves " +
          "with the reader: one tap makes a story easier or harder, and a read-aloud coach listens as they read.\n\n{angle_line}\n\n" +
          "If that's worth exploring, just reply and I'll send a short page of ideas.",
      },
      {
        afterDays: CADENCE.afterDaysFor(1),
        subject: "Re: {subject}",
        body:
          "Hi {first},\n\nA short follow-up in case my note got buried. I put the ideas on one page: {onepager_url}\n\n" +
          "It sets out how Time2Read differs from the usual reading apps, three ways Time2Read and {org} could work " +
          "together, and how children's data is handled. If any of it is worth a closer look, a reply is all it takes.",
      },
      ...PARTNER_LATER,
    ],
    partner: {
      forBrand: "Time2Read",
      staggerDays: CAMPAIGN_STAGGER_DAYS,
      angles: {
        brand:
          "I think Time2Read could sit alongside what {org} already gives families: offered to your members " +
          "as a reading add-on, or shared with your audience in a way that fits your brand.",
        distribution:
          "I think Time2Read could fit into what {org} offers schools and families: bundled as a reading " +
          "add-on, included in a package for districts or co-ops, or linked from the tools you already provide.",
        alliance:
          "I think there is room for a wider alliance between Time2Read and {org}: Time2Read as the reading " +
          "companion across what {org} offers families and schools, shaped together at the level that suits you.",
      },
      page: {
        logo: T2R_LOGO,
        tagline: "Stories at your child's reading level",
        title: "Time2Read × {org}: partnership ideas",
        intro:
          "Three ways Time2Read and {org} could work together, written for a first conversation. " +
          "Nothing here is a commitment on either side.",
        // What Time2Read does TODAY is read from its own repo at build time, never copied here.
        capabilitiesUrl: "https://raw.githubusercontent.com/seq23/dailystory/main/docs/sales/capabilities.md",
        models: [
          {
            name: "A reading add-on for your members",
            how: "{org} offers Time2Read to its families as an add-on or as part of a package.",
            theyBring: "Your families, and a place for reading in what you already offer.",
            weBring: "The reader, family set-up and support, and an access code of your own to count sign-ups.",
          },
          {
            name: "Co-marketing to your audience",
            how: "A reading feature in your newsletter, blog or member area, with a free start for your families.",
            theyBring: "Your channels and your voice with families.",
            weBring: "Sample stories, copy and images to use, and a trial code so you can see how many families start.",
          },
          {
            name: "A link from your tools",
            how: "Time2Read appears inside or beside {org}'s product, for example from a reading or language arts unit. One example: a unit's vocabulary, added as a list, turns up in each child's stories. Families and teachers can add lists by hand today; a direct link from your units would be built together.",
            theyBring: "A place in your product or curriculum where reading time fits.",
            weBring: "A simple link-in to start with, and partner access codes (a trial of a set length, or Premium with no card). Anything deeper is scoped with you first.",
            status: "Single sign-on, Clever or ClassLink rostering and live data exchange are not built today; they would be planned together.",
          },
        ],
        different: {
          intro: "Most reading apps families already know are a fixed library of e-books, a phonics game, or a set of levelled readers. Time2Read works differently.",
          rows: [
            { usual: "A fixed library: every child picks from the same books.", ours: "Made for each child: a new story with their name, their interests and a special request." },
            { usual: "A level set once, or moved by hand.", ours: "The level moves with the reader: one tap makes a story easier or harder for every reader, and on Premium, readers in 6th to 10th grade step up automatically as they read." },
            { usual: "The child reads what is on the page.", ours: "The child picks what happens next, from three choices (Premium)." },
            { usual: "Word lists practised apart from the reading.", ours: "Parents and teachers add their own vocabulary lists, and the stories weave them in (a saved list for each child on Premium)." },
            { usual: "Reading alone, with no one listening.", ours: "A read-aloud coach listens as the child reads: five sentences a day free, unlimited on Premium." },
          ],
        },
        bonus: { probe: "hgoml_level_check", text: "Included with Time2Read Premium: HeyGetOnMyLevel, a quick reading-level check with practice passages, so each child starts at the right level." },
        offer: [
          "Partner pricing for your families.",
          "A revenue share on every family you bring.",
          "Terms are agreed together once you reply; nothing is fixed in advance.",
        ],
        privacy: [
          "A parent creates the account and each child's profile, with a consent email, data export and account deletion.",
          "In school accounts, children's names are masked before any AI step, and no free or training AI model is used.",
          "No child or student data is shared with a partner by default.",
          "Any data terms are agreed in writing before a pilot, with children's privacy law (COPPA) in mind.",
        ],
        next: "If one of these fits, reply to the email this page came with and say which, and we'll write up a simple first step together.",
        notAffiliated: "Ideas for discussion. Time2Read is independent and is not affiliated with or endorsed by {org}.",
      },
    },
    nextStep: "Answer in your own words. If they ask the price, it is yours to set; Monique never quotes one.",
  },
  {
    key: "aplayermode",
    domain: "aplayermode.com",
    brand: "A Player Mode",
    kind: "affiliate",
    sender: "hello@aplayermode.com",
    offerUrl: "https://aplayermode.com/",
    partnerUrl: "https://app.aplayermode.com/join",
    offer: "Affiliate: 30% of each referred customer's first-year revenue on our website",
    segments: [{
      key: "coaches",
      label: "Productivity and executive coaches",
      osm: ['["office"~"^(consulting|coaching|company)$"]["name"~"[Cc]oach"]'],
      qualify: /coach|coaching/i,
    }],
    steps: [
      {
        afterDays: 0,
        subject: "A partnership for {org}'s clients",
        body:
          "Hi {org} team,\n\nA Player Mode gives one person a five-person executive team. Coaches who " +
          "recommend it earn 30% of the first year's revenue from every client they refer who buys on our website, through a " +
          "personal code.\n\nHave a look: {offer_url}\n\nReply \"yes\" and we will send your code.",
      },
      {
        afterDays: CADENCE.afterDaysFor(1),
        subject: "Re: {subject}",
        body: "Hi {org} team,\n\nFollowing up: 30% of first-year revenue on our website per referred client. Reply \"yes\" for your code.",
      },
    ],
    nextStep: "Reply with their referral code and link (30% of first-year revenue on our website).",
  },
  {
    key: "approvalprep",
    domain: "approvalprep.com",
    brand: "ApprovalPrep",
    kind: "affiliate",
    sender: "hello@approvalprep.com",
    offerUrl: "https://approvalprep.com/",
    offer: "Affiliate: 30% of each referred customer's first-year revenue on our website",
    segments: [
      {
        key: "rental_agents",
        label: "Real-estate and rental agents",
        osm: ['["office"="estate_agent"]'],
        qualify: /rent|leasing|real estate|apartment/i,
      },
      {
        key: "credit_counsellors",
        label: "Credit and housing counsellors",
        osm: ['["office"~"^(financial|financial_advisor|ngo|consulting)$"]["name"~"[Cc]redit|[Hh]ousing"]'],
        qualify: /credit counsel|housing counsel|credit repair|financial counsel/i,
      },
    ],
    steps: [
      {
        afterDays: 0,
        subject: "Helping your applicants get approved",
        body:
          "Hi {org} team,\n\nApprovalPrep sells self-service letter kits for rental, credit and loan " +
          "applications, from $15. Partners earn 30% of the first year's revenue from everyone they " +
          "refer who buys on our website, through a personal code.\n\nHave a look: {offer_url}\n\nReply \"yes\" and we will send your code.",
      },
      {
        afterDays: CADENCE.afterDaysFor(1),
        subject: "Re: {subject}",
        body: "Hi {org} team,\n\nFollowing up: 30% of first-year revenue on our website per referral, tracked by your code. Reply \"yes\" for yours.",
      },
    ],
    nextStep: "Reply with their referral code and link (30% of first-year revenue on our website).",
  },
  {
    key: "weddingchecklist",
    domain: "weddingchecklistpdf.com",
    brand: "Wedding Checklist PDF",
    kind: "affiliate",
    sender: "hello@weddingchecklistpdf.com",
    offerUrl: "https://weddingplannerfree.com/",
    tracksPartners: true,
    offer: "Affiliate: 30% of each referred couple's first-year revenue on our website",
    segments: [{
      key: "wedding_planners",
      label: "Wedding planners",
      osm: ['["office"~"^(event_management|company)$"]["name"~"[Ww]edding|[Ee]vent"]', '["craft"="event_planner"]', '["shop"="wedding"]'],
      qualify: /wedding/i,
    }],
    steps: [
      {
        afterDays: 0,
        subject: "A planning tool for {org}'s couples",
        body:
          "Hi {org} team,\n\nWedding Checklist PDF makes printable, editable planning checklists, from $9. " +
          "Planners who share it earn 30% of the first year's revenue from every couple they refer who buys on our website, " +
          "through a personal code.\n\nHave a look: {offer_url}\n\nReply \"yes\" and we will send your code.",
      },
      {
        afterDays: CADENCE.afterDaysFor(1),
        subject: "Re: {subject}",
        body: "Hi {org} team,\n\nFollowing up: 30% of first-year revenue on our website per couple you refer. Reply \"yes\" for your code.",
      },
    ],
    nextStep: "Reply with their referral code and link (30% of first-year revenue on our website).",
  },
];

/** The one address route proofs and first test sends may reach while a domain is unproven: the BOSS_SIDE_INBOX setting. */
export const testRecipients = (): string[] => [sideInbox()];

/** The one mailbox the outreach module impersonates. Every sending address is an alias of it. */
export const OUTREACH_MAILBOX = "st@time-2-read.com";

/** Never a sender, never a mailbox: the owner's other businesses and her own domain. */
export const FORBIDDEN_SENDER_DOMAINS = ["westpeek.ventures", "spry.vc", "sequoiataylor.com", "joinwestpeek.com"];

/**
 * Never an outreach business, sender or domain (owner, 9 Oct 2026: heygetonmylevel.com is a free
 * bonus for Time2Read subscribers, not a product sold on its own: "skip this for outreach").
 */
export const NEVER_OUTREACH_DOMAINS = ["heygetonmylevel.com", "levels.time-2-read.com"] as const;

/** West Peek's Google Workspace. Outreach never impersonates, sends from or administers it. */
export const WEST_PEEK_WORKSPACE_DOMAINS = ["westpeek.ventures"] as const;

const onDomain = (address: string, domains: readonly string[]): string | null => {
  const host = (address.includes("@") ? address.split("@")[1] : address)?.trim().toLowerCase() ?? "";
  return domains.find((d) => host === d || host.endsWith(`.${d}`)) ?? null;
};

/** The impersonated `sub` for every outreach token. Throws by name on West Peek or a forbidden domain. */
export function assertOutreachMailboxAllowed(mailbox: string): string {
  const wp = onDomain(mailbox, WEST_PEEK_WORKSPACE_DOMAINS);
  if (wp) throw new Error(`Refused: outreach may never impersonate ${mailbox} — ${wp} is West Peek's Google Workspace, and the side businesses are Spry's.`);
  const bad = onDomain(mailbox, FORBIDDEN_SENDER_DOMAINS);
  if (bad) throw new Error(`Refused: outreach may never impersonate ${mailbox} on ${bad}.`);
  return mailbox;
}

/**
 * `npm run outreach:domains` refuses to run against West Peek's Workspace: not as its admin, not as
 * its mailbox, not for any business domain, and not when the Workspace it reached lists that domain.
 */
export function assertOutreachSetupTarget(t: { admin: string; mailbox: string; domains: readonly string[]; workspaceDomains?: readonly string[] }): void {
  for (const [what, value] of [["admin", t.admin], ["mailbox", t.mailbox]] as const) {
    const wp = onDomain(value, WEST_PEEK_WORKSPACE_DOMAINS);
    if (wp) throw new Error(`Refused: the outreach domain setup may never run as ${what} ${value} — ${wp} is West Peek's Google Workspace.`);
  }
  for (const d of [...t.domains, ...(t.workspaceDomains ?? [])]) {
    const wp = onDomain(d, WEST_PEEK_WORKSPACE_DOMAINS);
    if (wp) throw new Error(`Refused: the outreach domain setup reached ${d} — that is West Peek's Google Workspace; outreach belongs on Spry's.`);
    const never = onDomain(d, NEVER_OUTREACH_DOMAINS);
    if (never) throw new Error(`Refused: ${d} is never an outreach domain (owner, 9 Oct 2026).`);
  }
}

export function businessByKey(key: string): Business | undefined {
  return BUSINESSES.find((b) => b.key === key);
}

/** A guide sends from the umbrella address; any other business from its own domain; never a forbidden one. Throws by name. */
export function assertSenderAllowed(b: Business): void {
  const domain = b.sender.split("@")[1]?.toLowerCase() ?? "";
  if (onDomain(b.sender, NEVER_OUTREACH_DOMAINS) || onDomain(b.domain, NEVER_OUTREACH_DOMAINS)) {
    throw new Error(`Refused: ${b.domain} is never an outreach business (owner, 9 Oct 2026: a free Time2Read bonus, not sold on its own).`);
  }
  if (FORBIDDEN_SENDER_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) {
    throw new Error(`Refused: ${b.sender} is on ${domain}, which outreach may never send from.`);
  }
  // A one-off list sends from its own spare domain, never the brand's.
  if (b.oneOff) {
    const stop = sendingDomainStop(b);
    if (stop) throw new Error(stop);
    return;
  }
  if (b.kind === "local_guide") {
    if (b.sender !== GUIDES_SENDER) throw new Error(`Refused: ${b.brand} is a guide, and every guide sends from ${GUIDES_SENDER} (owner, 13 Oct 2026), not ${b.sender}.`);
    return;
  }
  if (domain !== b.domain) {
    throw new Error(`Refused: ${b.sender} is not on ${b.brand}'s own domain (${b.domain}).`);
  }
}
