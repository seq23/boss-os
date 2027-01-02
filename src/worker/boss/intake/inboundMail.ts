import { fileSimoneMessage, SIMONE, type SimoneMessage } from "../agents/simone";
import { fileScooterReply, SCOOTER_SUBJECT_TEST } from "../growth/playbookNotes";
import { replyAllRecipients } from "../../../shared/boss/mail/replyNeed.mjs";
import { refsIn } from "../../../shared/boss/mail/plain.mjs";
import type { Env } from "../env";
import { refsForChain, refsForCode, chainIds, refTail } from "./mailRefs";
import { newId } from "../lib/id";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { enableSickDay } from "../agents/simoneAccounts";
import { readSickDayAsk } from "../agents/simoneSickDay";
import { readOperatingStop, setOperatingStop, STILL_STOPPING, STOP_CONFIRM_WORDS, STOP_UNREAD_LINE } from "../lib/operatingStop";
import { admitTask } from "../tasks/admit";
import {
  BOSS_INTAKE_MAILBOX, BOSS_INTAKE_DOMAIN,
  authenticationVerdict, extractAddress, isOwner,
  replyBody, routeToSeat, seatByAddress, seatTag, strippedSubject,
  type BossRoute, type BossSeat,
  holdForOffDesk,
  offDesk,
} from "../../../shared/boss/intake/mail.mjs";
import { ownerDoorShut } from "../../../shared/boss/settings/ownerAddresses.mjs";
import { settingsNotice } from "./mailAlarm";
import { parseLiveBook, readBookDirective } from "../../../shared/boss/intake/liveBook.mjs";
import type { BookDirective } from "../../../shared/boss/intake/liveBook.mjs";
import { clarificationFor, isReplyMessage } from "../../../shared/boss/intake/clarify.mjs";
import { departmentOfSeat } from "../../../shared/boss/departments.mjs";
import { handoffFor, seatInDepartment, huntRequestIn } from "../../../shared/boss/intake/handoff.mjs";
import { campaignFromMail } from "../outreach/campaign";
import { steerRound } from "../service/round";
import { unheardLines, withVoiceNotes } from "./voiceNotes";
import { driveIdsIn, readEverything, recordingsIn, EMPTY_FILES, type FilesRead } from "./readFiles";
import { asksIn, gotItLines, filesForTask } from "./gotIt";
import { firstRead, briefForTask, unclearLines, decides, type FirstRead } from "./firstRead";
import { takenOverJob, addToTakenOver, takenOverReply } from "../service/takeover";
import { taskBodyFrom, ownWords, herWords, outsideQuote, readableText, BOSS_REPLY_HEADER } from "../../../shared/boss/intake/messageBody.mjs";
import { parseMail, decodeHeader, type ParsedMail } from "../../../shared/mail/parseMail.mjs";
import { triage, triageLines, shortTitle, type TriageJob } from "../../../shared/boss/intake/triage.mjs";
import { parseResearchPage } from "../../../shared/boss/research/page.mjs";
import { preApprovalIn } from "../../../shared/boss/repoChange/lane.mjs";
import { closeDirectiveFor } from "../../../shared/boss/intake/close.mjs";
import { storeLiveBook, amendLiveBook, removeFromLiveBook, type StoredBook } from "../capital/book";
import { listEditsFromMail, listChangeWords } from "../capital/grid"; // boss fix D
import { brainEditsFromMail } from "../brains/store";
import { parseBrainEdits } from "../../../shared/boss/brains/brain.mjs";
import { stopDeliverable } from "../today/deliverables";
import { answerFromMail, changeFromReplyChain } from "../repoChange/answer";
import { answerDutyFromMail } from "../duties/mailLane";
import { editDutyFromMail } from "../duties/editByMail";
import { answerCommentWatchFromMail } from "../commentWatch/answer";
import { answerKdpFromMail } from "../kdp/answer";
import { dismissFromMail, DISMISS_REPLY_RE } from "../capital/dismiss";
import { prospectTemplateFromMail, templateIdIn } from "../lp/templateReply";
import { decideAnswerFromMail, morningDayOf } from "../lp/decideReply";
import { morningReplyFromMail } from "./morningReply";
import { morningCommands } from "../../../shared/boss/mail/morningReply.mjs";
import { secretDoor } from "../service/secretHandoff";
import { answerBlockFromMail } from "../service/blockReply";
import { recordConstraints } from "../service/constraints";
import { recordDriveWatches } from "../service/macWaits";
import { standingConstraintsIn } from "../../../shared/boss/service/practices.mjs";
import { dueTimeIn, dueLine, notBeforeIn, heldDue } from "../../../shared/boss/service/dueTime.mjs";
import { askedIn, type SharedRead } from "./meaning";
import { parseListEdits } from "../../../shared/boss/capital/partyLists.mjs";
import { findDutyEdit, dutyCheckWords } from "../duties/editByMail";
import type { LaneSeat } from "../../../shared/boss/duties/lane.mjs";

const NO_READ: FirstRead = { brief: null, reader: null, tried: [], stop: null };

/**
 * ONE READ PER EMAIL (#514 review). Every door that acts on what her words found (a list edit, a duty edit, a
 * deadline) puts its question to the same first read as a numbered check, and that read is also the reply read
 * and the work's brief. The words find the candidates; the read says whether she asks for each.
 *   · HER words only (#514 re-check): `her` is her text above any quote AND any forward (`herWords`), and
 *     `subject` is her own subject, never a forwarded one (`herSubjectOf`). The lists, the duty, the deadline and
 *     the hold are found there, and a check's quote must stand there: a forwarded sender's words change nothing.
 *   · A not-before hold is never read away: a model "not" could only loosen it, so the words' hold always stands.
 *   · A deadline the read says she did not set ("last Friday's report") is dropped; unsure or no read keeps it,
 *     because a deadline orders work and never deletes, sends or approves.
 *   · NOTHING HERE CALLS THE MODEL. `read`, `dutyAt`, `listsAt` and `dueAt` read once; the door asks for `read` first,
 *     before anything acts (9 Dec 2026), and every later door gets the same answer.
 */
export async function emailReading(env: Env, m: {
  subject: string; her: string; own: string; readable: string; files: string[]; roster: LaneSeat[]; now: number; mailId: string; oversize: boolean; isReply: boolean;
  /** Her mail: Simone reads it first, with this team (firstRead.ts). */
  chief?: ReadonlyArray<{ id: string; name: string; role?: string | null }>;
}) {
  const lists = m.her.trim() ? parseListEdits(m.her) : [];
  const duty = m.her.trim() ? await findDutyEdit(env, { roster: m.roster, subject: m.subject, text: m.her }) : null;
  const dutyName = duty && !duty.ambiguous ? duty.duty.name : null;
  // Her words only (#539 re-check): on a reply the subject is ours ("Re: Plan ready"), never hers, so it counts only on
  // a fresh email. A check's quote and a reply's DECISION must stand in this text (decisionOf, checksOf).
  const herText = m.isReply ? m.her : `${m.subject}\n${m.her}`;
  const notBefore = notBeforeIn(herText, new Date(m.now));
  const dueFound = dueTimeIn(herText, new Date(m.now));
  const when = dueFound ? new Date(Date.parse(dueFound.due_at)).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const checks = [
    ...lists.map(listChangeWords),
    ...(dutyName ? [dutyCheckWords(dutyName)] : []),
    ...(dueFound ? [`have this work done by ${when} Central`] : []),
  ];
  let once: Promise<FirstRead | null> | null = null;
  // Her words for the read: what she wrote (and said, in a voice note), else her subject when the body is empty, so an
  // email whose only words are its subject is read too, never acted on by keywords unread (#806 review).
  const words = (m.own || m.readable).trim() ? m.own || m.readable : bareSubject(m.subject);
  const read = () => (once ??= !m.oversize && words.trim()
    ? firstRead(env, { subject: m.subject, words, checkWords: herText, files: m.files, checks, now: m.now, mailId: m.mailId, chief: m.chief ? { roster: m.chief } : null })
    : Promise.resolve(null));
  const at = async (base: number): Promise<SharedRead> => ({ read: (await read()) ?? NO_READ, base });
  const dueBase = lists.length + (dutyName ? 1 : 0);
  return {
    read,
    /** The read only if a door already asked for it: a guard may use it, never start it. */
    readSoFar: () => (once ?? Promise.resolve(null)),
    listsAt: lists.length ? () => at(0) : null,
    duty,
    dutyAt: dutyName ? () => at(lists.length) : null,
    notBefore,
    dueFound,
    dueAt: async () => {
      if (!dueFound) return heldDue(null, notBefore);
      const said = await askedIn(env, await at(dueBase), 1, { what: "a deadline in her email", keyword: "asks", mailId: m.mailId });
      return heldDue(said === "skip" ? null : dueFound, notBefore);
    },
  };
}

/** Her words shown back in a reply or a task note, cut to a readable length. Pure. */
function clipped(text: string): string {
  return text.length > 600 ? `${text.slice(0, 600)}…` : text;
}

/** A subject without its Re:/Fwd: prefixes. Pure. */
export const bareSubject = (s: string): string => s.replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, "").trim();

/** Her own subject: on a forward, the subject is the forwarded email's unless she wrote her own. Pure. */
export function herSubjectOf(subject: string, forwardedSubject: string | null): string {
  const bare = (s: string) => s.replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, "").trim();
  if (forwardedSubject == null) return subject;
  return bare(subject).toLowerCase() === bare(forwardedSubject).toLowerCase() ? "" : bare(subject);
}
import { commandFromMail, openErrandFor, errandReplied, assistantSendReplied } from "../commands/run";
import { nudgeFromWords, nudgeAddressesIn } from "../lp/nudge";
import { callAckLine } from "../../../shared/boss/growth/noelle.mjs";
import { wallClock } from "../../../shared/boss/timezone";
import { claimOutageNote, clearOutage } from "./outage";
import { repliesToSpokenMail } from "../agents/simoneAsks";
/** Central "HH:MM" for Noelle's call hours (H3c). */
const callClock = (ts: number) => { const w = wallClock(ts); return `${String(w.h).padStart(2, "0")}:${String(w.min).padStart(2, "0")}`; };

/**
 * MAIL TO `boss@sequoiataylor.com`.
 *
 * Boss OS's own inbox, written for Boss OS, importing nothing from West Peek's mail handler.
 * That handler (retired from this repo 22 Nov 2026) serves `os@joinwestpeek.com`, which is West Peek's mailbox on West Peek's domain,
 * delivered to a Worker called `west-peek-os` and not to this one. Owner, 10 Sep 2026: "why are u
 * sharing anything with west peek's os? why? this is a separate repo and domain."
 *
 * The GOOD IDEAS from there are copied and are worth copying: decode the headers before matching,
 * read the true sender out of a forward, store an oversized message rather than dropping it, and
 * above all never let a message vanish. The ROUTING is not shared. `validate:boss-intake-is-boss-only`
 * fails the build if an import ever appears.
 *
 * ─── THE ORDER OF OPERATIONS IS THE SECURITY MODEL ─────────────────────────
 *
 *   1. Is the domain ours? Anything else is not this system's mail.
 *   2. Is the sender hers, AND did DMARC prove it? If not: recorded, refused, no work created.
 *   3. Only then: which employee, from the D1 roster.
 *
 * Step 3 can never move above step 2. A tag is a public word and the roster is publishable; the
 * whole design is safe precisely because knowing `#monique` buys an attacker nothing.
 */

/**
 * THE ENVELOPE CAP IS NOT THE CPU GUARD, AND MEASURING THE WRONG ONE COST HER A MESSAGE.
 *
 * This used to be 512 KB and it is compared against `rawSize` — the whole RFC 822 envelope, ARC
 * seals, base64 attachments and the `text/html` alternative every mail client sends alongside the
 * text. On 12 September 2026 her iPhone Mail sent 538,189 bytes: one 32 KB instruction, wrapped in a
 * 472 KB HTML alternative. Over by 2.6%. The parse was skipped entirely, the body became `""`, and
 * the instruction — "make sure the spirit page … displays astrology …" — reached nobody.
 *
 * The real CPU guard is `MAX_READABLE_BYTES` (60,000) in `shared/boss/intake/messageBody.mjs`, which
 * caps the DECODE OUTPUT — the only number that bounds the work. That stays exactly where it is.
 * This one only has to be big enough that a normal mail client's envelope overhead cannot push a
 * small instruction over it, and small enough that a 7 MB deck still streams to R2 unparsed.
 *
 * 30 MB (15 Nov 2026, was 4 MB): ABOVE Email Routing's own 25 MB ceiling, so every message that can
 * arrive is read whole — text, every file, every voice note, every Drive link (readFiles.ts). The 4 MB
 * cap left a 6 MB email with a deck and a voice note "too large to read here": stored, never read, and
 * the reply said so. What made the big read affordable is the same as West Peek OS's #452: each part's
 * headers are read from its own header block (not by walking megabytes of base64), the MIME tree is
 * split once, a recording goes to Whisper as the base64 text it arrived as, and production's CPU limit
 * is 30 s (`[env.production.limits] cpu_ms`). The oversize branch stays for anything bigger, which
 * Email Routing does not deliver. Guarded by `validate:unread-not-empty`.
 */
export const MAX_BODY_BYTES = 30 * 1024 * 1024;

/** An arrival still RECEIVED after this long belongs to a run that was stopped (killed) before it finished. */
export const STALE_ARRIVAL_MS = 4 * 60_000;
/** Inline reads one message gets (the first delivery and one redelivery) before it is not tried again. */
export const INLINE_READ_ATTEMPTS = 2;
/** The named stop when two reads of one message were both stopped before they finished. */
export const MAIL_READ_KILLED = "MAIL_READ_KILLED";

/** The id of the department this seat works in, "" for a seat on no list. */
const deskOf = (seat: { id: string }): string => departmentOfSeat(seat.id)?.id ?? "";

/** Every active seat, which is the whole tag table. There is no second list. */
export async function activeRoster(env: Env): Promise<BossSeat[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT id, name, role, lane, department FROM employees
        WHERE status = 'active' AND lifecycle IN ('active','provisional')
        ORDER BY created_at`,
    )
    .all<BossSeat>();
  return (results ?? []).filter((s) => s.name && s.id);
}

/** Seats merged into another (their old name and the seat that carries their work), for holdForOffDesk. */
export async function mergedDesks(env: Env): Promise<Array<{ name: string; into_id: string }>> {
  const { results } = await env.DB
    .prepare(`SELECT name, merged_into AS into_id FROM employees WHERE lifecycle = 'merged' AND merged_into IS NOT NULL`)
    .all<{ name: string; into_id: string }>();
  return (results ?? []).filter((m) => m.name && m.into_id);
}

export interface BossMailMessage {
  console?: boolean;
  from: string;
  to: string;
  headers: Headers;
  raw: ReadableStream;
  rawSize: number;
}

export interface BossMailResult {
  mailId: string;
  outcome: string;
  employeeId: string | null;
  taskId: string | null;
  reply: string | null;
  /** Her message's Message-ID: the reply's job codes are recorded against it (0290). */
  messageId?: string | null;
  /** Who signs the reply: the employee the message reached. */
  signer?: string | null;
  /**
   * The handoff, one row per job: who has what. The same list the reply's lines are made from, so
   * the "Tell Simone" box on Today shows exactly what an email reply would say. Empty when nothing
   * was opened (a question back, an answer filed on an existing card, a refusal): read `reply`.
   */
  jobs?: HandoffJob[];
}

export interface HandoffJob {
  title: string;
  employeeId: string | null;
  employee: string;
  taskId: string | null;
  /** A standing duty rather than a one-off job. */
  duty: boolean;
  /** Null when it started; the reason when it did not. */
  failure: string | null;
}

/** The subject she meant: a forward's own subject when she forwarded something. */
function trueSubjectOf(readable: string, subject: string): string {
  const origin = readable ? forwardedOrigin(readable) : null;
  return origin?.subject ? decodeHeader(origin.subject) : subject;
}

/** Is this message for Boss OS at all? Checked on the domain, not the local part. */
export function isBossMailbox(to: string): boolean {
  return String(to ?? "").trim().toLowerCase().endsWith(`@${BOSS_INTAKE_DOMAIN}`);
}

/**
 * The original sender inside a forwarded message. She forwards constantly — a counterparty's mail
 * with `#monique` typed above it is the ordinary shape — and recording the forward as though she
 * wrote it would throw away who it actually came from.
 *
 * NOTE THAT THIS DOES NOT AFFECT AUTHORISATION. The message is authorised because SHE sent it, and
 * `senderOf` below reads the envelope and the `From:` header, never the forwarded block. Letting a
 * quoted "From:" line inside a body decide who is trusted would put the authorisation back in
 * attacker-controlled text, which is the one thing this design refuses to do.
 */
export function forwardedOrigin(raw: string): { from: string | null; subject: string | null } | null {
  const bodyAt = raw.search(/\r?\n\r?\n/);
  if (bodyAt === -1) return null;
  const body = raw.slice(bodyAt);
  const marker = /(-{2,}\s*forwarded message\s*-{2,}|begin forwarded message:)/i.exec(body);
  const start = marker ? marker.index + marker[0].length : /^\s*from:\s*.+\r?\n\s*(sent|date):/im.exec(body)?.index;
  if (start === undefined) return null;
  const block = body.slice(start, start + 1200);
  const fromLine = /^\s*from:\s*(.+)$/im.exec(block)?.[1]?.trim() ?? null;
  const subjectLine = /^\s*subject:\s*(.+)$/im.exec(block)?.[1]?.trim() ?? null;
  return { from: fromLine ? extractAddress(fromLine) : null, subject: subjectLine };
}

/** Who really sent this, from headers only — never from body text. */
function senderOf(message: BossMailMessage): string {
  const header = message.headers.get("from");
  // A From line that is there but cannot be read as ONE sender is nobody, never the envelope: the
  // envelope fallback would let a crafted two-address From pass as whoever the envelope names.
  if (header && header.trim()) return extractAddress(header) ?? "";
  // No From line at all: the envelope finds an errand, but proves nothing (`fromLine` below).
  return String(message.from ?? "").toLowerCase();
}

/**
 * Does this message carry her live book?
 *
 * ANCHORED ON THE TAG AND THE CONTENT TOGETHER. `#monique` alone is not enough — most of what she
 * sends Monique is an ordinary instruction — and content alone is not enough either, or any mail
 * quoting a price would rewrite her inventory. So: addressed to Monique, and it parses into at
 * least two priced lines. Below that it is an instruction that happens to mention a number.
 */
export function looksLikeBook(route: BossRoute, text: string): boolean {
  if (!booksAreThisSeats(route, text)) return false;
  /*
   * ─── A GUESS IS MADE ONLY AT THE DESK SHE ADDRESSED HERSELF ──────────────
   *
   * 12 September 2026, 19:57: her 700-line Executive Intelligence Report, sent to `#simone`, was
   * handed to Monique BY RULE because it "names a counterparty and a trade" — and this function,
   * seeing Monique's desk and thirteen dollar signs, filed it as book v2. Thirteen lots named
   * "3. Nvidia may anchor a", "U.S. budget deficit hits" and "roughly €", and it superseded the
   * real book she had typed the night before. The buyer hunt then worked from a news article.
   *
   * A handoff moves work between desks; it must not lend Monique's inventory rule to a message she
   * never addressed to Monique. The verb path is unaffected — `#monique add` still files — because
   * `bookDirectiveFor` reads the tag she typed, and that tag is the one this checks too.
   */
  if (!route.tag || route.tag !== seatTag(route.seat.name)) return false;
  const parsed = parseLiveBook(text);
  const priced = parsed.positions.filter((p: { size_usd: number | null }) => p.size_usd !== null).length;
  /*
   * A BOOK IS A LIST, NOT PROSE WITH NUMBERS IN IT. Hers is seven lines and every one of them
   * reads; the report was 13 priced fragments against 687 lines that did not. When the lines that
   * could not be read outnumber the lots, this is not her inventory and no guess is made.
   */
  return priced >= 2 && parsed.unparsed.length <= priced;
}

/**
 * The two guards that sit in front of EVERY book operation, verb or no verb.
 *
 * THE SEAT: her inventory is Monique's, and the same words sent to somebody else are not her book.
 * THE ESCAPE: "do not file" / "ignore" still means it, and now covers the verbs too — she has to be
 * able to quote a book back at this machine without the quote becoming an instruction.
 */
function booksAreThisSeats(route: BossRoute, text: string): boolean {
  if (route.outcome === "AMBIGUOUS") return false;
  if (deskOf(route.seat) !== "relationships") return false;
  return !/\bdo not (?:file|store|update)\b|\bignore\b/i.test(text);
}

/**
 * ─── THE VERB IS THE INSTRUCTION. THE PRICE COUNT NEVER WAS. ───────────────
 *
 * `#monique book` replaces, `#monique add` amends, `#monique remove` drops a named lot, and
 * `#monique` followed by anything else is an ordinary instruction. Read `readBookDirective` for what
 * this replaced and why; the short version is that intent was being inferred from how many dollar
 * signs a message contained, and one unpriced line therefore became a hallucinated approval while
 * two priced ones would silently have replaced her entire inventory.
 *
 * Returns null for a message with no verb, which is most of them, and null is the old path intact.
 */
export function bookDirectiveFor(route: BossRoute, subject: string, body: string): BookDirective | null {
  if (!booksAreThisSeats(route, `${subject}\n${body}`)) return null;
  if (!route.tag) return null;
  return readBookDirective(subject, body, route.tag);
}

/** Run the verb she typed. One switch, so a verb can never quietly mean "and also the other thing". */
async function applyBookDirective(
  env: Env, directive: BookDirective, mailId: string, now: number,
): Promise<StoredBook> {
  const input = { text: directive.text, mailId, now };
  if (directive.verb === "book") return storeLiveBook(env, { ...input, explicit: true });
  if (directive.verb === "add") return amendLiveBook(env, input);
  return removeFromLiveBook(env, input);
}

/**
 * The first PARAGRAPH of a refusal, as one line — not its first line.
 *
 * THE BUG THIS FIXES. `why` used to take `bookFailure.split("\n")[0]`, and the refusals it reads
 * are written as wrapped prose for a mail client. On 2026-09-11 that left three arrival rows saying
 *
 *     "You wrote `add`, and I could not read a single lot out of what followed it — so your book is"
 *
 * and stopping there. The next line was "UNCHANGED and I have not opened any work for this." — the
 * half that says what actually happened to her book. The reply she received was complete; it was
 * the AUDIT ROW, whose entire job is saying what was proven, that ended mid-sentence and dropped
 * the word UNCHANGED. A `why` that reads like a truncation bug cannot be used to tell a refusal
 * from a crash.
 *
 * A blank line is the author's own mark for "the summary ends here", so that is the boundary.
 */
export function headline(text: string): string {
  return String(text ?? "")
    .split(/\r?\n\s*\r?\n/)[0]!          // up to the first blank line
    .split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(" ")
    .trim();
}

/** The Message-ID a console-typed message carries, so a reply to it has something to name. */
export function consoleMessageId(mailId: string): string {
  return `<${mailId}@boss-os-console>`;
}

/** Her one plain note when no lane of the first_read chain could read her email in the Worker. */
export const FIRST_READ_HELD_LINE = "Claude could not read this email just now, so nothing has been done with it yet. Simone has it and will read it on her own Claude seat, then reply. Anything else you send while this lasts waits with her the same way, with no further note from me.";
/** Her one plain note when Claude read her email and found nothing in it to act on: a read, never called an outage. */
export const FIRST_READ_EMPTY_LINE = "Claude read this email and found nothing in it to act on, so nothing has been done with it yet. Simone has it and will reply.";
type Said = { stopUnread?: boolean };
const toldFallback = (reply: string, said: Said) => {
  const told = reply;
  // No model could check her email for a stop: every reply says so and how to stop (operatingStop.ts).
  return said.stopUnread && !told.includes(STOP_UNREAD_LINE) ? `${told}\n\n${STOP_UNREAD_LINE}` : told;
};

/**
 * Where a message came from, said by the CALLER, never by the message. `console` is passed only by
 * the `/api/boss/intake/*` routes, which sit behind her session; the `email()` entrypoint passes
 * nothing, so no header a sender writes can make a message count as typed by her.
 */
export interface BossMailOrigin { via?: "console" }

export async function handleBossInboundMail(message: BossMailMessage, env: Env, origin: BossMailOrigin = {}): Promise<BossMailResult> {
  const said: Said = {};
  const result = await handleMail(message, env, said, origin.via === "console");
  return result.reply ? { ...result, reply: toldFallback(result.reply, said) } : result;
}

async function handleMail(message: BossMailMessage, env: Env, said: Said, viaConsole: boolean): Promise<BossMailResult> {
  const mailId = newId("iml");
  const now = Date.now();
  const to = String(message.to ?? "").toLowerCase();
  let subject = decodeHeader(message.headers.get("subject") ?? "");
  const sender = senderOf(message);
  /*
   * PROVEN BY CLOUDFLARE'S OWN VERDICT, OR BY HER SESSION. Mail counts only when the receiving
   * server's Authentication-Results says DMARC passed for the sender's own domain
   * (`authenticationVerdict`); a sender's added header is never read. A message she typed in Boss OS
   * is proven by the session gate in front of the route that passed `via: "console"`.
   */
  const verdict = viaConsole ? { passed: true, reason: "" } : authenticationVerdict(message.headers.get("authentication-results"), sender);
  // DMARC "pass" beside both SPF and DKIM failing is not a verdict Cloudflare writes; refuse it (kept from main).
  const firstAuth = message.headers.get("authentication-results")?.split(",", 1)[0] ?? "";
  const dmarc = verdict.passed && (viaConsole ||
    !(/;\s*spf=(?:softfail|fail)\b/i.test(firstAuth) && /;\s*dkim=fail\b/i.test(firstAuth)));
  // DMARC aligns to the From line, never the envelope: with no From line nobody is proven.
  const fromLine = Boolean(message.headers.get("from")?.trim());
  // NO LIST, NOBODY IN (#815, 13 Dec 2026): with the setting missing every sender is refused, and the reason names it.
  const shut = ownerDoorShut(env.BOSS_EXTRA_OWNER_SENDERS ?? "");
  const authorised = !shut && fromLine && isOwner(sender, env.BOSS_EXTRA_OWNER_SENDERS ?? "") && dmarc;
  // Email Routing prepends its own result; the operating-stop check below reads it too.
  const authentication = message.headers.get("authentication-results")?.split(",", 1)[0] ?? "";
  const cloudflareChecked = /^mx\.cloudflare\.net\s*;/i.test(authentication.trim());

  /*
   * ─── THE ARRIVAL IS RECORDED FIRST, AND THE OUTCOME IS FILLED IN AFTER ────
   *
   * This used to be a single INSERT at the END of the handler, and it was wrong twice over.
   *
   * IT BROKE HER BOOK. `capital_book.mail_id` references this row, and the book is filed before the
   * end of the handler — so filing a book threw `FOREIGN KEY constraint failed` and the message was
   * lost with nothing but a console line. Caught by the end-to-end test rather than by review; the
   * unit-level parser tests all passed, because the parser was never the problem.
   *
   * AND IT MADE EVERY CRASH SILENT. A throw anywhere between the sender check and the last line
   * meant no row at all — an arrival with no trace, which is the exact failure this mailbox is
   * written to prevent. Recording on arrival means the worst case is a row that says the outcome is
   * still RECEIVED, which is a visible loose end rather than a message that never existed.
   */
  /*
   * DID THIS ARRIVE BY SMTP, OR DID SHE TYPE IT HERE? Recorded rather than blurred. `POST
   * /api/intake/mail` runs this exact handler from her own authenticated session — see that route
   * for why a replay door exists at all — and a row that claimed Cloudflare had DMARC-verified a
   * message nobody posted would be a lie in the one table whose whole job is saying what was proven.
   * `viaConsole` is the route's argument (`handleBossInboundMail(…, { via: "console" })`), never a
   * header: a header is text any sender can write (27 Nov 2026).
   */
  /*
   * ─── A QUESTION SHE CANNOT ANSWER IS A QUESTION THAT NAGS FOR EVER ────────
   *
   * A question closes when her reply's `In-Reply-To` names the `Message-ID` of the message that
   * asked it. A message typed into Boss OS has no mail client and so had no Message-ID — which
   * meant `iml_m297nsjanp50ygzr` ("#Monique - Please add searching for buyers of Databricks…", typed
   * on 11 September) sat on Today at HIGH with the instruction "reply to that email", about an
   * email that did not exist. So a console message mints its own id, in the shape a mail client
   * would, and the answer route below replies to it by exactly the path an emailed reply takes.
   */
  const messageId = (message.headers.get("message-id") ?? "").trim().slice(0, 400)
    || (viaConsole ? consoleMessageId(mailId) : null);
  /*
   * ─── "SHE WAS NOT ANSWERED" AND "NO ANSWER WAS DUE" ARE DIFFERENT FACTS ───
   *
   * `replied_at IS NULL` used to mean three things at once, and on 22 September 2026 twelve of the
   * fourteen nulls in production were not failures at all: they were messages SHE TYPED HERE,
   * through `POST /api/boss/intake/mail`, where the reply goes back in the HTTP response because
   * there is no `ForwardableEmailMessage` to reply to. Reading that table for outages produced a
   * "cluster of seven consecutive reply failures on 2026-09-12" that never happened.
   *
   * So the disposition is written here, where `viaConsole` and the reply are both known:
   *
   *   none_due         — nothing was going to be sent (refused sender, or no reply text)
   *   shown_on_screen  — she typed it here; the reply IS the response body she is already reading
   *   due              — an SMTP reply is about to be attempted by `email()` in worker/index.ts,
   *                      which overwrites this with `sent` or `failed` and the reason
   *
   * A row left saying `due` is therefore a handler that returned and a send that never resolved —
   * a visible loose end, in the shape this file already uses for an outcome stuck at RECEIVED.
   */
  /*
   * ONE EMAIL IS WORKED ONCE (15 Nov 2026, the West Peek OS #442 rule). A message delivered again
   * (a retry by the sending server, a re-forward) carries the same Message-ID, and was worked a second
   * time: a second task, a second reply. A message already finished here is recorded as a duplicate
   * and nothing else happens. One left at RECEIVED never finished, so a second delivery may finish it.
   */
  /*
   * A RUN THAT WAS STOPPED BEFORE IT FINISHED (15 Nov 2026, checked against West Peek OS #452). A Worker
   * killed mid-read (its CPU limit) runs no catch, and Email Routing delivers the message again a few
   * minutes later. Here the arrival row of a killed run stays RECEIVED, which the rule above never treats
   * as worked, so the redelivery IS read. Two gaps were left, and both are closed here:
   *   · a run killed AFTER the work was filed but before her reply went left a finished row whose reply
   *     was still `due`: the redelivery was then a DUPLICATE and she never heard. The reply is kept on
   *     the row (`reply_text`), and the redelivery sends it.
   *   · a message whose every read is killed was read again on every redelivery, for ever, and nobody
   *     was told. After INLINE_READ_ATTEMPTS stopped reads it is not read a third time: it is kept, she
   *     is answered, and a NAMED STOP goes in her notices.
   */
  let attempt = 1;
  if (messageId && !viaConsole && dmarc) {
    // A Message-ID can be chosen by the sender. An unrelated or unverified message cannot
    // claim it on the owner's behalf or recover a reply that was addressed to the owner.
    const earlier = (await env.DB.prepare(`SELECT id, outcome, reply_state, reply_text, received_at, employee_id
      FROM boss_inbound_mail WHERE message_id = ? AND from_addr = ? AND dmarc_pass = 1 AND authorised = ?
      ORDER BY received_at`)
      .bind(messageId, sender, Number(authorised)).all<{ id: string; outcome: string; reply_state: string | null; reply_text: string | null; received_at: number; employee_id: string | null }>()).results ?? [];
    const seen = earlier.find((r) => r.outcome !== "RECEIVED" && r.outcome !== "DUPLICATE");
    if (seen) {
      const unsent = authorised && seen.reply_state === "due" && Boolean(seen.reply_text) && now - seen.received_at > STALE_ARRIVAL_MS;
      await env.DB.prepare(
        `INSERT INTO boss_inbound_mail (id, received_at, to_addr, from_addr, dmarc_pass, authorised, subject, outcome, why, bytes, message_id, reply_state, reply_text)
         VALUES (?,?,?,?,?,?,?,'DUPLICATE',?,?,?,?,?)`,
      ).bind(mailId, now, to, sender, dmarc ? 1 : 0, authorised ? 1 : 0, subject.slice(0, 400),
        unsent
          ? `The same email (Message-ID) was already worked as ${seen.id}, but its reply never went (the run was stopped first), so this delivery sends that reply. Nothing was done twice.`
          : `The same email (Message-ID) was already worked as ${seen.id}; nothing was done twice.`,
        message.rawSize, messageId, unsent ? "due" : "none_due", unsent ? seen.reply_text : null).run();
      if (!unsent) return { mailId, outcome: "DUPLICATE", employeeId: null, taskId: null, reply: null, messageId };
      await env.DB.prepare(`UPDATE boss_inbound_mail SET reply_state = 'sent_on_redelivery' WHERE id = ?`).bind(seen.id).run();
      const signer = seen.employee_id ? (await env.DB.prepare(`SELECT name FROM employees WHERE id = ?`).bind(seen.employee_id).first<{ name: string }>())?.name ?? "Simone" : "Simone";
      return { mailId, outcome: "DUPLICATE", employeeId: seen.employee_id, taskId: null, reply: seen.reply_text, messageId, signer };
    }
    const stopped = earlier.filter((r) => r.outcome === "RECEIVED").length;
    attempt = stopped + 1;
    if (authorised && stopped >= INLINE_READ_ATTEMPTS) return notReadTwice(env, message, { mailId, now, to, sender, dmarc, subject, messageId, attempt });
  }
  const chain = chainIds(message.headers.get("references"), message.headers.get("in-reply-to"));
  const parent = chain.length ? await env.DB.prepare(`SELECT thread_id FROM boss_inbound_mail WHERE message_id = ? UNION ALL SELECT thread_id FROM boss_sent_mail WHERE message_id = ? LIMIT 1`).bind(chain[chain.length - 1], chain[chain.length - 1]).first<{ thread_id: string }>() : null;
  const threadId = parent?.thread_id ?? chain[0] ?? messageId ?? mailId;
  const recordArrival = async (outcome: string, why: string) => {
    await env.DB.prepare(
      `INSERT INTO boss_inbound_mail
         (id, received_at, to_addr, from_addr, dmarc_pass, authorised, subject, outcome, why, bytes, message_id, reply_state, thread_id, in_reply_to, attempt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      mailId, now, to, sender, dmarc ? 1 : 0, authorised ? 1 : 0, subject.slice(0, 400),
      outcome, why.slice(0, 1000), message.rawSize, messageId,
      // An unauthorised sender is answered with silence on purpose; that is not a reply that failed.
      authorised ? "due" : "none_due",
      threadId, message.headers.get("in-reply-to"), attempt,
    ).run();
  };

  const finish = async (row: {
    outcome: string; why: string; tag?: string | null; employeeId?: string | null;
    taskId?: string | null; objectKey?: string | null; reply?: string | null;
  }) => {
    if (row.reply) row = { ...row, reply: toldFallback(row.reply, said) };
    const replyState = !row.reply ? "none_due" : viaConsole ? "shown_on_screen" : "due";
    await env.DB.prepare(
      `UPDATE boss_inbound_mail
          SET outcome = ?, why = ?, tag = ?, employee_id = ?, task_id = ?, object_key = ?, reply_state = ?, reply_text = ?
        WHERE id = ?`,
    ).bind(
      row.outcome, row.why.slice(0, 1000), row.tag ?? null, row.employeeId ?? null,
      row.taskId ?? null, row.objectKey ?? null, replyState, replyState === "due" ? (row.reply ?? "").slice(0, 20_000) : null, mailId,
    ).run();
  };

  /*
   * REFUSED, AND RECORDED. Not bounced and not silently dropped.
   *
   * No reply is sent to an unauthorised sender, deliberately: replying would confirm the address is
   * live and would turn this mailbox into a way to make Boss OS send mail to a stranger. The refusal
   * is visible to HER instead, on the row and in the audit trail, which is the person who actually
   * needs to know somebody is writing to her machine inbox.
   */
  /*
   * A BUSINESS ANSWERING ONE OF HER ERRANDS (owner, 26 Oct 2026). Simone wrote to them from simone@
   * with Reply-To simone@, so their answer lands here. It is RECORDED AND READ FOR HER, never run and
   * never answered from here: nothing they write becomes work, a card or deposit request goes to her,
   * and only HER reply sends anything back, in their thread (src/worker/boss/commands/run.ts
   * errandReplied, answerErrand).
   */
  const externalSender = !isOwner(sender, env.BOSS_EXTRA_OWNER_SENDERS ?? "");
  const externalBytes = externalSender && message.rawSize <= MAX_BODY_BYTES ? await new Response(message.raw).arrayBuffer() : null;
  const externalRaw = externalBytes === null ? null : new TextDecoder().decode(externalBytes);
  const externalText = externalRaw === null ? "" : (await readableText(externalRaw, { full: true })).text;
  const errand = externalSender ? await openErrandFor(env, sender, now, {
    subject, text: externalText, references: chain,
  }) : null;
  const verifiedVenue = externalSender && dmarc && fromLine && sender !== "" && !viaConsole;
  const copied = verifiedVenue && (errand || chain.length) ? (() => {
    const all = replyAllRecipients({ from: message.headers.get("from"), to: message.headers.get("to"), cc: message.headers.get("cc"), "reply-to": message.headers.get("reply-to") });
    return [...all.to, ...all.cc].filter((x) => !isOwner(extractAddress(x) ?? x, env.BOSS_EXTRA_OWNER_SENDERS ?? ""));
  })() : [];
  const errandReply = verifiedVenue && externalRaw !== null && chain.length
    ? JSON.stringify({ references: chain.filter((id) => id.length <= 400), copied: copied.slice(0, 11) }) : null;
  const externalKey = `boss-inbound-mail/${new Date(now).toISOString().slice(0, 10)}/${mailId}.eml`;
  const keepExternal = async () => {
    if (externalRaw !== null) await env.VAULT.put(externalKey, externalBytes!, { httpMetadata: { contentType: "message/rfc822" } });
    else {
      const sized = new FixedLengthStream(message.rawSize);
      const pumped = message.raw.pipeTo(sized.writable);
      await env.VAULT.put(externalKey, sized.readable, { httpMetadata: { contentType: "message/rfc822" } });
      await pumped;
    }
    await env.DB.prepare(`UPDATE boss_inbound_mail SET object_key = ?, errand_reply = ? WHERE id = ?`).bind(externalKey, errandReply, mailId).run();
  };
  if (shut) {
    await recordArrival("REFUSED_SENDER", `${shut} Nobody can instruct Boss OS until it is set. The email is kept and nothing in it was run.`);
    await keepExternal();
    await logEvent(env.DB, { level: "error", scope: "intake", event: "boss_mail_owner_list_missing", lane: "ops", entityId: mailId, detail: { stop: shut } });
    await settingsNotice(env, now);
    return { mailId, outcome: "REFUSED_SENDER", employeeId: null, taskId: null, reply: null };
  }
  // SCOOTER'S REPLY TO NOELLE'S HELD ITEMS (Top Barz, her ruling 5 Dec 2026): from the address the friends brain's Settled
  // decisions name, DMARC-proven, on that email's subject. Simone files his words verbatim as his reply on Top Barz's
  // playbook (growth/playbookNotes.ts fileScooterReply); nothing runs and nothing is sent back from here.
  if (externalSender && dmarc && fromLine && !viaConsole && !errand && SCOOTER_SUBJECT_TEST(subject)) {
    const filed = await fileScooterReply(env, { from: sender, subject, body: externalText, mailId, now }).catch(() => null);
    if (filed) {
      await recordArrival("SCOOTER_REPLY", filed.where);
      await keepExternal();
      return { mailId, outcome: "SCOOTER_REPLY", employeeId: SIMONE, taskId: null, reply: null };
    }
  }
  // A REPLY TO NOELLE'S OR SIMONE'S OWN EMAIL: kept, she is told, and nothing is run or sent (commands/run.ts).
  const answered = externalSender && !errand
    ? await assistantSendReplied(env, { from: sender, to, subject, text: externalText, dmarc: dmarc && fromLine }, now)
    : null;
  if (answered) {
    await recordArrival("SEND_REPLY", `A reply to ${answered.name}'s email. Kept, and nothing in it was run or answered.`);
    await keepExternal();
    await env.DB.prepare(`UPDATE boss_inbound_mail SET command_id = ?, thread_id = ?, employee_id = ? WHERE id = ?`)
      .bind(answered.commandId, answered.commandId, SIMONE, mailId).run();
    return { mailId, outcome: "SEND_REPLY", employeeId: SIMONE, taskId: null, reply: null };
  }
  const admitted = !authorised && !errand ? await env.DB.prepare(`SELECT address FROM boss_mail_senders WHERE address = ?`).bind(sender).first() : null;
  if (errand || admitted) {
    const text = externalText || "This email is too large to show here. Tap View the original email to read it.";
    await recordArrival(errand ? "ERRAND_REPLY_PENDING" : "ADMITTED_MAIL", errand
      ? "The message is being kept and checked against the errand's thread."
      : "Owner let this sender in for reading; nothing was run or sent.");
    await keepExternal();
    if (!errand) {
      return { mailId, outcome: "ADMITTED_MAIL", employeeId: null, taskId: null, reply: null };
    }
    if (!verifiedVenue) {
      await env.DB.prepare(`UPDATE boss_inbound_mail SET command_id = ?, thread_id = ? WHERE id = ?`).bind(errand.id, errand.id, mailId).run();
      await finish({ outcome: "ERRAND_UNVERIFIED", why: "The venue address could not be verified. The message is available in the mail history.",
        employeeId: SIMONE, objectKey: externalKey });
      return { mailId, outcome: "ERRAND_UNVERIFIED", employeeId: SIMONE, taskId: null, reply: null };
    }
    const recorded = await errandReplied(env, errand, { from: sender, subject, text, dmarc, messageId, mailId, copied }, now);
    return { mailId, outcome: recorded ? "ERRAND_REPLY" : "ERRAND_REPLY_PENDING", employeeId: SIMONE, taskId: null, reply: null };
  }

  if (!authorised) {
    const why = isOwner(sender, env.BOSS_EXTRA_OWNER_SENDERS ?? "")
      ? `From ${sender}, which is one of yours, but DMARC did not pass (${verdict.reason}) — so the address was not proven and nothing was run.`
      : sender ? `From ${sender}, which is not one of your addresses. Recorded and refused.` : "Its From line names more than one address or cannot be read as one sender. Recorded and refused.";
    await recordArrival("REFUSED_SENDER", why);
    // Keeping mail is not authority to execute its contents or to answer its sender.
    await keepExternal();
    await audit(env.DB, {
      actor: "system", lane: "ops", entityType: "inbound_mail", entityId: mailId,
      action: "refused", detail: { from: sender, dmarc, to },
    });
    await logEvent(env.DB, {
      level: "warn", scope: "intake", event: "boss_mail_refused", lane: "ops", entityId: mailId,
      detail: { from: sender, dmarc_pass: dmarc },
    });
    return { mailId, outcome: "REFUSED_SENDER", employeeId: null, taskId: null, reply: null };
  }

  /*
   * The arrival exists from here on, whatever happens next. `finish` fills in the outcome; a row
   * left saying RECEIVED is a message this handler started and did not complete, which is a thing
   * she can find rather than a message that silently never existed.
   */
  await recordArrival("RECEIVED", "Authorised and being routed.");

  const roster = await activeRoster(env);
  if (roster.length === 0) {
    /*
     * RULE 0, at runtime. A roster of nobody means the query is wrong or the seed never ran, and
     * routing "to the default" out of an empty list would invent a destination. The message is kept
     * and the failure is loud.
     */
    await finish({ outcome: "NO_ROSTER", why: "No active employee could be read from D1, so nothing could take this. The message is recorded and unworked." });
    await logEvent(env.DB, { level: "error", scope: "intake", event: "boss_mail_no_roster", lane: "ops", entityId: mailId, detail: { to } });
    return { mailId, outcome: "NO_ROSTER", employeeId: null, taskId: null, reply: null };
  }

  /*
   * OVERSIZE: STORED, ROUTED FROM ITS HEADERS, NEVER PARSED.
   *
   * Copied from the mailbox that came before this one, which learned it by dropping a real 7MB deck
   * at 03:29 and telling nobody. Streaming bytes to R2 is I/O and costs a Worker almost nothing;
   * DECODING seven megabytes would exhaust the CPU budget. The subject still carries the tag, which
   * is the whole routing decision, so the arrival survives as real work.
   */
  const objectKeyFor = () => `boss-inbound-mail/${new Date(now).toISOString().slice(0, 10)}/${mailId}.eml`;
  const oversize = message.rawSize > MAX_BODY_BYTES;

  let objectKey: string | null = null;
  let rawMessage = "";
  /** The one parse of this message, shared by its text and its files, then let go. */
  let parsed: ParsedMail | null = null;
  let secrets: Awaited<ReturnType<typeof secretDoor>> | null = null;
  if (oversize) {
    objectKey = objectKeyFor();
    try {
      const sized = new FixedLengthStream(message.rawSize);
      const pumped = message.raw.pipeTo(sized.writable);
      await env.VAULT.put(objectKey, sized.readable, {
        httpMetadata: { contentType: "message/rfc822" },
        customMetadata: { from: sender.slice(0, 200), subject: subject.slice(0, 200) },
      });
      await pumped;
    } catch {
      // A failed store must not also lose the notification: the work card still opens and says so.
      objectKey = null;
    }
  } else {
    rawMessage = await new Response(message.raw).text();
    parsed = await parseMail(rawMessage);
    /*
     * R3 — THE SECRET DOOR RUNS BEFORE THE MESSAGE IS KEPT ANYWHERE. A `SECRET NAME=value` line is
     * encrypted into `boss_secret_handoff` and the value is scrubbed out of the raw MIME here, so the
     * copy written to R2 below, the task body and the reply all carry `[secret redacted]` instead.
     * (A message over MAX_BODY_BYTES is streamed to R2 unread above; its lines are never read, so no
     * key is stored from it.)
     */
    secrets = await secretDoor(env, {
      raw: rawMessage, readable: (await taskBodyFrom(parsed)).readable, subject, sender, mailId,
    });
    // A scrubbed message is read again, so no value survives in the text or the files read from it.
    if (secrets.raw !== rawMessage) parsed = await parseMail(secrets.raw);
    rawMessage = secrets.raw;
    // The subject was read, and the arrival row written, before any value was known: both take the scrubbed one.
    if (secrets.subject !== subject) {
      subject = secrets.subject;
      await env.DB.prepare(`UPDATE boss_inbound_mail SET subject = ? WHERE id = ?`).bind(subject.slice(0, 400), mailId).run();
    }
    /*
     * ─── THE RAW MESSAGE IS KEPT, AND THE CARD GETS THE WORDS ────────────────
     *
     * Under the cap this used to be the end of it: the whole RFC 822 message went straight onto the
     * task as `input.body` and the original was never stored anywhere. Both halves of that were
     * wrong. The card got 8,378 bytes of `Received:`, ARC seals and a quoted-printable HTML
     * alternative with her one-line instruction buried on line 104 — and the ONLY copy of the
     * message was that mangled field, so there was nothing to re-extract from either.
     *
     * Now every authorised message goes to R2 exactly as it arrived, whatever its size, and the task
     * carries the readable text. The store is best-effort on purpose: R2 being unavailable must
     * degrade to "the card is still right and the archive is missing", never to a lost message.
     */
    try {
      const key = objectKeyFor();
      await env.VAULT.put(key, rawMessage, {
        httpMetadata: { contentType: "message/rfc822" },
        customMetadata: { from: sender.slice(0, 200), subject: subject.slice(0, 200) },
      });
      objectKey = key;
    } catch {
      objectKey = null;
    }
  }

  /*
   * ─── WHAT SHE TYPED, NOT WHAT HER MAIL CLIENT WRAPPED IT IN ───────────────
   *
   * `taskBodyFrom` walks the MIME tree, prefers `text/plain`, falls back to HTML stripped to text,
   * decodes base64 and quoted-printable, and takes off the signature and any quoted reply. It is the
   * SAME function `validate:task-body` calls, so the guard cannot pass against a copy of the rule.
   *
   * ROUTING READS THE DECODED TEXT TOO, and that is a fix in its own right: `#monique` written only
   * in an HTML-only message was previously matched against `=23monique`-shaped bytes and would have
   * missed. The subject is still in the haystack, because that is where she usually puts it.
   */
  const read = parsed ? await taskBodyFrom(parsed) : null;
  if (secrets?.line && secrets.onlySecrets) {
    await finish({ outcome: "SECRET_STORED", why: secrets.line, objectKey, reply: secrets.line });
    await logEvent(env.DB, { level: "info", scope: "intake", event: "boss_mail_secret", lane: "ops", entityId: mailId, detail: { stored: secrets.stored.map((x) => x.name), refused: secrets.refused.map((x) => x.name), resumed: secrets.resumed.length } });
    return { mailId, outcome: "SECRET_STORED", employeeId: null, taskId: null, reply: secrets.line, messageId, signer: "Simone" };
  }

  /*
   * R8/R20 — A REPLY TO A STOPPED TASK TAKES THE DOOR IT NAMES, FIRST. The notice's subject carries
   * `[tsk_…]`; "try again", "drop it", a short yes, or her answer act on that task whoever owns it.
   */
  /*
   * ─── THE JOB CODE COMES FROM THE THREAD, NOT THE SUBJECT (22 Oct 2026) ─────
   *
   * Her emails no longer carry `[rc_…]` / `[tsk_…]` / `[dd_…]` / `[cw_…]` / `[kml_…]` where she can
   * see them (src/shared/boss/mail/plain.mjs). The code is recorded against the Message-ID of the
   * email that carried it (`boss_mail_refs`), and her client quotes that id back in References, so
   * it is read here and handed to every lane below as the bracketed tail their readers already
   * accept. A code she typed or kept in the subject still wins: it is already in the text.
   */
  const chainRefs = await refsForChain(env.DB, chain);
  // No thread we know: the REF code she kept in the subject (or typed) finds the job (owner, 7 Nov 2026).
  const origin = read?.readable ? forwardedOrigin(read.readable) : null;
  const herSubject = herSubjectOf(subject, origin ? (origin.subject ? decodeHeader(origin.subject) : "") : null);
  const writtenByOwner = herWords(read?.readable ?? "");
  const directVerified = !origin && !/^(?:fw|fwd)\s*:/i.test(subject) && !viaConsole && cloudflareChecked &&
    /;\s*dkim\s*=\s*pass\b/i.test(authentication) && /;\s*spf\s*=\s*pass\b/i.test(authentication);
  /*
   * THE FIRST READ COMES FIRST (her rulings 9 Dec 2026: "Claude reads every partner email first, nothing acted on before
   * that" for Boss OS mail too, and "simone at boss"). Simone reads her email on the model plan's `first_read` chain
   * (Claude first, never a free model for this persona read; a plain read if Simone's has any problem) before anything is done with it:
   * no stop, cover, list, brain, card, reply or job acts above this line, and every door below uses this one read. Only
   * the secret door runs earlier, so a pasted key never reaches any model. No lane could read it: nothing below acts on
   * keywords; the email goes to Simone's own Claude seat on the Mac (the chain's first lane) with one plain note to her.
   */
  const isReply = isReplyMessage({
    subject, inReplyTo: message.headers.get("in-reply-to"), references: message.headers.get("references"),
  });
  const attached = (parsed?.mail?.attachments ?? []).map((a) => a.filename ?? "").filter(Boolean);
  // Our own mail about something said by voice, sent back to us: the quoted note is lifted off before the read, so
  // what she has not confirmed can never come back as her ask.
  const recordings = parsed && !oversize ? recordingsIn(parsed) : [];
  const spokenReply = parsed && !oversize && !attached.length && !recordings.length && repliesToSpokenMail(subject);
  const outside = spokenReply ? outsideQuote(read?.readable ?? "") : "";
  const reading = await emailReading(env, {
    subject: herSubject, her: writtenByOwner, own: outside || ownWords(read?.readable ?? ""), readable: read?.readable ?? "", files: attached,
    roster, now, mailId, oversize, isReply, chief: roster,
  });
  const firstOut = await reading.read();
  if (firstOut?.brief) await clearOutage(env.DB);

  /*
   * HER VOICE NOTES GO TO SIMONE (#806 review, finding 2). A recording's words can only be heard by Whisper, a Worker
   * model, and no Worker model hears her mail before Claude reads it ("archives an attachment without invoking a Worker
   * model before Simone claims the mail", #582). So an email carrying one is never acted on here, on its typed words or
   * on a transcript: Simone's seat hears it (`read_mail_material`) and reads it whole. Her own reply follows.
   */
  // Any words of hers (typed, or only in the subject) with no Claude read: nothing below acts; Simone's seat has it.
  const carriesWords = Boolean((writtenByOwner || read?.readable || bareSubject(herSubject)).trim());
  const unread = (carriesWords && !oversize && !firstOut?.brief) || recordings.length > 0;
  // Claude answered and found nothing to act on: a read, not an outage; her note says so plainly.
  const readNothing = !recordings.length && unread && (firstOut?.tried ?? []).some((t) => t.endsWith(": listed nothing"));
  const operatingStop = directVerified ? await readOperatingStop(env, writtenByOwner) : null;
  if (operatingStop === "unread") said.stopUnread = true;
  else if (operatingStop !== null) {
    const done = operatingStop === "confirm" ? null : await setOperatingStop(env, operatingStop, now);
    const acknowledgement = done === null
      ? `Nothing is paused yet. Reply “${STOP_CONFIRM_WORDS}” to pause every agent and job in Boss OS, your morning email included, until you say resume.`
      : done.stopped ? `Boss OS operations are paused.${done.stillStopping ? ` ${STILL_STOPPING}` : ""}` : "Boss OS operations can resume.";
    await finish({ outcome: "OWNER_OPERATING_STOP", why: acknowledgement, objectKey, reply: acknowledgement });
    return { mailId, outcome: "OWNER_OPERATING_STOP", employeeId: null, taskId: null, reply: acknowledgement, messageId, signer: "Simone" };
  }
  // A model reads whether her own direct words ask Simone to cover spry.vc or West Peek mail, and until
  // when; code keeps the fixed inbox list, the seven-day cap and the checks in `directVerified`.
  const sickDay = directVerified ? await readSickDayAsk(env, writtenByOwner, now) : { kind: "none" as const };
  if (sickDay.kind === "grant") await enableSickDay(env, { address: sickDay.address, until: sickDay.until }, now);
  // An email that is only the cover ask is answered here; one that asks for more goes on to Simone,
  // who now has the inbox for what it asks (her ruling, 25 Nov 2026).
  if (sickDay.kind !== "none" && !sickDay.alsoAsks) {
    const acknowledgement = sickDay.reply;
    await finish({ outcome: "OWNER_GOOGLE_ACCESS", why: acknowledgement, objectKey, reply: acknowledgement });
    return { mailId, outcome: "OWNER_GOOGLE_ACCESS", employeeId: null, taskId: null, reply: acknowledgement, messageId, signer: "Simone" };
  }
  const ownerText = `${herSubject}\n${writtenByOwner}`;
  const recordedRefs = chainRefs.refs.length ? chainRefs : await refsForCode(env.DB, ownerText);
  const typedRefs = refsIn(ownerText);
  // A code in a new request can be something she wants Simone to look up. Only a
  // recorded code can route an answer around Simone to an existing reply handler.
  const knownRefs = typedRefs.length
    ? (await env.DB.prepare(`WITH requested(id) AS (SELECT value FROM json_each(?))
        SELECT id FROM requested r WHERE
           EXISTS (SELECT 1 FROM tasks WHERE id = r.id)
        OR EXISTS (SELECT 1 FROM repo_changes WHERE id = r.id)
        OR EXISTS (SELECT 1 FROM duty_drafts WHERE id = r.id)
        OR EXISTS (SELECT 1 FROM boss_commands WHERE id = r.id)
        OR EXISTS (SELECT 1 FROM comment_watch_digests WHERE id = r.id)
        OR EXISTS (SELECT 1 FROM kdp_mail_log WHERE id = r.id)`)
      .bind(JSON.stringify(typedRefs)).all<{ id: string }>()).results.map(({ id }) => id)
    : typedRefs;
  const explicitRefs = [...recordedRefs.refs, ...knownRefs];
  // An older prospect draft can be addressed by its exact reference after thread headers are lost.
  if (!explicitRefs.length) {
    const templateId = templateIdIn(writtenByOwner);
    const existing = templateId && await env.DB.prepare(`SELECT id FROM prospect_templates WHERE id = ?`).bind(templateId).first();
    if (existing) explicitRefs.push(templateId);
  }
  // Older duty replies can carry only the original request's Message-ID, with no visible draft code.
  const linkedArrival = !explicitRefs.length && chain.length
    ? await env.DB.prepare(`SELECT command_id FROM boss_inbound_mail
       WHERE message_id IN (${chain.map(() => "?").join(",")}) AND authorised = 1
       AND (command_id IS NOT NULL
         OR (outcome NOT IN ('SIMONE_QUEUED', 'DUPLICATE', 'RECEIVED') AND (task_id IS NOT NULL OR outcome = 'NEEDS_CLARITY'))
         OR EXISTS (SELECT 1 FROM duty_drafts d WHERE d.mail_id = boss_inbound_mail.id
           AND d.request_message_id = boss_inbound_mail.message_id))
       ORDER BY received_at DESC LIMIT 1`)
      .bind(...chain).first<{ command_id: string | null }>()
    : null;
  if (linkedArrival?.command_id) explicitRefs.push(linkedArrival.command_id);
  // The author’s original mail can be the only reference her client keeps. An existing repo
  // thread still reaches its own approval/redo door after Simone hands the work to Danielle.
  if (!explicitRefs.length && chain.length) {
    const change = await changeFromReplyChain(env, chain, sender);
    if (change) explicitRefs.push(change.id);
  }
  const threadRefs = { ...recordedRefs, refs: [...new Set(explicitRefs)] };
  const laneTail = refTail(threadRefs.refs.filter((r) => !ownerText.toLowerCase().includes(r)));
  // No new work from our own mail about a spoken note only when nothing is left outside the quote, or the first read
  // answered and found nothing of hers there. A read that could not answer falls through: held for Simone, unread.
  // A read that answers with nothing decided is a brief with every list empty; one that lists nothing at all, or only
  // pasted lines, is turned away by name. A read that listed something it could not quote from her is unsure: kept.
  const b = firstOut?.brief;
  const tried = firstOut?.tried ?? [];
  const foundNothing = b
    ? !b.asks.length && !b.holds.length && !b.questions.length && !b.unclear.length && !b.outside && !decides(b.decision) && !b.unproven && !Object.keys(b.checks ?? {}).length
    : tried.some((t) => t.endsWith(": listed nothing") || t.endsWith(": listed only what she pasted")) && !tried.some((t) => t.endsWith(": no line quoted her"));
  if (spokenReply && (!outside || foundNothing)) {
    const next = "Confirm or close the quoted note under Tell Simone, or reply with what you want done.";
    const reply = outside
      ? `Nothing new was opened. I read your reply and found nothing in it to do:\n\n“${clipped(outside)}”\n\n${next}`
      : `Nothing new was opened. Your reply holds only the quoted note. ${next}`;
    await finish({ outcome: "QUOTED_VOICE_NOTE", why: reply, employeeId: SIMONE, objectKey, reply });
    return { mailId, outcome: "QUOTED_VOICE_NOTE", employeeId: SIMONE, taskId: null, reply, messageId, signer: "Simone" };
  }
  // A thread explicitly held by the owner is still her work. Keep the reply with that task
  // before opening a new Simone run. Only the authenticated words above the quote are appended.
  if (writtenByOwner) {
    const held = await takenOverJob(env, chain, sender);
    if (held) {
      await addToTakenOver(env, held, { own: writtenByOwner, mailId, now });
      const reply = takenOverReply(held);
      await finish({ outcome: "TAKEN_OVER_NOTED", why: reply, taskId: held.id, employeeId: SIMONE, objectKey, reply });
      return { mailId, outcome: "TAKEN_OVER_NOTED", employeeId: SIMONE, taskId: held.id, reply, messageId, signer: "Simone" };
    }
  }
  const simoneThread = !linkedArrival && (chain.length || threadRefs.refs.length)
    ? await env.DB.prepare(`SELECT t.id, json_extract(t.input, '$.body') AS request,
         json_extract(t.output, '$.text') AS reply
       FROM tasks t
       JOIN boss_inbound_mail m ON m.task_id = t.id AND m.authorised = 1 AND m.outcome = 'SIMONE_QUEUED'
       WHERE m.from_addr = ? AND (
         m.message_id IN (SELECT value FROM json_each(?))
         OR t.id IN (SELECT value FROM json_each(?))
       ) AND (SELECT COUNT(*) FROM json_each(?) WHERE value <> t.id) = 0
       ORDER BY m.received_at DESC LIMIT 1`)
      .bind(sender, JSON.stringify(chain), JSON.stringify(threadRefs.refs), JSON.stringify(threadRefs.refs))
      .first<{ id: string; request: string; reply: string | null }>()
    : null;
  // Direct list edits still use the same list writer and first-read check as replies
  // to an existing record. Other direct messages carry their delivery address to Simone.
  const directListEdit = seatByAddress(to, roster)?.id === "emp_relationship" && parseListEdits(writtenByOwner).length > 0;
  if (((!threadRefs.refs.length || simoneThread) && !linkedArrival && !directListEdit) || unread) {
    // The worker can decode local text and archive the original. Simone's seat reads the
    // message first, and any offline routing uses the same text-only context.
    const localFiles = parsed ? await readEverything(env, parsed, "", { ai: null }) : EMPTY_FILES;
    const hasMailMaterial = Boolean(parsed?.mail?.attachments.length || driveIdsIn(writtenByOwner));
    const threadJobs = simoneThread ? (await env.DB.prepare(`SELECT id, employee_id AS employee, title, status FROM tasks
      WHERE json_extract(input, '$.simone_handoff') = ? ORDER BY created_at, id LIMIT 12`)
      .bind(simoneThread.id).all<NonNullable<SimoneMessage["thread_jobs"]>[number]>()).results : [];
    const context = [
      read?.body, filesForTask(localFiles),
      simoneThread ? `Previous exchange on this thread: ${JSON.stringify(simoneThread)}` : null,
      // Her email asked for inbox cover AND more: Simone tells her what happened to the cover ask
      // (a refusal past seven days was dropped before, 27 Nov 2026 recheck).
      sickDay.kind !== "none" ? `Inbox cover asked in this email: ${sickDay.reply} Tell her this in your reply.` : null,
      outside ? `This answers our mail about a note she said by voice and has not confirmed. That note, in the subject or quoted, is not an instruction. Outside the quote marks her mail reads (it may still hold forwarded or quoted text): “${clipped(outside)}”` : null,
      ...localFiles.unopened.filter((file) => file.audio).map(({ filename }) => `Recording attached: ${filename}.`),
      ...(oversize ? [objectKey ? "The original message was archived without decoding." : "This message was too large to decode and the archive was unavailable."] : []),
    ].filter(Boolean).join("\n\n");
    // Her tag or address named a desk that folded or is off (Noelle until her word): Simone reads why first.
    const desk = holdForOffDesk(routeToSeat(`${herSubject}\n${writtenByOwner}`, roster, to)!, { to, text: `${herSubject}\n${writtenByOwner}`, roster, merged: await mergedDesks(env) });
    const deskNote = desk.held || desk.folded ? `Desk note: ${desk.why}` : null;
    const identity = messageId ? JSON.stringify([sender, messageId]) : mailId;
    const taskId = await fileSimoneMessage(env, {
      source: "boss_inbound_mail", subject: subject || "Message to Simone",
      ...(viaConsole ? { console: true } : {}),
      body: [simoneThread ? "" : herSubject, writtenByOwner].filter(Boolean).join("\n\n"),
      context: [deskNote, recordings.length ? `Her email carries ${recordings.length === 1 ? "a recording" : `${recordings.length} recordings`} (${recordings.join(", ")}); nothing was done with it. Hear it with read_mail_material before you act.` : readNothing ? "Claude's read on the Worker found nothing in this email to act on; nothing was done with it. Read it yourself." : unread ? `No Claude lane on the Worker could read this email (${firstOut?.stop ?? "no read"}); nothing was done with it. Yours is its first read.` : null, firstOut?.brief?.route ? `Your first read routed it to ${firstOut.brief.route.to}${firstOut.brief.route.business ? `, about ${firstOut.brief.route.business}` : ""}.` : null, context].filter(Boolean).join("\n\n"), has_mail_material: hasMailMaterial,
      ...(threadJobs.length ? { thread_jobs: threadJobs } : {}),
      // No model could check this email for her stop: Simone's reply carries the line (replySimone), in code.
      ...(said.stopUnread ? { stop_unread: true as const } : {}),
      mail_id: mailId, from: sender, to, message_id: messageId ?? undefined, reply_chain: chain,
    }, identity, now, { objectKey, brief: firstOut?.brief ?? null });
    if (!taskId) return { mailId, outcome: "DUPLICATE", employeeId: null, taskId: null, reply: null, messageId };
    // The one plain note when no Claude lane could read it here (FIRST_READ_CHAIN_OUT); Simone's own reply follows.
    // One note per outage, not per email (outage.ts): later held emails queue with Simone and say nothing.
    // A reply to a spoken note that no read could answer shows her own words back, every time.
    const shown = outside && unread ? `I could not read your reply yet, so nothing in it is done. It is waiting for me, unread:\n\n“${clipped(outside)}”` : null;
    const heldNote = !shown && !recordings.length && !readNothing && unread && await claimOutageNote(env.DB, now);
    return { mailId, outcome: "SIMONE_QUEUED", employeeId: SIMONE, taskId, reply: shown ?? (recordings.length ? null : readNothing ? FIRST_READ_EMPTY_LINE : heldNote ? FIRST_READ_HELD_LINE : null), messageId, signer: "Simone" };
  }

  const files: FilesRead = parsed ? await readEverything(env, parsed, read?.readable ?? "", { hearRecordings: false }) : EMPTY_FILES;
  parsed = null;
  const voice = { heard: files.heard, failed: files.unopened.filter((u) => u.audio) };
  const unheard = unheardLines(voice.failed);
  const readable = withVoiceNotes(read?.readable ?? "", voice.heard);
  const filesBlock = filesForTask(files);
  const filesNote = gotItLines({ asks: [], files: { ...files, heard: [], read: [], zips: [] } });
  const taskBody = [withVoiceNotes(read?.body ?? "", voice.heard), filesBlock, ...unheard].filter(Boolean).join("\n\n");
  const own = withVoiceNotes(ownWords(read?.readable ?? ""), voice.heard);
  const her = withVoiceNotes(writtenByOwner, voice.heard);

  const trueSubject = origin?.subject ? decodeHeader(origin.subject) : subject;
  const fileNames = [...files.heard.map((h) => h.filename), ...files.read.map((r) => r.filename), ...files.unopened.map((u) => u.filename)];
  const listEdit = reading.listsAt ? await listEditsFromMail(env, her, mailId, now, await reading.listsAt()) : null;
  if (listEdit?.onlyEdits) {
    await finish({ outcome: "LIST_EDITED", why: listEdit.note, objectKey, reply: listEdit.note });
    return { mailId, outcome: "LIST_EDITED", employeeId: null, taskId: null, reply: listEdit.note, messageId, signer: "Monique" };
  }
  /*
   * ─── HER BRAIN EDITS, IN PROSE (31 Oct 2026) ───────────────────────────────
   *
   * "P&P brain: add settled decision …", "time-2-read priorities: 1 … 2 …", "spry brain: set
   * revenue to …". Applied to that brain's section at once, a revision noted "by email", and Simone
   * confirms in the reply. A message that names a brain and a section IS a brain edit: the words
   * under the line belong to it (src/shared/boss/brains/brain.mjs, parseBrainEdits).
   */
  const brainText = own && parseBrainEdits(own).length ? own : parseBrainEdits(subject.replace(/^((re|fwd?)\s*:\s*)+/i, "")).length ? subject.replace(/^((re|fwd?)\s*:\s*)+/i, "") : null;
  const brainEdit = brainText ? await brainEditsFromMail(env, brainText, mailId, now) : null;
  if (brainEdit) {
    await finish({ outcome: "BRAIN_EDITED", why: brainEdit.note, objectKey, reply: brainEdit.note });
    return { mailId, outcome: "BRAIN_EDITED", employeeId: null, taskId: null, reply: brainEdit.note, messageId, signer: "Simone" };
  }
  const blockAnswer = readable || subject
    ? await answerBlockFromMail(env, { subject: subject + laneTail, text: readable, mailId, now })
    : null;
  if (blockAnswer) {
    const blockReply = [blockAnswer.note, ...(secrets?.line ? ["", secrets.line] : [])].join("\n");
    await finish({ outcome: "BLOCK_ANSWERED", why: blockAnswer.note, taskId: blockAnswer.taskId, objectKey, reply: blockReply });
    await audit(env.DB, { actor: "boss", lane: "ops", entityType: "inbound_mail", entityId: mailId, action: "block_answered", detail: { task_id: blockAnswer.taskId, door: blockAnswer.door } });
    return { mailId, outcome: "BLOCK_ANSWERED", employeeId: null, taskId: blockAnswer.taskId, reply: blockReply, messageId, signer: "Simone" };
  }

  /*
   * HER "N: …" ON A MORNING DECIDE CARD REACHES THAT CARD (27 Oct 2026), before any command reader
   * or desk sees it: an LP card holds her words as the reply in their thread for her one tap; a
   * task card goes to that task's door; any other card keeps her words. Never a hunt or a new job.
   */
  /*
   * HER PLAIN-WORD COMMANDS TO SIMONE (18 Nov 2026): "drop 2", "drop Ron Brooks", "gate done",
   * "grateful for …", "X is public", a standing rule. Exact whole lines only; never sends or approves
   * (intake/morningReply.ts). Only commands → done here; mixed → acted on, and the rest goes on.
   */
  /*
   * THE FIRST READ DECIDES HER REPLY (owner ruling, 19 Nov 2026). A reply (it names a thread we sent) is read once, here,
   * before any reply door: its DECISION says what her reply means for the plan, preview, Kindle ask or morning card it
   * answers, and the doors below act on it (`readReply(text, read)`, `decideAnswerFromMail`, the morning commands, the LP
   * nudge, the comment digest and the duty draft). A fresh email is read here too when its words carry a command. Their
   * keywords act only
   * when the read gave no decision, logged "first read absent: keyword fallback". The same read is the work's brief below
   * (one read per email), taken at the top of the door on the first_read chain: paid first, then free with names masked (firstRead.ts).
   */
  // Commands and dismissals are read from HER words only (#539 re-check): never from a forward she passes on, on the
  // model's read and on the keyword fallback alike.
  const herOwn = herWords(own);
  const mayCommand = Boolean(herOwn) && (morningCommands(herOwn).commands.length > 0 || nudgeAddressesIn(own).length > 0 || DISMISS_REPLY_RE.test(herOwn));
  const askReply = Boolean((threadRefs.refs.length || message.headers.get("in-reply-to") || mayCommand) && !oversize && (own || readable).trim());
  const replyRead: FirstRead | null = askReply ? await reading.read() : null;
  // No Claude read never reaches here: unread mail went to Simone at the top of the door (the outage keyword path is gone).
  const replyDecision = replyRead?.brief?.decision ?? null;
  const replyHasWork = Boolean(replyRead?.brief && (replyRead.brief.asks.length || replyRead.brief.questions.length || replyRead.brief.unclear.length));
  const morningReply = herOwn ? await morningReplyFromMail(env, { text: herOwn, refs: threadRefs.refs, mailId, now, read: replyDecision, readHasWork: replyHasWork }) : null;
  if (morningReply?.onlyCommands) {
    await finish({ outcome: "MORNING_REPLY", why: morningReply.note, employeeId: "emp_chief", objectKey, reply: morningReply.note });
    return { mailId, outcome: "MORNING_REPLY", employeeId: "emp_chief", taskId: null, reply: morningReply.note, messageId, signer: "Simone" };
  }
  const decideAnswer = own
    ? await decideAnswerFromMail(env, { text: own, refs: threadRefs.refs, subject, mailId, now, read: replyDecision })
    : null;
  if (decideAnswer) {
    const decideReply = [decideAnswer.note, ...(morningReply?.note ? [morningReply.note] : []), ...(secrets?.line ? ["", secrets.line] : [])].join("\n");
    await finish({ outcome: decideAnswer.outcome, why: decideAnswer.note, taskId: decideAnswer.taskId, employeeId: "emp_chief", objectKey, reply: decideReply });
    return { mailId, outcome: decideAnswer.outcome, employeeId: "emp_chief", taskId: decideAnswer.taskId, reply: decideReply, messageId, signer: "Simone" };
  }

  /*
   * HER "NUDGE <their address>" SENDS THE ONE LP NUDGE (4 Nov 2026). The Decide card's nudge had no
   * send button; she typed the ask, triage gave "send this email" to research, and research wrote a
   * page. An email of hers with the word "nudge" and the address of someone on the LP tracker is the
   * whole job: the fixed nudge goes in their thread and they are marked nudged (lp/nudge.ts).
   */
  const nudge = own ? await nudgeFromWords(env, own, now, fetch, { read: replyDecision, mailId }) : null;
  if (nudge) {
    const nudgeReply = [nudge.note, ...(secrets?.line ? ["", secrets.line] : [])].join("\n");
    await finish({ outcome: "LP_NUDGE", why: nudge.note, employeeId: "emp_relationship", objectKey, reply: nudgeReply });
    return { mailId, outcome: "LP_NUDGE", employeeId: "emp_relationship", taskId: null, reply: nudgeReply, messageId, signer: "Monique" };
  }

  /*
   * "HAVE AN AGENT RUN A DRIP CAMPAIGN TO THESE PEOPLE" (owner, 8 Nov 2026: "if i emailed this to
   * boss@ i need them to take this and do it end 2 end"). Before this lane, triage split her pasted
   * contact list by keyword: the list to Danielle ("matched repo"), a best-use line to the systems
   * desk, and Monique, who runs outreach, never saw it. A campaign ask, or "hold these orgs for
   * later", is Monique's whole job (outreach/campaign.ts), decided by rule before any desk or model.
   */
  const campaign = own ? await campaignFromMail(env, { text: own, subject: trueSubjectOf(readable, subject), mailId, messageId: messageId || null, now, viaConsole }) : null;
  if (campaign) {
    const campaignReply = [campaign.reply, ...(filesNote.length ? ["", ...filesNote] : []), ...(secrets?.line ? ["", secrets.line] : [])].join("\n");
    await finish({ outcome: campaign.outcome, why: `Monique took it by rule: ${campaign.outcome.toLowerCase().replace(/_/g, " ")}${campaign.campaignId ? ` ${campaign.campaignId}` : ""}.`, employeeId: "emp_relationship", objectKey, reply: campaignReply });
    await audit(env.DB, { actor: "boss", lane: "ops", entityType: "inbound_mail", entityId: mailId, action: "campaign", detail: { outcome: campaign.outcome, campaign_id: campaign.campaignId } });
    return { mailId, outcome: campaign.outcome, employeeId: "emp_relationship", taskId: null, reply: campaignReply, messageId, signer: "Monique" };
  }

  const command = await commandFromMail(env, { text: writtenByOwner, refs: threadRefs.refs, now });
  if (command) {
    if (command.commandIds.length === 1) await env.DB.prepare(`UPDATE boss_inbound_mail SET command_id = ?, thread_id = ? WHERE id = ?`).bind(command.commandIds[0], command.commandIds[0], mailId).run();
    const commandReply = [command.reply, ...(filesNote.length ? ["", ...filesNote] : []), ...(secrets?.line ? ["", secrets.line] : [])].join("\n");
    await finish({ outcome: "COMMAND_REPLY", why: command.reply, employeeId: SIMONE, objectKey, reply: commandReply });
    return { mailId, outcome: "COMMAND_REPLY", employeeId: SIMONE, taskId: null, reply: commandReply, messageId, signer: "Simone" };
  }

  // R19 — a standing instruction rides on every run.
  const constraints = standingConstraintsIn(own);
  const constraintsAdded = constraints.length ? await recordConstraints(env, constraints, "email", mailId) : 0;
  const constraintNote = constraints.length
    ? `Standing rule${constraints.length === 1 ? "" : "s"} noted for every employee from now on: ${constraints.join(" · ")}${constraintsAdded < constraints.length ? " (some were already on record)" : ""}.`
    : null;
  // R12 — a deadline in her words rides on the task and is stated to the employee.
  // A start she named ("tomorrow … after 9am") holds the work until then, and a deadline before that
  // start is not hers (1 Nov 2026: a past-tense "today" made a Monday job URGENT on Sunday).
  const { notBefore } = reading;
  // Read inside the guard below (the model is asked only there); the words' deadline until then.
  let due = reading.dueFound ? heldDue(reading.dueFound, notBefore) : null;
  const notBeforeMs = notBefore ? Date.parse(notBefore.at) : null;

  const haystack = `${subject}\n${own}`;
  // A folded desk reaches the seat it merged into; a desk that is off (Noelle until her word) goes to Simone with
  // a note (holdForOffDesk). Nothing below may hand the work back to an off desk: `routable` leaves them out.
  const route = holdForOffDesk(routeToSeat(haystack, roster, to)!, { to, text: haystack, roster, merged: await mergedDesks(env) });
  const routable = roster.filter((s) => !offDesk(s.name));

  /*
   * ─── "ROUTE THIS TO WHOMEVER SHOULD HANDLE THIS" ──────────────────────────
   *
   * Her words, 12 September 2026, on a message asking for a seller of $1B+ of OpenAI shares. It
   * carried no tag, so it DEFAULTED to the Chief of Staff and stopped there — because nothing in
   * this system had ever been able to hand work to a colleague. The only statement anywhere that
   * changes `tasks.employee_id` lives inside employee merge.
   *
   * BY RULE, AND BEFORE ANY MODEL. The obvious implementation is to ask a model which desk should
   * take it, and that is exactly what already failed: the same message produced "Routing: Route to
   * Customer Service Team." A model picking the seat is the defect, not the fix.
   *
   * It only moves work OFF THE HOLDING DESK. A tag she typed is a decision she made and this may
   * never overrule it; an untagged message is a routing decision nobody has made yet, and this
   * completes it. The department is looked up in the roster that was just read from D1, so the
   * seat list stays derived — an empty department leaves the message exactly where it was.
   */
  let handoffNote: string | null = null;
  const handoff = handoffFor({
    text: own, subject: trueSubject, fromDepartment: deskOf(route.seat),
    outcome: route.outcome,
  });
  // Work held for an off desk stays with Simone: no rule moves it on.
  if (handoff && !route.held) {
    const seat = seatInDepartment(routable, handoff.department);
    if (seat && seat.id !== route.seat.id) {
      handoffNote =
        `${route.seat.name} handed this to ${seat.name} (${seat.role}) on arrival, because `
        + `${handoff.why}. Matched on: ${handoff.matched.join(", ")}. No model was asked.`;
      route.seat = seat;
      route.why = `${route.why} ${handoffNote}`;
      await audit(env.DB, {
        actor: "boss", lane: seat.lane, entityType: "inbound_mail", entityId: mailId,
        action: "handed_off",
        detail: { to_employee: seat.id, department: handoff.department, matched: handoff.matched, by: "rule" },
      });
    }
  }

  /*
   * ─── HER BOOK, BY THE VERB SHE TYPED ───────────────────────────────────────
   *
   * A verb is explicit and therefore BINDING BOTH WAYS: it files when it can, and when it cannot it
   * says so and stops. What it must never do is fall through to the generic model path, which is
   * exactly what happened to "#Monique - Please add searching for buyers of Databricks…" — a message
   * that was not a book, was not recognised as anything else either, and came back as a paragraph of
   * invention sitting in her approval queue.
   *
   * The no-verb path below is UNCHANGED, deliberately: she has been told a full priced book to
   * `#monique` files, and a convention that breaks the thing somebody was just told to do is worse
   * than the gap it closes.
   */
  /*
   * ─── "FIND ME A SELLER OF $1B+ OPENAI" BECOMES A REAL HUNT ────────────────
   *
   * `scripts/ops/buyer-hunt.mjs` has taken `--asset`, `--size` and (now) `--side` all along, and was
   * reachable from exactly one place: `npm run capital:buyers`, typed by hand. Nothing connected her
   * sentence to it. So the request sat as a paragraph on a card and the search never ran.
   *
   * The asset, the size and the SIDE are parsed deterministically and written onto the task as
   * `input.hunt`, which is the exact argument list the script takes. `buyer-hunt.mjs --from-boss`
   * picks those up on her Mac, where the SEC calls and her own ledger actually live. A Worker cannot
   * do this work — it is EDGAR full-text search plus ~/.boss-os/capital — and pretending otherwise
   * is how a feature comes to exist and never run.
   *
   * IT REFUSES RATHER THAN GUESSES. No side, no asset or no size means no `hunt` key and the message
   * is ordinary work on the right desk. A hunt queued against an asset nobody named would be a real
   * search run over nothing, reported as a quiet week.
   */
  const hunt = deskOf(route.seat) === "relationships"
    ? huntRequestIn(`${trueSubject}\n${own}`)
    : null;

  /*
   * ─── "PLEASE CLOSE OUT THE KDP UPLOAD ISSUE" IS A STATE CHANGE, NOT A PROMPT ──
   *
   * 14 September 2026, 09:27, in reply to a watcher email about a block that had cleared two days
   * earlier. The message routed to Simone and then went to a model, which wrote "The KDP upload
   * issue is now closed" into her approval queue while `owned_deliverables.del_kdp_publication`
   * stayed `blocked` — and the Wednesday run would have emailed her about it again. Understood by a
   * model, applied by nothing.
   *
   * So a close verb beside the name of ONE open deliverable the routed seat owns stops that
   * deliverable, here, by rule, with her sentence as the reason — before any model sees the message.
   * Two candidates is a question, not a guess. It is the seat's own register that is searched, so
   * telling Simone to close something can never close Monique's work.
   */
  let closedNote: string | null = null;
  let closeQuestion: string | null = null;
  if (route.outcome !== "AMBIGUOUS" && (readable || subject)) {
    const owned = await env.DB
      .prepare(`SELECT id, name FROM owned_deliverables WHERE employee_id = ? AND state IN ('open','blocked') ORDER BY created_at`)
      .bind(route.seat.id)
      .all<{ id: string; name: string }>();
    const close = closeDirectiveFor({ subject: trueSubject, text: own, deliverables: owned.results ?? [] });
    if (close && "ambiguous" in close) {
      const names = (owned.results ?? []).filter((d) => close.ambiguous.includes(d.id)).map((d) => `"${d.name}"`);
      closeQuestion =
        `You asked ${route.seat.name} to close something, and more than one of her open commitments fits: ${names.join(" and ")}. ` +
        "Nothing was closed. Reply with the one you mean, in its own words, and it will be.";
    } else if (close) {
      const stopped = await stopDeliverable(env, { id: close.id, reason: close.reason, via: "mail", mailId, now });
      if (stopped) {
        closedNote =
          `Closed "${close.name}" (${close.id}) on your instruction — it was ${stopped.from}, and it is now stopped with your ` +
          `reason on the record: "${close.reason}". It will not be chased again and it leaves Today's alerts. ` +
          "Nothing else was opened from this message; if there was more in it to do, send that on its own.";
      }
    }
  }

  let bookNote: string | null = null;
  let bookFailure: string | null = null;
  const directive = readable || subject ? bookDirectiveFor(route, subject, readable) : null;
  if (directive) {
    const result = await applyBookDirective(env, directive, mailId, now);
    if (result.failed) bookFailure = result.note;
    else bookNote = result.note;
  } else if (own && route.outcome !== "AMBIGUOUS" && looksLikeBook(route, own)) {
    /*
     * NOT A BLOCKER ON THIS PATH. She did not ask for a book operation here — this branch GUESSED
     * that she meant one — so a refusal is something to tell her about while the message still
     * becomes ordinary work. Only an explicit verb earns the right to stop the message.
     */
    const stored = await storeLiveBook(env, { text: own, mailId, now });
    bookNote = stored.note;
  }

  /*
   * THE MESSAGE BECOMES WORK THROUGH `admitTask`, THE ONE INTAKE PATH.
   *
   * Not a bespoke insert. `tasks/admit.ts` exists precisely because a second intake path was
   * written once, skipped classification and the queue, and produced a duty that fired on time
   * every morning and never once ran. A task created by this mailbox has to be indistinguishable
   * from one she typed on the Tasks page, or it inherits that bug by construction.
   */
  /*
   * ─── IF SHE CANNOT BE UNDERSTOOD, SHE IS ASKED — BEFORE ANYTHING IS MADE ──
   *
   * Owner, 11 September 2026: "can u make it so that if simone doesnt understand something she
   * emails back for clarity". The rules live in `shared/boss/intake/clarify.mjs`, which says where
   * the line is drawn and why it is drawn there; what matters HERE is the position of this block —
   * above `admitTask`, so no model ever sees a message that could not be understood. A question
   * asked after the fact, beside an invented answer, is worse than either on its own.
   *
   * A REPLY IS NEVER QUESTIONED, which is what makes this terminate. Her answer routes as ordinary
   * work, and it also CLOSES the question it answers, a few lines further down.
   * (`isReply` is decided once, above, where her words are read.)
   */
  /*
   * ─── UNREAD IS NOT EMPTY ───────────────────────────────────────────────────
   *
   * The oversize path deliberately does not parse, so `readable` is `""` — and `clarificationFor`
   * read that as "a tag and no instruction", returned `nothing_to_act_on`, and the `!question`
   * guard below then gated out the whole `admitTask` block INCLUDING the oversize branch a few lines
   * down that exists to open a card anyway. Two correct-looking rules cancelling each other out:
   * the message was stored in R2, recorded in `boss_inbound_mail`, and produced no work at all.
   *
   * `unread` is the distinction. A message nobody could read has something to act on by definition
   * — the R2 key is the handle — and asking "what would you like me to do?" about a message she
   * plainly wrote is the most insulting question this system can send.
   */
  /*
   * ─── HER REPLY TO DANIELLE'S PLAN IS THE APPROVAL, AND IT OPENS NO NEW WORK ─
   *
   * Plan B, 20 Sep 2026. The plan email put `[rc_…]` in its subject; a message on Danielle's desk
   * that carries the token is her answer to that plan. `answerFromMail` records the reply on the
   * `repo_changes` row and moves it to `build` — the Mac lane claims it from there — and the reply
   * she gets says so. Nothing is admitted: the task already exists, and a second card for "yes, go"
   * is exactly the paragraph-in-the-approval-queue shape this mailbox keeps refusing.
   *
   * BELOW THE REFUSAL, DELIBERATELY. This runs only for a message that is hers and DMARC-proven,
   * because the recorded answer is one of the two facts land-on-green rests on.
   * `validate:repo-lane` pins that this call sits after the `!authorised` return.
   */
  // The chain her client keeps: a reply with no token still lands on the change it answers.
  const replyChain = isReply
    ? ((`${message.headers.get("references") ?? ""} ${message.headers.get("in-reply-to") ?? ""}`).match(/<[^>]+>/g) ?? []).slice(0, 20)
    : [];
  const planAnswer = route.outcome !== "AMBIGUOUS"
    ? await answerFromMail(env, { seatId: route.seat.id, subject: trueSubject + laneTail, text: readable, mailId, now, sender, replyChain, read: replyDecision?.reply ?? null })
    : null;
  /*
   * HER WORD ON A COMMENT DIGEST, the same way: `[cw_…]` in the subject names the digest Monique
   * sent; her numbered lines (or `your call`) become instruction rows, and the Mac's `act` half
   * reads nothing else. Below the refusal for the same reason as the plan answer — an instruction
   * row is what lets a comment be hidden or answered as the channel.
   * `validate:comment-act-instructed` pins that this call sits after the `!authorised` return.
   */
  const commentAnswer = !planAnswer
    ? await answerCommentWatchFromMail(env, { sender, subject: trueSubject + laneTail, text: readable, mailId, now, read: replyDecision })
    : null;
  /*
   * HER WORD ON A KINDLE PROBLEM, the same way: `[kml_…]` names the item Simone asked about
   * (`owner_ask`); "approved" — or her own wording — goes on the row and her next run executes it.
   */
  const kdpAnswer = !planAnswer && !commentAnswer
    ? await answerKdpFromMail(env, { sender, subject: trueSubject + laneTail, text: readable, mailId, now, read: replyDecision?.reply ?? null })
    : null;
  /*
   * HER "dismiss <code>" ON A MATCH (owner, 25 Oct 2026): the five letters on the trade's card. The
   * same row the card's button and the one-tap link write; nothing is admitted. Below the refusal,
   * like every other answer: a dismissal changes what her screens and email show.
   */
  const dismissAnswer = !planAnswer && !commentAnswer && !kdpAnswer
    // …and her numbered answer to the prospect-email card ("5: try again"), the same way (25 Oct 2026).
    ? (await dismissFromMail(env, herOwn, now, replyDecision, mailId)) ?? (await prospectTemplateFromMail(env, herOwn, now, morningDayOf(threadRefs.refs), mailId, replyDecision))
    : null;

  // Replies can still decide a saved duty draft through the Inbox approval record.
  const dutyAnswer = planAnswer || commentAnswer || kdpAnswer || dismissAnswer ? null : await answerDutyFromMail(env, {
    roster, subject: trueSubject + laneTail, text: readable, mailId, now, sender, read: replyDecision?.reply ?? null,
    inReplyTo: message.headers.get("in-reply-to"), references: message.headers.get("references"),
  });
  /*
   * HER RULING ON A DUTY SHE ALREADY HAS (1 Nov 2026): "change Camille's Marketplace listings duty …"
   * changes THAT duty (its instructions, or the code that runs it), never a research page that says
   * "done" over nothing. Below the refusal for the same reason as the two doors above.
   */
  const dutyEdit = planAnswer || commentAnswer || kdpAnswer || dismissAnswer || dutyAnswer ? null : reading.duty ? await editDutyFromMail(env, {
    // Her own words only: a pure forward's text is someone else's (#514 review).
    roster, subject: herSubject, text: her, mailId, now, sender, found: reading.duty, shared: reading.dutyAt ? await reading.dutyAt() : undefined,
  }) : null;
  const dutyNote = dutyAnswer ?? dutyEdit;

  let question = bookFailure || closedNote || planAnswer || commentAnswer || kdpAnswer || dismissAnswer || dutyNote ? null : clarificationFor({
    subject: trueSubject, body: readable, department: deskOf(route.seat),
    seatName: route.seat.name, tag: route.tag, isReply, bookFiled: Boolean(bookNote),
    hasVerb: Boolean(directive), forwarded: Boolean(origin?.from), unread: oversize,
  });
  // A short email the read found an ask in ("call Ron") is not "nothing to act on": the read wins over the word count.
  // Only a read the email already had: the guard is never the thing that calls the model.
  if (question?.reason === "nothing_to_act_on" && (await reading.readSoFar())?.brief?.asks.length) question = null;

  /*
   * HER ANSWER CLOSES THE QUESTION. Matched on the Message-ID her own client put in `References`,
   * so "she has been asked something and has not answered" is arithmetic over rows rather than a
   * hope. Without this the Today alert would nag at questions she replied to the same hour.
   */
  if (isReply) {
    const chain = `${message.headers.get("references") ?? ""} ${message.headers.get("in-reply-to") ?? ""}`;
    const ids = (chain.match(/<[^>]+>/g) ?? []).slice(0, 20);
    if (ids.length) {
      const marks = ids.map(() => "?").join(",");
      await env.DB.prepare(
        `UPDATE boss_inbound_mail SET answered_at = ?
          WHERE outcome = 'NEEDS_CLARITY' AND answered_at IS NULL AND message_id IN (${marks})`,
      ).bind(now, ...ids).run().catch(() => undefined);
    }
  }

  // A ruling on a fixed-step duty opened Danielle's change: that is this mail's job.
  let taskId: string | null = dutyEdit?.taskId ?? null;
  let admitFailure: string | null = null;
  /*
   * A FAILED VERB OPENS NO WORK, AND THAT IS THE WHOLE POINT OF THE VERB.
   *
   * `apr_m26zq5praheyw251` is what the other branch produces: an unreadable book instruction handed
   * to a language model, which obliges with a paragraph about "managing a meeting or interaction
   * with a superior" and lands in her approval queue as though it were a considered answer. She now
   * gets a reply that says what could not be read, and nothing is invented on top of it.
   */
  /*
   * A VERB THAT WORKED IS ALREADY THE WHOLE JOB. Filing the book IS the work; handing the same text
   * to a language model afterwards produces an "output" about an inventory that is already stored,
   * and that output lands in her approval queue asking her to bless a paragraph nobody needed.
   * Confirmed the hard way while commissioning this: `#monique book` filed her seven lots correctly
   * and left `apr_m296y5wq65e3s6va` sitting in her queue titled "book".
   *
   * The no-verb path still opens a task, deliberately — there she wrote a message that HAPPENED to
   * be a book, and the message may well have been asking for something as well.
   */
  // A close she asked for, like a book verb that worked, is the whole job: nothing goes to a model.
  const filedByVerb = Boolean(directive && bookNote) || Boolean(closedNote) || Boolean(closeQuestion) || Boolean(planAnswer) || Boolean(commentAnswer) || Boolean(kdpAnswer) || Boolean(dismissAnswer) || Boolean(dutyNote);

  /*
   * ─── A REPLY GOES BACK TO THE JOB IT ANSWERS (22 Oct 2026) ────────────────
   *
   * "Every inbound email reaches its existing job or opens one." A reply with no tag, that none of
   * the lanes above claimed, used to land on Simone as a brand-new task with no link to the work it
   * answered. Now its thread is read — the References chain first (her client carries the Message-ID
   * of the email that opened the job), then the subject without its Re: — and the reply goes to the
   * seat that holds that job, linked to it.
   */
  /*
   * ONE ROUND, ONE REPLY (15 Nov 2026, service/round.ts). Her reply on the thread of work that is still
   * queued or running joins it: "stop" / "hold" / "wait" holds it, "go" releases it, and anything else
   * is added to the job in progress, so ONE answer covers both emails. It used to open a new job.
   */
  /*
   * A REPLY ON A JOB SHE TOOK OVER IN A SESSION (15 Nov 2026, service/takeover.ts): her words go onto
   * that job word for word and the Got it says it is being handled in a session. Nothing is lost and
   * nothing starts here.
   */
  const takenOver = isReply && own && !filedByVerb && !bookFailure && !closeQuestion ? await takenOverJob(env, replyChain) : null;
  if (takenOver) {
    await addToTakenOver(env, takenOver, { own, mailId, now });
    const tReply = [takenOverReply(takenOver), ...(filesNote.length ? ["", ...filesNote] : []), ...(secrets?.line ? ["", secrets.line] : [])].join("\n");
    await finish({ outcome: "TAKEN_OVER_NOTED", why: `A reply on ${takenOver.id}, which she took over in a session; her words were added to it and nothing was run.`, taskId: takenOver.id, employeeId: route.seat.id, objectKey, reply: tReply });
    return { mailId, outcome: "TAKEN_OVER_NOTED", employeeId: route.seat.id, taskId: takenOver.id, reply: tReply, messageId, signer: "Simone" };
  }
  const steer = isReply && own && !filedByVerb && !bookFailure && !closeQuestion
    ? await steerRound(env, { chain: replyChain, own, mailId, now })
    : null;
  if (steer && steer.outcome !== "JOIN") {
    const steerReply = [steer.note, ...(secrets?.line ? ["", secrets.line] : [])].join("\n");
    await finish({ outcome: steer.outcome, why: steer.note, taskId: steer.taskId, employeeId: route.seat.id, objectKey, reply: steerReply });
    await audit(env.DB, { actor: "boss", lane: "ops", entityType: "inbound_mail", entityId: mailId, action: "round_steered", detail: { outcome: steer.outcome, task_id: steer.taskId } });
    return { mailId, outcome: steer.outcome, employeeId: route.seat.id, taskId: steer.taskId, reply: steerReply, messageId, signer: route.seat.name };
  }
  // Several jobs of the round are still open: her new ask is its own job, answered in the round's ONE reply.
  const joinRound = steer?.outcome === "JOIN" ? steer.round : null;

  let followed: { taskId: string; seat: BossSeat } | null = null;
  if (isReply && route.outcome === "DEFAULTED" && !handoffNote && !filedByVerb && !bookFailure) {
    followed = await jobThisAnswers(env, { replyChain, subject: trueSubject, roster, now });
  }

  /*
   * ─── NO TAG IS THE NORMAL CASE: SIMONE TRIAGES IT (22 Oct 2026) ───────────
   *
   * "i should not have to put an employee name, my main assistant should find out who does it for
   * me." An untagged email that is not a reply to a job is split into its asks and each ask goes to
   * the seat that can execute it (`shared/boss/intake/triage.mjs`). A tag she typed, the name@
   * address she wrote to, and a rule handoff all stay her decision and are never re-triaged.
   */
  let first: FirstRead | null = null;
  let briefBlock: string | null = null;
  // Filled inside the one guarded admission branch below, after the first read (her asks open the jobs).
  let triaged: Array<TriageJob<BossSeat>> = [];
  // A reply to Simone's daily or weekly email ("move the KDP item to Monday") carries the email
  // it answers. Only that email: it is built from Boss OS rows with nothing from the fund, so it
  // is safe as model input; other emails' text stays in boss_mail_refs (LOCAL_ONLY for AI).
  // One string for the whole-message task and every triaged job, so simone@ and boss@ replies keep it.
  const replyingTo = threadRefs.context && threadRefs.refs.some((r) => r.startsWith("yd_")) ? `\n\n${BOSS_REPLY_HEADER}\n${threadRefs.context}` : "";
  const triageTasks: Array<{ job: TriageJob<BossSeat>; taskId: string | null; failure: string | null }> = [];
  // Admitted INSIDE the one guarded admission branch below, never beside it (validate:book-verbs).
  const admitTriaged = async () => {
    const preApproved = preApprovalIn(`${subject}\n${own}`);
    for (const [i, job] of triaged.entries()) {
      // No subject (the Tell Simone box, or a phone email without one): the ask itself is the title.
      const title = strippedSubject(trueSubject)
        ? strippedSubject(trueSubject) + (triaged.length > 1 ? ` (${i + 1} of ${triaged.length})` : "")
        : shortTitle(job.ask, 80) || `Mail from ${sender}`;
      let body = job.text + (filesBlock ? `\n\n${filesBlock}` : "") + (briefBlock ? `\n\n${briefBlock}` : "") + replyingTo;
      // "your call" anywhere in her email pre-approves every job in it.
      if (preApproved && !preApprovalIn(body)) body = `${body}\n\n(Her email said "${preApproved}": pre-approved.)`;
      // Camille's executor is the research page; a question she was handed IS one.
      // Not a Chrome job: that is work in her Chrome, never a page (admitTask reads it, 1 Nov 2026).
      if (job.seat.id === "emp_research" && !job.chrome && !parseResearchPage([title, body])) body = `research: ${body}`;
      try {
        const admitted = await admitTask(env, {
          title, lane: job.seat.lane, employee_id: job.seat.id, not_before: notBeforeMs,
          // One kind is the email's, not each job's: it fills a job's kind only when the email is one job.
          brief: first?.brief ? { ...first.brief, kind: triaged.length > 1 ? null : first.brief.kind ?? null } : null,
          answer_now: true,
          input: {
            source: "boss_inbound_mail", mail_id: mailId, from: sender,
            ...(joinRound ? { round: joinRound } : {}),
            ...(origin?.from ? { forwarded_from: origin.from } : {}),
            subject: trueSubject, tag: null,
            routing: `Simone triaged it: ${job.why}`,
            ...(first ? { first_read: { ...(first.brief ?? {}), reader: first.reader, stop: first.stop, tried: first.tried } } : {}),
            triage: { part: i + 1, of: triaged.length, closest: job.closest },
            ...(job.seat.id === "emp_repo" ? { build_ask: true } : {}),
            ...(due ? { due } : {}),
            ...(notBefore ? { not_before: notBefore } : {}),
            body,
            ...(objectKey ? { raw_message: objectKey } : {}),
          },
        });
        triageTasks.push({ job, taskId: admitted.created ? admitted.task_id : null, failure: admitted.created ? null : admitted.reason ?? "intake refused it" });
        if (admitted.created && admitted.task_id) await recordDriveWatches(env, { text: job.text, taskId: admitted.task_id });
      } catch (err) {
        triageTasks.push({ job, taskId: null, failure: err instanceof Error ? err.message : String(err) });
      }
    }
    taskId = triageTasks.find((t) => t.taskId)?.taskId ?? null;
    const failed = triageTasks.filter((t) => t.failure);
    if (failed.length) admitFailure = failed.map((t) => `${t.job.seat.name}: ${t.failure}`).join("; ");
    if (triaged[0]) route.seat = triaged[0].seat;
    await audit(env.DB, {
      actor: "boss", lane: "ops", entityType: "inbound_mail", entityId: mailId, action: "triaged",
      detail: { jobs: triageTasks.map((t) => ({ employee: t.job.seat.id, task_id: t.taskId, closest: t.job.closest, failure: t.failure })) },
    });
  };
  if (followed) route.seat = followed.seat;

  /*
   * THE FIRST READ (firstRead.ts; Simone on the first_read chain since 9 Dec 2026): the brief of her asks, holds, questions,
   * unclear items and files. It runs BEFORE the split (15 Nov 2026 production dry run: a pasted
   * contact list became two jobs): her asks open the jobs and everything else rides along as their
   * material. This path is a reply on a job the thread already names; new work goes to Simone, whose read routes it.
   * The read was taken at the top of the door, before anything acted; this only uses it.
   */
  if (route.outcome !== "AMBIGUOUS" && !bookFailure && !question && !filedByVerb) {
    // One read per email: the read taken at the top of the door.
    first = await reading.read();
    due = await reading.dueAt();
    briefBlock = first?.brief ? briefForTask(first.brief, first.reader) : first?.stop ?? null;
    triaged = route.outcome === "DEFAULTED" && !route.held && !handoffNote && !followed && Boolean(readable || subject)
      ? triage({ subject: trueSubject, text: own || trueSubject, roster: routable, asks: first?.brief?.asks ?? null })
      : [];
    if (triaged.length) await admitTriaged();
    else try {
      const admitted = await admitTask(env, {
        title: strippedSubject(trueSubject) || shortTitle(readable, 80) || `Mail from ${sender}`,
        lane: route.seat.lane,
        employee_id: route.seat.id,
        not_before: notBeforeMs,
        brief: first?.brief ?? null,
        answer_now: true,
        input: {
          source: "boss_inbound_mail",
          mail_id: mailId,
          from: sender,
          ...(joinRound ? { round: joinRound } : {}),
          ...(origin?.from ? { forwarded_from: origin.from } : {}),
          subject: trueSubject,
          tag: route.tag,
          routing: followed ? `A reply on the thread of ${followed.taskId}, so it went back to ${followed.seat.name}, who holds that job.` : route.why,
          ...(followed ? { follows_task: followed.taskId } : {}),
          ...(handoffNote ? { handed_off: handoffNote } : {}),
          ...(hunt ? { hunt } : {}),
          ...(bookNote ? { live_book: bookNote } : {}),
          ...(due ? { due } : {}),
          ...(notBefore ? { not_before: notBefore } : {}),
          /*
           * `body` IS THE INSTRUCTION. Not the message, not the headers, not the markup — the words.
           * Guarded by `scripts/validate/a-task-body-is-not-a-mime-message.mjs`, which fails on a
           * `Received:` line, a boundary, or a quoted-printable soft break in any captured body.
           */
          body: oversize
            ? `The message is ${(message.rawSize / 1024 / 1024).toFixed(1)}MB and was not read here.${objectKey ? ` The whole of it is kept at ${objectKey}.` : " It could not be stored either — nothing but this card survives it."}`
            : (taskBody || `The message carried no readable text — ${read?.parts ?? 0} MIME part(s) and nothing in any of them.${objectKey ? ` It is kept exactly as it arrived at ${objectKey}.` : ""}`)
              + (briefBlock ? `\n\n${briefBlock}` : "") + replyingTo,
          ...(first ? { first_read: { ...(first.brief ?? {}), reader: first.reader, stop: first.stop, tried: first.tried } } : {}),
          // The original, byte for byte. Re-extractable, and the reason a parser bug is repairable.
          ...(objectKey ? { raw_message: objectKey } : {}),
          ...(read ? { body_format: read.format, mime_parts: read.parts } : {}),
        },
      });
      taskId = admitted.task_id;
      if (!admitted.created) admitFailure = admitted.reason ?? "intake refused it";
      // R21 — a Drive folder named in the ask is watched; files that arrive later load with no new email.
      if (admitted.created && taskId) await recordDriveWatches(env, { text: readable, taskId });
    } catch (err) {
      /*
       * A THROW HERE MUST NOT EAT THE MESSAGE. `admitTask` legitimately throws on a lane mismatch or
       * a retired seat, and any of those would otherwise turn into a silent loss of her mail. The
       * row is written either way and the reply says what happened.
       */
      admitFailure = err instanceof Error ? err.message : String(err);
    }
  }


  // BOOK_NOT_READ is a fourth outcome beside ROUTED / DEFAULTED / AMBIGUOUS: the message arrived,
  // was hers, named a book verb, and could not be carried out. Recorded as its own fact so it is
  // countable rather than hiding inside "routed".
  // CLOSED is a fifth outcome: the message arrived, was hers, named a commitment and stopped it.
  // Recorded as its own fact so a closure is countable rather than hiding inside "routed".
  // PLAN_ANSWERED is its own outcome: her reply resumed (or annotated) a repo change and opened nothing.
  // DUTY_DRAFTED / DUTY_REFUSED / DUTY_CREATED / DUTY_ANSWERED / DUTY_NOT_UNDERSTOOD: the duty lane's
  // own outcomes, so a draft and its answer are countable rather than hiding inside "routed".
  const outcome = bookFailure ? "BOOK_NOT_READ"
    : dutyNote ? dutyNote.outcome
    : planAnswer ? "PLAN_ANSWERED"
    : commentAnswer ? "COMMENT_INSTRUCTED"
    : kdpAnswer ? "KDP_ANSWERED"
    : dismissAnswer ? ("outcome" in dismissAnswer ? String(dismissAnswer.outcome) : "MATCH_DISMISSED")
    : closedNote ? "CLOSED"
      : question || closeQuestion ? "NEEDS_CLARITY"
        : triaged.length ? (taskId ? "TRIAGED" : "NOT_ADMITTED")
          : followed ? (admitFailure ? "NOT_ADMITTED" : "FOLLOWED_UP")
            : admitFailure ? "NOT_ADMITTED" : route.outcome;
  const why = [triaged.length ? `Untagged, so Simone triaged it into ${triaged.length} job(s): ${triaged.map((j) => `${j.seat.name} — ${j.why}`).join(" ")}` : followed ? `A reply on the thread of ${followed.taskId}; back to ${followed.seat.name}.` : route.why,
    ...(planAnswer ? [planAnswer.note] : []),
    ...(commentAnswer ? [commentAnswer.note] : []),
    ...(kdpAnswer ? [kdpAnswer.note] : []),
    ...(dismissAnswer ? [dismissAnswer.note] : []),
    ...(dutyNote ? [headline(dutyNote.note)] : []),
    ...(closedNote ? [closedNote] : []),
    ...(closeQuestion ? [closeQuestion] : []),
    ...(viaConsole ? ["Typed into Boss OS from her own authenticated session, not received over SMTP."] : []),
    ...(first ? [first.brief ? `First read by ${first.reader}: ${first.brief.asks.length} ask(s), ${first.brief.holds.length} hold(s), ${first.brief.questions.length} question(s), ${first.brief.unclear.length} unclear.` : first.stop ?? `No free model gave a first read (${first.tried.join("; ").slice(0, 200) || "none answered"}); the rules read it.`] : []),
    ...(bookNote ? [bookNote] : []),
    ...(question ? [`${route.seat.name} asked you a question instead of starting work. ${question.why}`] : []),
    ...(bookFailure ? [`No work was opened: the book instruction could not be read. ${headline(bookFailure)}`] : []),
    ...(admitFailure ? [`No task was opened: ${admitFailure}.`] : []),
    ...(oversize
      ? [objectKey
        ? `Too large to read here; the whole message is kept at ${objectKey}.`
        : "Too large to read here, and storing it failed — only this row records that it arrived."]
      : objectKey ? [`The message is kept as it arrived at ${objectKey}.`] : []),
  ].join(" ");

  /*
   * SHE ALWAYS GETS AN ANSWER, INCLUDING WHEN IT WORKED.
   *
   * A reply only on failure teaches her to read silence as success — and silence is also what a
   * crashed handler produces, so the two become indistinguishable at exactly the moment she needs
   * them not to be.
   */
  /*
   * A QUESTION IS THE WHOLE REPLY. Not a question appended to "Monique has it." and a list of every
   * tag in the building: she has to be able to hit reply and type one line, and everything above
   * that line is a reason not to. The routing boilerplate is right for a message that became work
   * and wrong for one that is waiting on her.
   */
  /*
   * WHEN THE MESSAGE STOPPED, THE REASON IS THE FIRST THING SHE READS. A question or an unreadable
   * verb both mean "nothing was started"; leading with "Monique has it." and eight lines of tag
   * directory buries the only sentence that matters under the reassurance that it worked.
   */
  const stopped = question ? question.ask : planAnswer?.note ?? commentAnswer?.note ?? kdpAnswer?.note ?? dismissAnswer?.note ?? dutyNote?.note ?? closeQuestion ?? closedNote ?? bookFailure;
  const serviceLines = [
    ...unheard,
    // The morning commands done (or asked once) from a mixed email: said here, never lost (22 Nov 2026).
    ...(morningReply?.note && !decideAnswer ? [morningReply.note] : []),
    ...(secrets?.line ? [secrets.line] : []),
    ...(constraintNote ? [constraintNote] : []),
    ...(notBefore && taskId ? [`Held until ${dueLine({ due_at: notBefore.at, due_words: notBefore.words })!.replace(/^due /, "")}; nothing starts before then.`] : []),
    ...(due && taskId ? [`Deadline read from your words: ${dueLine(due)}.`] : []),
    // H3c: a call to Noelle says when she answers (within 30 minutes, or 10:00 Central outside her hours).
    ...(taskId && route.seat.id === "emp_growth" ? [callAckLine(callClock(Date.now()))] : []),
  ];
  /*
   * THE GOT IT, AFTER A REAL READ (15 Nov 2026). Work was opened: her asks back in her words, what was
   * read, and every file that could not be opened. Work was not opened (a question back, an answer
   * filed on a card): only the files that could not be opened, so a missing file is never silent.
   */
  const brief = first?.brief ?? null;
  const gotIt = taskId || triageTasks.length
    ? gotItLines({ asks: brief?.asks.length ? brief.asks : asksIn(own), files, holds: brief?.holds, questions: brief?.questions, unclear: unclearLines(brief?.unclear ?? []) })
    : [];
  const reply = stopped ? [
    stopped,
    ...(serviceLines.length ? ["", ...serviceLines] : []),
    /*
     * A QUESTION DOES NOT REPLACE "I DID NOT KNOW WHO THIS WAS FOR". When the tag was unrecognised
     * she still has to be told which seats exist, or the question and the mis-routing become one
     * confusing message and she fixes neither. On a clean ROUTED message the roster block is noise.
     */
    // An answer to a card in her email (a dismissal, the prospect email) already says what it did.
    ...(route.outcome !== "ROUTED" && !dutyNote && !dismissAnswer ? ["", "—", "", replyBody(route, roster, trueSubject)] : []),
    ...(filesNote.length ? ["", ...filesNote] : []),
  ].join("\n") : [triaged.length ? triageReply(triageTasks, { tags: route.unknownTags, roster }) : followed ? followReply(followed) : replyBody(route, roster, trueSubject),
    ...(gotIt.length ? ["", ...gotIt] : []),
    ...(bookNote ? ["", bookNote] : []),
    ...(bookFailure ? ["", bookFailure] : []),
    ...(admitFailure ? ["", `I did NOT open work for this: ${admitFailure}.`] : []),
    ...(serviceLines.length ? ["", ...serviceLines] : []),
  ].join("\n");

  await finish({ outcome, why, tag: route.tag, employeeId: dutyNote?.employeeId ?? route.seat.id, taskId, objectKey, reply });
  await audit(env.DB, {
    actor: "boss", lane: route.seat.lane, entityType: "inbound_mail", entityId: mailId,
    action: "routed",
    detail: {
      to, from: sender, tag: route.tag, employee: route.seat.id, outcome, task_id: taskId,
      origin: viaConsole ? "console" : "smtp",
    },
  });
  await logEvent(env.DB, {
    level: admitFailure ? "warn" : "info", scope: "intake", event: "boss_mail_routed", lane: route.seat.lane,
    entityId: mailId,
    detail: {
      mailbox: BOSS_INTAKE_MAILBOX, tag: route.tag, employee: route.seat.name, outcome,
      ...(question ? { asked: question.reason } : {}),
      unknown_tags: route.unknownTags,
      // The tags that WERE available, so a mis-typed one is diagnosable from the log alone.
      known_tags: roster.map((s) => seatTag(s.name)),
    },
  });

  const signerId = dutyNote?.employeeId ?? route.seat.id;
  const nameOf = (id: string | null) => roster.find((s) => s.id === id)?.name ?? route.seat.name ?? "Simone";
  const jobs: HandoffJob[] = triageTasks.length
    ? triageTasks.map((t) => ({ title: shortTitle(t.job.ask), employeeId: t.job.seat.id, employee: t.job.seat.name, taskId: t.taskId, duty: false, failure: t.failure }))
    : dutyEdit?.outcome === "DUTY_CHANGE_ROUTED"
      ? [{ title: shortTitle(readable || trueSubject), employeeId: dutyEdit.employeeId, employee: nameOf(dutyEdit.employeeId), taskId: dutyEdit.taskId, duty: false, failure: null }]
      : taskId || (admitFailure && !question && !filedByVerb)
        ? [{ title: shortTitle(strippedSubject(trueSubject) || readable), employeeId: route.seat.id, employee: route.seat.name, taskId, duty: false, failure: taskId ? null : admitFailure }]
        : [];
  /*
   * THE ACKNOWLEDGEMENT IS SIMONE'S (6 Nov 2026 live read: "Simone here. Got it…" arrived signed
   * "— Monique", because the signer was the seat that got the job). Triage is Simone's work: she signs it.
   */
  const signer = triaged.length && !dutyNote ? "Simone" : nameOf(signerId);
  return { mailId, outcome, employeeId: signerId, taskId, reply, messageId, signer, jobs };
}

/**
 * NAMED STOP [MAIL_READ_KILLED]: two reads of this message were stopped before they finished, so it is
 * not read a third time (the same work would hit the same wall). It is kept whole in R2, she is
 * answered on this delivery, and ONE notice goes in her notices (an email from her Mac's drain) so the
 * team reads it by hand. Nothing is started from it.
 */
async function notReadTwice(
  env: Env, message: BossMailMessage,
  m: { mailId: string; now: number; to: string; sender: string; dmarc: boolean; subject: string; messageId: string; attempt: number },
): Promise<BossMailResult> {
  const key = `boss-inbound-mail/${new Date(m.now).toISOString().slice(0, 10)}/${m.mailId}.eml`;
  let kept: string | null = key;
  try {
    const sized = new FixedLengthStream(message.rawSize);
    const pumped = message.raw.pipeTo(sized.writable);
    await env.VAULT.put(key, sized.readable, { httpMetadata: { contentType: "message/rfc822" }, customMetadata: { from: m.sender.slice(0, 200), subject: m.subject.slice(0, 200) } });
    await pumped;
  } catch {
    kept = null;
  }
  const why = `Two reads of this email were stopped before they finished, so it was not read a third time. ${kept ? `It is kept whole at ${kept}.` : "Storing it failed too; it is still in the sender's mailbox."}`;
  const reply = [
    `Your email "${m.subject.slice(0, 120) || "with no subject"}" reached me, but reading it was stopped twice before it finished, so I did not try a third time. Nothing in it has started yet.`,
    "",
    kept ? "It is kept whole, and the team is reading it by hand now." : "The team has been told and is looking at it now.",
    "If it is urgent, reply with the key part typed out, or send the files in a separate email, and it goes straight to work.",
  ].join("\n");
  await env.DB.prepare(
    `INSERT INTO boss_inbound_mail (id, received_at, to_addr, from_addr, dmarc_pass, authorised, subject, outcome, why, bytes, message_id, reply_state, reply_text, object_key, attempt, employee_id)
     VALUES (?,?,?,?,?,1,?,'NOT_READ_TWICE',?,?,?,'due',?,?,?,'emp_chief')`,
  ).bind(m.mailId, m.now, m.to, m.sender, m.dmarc ? 1 : 0, m.subject.slice(0, 400), why.slice(0, 1000), message.rawSize, m.messageId, reply, kept, m.attempt).run();
  await env.DB.prepare(
    `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops','Kendra','mail_not_read',?,?,?,1)`,
  ).bind(newId("tnt"), m.mailId, `Your email could not be read: ${m.subject.slice(0, 120) || "no subject"}`, [
    `What broke: your email "${m.subject.slice(0, 160)}" was being read twice and both reads were stopped before they finished.`,
    `What was lost: Nothing. ${kept ? "It is kept whole." : "It is still in your sent mail."} Nothing in it was started.`,
    "What is being done: it is not read automatically a third time; the team reads it by hand.",
    "The one thing to do: if it is urgent, reply to it with the key part typed out.",
  ].join("\n"), m.now).run();
  await logEvent(env.DB, { level: "error", scope: "intake", event: "boss_mail_read_killed", lane: "ops", entityId: m.mailId, detail: { code: MAIL_READ_KILLED, attempts: m.attempt - 1, bytes: message.rawSize, kept } });
  return { mailId: m.mailId, outcome: "NOT_READ_TWICE", employeeId: "emp_chief", taskId: null, reply, messageId: m.messageId, signer: "Simone" };
}

/**
 * The reply to an untagged email: one line per job saying who has what, and how to steer it. Plain
 * English, no roster dump — she did not ask who answers to which tag, she asked for work.
 */
export function triageReply(
  tasks: Array<{ job: { seat: { id: string; name: string }; ask: string; closest: boolean }; taskId: string | null; failure: string | null }>,
  unknown: { tags: string[]; roster: Array<{ name: string }> } = { tags: [], roster: [] },
): string {
  const started = tasks.filter((t) => t.taskId);
  // A tag nobody answers to is a typo; the reply says so and names the real ones, so it self-corrects.
  const typo = unknown.tags.length
    ? ["", `Nobody here answers to ${unknown.tags.join(" or ")}. The tags are ${[...unknown.roster].map((r) => seatTag(r.name)).sort().join(", ")} — and you never need one.`]
    : [];
  const lines = triageLines(tasks.map((t) => t.job));
  return [
    // Line 1 is laid out by layReply (mailRefs.ts): "Got it. Nothing for you to do: Monique has started."
    started.length === tasks.length
      ? `Got it. ${startedPhrase(tasks.map((t) => t.job.seat.name))}.`
      : `Got it, but only ${started.length} of ${tasks.length} jobs started; what stopped the rest is below.`,
    "",
    ...tasks.map((t, i) => `  ${lines[i]}${t.failure ? ` — NOT STARTED: ${t.failure}` : ""}`),
    "",
    "Each one reports back by email when it is done, or if it needs a decision from you.",
    "To steer: reply on this thread — \"changes: …\" to change it, \"stop\" to stop it.",
    ...typo,
  ].join("\n");
}

/** "Monique has started" / "Danielle and Monique have started" (each seat once, in order). Pure. */
export function startedPhrase(names: readonly string[]): string {
  const seats = [...new Set(names.filter(Boolean))];
  if (!seats.length) return "it has started";
  const list = seats.length === 1 ? seats[0]! : `${seats.slice(0, -1).join(", ")} and ${seats.at(-1)}`;
  return `${list} ${seats.length === 1 ? "has" : "have"} started`;
}

/** The reply to a reply that went back to its job. */
export function followReply(f: { taskId: string; seat: { name: string } }): string {
  return `${f.seat.name} has your reply — it went to the job it answers, not a new pile.`;
}

/**
 * The job a reply answers: the References chain against the Message-ID of the email that opened a
 * job, then the subject (Re: stripped) against the last 30 days of jobs opened by email. Null when
 * the thread names no job or names jobs on two desks — never a guess between them.
 */
export async function jobThisAnswers(env: Env, input: { replyChain: string[]; subject: string; roster: BossSeat[]; now: number }): Promise<{ taskId: string; seat: BossSeat } | null> {
  const seatOf = (id: string | null) => input.roster.find((s) => s.id === id) ?? null;
  if (input.replyChain.length) {
    const marks = input.replyChain.map(() => "?").join(",");
    const row = await env.DB
      // A reply to an email that became SEVERAL jobs names no one job: it is triaged afresh instead.
      .prepare(`SELECT task_id, employee_id FROM boss_inbound_mail WHERE message_id IN (${marks}) AND task_id IS NOT NULL
                  AND NOT (outcome = 'TRIAGED' AND why NOT LIKE 'Untagged, so Simone triaged it into 1 job%')
                ORDER BY received_at DESC LIMIT 1`)
      .bind(...input.replyChain)
      .first<{ task_id: string; employee_id: string | null }>();
    const seat = seatOf(row?.employee_id ?? null);
    if (row && seat) return { taskId: row.task_id, seat };
  }
  const bare = strippedSubject(input.subject).toLowerCase();
  if (bare.length >= 6) {
    const { results } = await env.DB
      .prepare(`SELECT task_id, employee_id, subject FROM boss_inbound_mail WHERE task_id IS NOT NULL AND received_at > ?
                  AND NOT (outcome = 'TRIAGED' AND why NOT LIKE 'Untagged, so Simone triaged it into 1 job%')
                ORDER BY received_at DESC LIMIT 200`)
      .bind(input.now - 30 * 24 * 60 * 60 * 1000)
      .all<{ task_id: string; employee_id: string | null; subject: string }>();
    const hits = (results ?? []).filter((r) => strippedSubject(r.subject).toLowerCase().replace(/\s*\(\d+ of \d+\)$/, "") === bare);
    const seats = new Set(hits.map((h) => h.employee_id));
    const seat = hits[0] && seats.size === 1 ? seatOf(hits[0].employee_id) : null;
    if (hits[0] && seat) return { taskId: hits[0].task_id, seat };
  }
  return null;
}
