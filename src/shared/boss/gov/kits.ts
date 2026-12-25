/**
 * GOV DIGEST, STEP 2: THE PURE HALF OF PRICING AND THE COPY-PASTE KITS (panel Decisions 5, 11, 12, 14, 15).
 *
 * Code decides every number: the price evidence comes from USAspending awards, the wage floor from the
 * wage-determination lines printed in the notice (blank with a reason when there are none). Gemini only
 * writes words, through govWrite, with {{placeholders}} where a number belongs.
 *
 * A kit is paste-only: fields labelled as the form labels them, each with a Copy button and a character
 * count. Certify, sign, password, bank, EIN and pay are never pre-filled: they are the owner's step. A kit
 * whose words claim a status the bidder's record does not back, or that names the brokerage, fails
 * closed with the reason (claimProblems, brokerageProblems). Nothing here sends or submits anything.
 */
import { claimProblems, brokerageProblems, money, type Entity, type Item, type Lane } from "./core";
import { instantAt } from "../schedule/clock.mjs";

/** The bidder record as stored: core's Entity plus the public facts the Amber kit needs. */
export type GovEntity = Entity & {
  /** Public About text (the website's own words), the only business text sent to free Gemini. */
  about?: string | null;
  website?: string | null;
  /** Amber (Decision 15): the owner's eligibility flag; confirmedMonth is the month she last tapped "true". */
  /** `stopped`: the owner tapped Stop on an Amber email; no more Amber emails or kits, whatever `eligible` says. */
  amber?: { eligible: boolean; confirmedMonth?: string | null; stopped?: boolean } | null;
};

// ─── Price evidence (USAspending) ────────────────────────────────────────────────────────────────

export interface Award { recipient: string | null; amountCents: number | null; endDate: string | null }
export interface PriceRead { read: boolean; agencyMatched: boolean; awards: Award[]; why: string | null }

/** The median of the awards' amounts, in cents; null when none has an amount. Pure. */
export function medianCents(awards: Award[]): number | null {
  const v = awards.map((a) => a.amountCents).filter((x): x is number => typeof x === "number" && x > 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid]! : Math.round((v[mid - 1]! + v[mid]!) / 2);
}

/**
 * The incumbent (the newest award at the same agency in the same NAICS) and the price line. An unread
 * USAspending is said by name, never "no incumbent". Government-wide awards give a price line only:
 * they never name an incumbent. Pure.
 */
export function priceEvidence(p: PriceRead): { incumbent: { read: boolean; name: string | null }; price: string | null; typicalCents?: number | null } {
  if (!p.read) return { incumbent: { read: false, name: null }, price: `not read (${p.why ?? "USAspending did not answer"})` };
  if (!p.awards.length) return { incumbent: { read: p.agencyMatched, name: null }, price: p.agencyMatched ? "no past awards at this agency in this line of work" : "no past federal awards found in this line of work" };
  const newest = [...p.awards].sort((a, b) => (b.endDate ?? "").localeCompare(a.endDate ?? ""))[0]!;
  const med = medianCents(p.awards);
  const where = p.agencyMatched ? "at this agency" : "government-wide";
  const price = `${p.awards.length} past award${p.awards.length === 1 ? "" : "s"} ${where} for this kind of work; the typical one was ${money(med)}${p.agencyMatched && newest.recipient ? `; newest to ${newest.recipient} (${money(newest.amountCents)}, ending ${newest.endDate ?? "date not posted"})` : ""}.`;
  return { incumbent: { read: true, name: p.agencyMatched ? newest.recipient : null }, price, typicalCents: med };
}

// ─── Wage floor (the wage determination printed in the notice) ───────────────────────────────────

/**
 * Service Contract Act lines look like "01011 - Accounting Clerk I 17.45". Reads only lines printed in
 * the notice text; the lowest rate is the floor a quote can never go under. Blank with a reason when the
 * notice prints none. Pure.
 */
export function wageFloor(text: string): { floor: string | null; why: string | null } {
  const wd = text.match(/\b(?:WD|Wage Determination(?: No\.?)?)\s*#?\s*(\d{4}-\d{4})/i)?.[1] ?? null;
  const rates = [...text.matchAll(/\b\d{5}\s*-\s*([A-Za-z][A-Za-z ,()/&-]{2,60}?)\s+(\d{1,3}\.\d{2})\b/g)]
    .map((m) => ({ job: m[1]!.trim(), rate: Number(m[2]) })).filter((r) => r.rate >= 7.25 && r.rate < 300);
  if (rates.length) {
    const low = rates.reduce((a, b) => (b.rate < a.rate ? b : a));
    return { floor: `lowest wage-determination rate in the notice${wd ? ` (WD ${wd})` : ""}: $${low.rate.toFixed(2)}/hour (${low.job}); price every hour at or above its rate plus fringe`, why: null };
  }
  return { floor: null, why: wd ? `wage determination ${wd} is cited but its rates are not in the notice text: open it on SAM.gov before pricing` : "no wage determination printed in the notice" };
}

// ─── Kits ────────────────────────────────────────────────────────────────────────────────────────

export interface KitField { label: string; value: string; owner?: boolean; note?: string }
export interface Kit { kind: "quote" | "amber"; title: string; intro: string; fields: KitField[]; ownerSteps: string[]; refused: string[]; expiresAt: number | null }

const OWNER_STEP = "Owner's step: never filled in by Boss OS";

/** The quote kit, built only after a Yes tap (Decision 10). `email` is govWrite's draft, or null. Pure. */
export function quoteKit(x: { item: Item; entity: GovEntity; email: string | null; price: string | null; floor: string | null; floorWhy: string | null }): Kit {
  const { item, entity: e } = x;
  const draft = x.email ?? [
    `Subject: Quote for ${item.title}`,
    "",
    `Hello,`,
    "",
    `${e.name} would like to submit a quote for "${item.title}" (${item.agency}). Our price is {{price}}, valid through {{date}}.`,
    "",
    "Thank you,",
    "{{name}}",
    e.name,
  ].join("\n");
  const fields: KitField[] = [
    { label: "Business name", value: e.name },
    { label: "Solicitation", value: `${item.title} (${item.agency})` },
    { label: "Official notice", value: item.url },
    { label: "Submit email (send from your own mailbox)", value: draft, note: "Replace each {{…}} before sending." },
    { label: "Price", value: "", owner: true, note: [x.price ? `Evidence: ${x.price}` : null, x.floor ? `Floor: ${x.floor}` : x.floorWhy ? `Wage floor: ${x.floorWhy}` : null].filter(Boolean).join(" ") || "No price evidence was found." },
    { label: "Signature and certifications", value: "", owner: true, note: OWNER_STEP },
    { label: "Registration password, bank details, EIN, payment", value: "", owner: true, note: OWNER_STEP },
  ];
  const words = fields.map((f) => f.value).join("\n");
  const refused = [...claimProblems(words, e, item.dueAt ?? Date.now()), ...brokerageProblems(words, e.mailbox ?? null)];
  return {
    kind: "quote", title: `Quote kit: ${item.title}`,
    intro: `For ${e.name}. Copy each field into the form or your own email. Nothing here is sent, signed or submitted for you.`,
    fields, refused, expiresAt: item.dueAt,
    ownerSteps: ["Read the official notice in full.", "Set the price.", "Sign and certify yourself.", `Send from ${e.name}'s own mailbox or portal before it closes.`],
  };
}

/** The last instant of a month in Eastern time (Amber closes 11:59 PM Eastern on the last day). Pure. */
export function amberCloses(month: string): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return instantAt("America/New_York", y, m + 1, 1) - 60_000; // m + 1 = the next month; its first midnight less a minute
}

/** The Amber kit: the application's fields as the form labels them (read 12 Dec 2026). Pure. */
export function amberKit(x: { entity: GovEntity; month: string; about: string | null; money: string | null; why: string | null }): Kit {
  const e = x.entity;
  const fields: KitField[] = [
    { label: "Full Name", value: "", owner: true, note: "Type your own name." },
    { label: "Email Address", value: "", owner: true, note: "Your own email address." },
    { label: "Business Name (Optional)", value: e.name },
    { label: "Web or Facebook Page (Optional)", value: e.website ?? "" },
    { label: "Tell us about your business or business idea", value: x.about ?? "", note: x.about ? "Fresh this month." : `Not written: ${x.why ?? "the free allowance is used up"}.` },
    { label: "Tell us what you would do with the money if awarded a grant", value: x.money ?? "", note: x.money ? "Replace each {{…}} with your own number." : `Not written: ${x.why ?? "the free allowance is used up"}.` },
    { label: "Payment ($15 fee)", value: "", owner: true, note: "You pay the fee yourself." },
  ];
  const words = fields.map((f) => f.value).join("\n");
  return {
    kind: "amber", title: `Amber Grant kit, ${x.month}: ${e.name}`,
    intro: "Paste each field into the Amber Grant form at ambergrantsforwomen.com. Nothing is submitted or paid for you.",
    fields, refused: [...claimProblems(words, e, Date.now()), ...brokerageProblems(words)], expiresAt: amberCloses(x.month),
    ownerSteps: ["Check you are still eligible (at least half women-owned, US or Canada).", "Paste the fields.", "Pay the $15 fee yourself.", "Submit before 11:59 PM Eastern on the month's last day."],
  };
}

/**
 * Too close to last month's answer (Decision 15: each answer fresh that month). Word-trigram overlap of
 * 60% or more counts as the same answer. Pure.
 */
export function tooSimilar(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const grams = (s: string) => {
    const w = s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
    const g = new Set<string>();
    for (let i = 0; i + 2 < w.length; i++) g.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
    return g;
  };
  const A = grams(a), B = grams(b);
  if (!A.size || !B.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let both = 0;
  for (const g of A) if (B.has(g)) both++;
  return both / Math.min(A.size, B.size) >= 0.6;
}

// ─── The kit page (a token link that expires with the due date) ─────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export function kitPage(kit: Kit): string {
  const refused = kit.refused.length
    ? `<div class="r"><b>This kit is held, not ready:</b><ul>${kit.refused.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>Fix the bidder record or the words, then tap Yes again.</div>`
    : "";
  const fields = kit.refused.length ? "" : kit.fields.map((f, i) => `<section><h2>${esc(f.label)}</h2>${f.owner
    ? `<p class="o">${esc(f.note ?? OWNER_STEP)}</p>`
    : `<textarea id="f${i}" readonly>${esc(f.value)}</textarea><div class="m"><span>${f.value.length} characters</span><button type="button" onclick="navigator.clipboard.writeText(document.getElementById('f${i}').value);this.textContent='Copied'">Copy</button></div>${f.note ? `<p class="n">${esc(f.note)}</p>` : ""}`}</section>`).join("");
  const steps = `<h2>Your steps</h2><ol>${kit.ownerSteps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(kit.title)}</title><style>
:root{color-scheme:light dark}body{font:16px/1.5 -apple-system,system-ui,sans-serif;background:#faf8f5;color:#222;margin:0;padding:24px 16px;max-width:680px;margin:auto}
h1{font-size:21px;margin:0 0 6px}h2{font-size:15px;margin:22px 0 6px}p{margin:0 0 8px}textarea{width:100%;box-sizing:border-box;min-height:90px;font:inherit;padding:10px;border-radius:8px;border:1px solid #ccc;background:#fff;color:inherit}
.m{display:flex;justify-content:space-between;align-items:center;font-size:13px;color:#666;margin-top:4px}button{font:inherit;padding:8px 18px;border-radius:8px;border:0;background:#1f4d3a;color:#fff}
.o{color:#7a4b00;background:#fff4dc;padding:8px 10px;border-radius:8px}.n{font-size:13px;color:#555}.r{background:#fde8e8;color:#7a1010;padding:12px;border-radius:8px}
@media (prefers-color-scheme:dark){body{background:#151515;color:#eee}textarea{background:#222;border-color:#444}.m,.n{color:#aaa}.o{background:#3a2c0f;color:#ffd58a}.r{background:#3a1515;color:#ffb3b3}}
</style></head><body><h1>${esc(kit.title)}</h1><p>${esc(kit.intro)}</p>${refused}${fields}${steps}</body></html>`;
}

/** Lanes whose owner gets an Amber kit (Decision 15: Spry Labs and Valerie's business). */
export const AMBER_LANES: readonly Lane[] = ["sequoia", "valerie"];
