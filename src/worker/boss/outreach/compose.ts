/**
 * ONE OUTREACH EMAIL, AS RFC 5322. CAN-SPAM is built into the shape rather than the copy:
 *   · a working unsubscribe link in the body AND a one-click List-Unsubscribe header;
 *   · the business's physical postal address in the footer — one short line in the plain-text
 *     part, and in the HTML part in very small muted type (10px grey) beside the unsubscribe line;
 *   · an honest From (the business's own address) and a subject that describes the email.
 * `composeEmail` throws rather than produce a message without the unsubscribe link or the address.
 */
import { GUIDES_SIGNER, MAX_FOLLOW_UPS, UMBRELLA_COMPANY, UMBRELLA_CONTACT, type Business } from "./catalog";
import { seatEndMonth, type Pitch } from "./seat";
import { GROUPS_KEY, outboundProblems } from "../../../shared/boss/t2rGroups/rules.mjs";
import { aiLineFor, htmlWithAiLine, takeAiLine } from "../../../shared/boss/mail/aiLine.mjs";

/** The umbrella company and its one address live in catalog.ts (the senders use it); re-exported here. */
export { UMBRELLA_COMPANY, UMBRELLA_CONTACT } from "./catalog";

/** The company the footer names: the umbrella for a local guide, otherwise the brand itself. */
export function footerCompany(b: Business): string {
  return b.kind === "local_guide" ? UMBRELLA_COMPANY : b.brand;
}

/** The plain-text CAN-SPAM footer: why they got it, the one-click opt-out, the company and postal address. */
export function canSpamFooter(why: string, unsub: string, lines: string[]): string {
  return `--\n${why ? `${why} ` : ""}Unsubscribe with one click: ${unsub}\n${lines.join("\n")}\n`;
}

/** The address a reader may write to. A one-off list names only its own sender, never a main domain's. */
const contactFor = (b: Business) => (b.oneOff ? b.sender : UMBRELLA_CONTACT);

/** The footer's company line, e.g. "USCIS Exam Guides is a property of <the umbrella company>." + address. */
export function companyLines(b: Business, address: string): string[] {
  const company = footerCompany(b);
  return company === b.brand ? [`${b.brand}, ${address}`] : [`${b.brand} is a property of ${company}.`, `${company}, ${address} · ${contactFor(b)}`];
}

/**
 * The sign-off above the CAN-SPAM footer. A local guide is signed by a person over the umbrella
 * company and the guide's domain (owner, 16 Oct 2026: "it should always be S.L. Taylor"); every
 * other business by its brand's team.
 */
export function signatureFor(b: Business): string {
  return b.kind === "local_guide" ? `${GUIDES_SIGNER}\n${UMBRELLA_COMPANY}\n${b.domain}` : `— The ${b.brand} team\n${b.domain}`;
}

export const UNSUBSCRIBE_BASE = "https://boss.sequoiataylor.com/api/boss/outreach/u/";

export interface ComposeInput {
  business: Business;
  /** 0 = the first email; 1, 2 and 3 are the follow-ups (never more: MAX_FOLLOW_UPS). */
  step: number;
  to: string;
  org: string;
  metro: string;
  unsubToken: string;
  postalAddress: string;
  /** The first email's subject, which follow-ups answer with "Re:". */
  firstSubject?: string | null;
  /** A test send marks its subject TEST (sendTest). */
  subjectPrefix?: string;
  /** Threading for follow-ups. */
  inReplyTo?: string | null;
  refLink?: string | null;
  /** A seat business's pitch (seat.ts): A = the seat is open (default), B = it is taken. */
  pitch?: Pitch;
  /** The taken seat's end, YYYY-MM-DD. Pitch B names its month and refuses without it. */
  seatEnd?: string | null;
  /** A Time-2-Read group's own trial code ({code}). Absent = the placeholder stays and the email is refused. */
  groupCode?: string | null;
  /** A partner sequence (catalog `partner`): the person's first name, their angle and the one-pager link. */
  contactFirst?: string | null;
  angle?: string | null;
  pageUrl?: string | null;
}

export interface Composed {
  subject: string;
  body: string;
  /** The HTML alternative: the same words, with the CAN-SPAM footer in 10px muted grey. */
  html: string;
  raw: string;
}

/** The footer's type: the smallest that still reads, muted. Pinned by the test. */
export const FOOTER_STYLE = "font-size:10px;line-height:14px;color:#8a8a8a;";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fill(t: string, v: Record<string, string>): string {
  // An unknown placeholder is left in place, so the refusal below catches it rather than sending a gap.
  return t.replace(/\{(\w+)\}/g, (m, k: string) => v[k] ?? m);
}

function encodeHeader(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${btoa(unescape(encodeURIComponent(s)))}?=`;
}

export function unsubscribeUrl(token: string): string {
  return `${UNSUBSCRIBE_BASE}${encodeURIComponent(token)}`;
}

export function composeEmail(i: ComposeInput): Composed {
  if (!i.unsubToken) throw new Error("Refused: no unsubscribe token, so the email would have no unsubscribe link.");
  const address = (i.postalAddress ?? "").trim();
  if (address.length < 10) throw new Error("Refused: no postal address for this business. CAN-SPAM requires one in every email.");

  if (i.pitch === "B" && !i.business.seat) throw new Error(`Refused: ${i.business.brand} has no seat, so it has no pitch B.`);
  if (i.pitch === "B" && !(i.seatEnd && /^\d{4}-\d{2}-\d{2}$/.test(i.seatEnd))) {
    throw new Error("Refused: pitch B names the month the exclusive seat ends, and no end date was given.");
  }
  if (!(Number.isInteger(i.step) && i.step >= 0 && i.step <= MAX_FOLLOW_UPS)) {
    throw new Error(`Refused: email number ${i.step + 1} would be a follow-up past the third; outreach sends the first email and up to ${MAX_FOLLOW_UPS} follow-ups, then never again.`);
  }
  const steps = i.pitch === "B" && i.business.seat ? i.business.seat.taken : i.business.steps;
  const step = steps[i.step];
  if (!step) throw new Error(`Refused: ${i.business.brand} has no email number ${i.step + 1}; its sequence is ${steps.length} emails.`);
  const vars: Record<string, string> = {
    org: i.org || "there",
    metro: i.metro,
    brand: i.business.brand,
    offer_url: i.refLink || i.business.offerUrl,
    ref_link: i.refLink ?? "",
    subject: i.firstSubject ?? "",
    seat_end_month: i.seatEnd ? seatEndMonth(i.seatEnd) : "",
    ...(i.groupCode ? { code: i.groupCode } : {}),
  };
  // A partner sequence: no first name, no angle or no page link leaves the placeholder, so it is refused.
  const partner = i.business.partner;
  if (partner) {
    if (i.contactFirst) vars.first = i.contactFirst;
    const angle = i.angle && i.angle in partner.angles ? partner.angles[i.angle as keyof typeof partner.angles] : null;
    if (angle) vars.angle_line = fill(angle, { org: vars.org ?? "" });
    if (i.pageUrl) vars.onepager_url = i.pageUrl;
  }
  const subject = `${i.subjectPrefix ?? ""}${fill(step.subject, vars).trim()}`;
  const unsub = unsubscribeUrl(i.unsubToken);
  // Approved words carry their own sign-off; anything appended would change them (OneOff).
  const oneOff = i.business.oneOff;
  const message = oneOff ? fill(step.body, vars) : `${fill(step.body, vars)}\n\n${signatureFor(i.business)}`;
  const isGroup = i.business.key === GROUPS_KEY;
  const why = oneOff
    ? oneOff.footerWhy
    : isGroup
    ? `You are receiving this because ${vars.org} publishes this address for its families and members.`
    : partner
    ? `You are receiving this because of your role at ${vars.org}, about a possible partnership.`
    : `You are receiving this because ${vars.org} is publicly listed as a business we think we can help.`;
  // Sequence mail is sent by the engine to people no partner picked one by one, so it says so, last
  // (1 Jan 2027). A one-off list goes in her name in words and to people she approved: untouched (24 Dec 2026).
  // A line the template already carries is kept and moved to the bottom, never doubled.
  const taken = oneOff ? null : takeAiLine(message);
  const ai = taken ? taken.line ?? aiLineFor(i.business.brand) : null;
  const words = taken ? taken.rest : message;
  const body =
    `${words}\n\n${canSpamFooter(why, unsub, companyLines(i.business, address))}${ai ? `\n${ai}\n` : ""}`;
  const page =
    `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#222222;">` +
    `<div style="overflow-wrap:anywhere;">${esc(words).replace(/\n/g, "<br>")}</div>` +
    `<p style="${FOOTER_STYLE}margin-top:24px;">${esc(why)} ` +
    `<a href="${esc(unsub)}" style="color:#8a8a8a;">Unsubscribe with one click</a>.<br>` +
    `${companyLines(i.business, address).map(esc).join("<br>")}</p></body></html>`;
  const html = ai ? htmlWithAiLine(page, ai) : page;
  // THE REFUSAL, CHECKED ON WHAT WAS BUILT: no unfilled placeholder, and both footers carry the
  // unsubscribe link and the company lines (for a local guide, the umbrella company and its contact).
  const left = /\{\w+\}/.exec(`${subject}\n${message}`);
  if (left) throw new Error(`Refused: ${left[0]} was left unfilled in ${i.business.brand}'s email.`);
  // Time-2-Read groups (owner, 31 Oct 2026): no price, no call ask, no claim we never make.
  if (isGroup || partner) {
    // Their own name is theirs, never our claim ("Reading Therapy Co-op" is not a medical claim).
    const bad = outboundProblems(`${subject}\n${message}`.split(i.org || "there").join(""));
    if (bad.length) throw new Error(`Refused: the ${i.business.brand} ${partner ? "partner" : "group"} email ${bad.join("; ")}.`);
  }
  const footerLines = companyLines(i.business, address);
  if (!body.includes(unsub) || !html.includes(`href="${esc(unsub)}"`) || footerLines.some((l) => !body.includes(l) || !html.includes(esc(l)))) {
    throw new Error(`Refused: ${i.business.brand}'s email is missing its unsubscribe link or footer company line.`);
  }
  if (i.business.kind === "local_guide" && !footerLines.some((l) => l.includes(contactFor(i.business)))) {
    throw new Error(`Refused: a local guide's email must name its company and ${contactFor(i.business)} in the footer.`);
  }
  const boundary = `=_outreach_${crypto.randomUUID().replace(/-/g, "")}`;
  const b64 = (t: string) => btoa(unescape(encodeURIComponent(t))).replace(/(.{76})/g, "$1\r\n");

  const headers = [
    // Quoted: a name with dots or a slash is not a bare phrase (RFC 5322).
    `From: ${oneOff ? `"${oneOff.fromName}"` : i.business.brand} <${i.business.sender}>`,
    `To: ${i.to}`,
    `Subject: ${encodeHeader(subject)}`,
    `List-Unsubscribe: <${unsub}>, <mailto:${i.business.sender}?subject=unsubscribe>`,
    `List-Unsubscribe-Post: List-Unsubscribe=One-Click`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  // Every Industry Guides email answers to the umbrella address (owner, 13 Oct 2026). A one-off list has
  // no Reply-To: its replies go to its own sender, the route proven before it may send.
  if (i.business.kind === "local_guide" && !oneOff) headers.splice(2, 0, `Reply-To: ${UMBRELLA_CONTACT}`);
  if (i.inReplyTo) headers.push(`In-Reply-To: ${i.inReplyTo}`, `References: ${i.inReplyTo}`);
  const part = (type: string, content: string) =>
    `--${boundary}\r\nContent-Type: ${type}; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(content)}\r\n`;
  const raw = `${headers.join("\r\n")}\r\n\r\n${part("text/plain", body)}${part("text/html", html)}--${boundary}--\r\n`;
  return { subject, body, html, raw };
}

export function base64url(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
