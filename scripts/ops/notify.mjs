/**
 * A WAY TO REACH HER THAT A GOOGLE PASSWORD CHANGE CANNOT KILL.
 *
 * ─── The defect this closes ────────────────────────────────────────────────
 *
 * THE NOTIFICATION SHARED ITS FAILURE MODE WITH THE WORK. `kdp-watch-prompt.md` told Simone to email
 * the owner whenever something needed her, and that email went through the SAME claude.ai Gmail
 * connector she reads the mailbox with. She changed her Google password, Google revoked the grant
 * instantly, and the one condition that most needed to reach her — "I cannot read your mail at all"
 * — was the exact condition that could not send.
 *
 * Resend is an entirely separate transport with its own key, already in the vault. Nothing Google
 * does can revoke it, which is the property that was missing.
 *
 * ─── It is still the SECOND channel ────────────────────────────────────────
 *
 * The Boss OS Inbox and Today remain the channel of record: they are read on a screen she opens
 * every morning, they hold the history, and they do not depend on a message arriving. This is the
 * push — the thing that tells her to go and look on a day she otherwise would not. A caller must
 * never treat a sent email as having told her anything, and every caller here posts to Boss OS
 * first and sends second.
 *
 * ─── Rule 0 ────────────────────────────────────────────────────────────────
 *
 * It may not exit 0 having sent nothing. A missing key, a missing sender address or a refused send
 * is a non-zero exit with a named reason — because a notifier that fails quietly is worse than none,
 * since its silence is indistinguishable from there being nothing to say.
 *
 *   npm run notify -- --from Simone --subject "KDP: needs you" --body "One or two sentences."
 *   Add --key job:<name> so the alert card names the job for Simone (no spaces, no "@").
 *
 * `--from` is the employee who owns the work. Omitted, it sends as Boss OS itself, which is correct
 * only for system mail that no employee owns.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { outboundFilesPlan } from "../../src/shared/boss/service/files.mjs";
import { layoutEmail, fromLegacy, plainProblems, simplifyForOwner, refsIn } from "../../src/shared/boss/mail/plain.mjs";
import { ownerEmail, layoutOf } from "../../src/shared/boss/mail/ownerLayout.mjs";
import { aiLineFor, aiLineProblem, htmlWithAiLine, placeAiLine } from "../../src/shared/boss/mail/aiLine.mjs";
import { ownerDoor, eventKey } from "../../src/shared/boss/mail/ownerDoor.mjs";
import { isOwner } from "../../src/shared/boss/intake/mail.mjs";
import { ownerSenders } from "../../src/shared/boss/settings/ownerAddresses.mjs";
import { SEAT_ADDRESSES } from "../../src/shared/boss/seats/office.mjs";
import { ASSISTANT_SENDERS } from "../../src/shared/boss/commands/simoneMail.mjs";

const ARGS = process.argv.slice(2);
/** Every value of a repeatable flag (`--file a.csv --file b.png`). */
const args = (name) => ARGS.flatMap((a, i) => (a === `--${name}` && ARGS[i + 1] ? [ARGS[i + 1]] : []));
const arg = (name) => {
  const i = ARGS.indexOf(`--${name}`);
  return i === -1 ? null : (ARGS[i + 1] ?? null);
};

/**
 * WHERE HER MAIL GOES IS NEVER WRITTEN IN THIS REPO (13 Nov 2026: the repo is public, and her own
 * address sat here as the default recipient of fifteen senders). It is `BOSS_NOTIFY_TO`, from the vault
 * on her Mac and from the repo's secrets on a cloud run. Missing, the send door stops by name
 * (`postEmployeeMail`, NO_OWNER_ADDRESS: nothing is sent and the caller's refused path runs); under the
 * test runner it is a made-up address, so no test can reach her.
 */
export const NO_OWNER_ADDRESS = "NAMED STOP [NO_OWNER_ADDRESS] BOSS_NOTIFY_TO is not set, so there is nowhere to send her mail. Run through the vault (npm run vault:run -- …); on a cloud run it is the reviewed-main environment key BOSS_NOTIFY_TO.";
export function ownerTo(env = process.env) {
  const to = String(env.BOSS_NOTIFY_TO ?? "").trim();
  if (to) return to;
  return env.VITEST || env.NODE_ENV === "test" ? "owner@example.com" : "";
}

/*
 * THE SENDER MUST BE A DOMAIN VERIFIED IN RESEND, AND THE KEY MUST MATCH THE ACCOUNT THAT OWNS IT.
 *
 * `boss@sequoiataylor.com` was the configured sender for weeks and had never once been accepted:
 * the domain was not verified on the account whose key this used, so every send 403'd. That is the
 * defect a notifier can least afford — it fails silently in exactly the situation where something
 * needed to reach her.
 *
 * There are two Resend accounts, deliberately. The original holds the West Peek domains and had hit
 * its plan's domain limit; a second, under her personal address, holds sequoiataylor.com. A key from
 * one cannot send from the other's domains, and the refusal reads like a verification problem rather
 * than a wrong-key problem — so sender and key are paired here rather than left to a single ambient
 * key.
 *
 * BOSS OS IS PERSONAL, SO ITS EMPLOYEES WRITE FROM sequoiataylor.com. West Peek is a separate
 * business with its own OS, and Boss OS's own mail never goes through a West Peek account or domain
 * (owner, 12 Oct 2026). When the Boss OS sender is refused, the last resort is The Industry Guides
 * team (cryptoclearr's Resend: theindustryguides.com) as `Boss OS <hello@theindustryguides.com>`,
 * keyed by BOSS_OS_FALLBACK_MAIL_KEY, and the run raises WRONG_SENDING_IDENTITY so the fallback
 * never passes unnoticed. Every script uses this pair, the fund-side chassis copies included
 * (22 Oct 2026: they used to fall back to the fund's team); tests/bossMailFallback.test.ts pins it.
 *
 * The env name is prefixed (BOSS_OS_FALLBACK_MAIL_KEY, not a bare RESEND_API_KEY) because
 * RESEND_API_KEY is the West Peek fund's team, which `vault:run` now strips before any Boss OS
 * process starts (scripts/lib/vault-env.mjs bossOsProcessEnv).
 */
/**
 * THE FUND-SIDE CHASSIS SENDERS, NAMED ONCE.
 *
 * Boss OS carries West Peek chassis code by copy (capital, buyer-hunt, people, LP). What these
 * scripts report on is fund-shaped work, so their rows are kept OFF the Boss OS email map
 * (tests/outboundEmailMap.test.ts reads this list for that exemption; it lives here, in the
 * module every one of them imports, so it is reached code and not a list beside it).
 *
 * THEY SEND THROUGH BOSS OS'S OWN TEAM. Until 22 Oct 2026 they fell back to the fund's Resend team
 * (RESEND_API_KEY, westpeek.ventures) whenever the Boss OS sender was refused, because `vault:run`
 * injected every key in the shared Mac vault. The owner's rule: Boss OS only ever gets its own
 * team's key. They now use `sendersFor`'s default — BOSS_OS_MAIL_KEY, then The Industry Guides
 * fallback — `vault:run` strips the fund's key before any Boss OS process starts
 * (scripts/lib/vault-env.mjs bossOsProcessEnv), and tests/bossKeySeparation.test.ts fails if any
 * file here reads a West Peek key or names a West Peek From again.
 */
// Combined boss fix (23 Oct 2026): buyer-hunt, interest-match and ledger-hunt send no email now (their
// findings feed Simone's morning email through morning/monique_found.json), and lp-positive's
// hand-run note is gone (the morning email's LP section replaced it). They left this list with it.
export const FUND_SIDE_CHASSIS_SENDERS = [
  "scripts/ops/lp-outcomes.mjs",
  "scripts/ops/people-worth-a-call.mjs",
];

export const FALLBACK_FROM = "Boss OS <hello@theindustryguides.com>";
export const FALLBACK_STOP =
  "NAMED STOP [WRONG_SENDING_IDENTITY] sent as The Industry Guides because the Boss OS sender was refused. " +
  "Check BOSS_OS_MAIL_KEY and that sequoiataylor.com is verified on the Boss OS Resend team.";

/** Boss OS's own last resort: The Industry Guides team, reply-to unchanged, marked as a fallback. */
function industryGuidesFallback({ local, tag }) {
  return { from: FALLBACK_FROM, key: process.env.BOSS_OS_FALLBACK_MAIL_KEY, reply_to: `${local}@sequoiataylor.com`, tag, fallback: true };
}
/**
 * EVERY EMPLOYEE SIGNS HER OWN MAIL.
 *
 * The first version sent everything as a single `Boss OS <boss@...>` address, which is how a
 * notification stops meaning anything: eight employees own different work, and a message that could
 * have come from any of them tells her nothing before she opens it. She names an owner for a reason,
 * and the owner should be on the envelope.
 *
 * The roster is closed on purpose. `--from Simone` becomes simone@sequoiataylor.com; a name that is
 * not on the roster is REFUSED rather than turned into an address, because DKIM signs any local part
 * on a verified domain — so a typo would send successfully, from an address belonging to nobody, and
 * nothing would ever say so. `Boss OS` itself is the fallback for system mail that no employee owns.
 *
 * The roster is the ONE seat-address map (src/shared/boss/seats/office.mjs SEAT_ADDRESSES, 12 Dec 2026), which
 * every office page shows as its email line and every-employee-address-receives checks against the routing rules.
 */
const ROSTER = {
  // Explicit only, for system mail no employee owns. Never a default.
  "boss os": "boss",
  ...Object.fromEntries(Object.values(SEAT_ADDRESSES).map((local) => [local, local])),
};

export function sendersFor(who, { fallback = industryGuidesFallback } = {}) {
  /*
   * `--from` IS REQUIRED. There is no anonymous sender.
   *
   * "why only monique! that is stupid. either everyone has their name or everyone has boss@"
   *
   * She is right that the half-measure was the worst of the three options, and named-everyone is the
   * better of the two she offered: eight employees own different work, and a message that could have
   * come from any of them tells her nothing before she opens it.
   *
   * A DEFAULT WOULD HAVE QUIETLY RECREATED THE PROBLEM. If omitting the flag fell back to a generic
   * address, every caller that was never updated would keep sending anonymously and look fine doing
   * it — the same silent-wrong-default that made this inconsistent in the first place. So a caller
   * that names nobody is refused, loudly, and the fix is one flag.
   */
  if (!who) {
    console.error("NAMED STOP [NO_SENDER_NAMED] --from is required: every email is signed by the");
    console.error("  employee who owns the work.");
    console.error(`  One of: ${Object.keys(ROSTER).join(", ")}.`);
    console.error('  e.g. npm run notify -- --from Simone --subject "..." --body "..."');
    process.exit(7);
  }
  const key = String(who).trim().toLowerCase();
  const local = ROSTER[key];
  if (!local) {
    console.error(`NAMED STOP [UNKNOWN_SENDER] "${who}" is not on the Boss OS roster.`);
    console.error(`  Known: ${Object.keys(ROSTER).join(", ")}.`);
    console.error("  Refused rather than guessed: a verified domain signs any local part, so an");
    console.error("  invented address would send perfectly and belong to nobody.");
    process.exit(6);
  }
  const label = local === "boss" ? "Boss OS" : `${who.trim()} · Boss OS`;
  /*
   * REPLY-TO IS THE EMPLOYEE'S OWN ADDRESS, AND THE TAG RIDES THE SUBJECT (21 Sep 2026). Her
   * "approved" to danielle@ bounced 550 three times: the mail said "REPLY WITH ONE WORD" from an
   * address no Email Routing rule delivered. The rules exist now (`validate:employee-addresses-receive`
   * proves one per local part), and belt-and-braces: every employee message carries `reply_to` =
   * its own sequoiataylor.com address and a subject that starts with the employee's `#tag`, so a
   * reply routes by tag even if a client drops the address. `employeeMail()` below is the one place
   * that builds the payload; every sender uses it.
   */
  const tag = local === "boss" ? null : `#${local}`;
  // The name she sees under the email (plain.mjs signs it once); "Boss OS" for system mail.
  const name = local === "boss" ? "Boss OS" : local.charAt(0).toUpperCase() + local.slice(1);
  return [
    { from: `${label} <${local}@sequoiataylor.com>`, key: process.env.BOSS_OS_MAIL_KEY, reply_to: `${local}@sequoiataylor.com`, tag, name },
    { ...fallback({ label, local, tag }), name },
  ].filter((s) => Boolean(s.key));
}

/**
 * The Resend payload for an employee's message, IN THE ONE PLAIN LAYOUT (owner, 22 Oct 2026).
 *
 * Every Mac email she gets is built here, so every one passes through `src/shared/boss/mail/plain.mjs`:
 * a plain subject (no `#tag`, no brackets, no ids, no capitals, no repeated names), the first line
 * saying what happened, "Decide (N)" with one-tap buttons (or "Nothing to decide"), the sections, her
 * employee's name once. A caller that has the parts passes `layout: { happened, decide, sections,
 * footer }` or a `prelaid` email (`layoutEmail` / `layoutProblem`); a caller that
 * still writes one block of text is fitted to the layout by `fromLegacy`.
 *
 * THE TAG LEFT THE SUBJECT, AND REPLIES STILL ROUTE. Reply-To is the employee's own address, which
 * Email Routing delivers to the Worker and `routeToSeat` reads (the `to` it is given), so the tag in
 * the subject was the belt and the address is the braces. The job token (`[rc_…]`, `[tsk_…]` …) goes
 * in the `X-Boss-Ref` header and, after the send, against the Message-ID her client will quote back
 * (`postEmployeeMail` → `/api/boss/mail-refs`).
 */
export function employeeMail(sender, { to, subject, text, html: _html, files, layout = null, refs = [], prelaid = null, thread = [], owner = null }) {
  /*
   * R18 (docs/SERVICE_RULES.md) — FILES FOR HER RIDE ON THE EMAIL. Every Mac lane sends through this
   * one function, so every lane can hand her a file: listed by name always, attached up to 10 MB in
   * total, and a file too large to attach says where it is on her Mac. `outboundFilesPlan` decides.
   */
  const plan = outboundFilesPlan(files ?? []);
  const attachments = plan.attach.map((i) => ({ filename: files[i].name, content: readFileSync(files[i].path).toString("base64") }));
  const who = sender.name ?? "Simone";
  const fileLines = plan.lines.length ? [{ heading: "Files" }, ...plan.lines] : [];
  // `prelaid` is an email a caller already built with `layoutEmail` (Simone's daily): used as it is.
  /*
   * `owner` IS THE OWNER LAYOUT (owner, 7 Nov 2026): `{ layout, why, act?, ref?, … }` — line 1 says why
   * she is getting it and whether she must act, the REF goes in the subject where a reply matters
   * (src/shared/boss/mail/ownerLayout.mjs). Every sender to her passes it; one that does not is a Note.
   */
  const laid = prelaid ?? (owner
    ? ownerEmail({ who, subject, ...(layout ?? { text: String(text ?? "").slice(0, 60_000) }), ...owner, refs: [...refs, ...(owner.refs ?? [])], details: [...(owner.details ?? layout?.details ?? []), ...fileLines] })
    : layout
    ? layoutEmail({ who, subject, ...layout, details: [...(layout.details ?? []), ...fileLines], refs })
    : fromLegacy({ who, subject, text: String(text ?? "").slice(0, 60_000) + (plan.lines.length ? `\n\nFiles:\n${plan.lines.map((l) => `- ${l}`).join("\n")}` : ""), refs }));
  // IN HER THREAD (26 Oct 2026, the finished meeting prep): `thread` is the Message-IDs of the emails
  // this answers, oldest first; the newest is In-Reply-To and all of them are References.
  const ids = (Array.isArray(thread) ? thread : [thread]).filter((x) => /^<[^<>\s]+@[^<>\s]+>$/.test(String(x ?? ""))).slice(-20);
  const threadHeaders = ids.length ? { "In-Reply-To": ids[ids.length - 1], References: ids.join(" ") } : {};
  const headers = {
    ...(laid.refs.length ? { "X-Boss-Ref": laid.refs.join(" ") } : {}),
    ...(laid.kind === "problem" || laid.kind === "morning" || laid.kind === "report" ? { "X-Boss-Kind": laid.kind } : {}),
    // The layout it was sent in; the Updates page counts the week's Notes from the sent-mail record.
    "X-Boss-Layout": layoutOf(laid.layout),
    ...(laid.minimum ? { "X-Boss-Owner-Line": "1" } : {}),
    ...threadHeaders,
  };
  const payload = {
    from: sender.from,
    to: Array.isArray(to) ? to : [to],
    reply_to: sender.reply_to,
    subject: laid.subject.slice(0, 200),
    text: laid.text,
    html: laid.html,
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
  // The owner layout's minimum rides beside the payload for tests/ownerEmailMinimum.test.ts; never sent.
  if (laid.minimum) Object.defineProperty(payload, "minimum", { value: laid.minimum, enumerable: false });
  return payload;
}

const RESEND = "https://api.resend.com/emails";
const BOSS_ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";

/**
 * THE ONE POST TO RESEND. Every Mac sender calls this with an `employeeMail` payload, so no email
 * can skip the layout (`tests/plainEmail.test.ts` fails if any other file posts to Resend).
 *
 * Returns Resend's own Response, unread, so callers keep their existing `res.ok` / `res.json()`.
 * When the payload carries job refs, the sent message's Message-ID is read back from Resend and
 * recorded in Boss OS, so her reply — which quotes that Message-ID in `References` — lands on the
 * job without any code in the subject. A refs record that fails is said on stderr by name; the
 * email itself has gone and is not retried.
 */
/**
 * WHERE THE MAC KEEPS A MAIL FOLDER (`sent-mail-pending`, `held-mail`). A TEST CAN NEVER WRITE INTO HER
 * REAL ONE (13 Nov 2026: a test's "Could not do: a synthetic job" was archived into the real
 * ~/.boss-os/sent-mail-pending and the next real send uploaded it to the live sent log). Under the
 * test runner, a folder no test named is a throwaway one in the temp directory, never ~/.boss-os.
 */
export function mailStateDir(envName, leaf, env = process.env) {
  if (env[envName]) return env[envName];
  if (env.VITEST || env.NODE_ENV === "test") return join(tmpdir(), `boss-os-test-${process.pid}`, leaf);
  return join(homedir(), ".boss-os", leaf);
}
const sentMailDir = () => mailStateDir("BOSS_OS_SENT_MAIL_DIR", "sent-mail-pending");
const isMessageId = (id) => typeof id === "string" && /^<[^<>\s]+@[^<>\s]+>$/.test(id);

/**
 * Resend's own record of one accepted send (GET, read-only): its RFC Message-ID and its `last_event`,
 * the provider's delivery receipt the arrival check reads (src/shared/boss/mail/arrival.mjs). Throws
 * on any failure, so a caller can never mistake an unread receipt for an answer.
 */
export async function resendRecord(id, key, fetchImpl = fetch) {
  if (!key) throw new Error("No mail key for this sender");
  const got = await fetchImpl(`${RESEND}/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${key}` }, redirect: "error" });
  if (!got.ok) throw new Error(`resend ${got.status}`);
  return got.json();
}

async function sentMessageId(fetchImpl, id, key) {
  if (!key) return null;
  try {
    const metadata = await resendRecord(id, key, fetchImpl);
    return isMessageId(metadata?.message_id) ? metadata.message_id : null;
  } catch {
    return null;
  }
}

function saveMailRetry(file, entry) {
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(entry), { mode: 0o600 });
  renameSync(temp, file);
}

/** Durable private retry copies: an archive outage must never cause the email to be sent twice. */
export async function archiveSentMail(payload, id, fetchImpl = fetch, { commandId = null, key = null, trackErrandThread = false } = {}) {
  if (!id) throw new Error("The accepted email has no identifier.");
  const directory = sentMailDir();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, `${createHash("sha256").update(id).digest("hex")}.json`);
  const refs = String(payload.headers?.["X-Boss-Ref"] ?? "").split(/\s+/);
  const record = { provider_id: id, message_id: id, from: payload.from, employee_address: payload.reply_to ?? payload.from, to: [...(payload.to ?? []), ...(payload.cc ?? []), ...(payload.bcc ?? [])].join(", "), subject: payload.subject, text: payload.text ?? "", html: payload.html ?? null,
    command_id: commandId ?? refs.find((r) => r.startsWith("cmd_")) ?? null, in_reply_to: payload.headers?.["In-Reply-To"] ?? null, sent_at: Date.now(),
    layout: payload.headers?.["X-Boss-Layout"] ?? null };
  const entry = { ...record, trackErrandThread };
  saveMailRetry(file, entry);
  // The provider receipt id is not the RFC Message-ID her reply will carry in References.
  if (!trackErrandThread) {
    const messageId = await sentMessageId(fetchImpl, id, key);
    if (messageId) saveMailRetry(file, { ...entry, message_id: messageId });
  }
  return flushSentMail(fetchImpl, directory, { errandKey: trackErrandThread ? key : null });
}
export async function flushSentMail(fetchImpl = fetch, directory = sentMailDir(), { errandKey = null } = {}) {
  if (!process.env.BOSS_PASSCODE || !existsSync(directory)) return false;
  try {
    const cookie = await bossCookieFor(fetchImpl);
    for (const name of readdirSync(directory).filter((n) => n.endsWith(".json"))) {
      const file = join(directory, name);
      const { trackErrandThread, archived, ...record } = JSON.parse(readFileSync(file, "utf8"));
      if (trackErrandThread && record.message_id === record.provider_id) {
        const messageId = await sentMessageId(fetchImpl, record.provider_id, errandKey);
        if (messageId) {
          record.message_id = messageId;
          saveMailRetry(file, { ...record, trackErrandThread });
        } else if (archived) continue;
      }
      const r = await fetchImpl(`${BOSS_ORIGIN}/api/boss/mail/sent`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(record) });
      if (!r.ok) throw new Error(`Mail history refused the record (${r.status})`);
      if (trackErrandThread && record.message_id === record.provider_id) {
        saveMailRetry(file, { ...record, trackErrandThread, archived: true });
      } else unlinkSync(file);
    }
    return true;
  } catch (e) {
    console.error(`Mail history is waiting to be saved; its private retry copy is kept: ${e?.message ?? e}`);
    return false;
  }
}

/**
 * What went to her in this run, by event (`eventKey`): the same event is one email, not two. A run is
 * one process (a launchd tick, a cloud job). Under the test runner a file's cases share one process and
 * are not one run, so a case that names no `seen` starts with an empty one.
 */
const sentThisRun = new Set();
const runSeen = (env = process.env) => (env.VITEST || env.NODE_ENV === "test" ? new Set() : sentThisRun);

/**
 * THE DOOR, ON WHAT WOULD BE SENT (Wave 4, 13 Nov 2026; rules in src/shared/boss/mail/ownerDoor.mjs).
 * The required minimum and the plain gate, both REPAIR FIRST: `ownerDoor` writes a missing line 1,
 * plain-text part, REF, Reply-To and files an email with no stated layout as a Note; `simplifyForOwner`
 * moves ids, paths and UTC stamps into an attached file. `{ payload, repaired, problems, mustGo }`:
 * `problems` is what is still wrong after every repair, `mustGo` that it truly needs her today. Pure.
 */
export function throughTheDoor(sender, payload, approval = null) {
  // An agent's own letter to somebody else, with no owner layout, is not her mail: her door writes nothing on it
  // (1 Jan 2027: it put "Nothing to do." on line 1 of a studio's own grants digest). The plain gate still reads it.
  const letter = approval === "none" && !payload?.minimum && !recipients(payload).some(isHers);
  const door = (p, options) => (letter ? { payload: p, repaired: [], problems: [], mustGo: false, minimum: null } : ownerDoor(p, options));
  const first = door(payload, { replyTo: sender?.reply_to ?? null });
  const plain = plainOrSimplified(first.payload);
  // The simplifier may rewrite the opening line; the minimum is read again on what it left.
  const last = plain.simplified || plain.held ? door(plain.held ? plain.best : plain.payload, { minimum: first.minimum, replyTo: sender?.reply_to ?? null }) : first;
  // The plain gate has the last word, on exactly what would leave: a repair may never put a code back.
  const still = plain.held || last !== first ? mailGate(last.payload) : [];
  return {
    payload: last.payload,
    repaired: [...first.repaired, ...(plain.simplified ?? []).map((p) => `not plain (${p}): the technical lines moved to an attached file`), ...(last === first ? [] : last.repaired)],
    problems: [...still, ...last.problems], mustGo: last.mustGo,
  };
}

const recipients = (payload) => [payload?.to, payload?.cc, payload?.bcc].flat().filter((a) => String(a ?? "").trim());
/** Her own addresses. Anybody else is somebody else's inbox, partners included. */
const isHers = (address) => {
  const a = String(address ?? "").replace(/^.*<([^<>]*)>\s*$/, "$1").trim().toLowerCase();
  return a === ownerTo().toLowerCase() || a === "sequoia@westpeek.ventures" || isOwner(a);
};

/**
 * THE AI LINE, ON THE FINISHED LETTER (owner, 1 Jan 2027: last, under the signature). Read on exactly what would
 * leave, after every layout and repair, so nothing can move it. `approval` is what code says about the words:
 * "none" (an agent's own), "partner" or "typed". Unsaid, only a letter to her goes; anyone else's is held.
 */
function letterProblem(payload, approval) {
  const all = recipients(payload);
  if (approval === null && all.every(isHers)) return null;
  return aiLineProblem({ text: String(payload?.text ?? "").replace(/\u2063/g, ""), html: payload?.html ?? null, approval });
}

export async function postEmployeeMail(sender, payload, fetchImpl = fetch, { context = null, seen = runSeen(), idempotencyKey = null, plain = null, event: eventId = null, alert = null, alertKey = null, approval = null } = {}) {
  // Raised before any reason this email might not go. `plain` keeps an outsider's words off the card.
  await raiseCard(sender, { kind: alert, subject: plain?.subject ?? payload?.subject, key: alertKey ?? eventId }, fetchImpl, seen);
  if (!(Array.isArray(payload?.to) ? payload.to : [payload?.to]).some((a) => String(a ?? "").trim())) {
    console.error(NO_OWNER_ADDRESS);
    return new Response(JSON.stringify({ message: NO_OWNER_ADDRESS }), { status: 422, headers: { "content-type": "application/json" } });
  }
  /*
   * OUTSIDE WORDS NEVER HOLD HER MAIL (23 Dec 2026). `plain` is the fields of the same email with every
   * outsider's name and subject left out. When the named one would be held, or needs more repair than the plain one, the plain one
   * goes in this run, and the named words reach neither the held folder nor a repair job.
   */
  if (plain) {
    const spare = employeeMail(sender, plain);
    const tried = throughTheDoor(sender, payload, approval);
    if (tried.problems.length || tried.repaired.length > throughTheDoor(sender, spare, approval).repaired.length) payload = spare;
  }
  const door = throughTheDoor(sender, payload, approval);
  // What cannot be repaired is held for the team. One that truly needs her today is never held:
  // it goes with the best repair, and the team gets the problem as a fix job.
  if (door.problems.length && !door.mustGo) return holdMail(sender, payload, door.problems, fetchImpl);
  const refused = letterProblem(door.payload, approval);
  if (refused) {
    const why = `NAMED STOP "${door.payload.subject}": ${refused}`;
    console.error(why);
    return new Response(JSON.stringify({ message: why }), { status: 422, headers: { "content-type": "application/json" } });
  }
  if (door.problems.length) await holdMail(sender, door.payload, door.problems, fetchImpl, { sentAnyway: true });
  if (door.repaired.length) console.error(`REPAIRED "${payload?.subject}" before sending: ${door.repaired.join("; ")}`);
  // ONE EMAIL PER EVENT IN A RUN: a second email about the same event is not sent, and says so.
  const event = idempotencyKey ?? eventId ?? eventKey(door.payload);
  if (seen.has(event)) {
    console.error(`NOT SENT TWICE "${door.payload.subject}": this run already emailed her about it.`);
    return new Response(JSON.stringify({ id: null, duplicate: true }), { status: 200, headers: { "content-type": "application/json" } });
  }
  // The gate's invisible prose marks (U+2063) have done their job: never in what she receives (7 Nov 2026).
  payload = { ...door.payload, text: String(door.payload.text ?? "").replace(/\u2063/g, "") };
  const res = await fetchImpl(RESEND, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${sender.key}`, ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
    body: JSON.stringify(payload),
  });
  if (res.ok) {
    seen.add(event);
    const id = typeof res.clone === "function" ? (await res.clone().json().catch(() => ({})))?.id : null;
    if (id) await archiveSentMail(payload, id, fetchImpl, { key: sender.key });
  }
  // Only job codes are recorded (the route keeps only those: `refsIn`, mailRefs.ts). A Kindle stop's ref
  // is its approval id (apr_…), which the route refused with a 400 and a REFS_NOT_RECORDED stop on
  // every such mail (14 Nov 2026); a mail with no job code has nothing for a reply to find.
  const refs = refsIn(String(payload?.headers?.["X-Boss-Ref"] ?? ""));
  if (res.ok && refs.length) {
    let why;
    try {
      if (!process.env.BOSS_PASSCODE) why = "no BOSS_PASSCODE in the environment (run through the vault)";
      else {
        const id = typeof res.clone === "function" ? ((await res.clone().json().catch(() => ({})))?.id ?? null) : null;
        why = await recordMailRefs({ key: sender.key, id, refs, payload, context }, fetchImpl);
      }
    } catch (e) { why = String(e?.message ?? e); }
    if (why) console.error(`NAMED STOP [REFS_NOT_RECORDED] ${why} — a reply to "${payload.subject}" will not find its job by its thread.`);
  }
  return res;
}

/**
 * THE SEND-TIME GATE (rule 13, owner 23 Oct 2026). Every Mac email reaches Resend only through
 * `postEmployeeMail`, so every sender — Simone's morning email, Monique's, the LP drafts, a task
 * notice — is checked here against `plainProblems` (src/shared/boss/mail/plain.mjs) on exactly what
 * would be sent. `[]` means it may go.
 */
/**
 * THE GATE MAKES IT PLAIN BEFORE IT EVER HOLDS (owner, 25 Oct 2026). An email that fails the plain
 * check is first simplified (`simplifyForOwner`): its technical lines move into an attached
 * "details.txt", labelled lines keep their labels, the HTML is rebuilt from the plain text. It is
 * held only if it still fails after that. `{ payload }` to send, with `simplified` naming what was
 * moved; `{ held }` with the problems. Pure.
 */
export function plainOrSimplified(payload) {
  const problems = mailGate(payload);
  if (!problems.length) return { payload, simplified: null, held: null };
  const kind = payload?.headers?.["X-Boss-Kind"] ?? null;
  const s = simplifyForOwner({ subject: payload?.subject, text: payload?.text, html: payload?.html ?? null, kind });
  const next = {
    ...payload, subject: s.subject, text: s.text, html: s.html,
    ...(s.details.length ? { attachments: [...(payload.attachments ?? []), { filename: "details.txt", content: Buffer.from(s.details.join("\n")).toString("base64") }] } : {}),
  };
  const still = mailGate(next);
  // `best`: the plainest copy there is, for an email that must go anyway (one that truly needs her today).
  return still.length ? { payload, simplified: null, held: still, best: next } : { payload: next, simplified: problems, held: null };
}

export function mailGate(payload) {
  const kind = payload?.headers?.["X-Boss-Kind"] ?? null;
  // Only an email laid out with an owner line (line 1 = why + whether to act) is read in that shape.
  const layout = payload?.headers?.["X-Boss-Owner-Line"] ? payload?.headers?.["X-Boss-Layout"] ?? null : null;
  return plainProblems({ subject: payload?.subject, text: payload?.text, html: payload?.html, kind, layout });
}

export const heldDir = () => mailStateDir("BOSS_OS_HELD_MAIL_DIR", "held-mail");

/**
 * A FAILING EMAIL IS HELD, NEVER SENT: written to ~/.boss-os/held-mail (what it said and why it was
 * held), and handed to Danielle as a fix job — once per distinct email, so the fallback sender or a
 * retry does not open a second job. Returns a refused Response (422) so every caller's existing
 * "refused" path runs: nothing is reported as sent.
 */
export async function holdMail(sender, payload, problems, fetchImpl = fetch, { sentAnyway = false } = {}) {
  const key = createHash("sha256").update(`${payload?.subject}\n${payload?.text}`).digest("hex").slice(0, 16);
  const HELD_DIR = heldDir();
  const file = join(HELD_DIR, `${key}.json`);
  const first = !existsSync(file);
  try {
    mkdirSync(HELD_DIR, { recursive: true });
    if (first) writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), from: sender?.from ?? null, subject: payload?.subject, problems, text: payload?.text, ...(sentAnyway ? { sent_anyway: true } : {}) }, null, 2));
  } catch (e) { console.error(`  could not write the held email to ${HELD_DIR}: ${e?.message ?? e}`); }
  if (sentAnyway) console.error(`NAMED STOP [SENT_BELOW_MINIMUM] "${payload?.subject}" needs her today, so it went with the best repair; still wrong, for the team: ${problems.join("; ")}`);
  else console.error(`NAMED STOP [OWNER_MAIL_HELD] "${payload?.subject}" — not sent; it could not be repaired: ${problems.join("; ")}`);
  if (first) {
    let why = null;
    try {
      if (!process.env.BOSS_PASSCODE) why = "no BOSS_PASSCODE in the environment";
      else {
        const cookie = await bossCookieFor(fetchImpl);
        const r = await fetchImpl(`${BOSS_ORIGIN}/api/boss/tasks`, {
          method: "POST", headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({
            title: `${sentAnyway ? "Fix an email that went below the minimum" : "Fix a held email"}: ${String(payload?.subject ?? "").slice(0, 120)}`,
            lane: "ops", employee_id: "emp_repo",
            // A repair Boss OS opened itself: built and landed without asking her (25 Oct 2026).
            input: { origin: "repair", repair_kind: "held_mail", repair_target: "seq23/boss-os", prompt: `seq23/boss-os — an email to the owner ${sentAnyway ? "needed her today, so the send door (scripts/ops/notify.mjs postEmployeeMail) sent it with the best repair it could make, still below the required minimum" : "was held by the send door (scripts/ops/notify.mjs postEmployeeMail: the plain gate and the required minimum, src/shared/boss/mail/ownerDoor.mjs) and not sent, because it could not be repaired"}. Problems: ${problems.join("; ")}. The copy is ${file} on her Mac. Fix the sender at source so it states its layout and writes plainly (src/shared/boss/mail/ownerLayout.mjs ownerEmail), keep tests/plainEmail.test.ts and tests/ownerDoor.test.ts green${sentAnyway ? "" : ", and let the next run send it"}.` },
          }),
        });
        if (!r.ok) why = `Boss OS refused the fix job (${r.status})`;
      }
    } catch (e) { why = String(e?.message ?? e); }
    if (why) console.error(`  the fix job for the held email was not opened: ${why}`);
  }
  if (sentAnyway) return null;
  return new Response(JSON.stringify({ held: true, problems }), { status: 422, headers: { "content-type": "application/json" } });
}

let bossCookie = null;
async function bossCookieFor(fetchImpl) {
  if (bossCookie) return bossCookie;
  if (!process.env.BOSS_PASSCODE) throw new Error("no BOSS_PASSCODE in the environment (run through the vault)");
  const r = await fetchImpl(`${BOSS_ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }) });
  if (!r.ok) throw new Error(`Boss OS refused the passcode (${r.status})`);
  bossCookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  return bossCookie;
}

/**
 * EVERY ALERT IS ALSO A CARD (30 Dec 2026). An email alone has no owner, boss or deadline, so nothing
 * an email said ever became anyone's work. Each send also raises a card of kind `alert`
 * (src/shared/boss/alertRing.mjs says whose it is); no kind lands as "unclassified", which is Simone's.
 * One card per kind and subject in a run. A card that cannot be raised says so, returns false, and the email still goes.
 */
const CARD_WAIT_MS = 10_000;
export async function raiseCard(sender, { kind, subject, key }, fetchImpl, seen, after = "The email still goes.") {
  const once = `card:${kind}:${key ?? ""}:${subject}`;
  if (seen.has(once)) return true;
  if (!process.env.BOSS_PASSCODE) {
    console.error(`NAMED STOP [ALERT_CARD_NOT_RAISED] "${subject}": no BOSS_PASSCODE in the environment. ${after}`);
    return false;
  }
  try {
    const timed = (url, init) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(CARD_WAIT_MS) });
    const cookie = await bossCookieFor(timed);
    const r = await timed(`${BOSS_ORIGIN}/api/boss/alarms/alert`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ kind: kind ?? "unclassified", subject, sender: sender?.name ?? null, key }),
    });
    if (!r.ok) throw new Error(`Boss OS answered ${r.status}`);
    seen.add(once);
    return true;
  } catch (e) {
    console.error(`NAMED STOP [ALERT_CARD_NOT_RAISED] "${subject}": ${e.message}. ${after}`);
    return false;
  }
}

/** Message-ID from Resend (it is filled once the message is accepted), then the record in Boss OS. */
export async function recordMailRefs({ key, id, refs, payload, context = null }, fetchImpl = fetch, { tries = 4, waitMs = 1500 } = {}) {
  if (!id) return "Resend returned no email id";
  let messageId = null;
  for (let i = 0; i < tries && !messageId; i += 1) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    messageId = await sentMessageId(fetchImpl, id, key);
  }
  if (!messageId) return `Resend gave no Message-ID for ${id}`;
  const cookie = await bossCookieFor(fetchImpl);
  const r = await fetchImpl(`${BOSS_ORIGIN}/api/boss/mail-refs`, {
    method: "POST", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ message_id: messageId, refs, subject: payload.subject, sender: payload.reply_to, context: String(context ?? payload.text ?? "").slice(0, 6000) }),
  });
  return r.ok ? null : `Boss OS refused the refs record (${r.status})`;
}

/**
 * Send as an employee, every sender on the roster's list in turn. `{ ok, id, from, fallback }` or
 * `{ ok: false, error }`. The shape new callers use; older callers keep their own loop around
 * `postEmployeeMail`.
 */
export async function sendAsEmployee(who, msg, fetchImpl = fetch) {
  const senders = sendersFor(who);
  if (senders.length === 0) return { ok: false, error: "no Resend key in the environment (BOSS_OS_MAIL_KEY / BOSS_OS_FALLBACK_MAIL_KEY)" };
  let last = "";
  for (const sender of senders) {
    const res = await postEmployeeMail(sender, employeeMail(sender, msg), fetchImpl, { context: msg.context ?? null, alert: msg.alert, alertKey: msg.alertKey, approval: msg.approval ?? null });
    if (res.ok) {
      const id = (await res.json().catch(() => ({})))?.id ?? null;
      if (sender.fallback) console.log(FALLBACK_STOP);
      return { ok: true, id, from: sender.from, fallback: Boolean(sender.fallback) };
    }
    last = `${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`;
    console.error(`  ${sender.from} refused: ${last}`);
  }
  return { ok: false, error: last || "every sender was refused" };
}

/**
 * SIMONE'S ERRAND TO A BUSINESS (owner, 26 Oct 2026). The one email Boss OS sends to an outsider on
 * her word without a second Send: a booking or request she wrote to Simone, to the business address
 * she gave in that email (`errandIn`, src/shared/boss/commands/parse.mjs). Signed "Simone, Assistant
 * to Sequoia Taylor", from simone@ with Reply-To simone@ so the answer comes back to the Worker's
 * watch (`openErrandFor`), and NO copy to her by default (owner: "she doesnt have to cc me next
 * time"). Never the owner layout: this is a letter to a stranger, not a Boss OS notice.
 * Noelle's gated sends use the same door from her own address, with Reply-To her own too (26 Dec 2026):
 * a mail answers to the name that signed it. Boss OS receives both addresses, so both are watched.
 */
export const ERRAND_FROM = "Simone <simone@sequoiataylor.com>";
export const ERRAND_REPLY_TO = "simone@sequoiataylor.com";
export function errandMail({ to, subject, text, cc = [], inReplyTo = null, unsubscribe = null, business = null, sender = "simone" }) {
  // In their thread (26 Oct 2026): a follow-up answers THEIR message, so their mail client threads it.
  const thread = isMessageId(inReplyTo) ? { "In-Reply-To": inReplyTo, References: inReplyTo } : {};
  // RFC 8058 one-click, https only. No mailto: nothing reads an "unsubscribe" mail sent to Simone.
  const leave = unsubscribe ? { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {};
  const headers = { ...thread, ...leave };
  // An own send names its business in the inbox, and its leave link reads as one word, not a bare URL.
  const name = String(business ?? "").replace(/[<>",;:()@\\[\]\r\n]/g, "").trim().slice(0, 60);
  const who = ASSISTANT_SENDERS[sender] ?? ASSISTANT_SENDERS.simone;
  const from = `${who.name}${name ? ` at ${name}` : ""} <${who.mailbox}>`;
  // THE AI LINE, LAST (1 Jan 2027). An errand is in Simone's or Noelle's own name, never a partner's, so it
  // always says so; a queued row that already carries its business's line keeps it, moved to the bottom.
  const words = placeAiLine(text, aiLineFor("Sequoia Taylor", who.name));
  // The line is its own small paragraph in the HTML, under the message and its unsubscribe link.
  const line = words.slice(words.lastIndexOf("\n") + 1);
  const html = unsubscribe ? { html: htmlWithAiLine(leaveLinkHtml(words.slice(0, words.length - line.length).trimEnd(), unsubscribe), line) } : {};
  return { from, to: [to], reply_to: who.mailbox, subject: String(subject).slice(0, 200), text: words, ...html, ...(cc.length ? { cc } : {}), ...(Object.keys(headers).length ? { headers } : {}) };
}
/** Whose From this is, exactly: her name, optionally "at <business>", then her address. Null for any other. */
const assistantFrom = (from) => (typeof from === "string" && from.indexOf("<") === from.lastIndexOf("<")
  && Object.values(ASSISTANT_SENDERS).find(({ name, mailbox }) => from === `${name} <${mailbox}>`
    || (from.startsWith(`${name} at `) && from.endsWith(` <${mailbox}>`)))) || null;
/** The same words as the text part, with every https address a link and the unsubscribe one shown as words: the footer's own phrase becomes the link, so the word is not said twice. */
function leaveLinkHtml(text, url) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const link = (words) => `<a href="${esc(url)}">${words}</a>`;
  const phrase = `Unsubscribe with one click: ${esc(url)}`;
  // A bare address is plain text in an HTML part: trailing punctuation and escaped brackets stay outside the link.
  const body = esc(text).replace(/https:\/\/[^\s]+?(?=[.,;:!?)]*(?:\s|$|&(?:lt|gt|quot);))/g,
    (found) => (found === esc(url) ? found : `<a href="${found}">${found}</a>`));
  return `<div style="white-space:pre-wrap">${body.includes(phrase)
    ? body.replace(phrase, () => link("Unsubscribe with one click"))
    : body.replace(esc(url), () => link("Unsubscribe"))}</div>`;
}
/** What is wrong with an errand payload, by name. `[]` means it may go. Pure. */
export function errandPayloadProblems(p, { owner = ownerTo() } = {}) {
  const out = [];
  if (!ownerSenders().length) out.push("BOSS_EXTRA_OWNER_SENDERS is not set, so her own addresses cannot be told from a business's");
  // An errand is a letter to a business. Mail to HER has one door, postEmployeeMail, and its minimum.
  if ((p?.to ?? []).some((a) => String(a).toLowerCase() === String(owner).toLowerCase() || isOwner(a))) out.push("addressed to the owner (her mail goes through postEmployeeMail, never as an errand)");
  const signer = assistantFrom(p?.from);
  if (!signer) out.push("not from Simone's or Noelle's own address");
  else if (p?.reply_to !== signer.mailbox) out.push("Reply-To is not the sender's own address, so the answer would reach someone else");
  if (!Array.isArray(p?.to) || p.to.length !== 1) out.push("not exactly one business");
  const copies = [...(p?.cc ?? []), ...(p?.bcc ?? [])].map((a) => String(a).toLowerCase());
  if (copies.includes(String(owner).toLowerCase())) out.push("copies the owner (no Cc by default)");
  if (p?.attachments?.length) out.push("carries a file");
  const noLine = aiLineProblem({ text: p?.text, html: p?.html ?? null, approval: "none" });
  if (noLine) out.push(noLine);
  return out;
}
/** The one POST of an errand to Resend. `{ ok, id }` or `{ ok: false, error }`; a payload that fails its check is never sent. */
/**
 * ONCE, WHEREVER IT RUNS (16 Dec 2026, Simone off the Mac): a send that carries an Idempotency-Key and comes back 409
 * was not sent by this run. Resend keeps a key 24 hours (resend.com/docs/dashboard/emails/idempotency-keys): the
 * same key with a different body is `invalid_idempotent_request`, meaning another copy of the job already sent this
 * item; `concurrent_idempotent_requests` means another copy is sending it right now. Either way this run sends
 * nothing more for it. Returns "sent_elsewhere", "busy" or null.
 */
export function resendDuplicate(status, body) {
  if (status !== 409) return null;
  const name = String(body?.name ?? "");
  if (name === "invalid_idempotent_request") return "sent_elsewhere";
  if (name === "concurrent_idempotent_requests") return "busy";
  return null;
}
export async function responseDuplicate(res) {
  if (res?.status !== 409) return null;
  const body = typeof res.clone === "function" ? await res.clone().json().catch(() => ({})) : {};
  return resendDuplicate(res.status, body);
}

export async function postErrandMail(payload, fetchImpl = fetch, { key = process.env.BOSS_OS_MAIL_KEY, commandId = null, idempotencyKey = null } = {}) {
  const problems = errandPayloadProblems(payload);
  if (problems.length) return { ok: false, error: `refused before sending: ${problems.join("; ")}` };
  if (!key) return { ok: false, error: "no BOSS_OS_MAIL_KEY in the environment (run through the vault)" };
  const res = await fetchImpl(RESEND, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}`, ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) }, body: JSON.stringify(payload) });
  const body = await res.json().catch(() => ({}));
  if (res.ok && body?.id) await archiveSentMail(payload, body.id, fetchImpl, { commandId, key, trackErrandThread: Boolean(commandId) });
  if (res.ok && body?.id) return { ok: true, id: body.id };
  const duplicate = idempotencyKey ? resendDuplicate(res.status, body) : null;
  return { ok: false, ...(duplicate ? { duplicate } : {}), error: `${res.status} ${String(body?.message ?? "").slice(0, 200)}` };
}

export const PLACEMENT_FROM = "Porch & Party <hello@porchandparty901.com>";

/**
 * The Porch & Party inbox test's one message (scripts/ops/pnp-inbox-test.mjs, 30 Dec 2026). It is posted as a
 * customer's plain email is, with no owner layout and no X-Boss headers, or Gmail would be judging a different
 * message. Refused unless it is that one shape: from hello@, one recipient, a TEST subject, text only, no links.
 */
export async function postPlacementProbe(payload, { key, idempotencyKey }, fetchImpl = fetch) {
  const shape = payload && Object.keys(payload).sort().join(",") === "from,subject,text,to";
  if (!shape || payload.from !== PLACEMENT_FROM || !Array.isArray(payload.to) || payload.to.length !== 1
    || !String(payload.subject).startsWith("TEST ") || typeof payload.text !== "string" || /https?:|www\./i.test(payload.text)) {
    throw new Error("postPlacementProbe refused: not the one plain TEST message");
  }
  return fetchImpl(RESEND, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
}

/** "OpenAI (4) and Blue Origin": each name once, with how many times it came up (owner, 22 Oct 2026). */
export function namesOnce(names) {
  const counts = new Map();
  for (const n of names ?? []) { const k = String(n).trim(); if (k) counts.set(k, (counts.get(k) ?? 0) + 1); }
  const parts = [...counts].map(([n, c]) => (c > 1 ? `${n} (${c})` : n));
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** `{ name, bytes, path }` for each readable file path; an unreadable one is listed as such. */
export function filesAt(paths) {
  return (paths ?? []).map((p) => {
    try { return { name: basename(p), bytes: statSync(p).size, path: p }; } catch { return { name: basename(String(p)), bytes: 0, path: null }; }
  });
}

/** The roster's local parts — what `validate:employee-addresses-receive` checks routing rules for. */
export const EMPLOYEE_LOCAL_PARTS = Object.values(ROSTER).filter((l) => l !== "boss");

async function main() {
  const subject = (arg("subject") ?? "").trim();
  const body = (arg("body") ?? "").trim();

  if (!subject || !body) {
    console.error("NAMED STOP [NOTHING_TO_SAY] --subject and --body are both required.");
    console.error("  A notification with no content is a push that teaches her to ignore the next one.");
    process.exit(2);
  }

  const SENDERS = sendersFor(arg("from") ?? process.env.BOSS_NOTIFY_AS ?? null);

  if (SENDERS.length === 0) {
    console.error("NAMED STOP [NO_RESEND_KEY] neither BOSS_OS_MAIL_KEY nor BOSS_OS_FALLBACK_MAIL_KEY is set.");
    console.error("  Run this through the vault: npm run notify -- --subject ... --body ...");
    process.exit(4);
  }

  let lastErr = "";
  for (const sender of SENDERS) {
    const { from, key } = sender;
    // A hand-run note states its layout like every sender: a Note, and the subject is why she is getting it.
    const res = await postEmployeeMail(sender, employeeMail(sender, { to: ownerTo(), subject, text: body.slice(0, 4000), files: filesAt(args("file")), owner: { layout: "note", why: subject } }), fetch, { alert: arg("alert") || "job-alert", alertKey: arg("key") });
    if (res.ok) {
      const id = (await res.json().catch(() => ({})))?.id ?? "";
      console.log(`Notified from ${from}: ${subject}${id ? ` (${id})` : ""}`);
      if (sender.fallback) console.log(`  ${FALLBACK_STOP} The message went; the identity on it is the fallback.`);
      return;
    }
    lastErr = `${res.status} ${(await res.text()).slice(0, 200)}`;
    console.error(`  ${from} refused: ${lastErr}`);
  }

  console.error(`NAMED STOP [SEND_REFUSED] every sender was refused. Last: ${lastErr}`);
  console.error("  A 403 here is the sender domain not being verified on the account whose key was used.");
  console.error("  The Boss OS report is the channel of record and is unaffected — she will still see this on Today.");
  process.exit(5);
}

/**
 * Only run when invoked directly. `lp-outcomes.mjs` imports `sendersFor` from here so the roster
 * exists in exactly one place; without this guard that import would also fire the notifier and exit
 * the process on a missing --from.
 */
if (import.meta.url === `file://${process.argv[1]}`) {
main().catch((err) => {
  console.error(`notify failed: ${err?.message ?? err}`);
  process.exitCode = 1;
});
}
