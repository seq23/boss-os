#!/usr/bin/env node
/**
 * MONIQUE CAN READ spry.vc. SHE CAN NEVER SEND FROM IT.
 *
 * ─── Her words, 9 September 2026 ────────────────────────────────────────────
 *
 *   "monique can read spry.vc she just cant send from it"
 *
 * `owner@spry.vc` is her mailbox at Rainmaker Securities, a FINRA-registered broker-dealer. Mail
 * leaving that address is mail from a registered representative of a broker-dealer to counterparties
 * in a live market. Boss OS reading it is a private convenience; Boss OS WRITING from it would be an
 * unsupervised communication from a regulated person, and no feature is worth that.
 *
 * ─── This is already true. That is exactly why it needs a guard. ───────────
 *
 * Three separate things currently make it impossible, and none of them is written down anywhere a
 * person changing this code would look:
 *
 *   1. The service account holds `gmail.readonly` and no send scope. Domain-wide delegation grants
 *      scopes explicitly and none of them can send.
 *   2. `spry.vc` is not a verified domain in either Resend account, so a send would 403.
 *   3. `notify.mjs` maps every employee onto `sequoiataylor.com`, with `westpeek.ventures` as a
 *      last resort, and refuses a name that is not on the roster.
 *
 * A RULE THAT LIVES ONLY IN THOSE THREE PLACES HAS A SIX-MONTH EXPIRY. Somebody adds a domain in
 * Resend to fix an unrelated bounce; somebody widens a scope to make a different job work; somebody
 * copies a sender line. Each of those is a small, reasonable change, and any one of them turns a
 * structural impossibility into a one-character mistake. So the rule is asserted on every build,
 * against the code, rather than remembered.
 *
 * ─── What counts as sending ────────────────────────────────────────────────
 *
 * Not "the string spry.vc appears". It appears throughout this repository and must — it is the
 * mailbox being read, the calendar being subscribed to, and the Workspace in half the migration
 * notes. THE TEST IS WHETHER IT IS BOUND TO AN OUTBOUND IDENTITY OR A WRITE SCOPE:
 *
 *   · a `from` field, a `sendersFor` roster entry, or a Resend/SMTP envelope carrying it
 *   · a Gmail write scope anywhere — `gmail.send`, `gmail.compose`, `gmail.modify`,
 *     `mail.google.com` — which would make sending possible even with no sender line yet.
 *     ONE EXCEPTION, NARROWED TO THE BONE (owner, 19 September 2026: "it should never send — the
 *     green button should be to create the draft"): `src/worker/boss/wealth/gmailDraft.ts` may hold
 *     `gmail.compose`, and ONLY `gmail.compose`, and ONLY while it names no send endpoint. The
 *     grant behind it is compose, not send, and the file is checked for `messages/send`,
 *     `drafts/send`, `.send(`, `gmail.send` and `gmail.modify` on every build. A draft in her own
 *     mailbox is not a communication from a regulated person; the moment this file could send one,
 *     the build fails.
 *   · a `reply_to` on that domain, which is an invitation to a reply that lands in a mailbox
 *     nothing here is allowed to answer from
 *
 * RULE 0: FINDING NO REFERENCE AT ALL IS A FAILURE, NOT A PASS. If this scan stops seeing `spry.vc`
 * anywhere, the mailbox has been renamed or moved and this guard is now watching an empty room
 * while the real one is unguarded.
 *
 *   node scripts/validate/spry-vc-never-sends.mjs
 *   node scripts/validate/spry-vc-never-sends.mjs --self-test
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOMAIN = "spry.vc";
/** The one module that may hold gmail.compose. See the header. */
const DRAFT_MODULE = "src/worker/boss/wealth/gmailDraft.ts";
/**
 * THE SECOND AND LAST EXCEPTION (owner, 9 Oct 2026: fully automatic outreach for her side
 * businesses, "u do it all"). `outreach/gmail.ts` may compose AND send, but only as ONE pinned
 * mailbox — `OUTREACH_MAILBOX` in the catalog, which must be st@time-2-read.com — with no scope
 * wider than compose, no forbidden domain anywhere in its code, and `assertSenderAllowed` called
 * before the send endpoint. Each is its own named failure below.
 */
const OUTREACH_MODULE = "src/worker/boss/outreach/gmail.ts";
const OUTREACH_CATALOG = "src/worker/boss/outreach/catalog.ts";
const OUTREACH_MAILBOX = "st@time-2-read.com";
const NEVER_A_SENDER = /spry\.vc|westpeek\.ventures|sequoiataylor\.com/i;
/**
 * THE THIRD EXCEPTION, DRAFTS ONLY (owner, 22 Oct 2026): Monique's follow-up drafts for the positive
 * replies Sequoia has not answered, placed in that mailbox's Drafts — "Never sends." Held to the draft
 * module's rule: compose and nothing wider, no send endpoint of any shape, and the mailbox a pinned
 * constant that is never spry.vc.
 */
const LP_DRAFT_MODULE = "scripts/ops/lp-followups.mjs";
/**
 * THE FOURTH AND FIFTH (owner, 23 Oct 2026, Boss fix L, rulings 10 and 11). Both send only as the
 * West Peek mailbox, never spry.vc:
 *   LP_TAP_MODULE      sends a HELD DRAFT on her one tap — drafts/send only (never messages/send),
 *                      and only after checking the mailbox is a westpeek.ventures address.
 *   PROSPECT_SENDER    sends the prospect touches the Boss OS plan returns — the sub claim is the
 *                      pinned MAILBOX constant on westpeek.ventures, scope compose and nothing wider.
 */
const LP_TAP_MODULE = "src/worker/boss/routes/lpTap.ts";
const PROSPECT_SENDER = "scripts/ops/lp-prospects.mjs";
/**
 * THE SIXTH (owner, 25 Oct 2026: "Simone does it by email"). An email Simone drafted for a person
 * goes ONLY after the owner taps Send on the exact words she was shown. COMMAND_SENDER may name
 * messages/send, and is held to: compose and nothing wider, never spry.vc, the mailbox checked
 * against the Workspace list (`mailboxAllowed`) BEFORE a token is minted, and `sendOne` called from
 * exactly one place — COMMAND_RUNNER — after it refuses any row not in state "approved".
 */
const COMMAND_SENDER = "src/worker/boss/commands/google.ts";
const COMMAND_RUNNER = "src/worker/boss/commands/run.ts";
/**
 * THE SEVENTH (owner-approved plan, 8 Nov 2026: Simone's Go? card, "her tap is the OK to send").
 * INVITE_TAP may call sendOne, held to: it names no spry.vc in code, every send sits inside `act`, `act`
 * is called exactly once — in `inviteTapPost`, AFTER `claimTap` has turned the row from open/unsure to
 * her answer and refused a row already answered. The tap is the approval; nothing else reaches act.
 */
const INVITE_TAP = "src/worker/boss/invitations/tap.ts";
/**
 * THE SEVENTH (owner, 26 Dec 2026: the full agents never stand down). The Worker emails the developer when
 * Simone or Noelle goes quiet, sticks or costs too much. It takes NO recipient and NO sender from its caller:
 * the sender is a pinned westpeek.ventures constant, the recipients are her own two addresses built here,
 * compose and nothing wider, and only its two callers may call it: the heartbeat, and the notice that a
 * passkey was saved for Agent Bridge approvals (one per passkey, held by notified_at). Never spry.vc.
 */
const ALERT_SENDER = "src/worker/boss/mail/alertSend.ts";
const ALERT_CALLERS = ["src/worker/boss/agents/heartbeat.ts", "src/worker/boss/agentBridge/passkeyNotice.ts"];

/** Drop comments and doc prose so a rule can be DESCRIBED in a file without the scan reading it as code. */
function stripProse(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
}

/** Where executable code lives. Migrations and docs describe the mailbox and cannot send from it. */
const SCAN_DIRS = ["scripts", "src"];
const SKIP = new Set(["node_modules", ".git", "dist", "build", ".wrangler", "coverage"]);

function sources() {
  const out = {};
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx|js|jsx|mjs|cjs|sh|md)$/.test(e.name)) continue;
      // This file's own self-test fixtures are deliberately-violating strings. Scanning them would
      // make the guard fail on its own proof that it works.
      if (e.name === "spry-vc-never-sends.mjs") continue;
      if (statSync(full).size > 2_000_000) continue;
      out[relative(ROOT, full)] = readFileSync(full, "utf8");
    }
  };
  for (const d of SCAN_DIRS) walk(join(ROOT, d));
  return out;
}

/**
 * The checks, pure over { relativePath: source }, so the self-test drives exactly the same code the
 * real scan does. A validator whose self-test exercises a different function proves nothing.
 */
export function violations(files) {
  const bad = [];
  let mentions = 0;

  /** An outbound identity: a from/reply_to/sender/envelope field carrying the domain. */
  const OUTBOUND_FIELD = new RegExp(
    String.raw`\b(from|reply_?to|sender|envelope_?from|mail_?from|return_?path)\b\s*[:=]\s*` +
    String.raw`[^\n;,)}]{0,120}` + DOMAIN.replace(".", "\\."),
    "i",
  );
  /** `<something@spry.vc>` inside an RFC-5322 display-name envelope is a sender line by construction. */
  const ENVELOPE = new RegExp(String.raw`<[^>\s]+@` + DOMAIN.replace(".", "\\.") + String.raw`>`, "i");
  /** Any Gmail scope that can write. Sending becomes possible the moment one of these is asked for. */
  const WRITE_SCOPE = /gmail\.send|gmail\.compose|gmail\.modify|mail\.google\.com|auth\/gmail\.insert/i;
  /** Wider than compose: the scopes the draft module may never ask for. */
  const WIDER_THAN_COMPOSE = /gmail\.send|gmail\.modify|mail\.google\.com|auth\/gmail\.insert/i;
  /** Every shape a Gmail send takes: the two REST endpoints and a client-library `.send(`. */
  // `drafts/send` is the REAL Gmail endpoint (POST users/me/drafts/send); until 22 Oct 2026 this
  // pattern required a segment between them and could not see it.
  const SEND_ENDPOINT = /messages\/send|drafts\/(?:[^"'`\s]*\/)?send|drafts\.send|messages\.send|\.send\s*\(/i;
  const DOMAIN_RE = new RegExp(DOMAIN.replace(".", "\\."), "i");

  for (const [rel, src] of Object.entries(files)) {
    const hasDomain = DOMAIN_RE.test(src);
    if (hasDomain) mentions += 1;

    /*
     * THE WRITE-SCOPE CHECK IS SCOPED TO IMPERSONATION, AND THE NARROWING IS THE POINT.
     *
     * The first version failed on the West Peek chassis's Google client (retired 22 Nov 2026), which
     * held `gmail.send` for its partner path: a person completes an OAuth
     * consent for THEIR OWN account and mail goes out as them. It cannot reach spry.vc — user
     * consent is not domain-wide delegation, and nobody at spry.vc has granted it — so failing on
     * it was a false alarm, and a false alarm from a validator is worse than no validator: it sends
     * someone chasing a problem that does not exist and teaches them to ignore the next one.
     *
     * DOMAIN-WIDE DELEGATION IS THE ONLY MECHANISM BY WHICH THIS REPOSITORY COULD EVER SEND AS
     * owner@spry.vc: a service-account JWT carrying a `sub` claim, which is precisely how the
     * mailbox is read today. So the test is exactly that mechanism — a file that impersonates a
     * Workspace user must never also ask for a scope that can write.
     */
    // CODE, NOT PROSE. A comment that names the scope in order to forbid it cannot acquire it; the
    // env declaration and the egress allowlist both describe the draft module's grant in words.
    const code = stripProse(src);
    const impersonates = /GSC_SERVICE_ACCOUNT_JSON/.test(code)
      || (/\bsub\b\s*[:,]/.test(code) && /oauth2\.googleapis\.com\/token/.test(code));
    if (rel === DRAFT_MODULE) {
      /*
       * THE ONE FILE THAT MAY COMPOSE, HELD TO A STRICTER RULE THAN EVERYTHING ELSE. It must
       * impersonate (that is its job), it must ask for compose and nothing wider, and it must
       * contain no send endpoint of any shape. Each of those is a separate named failure.
       */
      if (!impersonates) bad.push(`${rel}: is the draft module and no longer impersonates the mailbox — the draft path has moved and this guard is watching an empty room.`);
      if (!/gmail\.compose/.test(code)) bad.push(`${rel}: is the draft module and no longer asks for gmail.compose — the grant this file exists to use is gone from it.`);
      if (WIDER_THAN_COMPOSE.test(code)) bad.push(`${rel}: asks for a Gmail scope wider than compose. Compose is the whole grant; anything wider can send.`);
      if (SEND_ENDPOINT.test(code)) bad.push(`${rel}: names a send endpoint. The green button creates a draft; it never sends.`);
    } else if (rel === LP_DRAFT_MODULE) {
      if (!impersonates) bad.push(`${rel}: is the follow-up draft module and no longer impersonates its mailbox — this guard is watching an empty room.`);
      if (WIDER_THAN_COMPOSE.test(code)) bad.push(`${rel}: asks for a Gmail scope wider than compose. Drafts need compose and nothing more.`);
      if (SEND_ENDPOINT.test(code)) bad.push(`${rel}: names a send endpoint. The follow-ups are drafts; she sends them.`);
      const mailbox = /const MAILBOX = [^"'`]*["'`]([^"'`]+)["'`]/.exec(code)?.[1] ?? "";
      if (!/\bsub: MAILBOX\b/.test(code) || !mailbox || new RegExp(DOMAIN.replace(".", "\\."), "i").test(mailbox)) bad.push(`${rel}: the drafts mailbox must be the pinned MAILBOX constant in the JWT's sub claim, and never ${DOMAIN} (it is "${mailbox || "missing"}").`);
    } else if (rel === OUTREACH_MODULE) {
      if (!impersonates) bad.push(`${rel}: is the outreach sender and no longer impersonates its mailbox — this guard is watching an empty room.`);
      const subs = [...code.matchAll(/\bsub\s*:\s*([^,\n}]+)/g)].map((m) => m[1].trim());
      if (subs.length === 0 || subs.some((v) => v !== "OUTREACH_MAILBOX")) {
        bad.push(`${rel}: impersonates something other than the pinned OUTREACH_MAILBOX (${subs.join(", ") || "nothing"}). The mailbox is a constant, never a parameter.`);
      }
      const catalog = stripProse(files[OUTREACH_CATALOG] ?? "");
      const pinned = /OUTREACH_MAILBOX\s*=\s*["'`]([^"'`]+)["'`]/.exec(catalog)?.[1];
      if (pinned !== OUTREACH_MAILBOX) bad.push(`${OUTREACH_CATALOG}: OUTREACH_MAILBOX is ${pinned ?? "missing"}; outreach may send only as ${OUTREACH_MAILBOX}.`);
      if (WIDER_THAN_COMPOSE.test(code)) bad.push(`${rel}: asks for a Gmail scope wider than compose.`);
      if (NEVER_A_SENDER.test(code)) bad.push(`${rel}: names spry.vc, westpeek.ventures or sequoiataylor.com in code. Outreach never sends from those.`);
      const sendAt = code.search(/messages\/send/);
      const assertAt = code.search(/assertSenderAllowed\s*\(/);
      if (sendAt !== -1 && (assertAt === -1 || assertAt > sendAt)) bad.push(`${rel}: reaches messages/send without calling assertSenderAllowed first.`);
    } else if (rel === LP_TAP_MODULE) {
      if (!/\bmintComposeToken\b/.test(code)) bad.push(`${rel}: is the one-tap sender and no longer mints the compose token — this guard is watching an empty room.`);
      if (/messages\/send|messages\.send/.test(code)) bad.push(`${rel}: names messages/send. The tap sends the held draft (drafts/send) and nothing else.`);
      if (WIDER_THAN_COMPOSE.test(code)) bad.push(`${rel}: asks for a Gmail scope wider than compose.`);
      if (DOMAIN_RE.test(code)) bad.push(`${rel}: names ${DOMAIN} in code. The tap sends only from westpeek.ventures.`);
      const guard = code.search(/WEST_PEEK\.test\(mailbox\)/);
      const mint = code.search(/mintComposeToken\(creds/);
      if (guard === -1 || mint === -1 || guard > mint) bad.push(`${rel}: must refuse any mailbox that is not on westpeek.ventures BEFORE minting a token.`);
    } else if (rel === COMMAND_SENDER) {
      if (!/\bmintComposeToken\b/.test(code) || !/messages\/send/.test(code)) bad.push(`${rel}: is Simone's send-on-her-word and no longer mints compose or sends — this guard is watching an empty room.`);
      if (WIDER_THAN_COMPOSE.test(code)) bad.push(`${rel}: asks for a Gmail scope wider than compose.`);
      if (DOMAIN_RE.test(code)) bad.push(`${rel}: names ${DOMAIN} in code. Simone never sends from it.`);
      const sendFn = code.slice(Math.max(0, code.search(/export async function sendOne\b/)));
      const guard = sendFn.search(/mailboxAllowed\(input\.from\)/);
      const mint = sendFn.search(/mintComposeToken\(creds/);
      if (code.search(/export async function sendOne\b/) === -1 || guard === -1 || mint === -1 || guard > mint) bad.push(`${rel}: sendOne must refuse a mailbox off the Workspace list BEFORE minting a token.`);
      const callers = Object.entries(files).filter(([f, src]) => f !== COMMAND_SENDER && /\bsendOne\s*\(/.test(stripProse(src))).map(([f]) => f);
      const allowed = new Set([COMMAND_RUNNER, INVITE_TAP]);
      if (callers.some((f) => !allowed.has(f))) bad.push(`${rel}: sendOne is called from ${callers.filter((f) => !allowed.has(f)).join(", ")}; only ${COMMAND_RUNNER} (after her Send) and ${INVITE_TAP} (after her claimed tap) may call it.`);
      const tap = stripProse(files[INVITE_TAP] ?? "");
      if (callers.includes(INVITE_TAP)) {
        if (DOMAIN_RE.test(tap)) bad.push(`${INVITE_TAP}: names ${DOMAIN} in code. A Go? card never sends from it.`);
        const actDef = tap.search(/async function act\(/);
        const post = tap.slice(Math.max(0, tap.search(/export async function inviteTapPost\b/)));
        const claimAt = post.search(/await claimTap\(/);
        const refuseAt = post.search(/if \(!row\)/);
        const actAt = post.search(/await act\(/);
        const actCalls = (tap.match(/\bact\(/g) ?? []).length;
        const firstSend = tap.search(/\bsendOne\s*\(/);
        if (actDef === -1 || firstSend < actDef) bad.push(`${INVITE_TAP}: sendOne must be called only inside act().`);
        if (tap.search(/export async function inviteTapPost\b/) === -1 || claimAt === -1 || refuseAt === -1 || actAt === -1 || !(claimAt < refuseAt && refuseAt < actAt)) bad.push(`${INVITE_TAP}: inviteTapPost must claim her tap (claimTap) and refuse an answered row BEFORE act() can send.`);
        if (actCalls !== 2) bad.push(`${INVITE_TAP}: act() must be defined once and called once (from inviteTapPost); found ${actCalls} uses.`);
      }
      const runner = stripProse(files[COMMAND_RUNNER] ?? "");
      const approvedAt = runner.search(/state !== "approved"/);
      const callAt = runner.search(/\bsendOne\s*\(/);
      if (callAt !== -1 && (approvedAt === -1 || approvedAt > callAt)) bad.push(`${COMMAND_RUNNER}: calls sendOne without first refusing a row that is not "approved" (her Send).`);
    } else if (rel === PROSPECT_SENDER) {
      if (!impersonates) bad.push(`${rel}: is the prospect sender and no longer impersonates its mailbox — this guard is watching an empty room.`);
      if (WIDER_THAN_COMPOSE.test(code)) bad.push(`${rel}: asks for a Gmail scope wider than compose.`);
      const mailbox = /const MAILBOX = ["'`]([^"'`]+)["'`]/.exec(code)?.[1] ?? "";
      if (!/\bsub: MAILBOX\b/.test(code) || !/@westpeek\.ventures$/.test(mailbox)) bad.push(`${rel}: the prospect mailbox must be the pinned westpeek.ventures MAILBOX constant in the JWT's sub claim (it is "${mailbox || "missing"}").`);
      if (DOMAIN_RE.test(code)) bad.push(`${rel}: names ${DOMAIN} in code.`);
    } else if (rel === ALERT_SENDER) {
      if (!/\bmintComposeToken\b/.test(code) || !/messages\/send/.test(code)) bad.push(`${rel}: is the developer alert sender and no longer mints compose or sends — this guard is watching an empty room.`);
      if (WIDER_THAN_COMPOSE.test(code)) bad.push(`${rel}: asks for a Gmail scope wider than compose.`);
      if (DOMAIN_RE.test(code)) bad.push(`${rel}: names ${DOMAIN} in code. The alert never sends from it or to it.`);
      const pinned = /const ALERT_MAILBOX = ["'`]([^"'`]+)["'`]/.exec(code)?.[1] ?? "";
      if (!/@westpeek\.ventures$/.test(pinned) || !/mintComposeToken\(creds, ALERT_MAILBOX\b/.test(code)) bad.push(`${rel}: must sign in only as the pinned westpeek.ventures ALERT_MAILBOX.`);
      const toLines = code.match(/\bto\s*=[^=\n][^\n]*/g) ?? [];
      if (toLines.length !== 1 || !/^to = \[\.\.\.new Set\(\[ownerGmail\(env\), ALERT_MAILBOX\]\)\]\.join/.test(toLines[0]) || /\b(?:draft|opts|input|mail)\.(?:to|cc|bcc)\b|\b(?:Cc|Bcc):/.test(code)) bad.push(`${rel}: the recipients must be her own two addresses, built here and nowhere else.`);
      const callers = Object.entries(files).filter(([f, src]) => f !== ALERT_SENDER && /\bsendDeveloperAlert\s*\(/.test(stripProse(src))).map(([f]) => f);
      const strangers = callers.filter((f) => !ALERT_CALLERS.includes(f));
      if (strangers.length) bad.push(`${rel}: sendDeveloperAlert is called from ${strangers.join(", ")}; only ${ALERT_CALLERS.join(" and ")} may (each holds its own once-only rule).`);
    } else if (/\bmintComposeToken\b/.test(code) && SEND_ENDPOINT.test(code) && rel !== DRAFT_MODULE) {
      // THE LAUNDERING ROUTE: borrow the draft module's compose token and send with it from a file
      // that never says GSC_SERVICE_ACCOUNT_JSON or `sub`, so the impersonation check above cannot see it.
      bad.push(`${rel}: takes the draft module's compose token and names a send endpoint. That is sending as a delegated mailbox by another door.`);
    } else if (impersonates && WRITE_SCOPE.test(code)) {
      bad.push(`${rel}: impersonates a Workspace user AND asks for a Gmail scope that can WRITE. `
        + `Reading ${DOMAIN} is permitted; sending from it never is.`);
    }
    // An entry on the egress allowlist or an env declaration may NAME the scope in prose; a file
    // that both impersonates and holds the scope in code is what the rule above catches.

    if (!hasDomain) continue;

    for (const line of src.split(/\r?\n/)) {
      if (!DOMAIN_RE.test(line)) continue;
      // A line that is prose about the prohibition is not a violation of it. This validator's own
      // header, and the headers of the scripts it guards, say the domain and the word "from" in the
      // same sentence on purpose.
      if (/^\s*(\*|\/\/|#|--)/.test(line)) continue;
      if (OUTBOUND_FIELD.test(line)) {
        bad.push(`${rel}: binds ${DOMAIN} to an outbound identity — ${line.trim().slice(0, 120)}`);
      } else if (ENVELOPE.test(line)) {
        bad.push(`${rel}: carries a ${DOMAIN} sender envelope — ${line.trim().slice(0, 120)}`);
      }
    }
  }
  return { bad, mentions };
}

/**
 * The roster in notify.mjs is the ONE place an employee becomes an address, so it is asserted
 * directly rather than only pattern-matched. Every Boss OS employee writes from sequoiataylor.com.
 */
export function rosterViolations(notify) {
  const bad = [];
  if (!notify) return ["scripts/ops/notify.mjs is missing — the one place a sender identity is decided no longer exists."];
  if (new RegExp(String.raw`<\$\{[^}]+\}@` + DOMAIN.replace(".", "\\.")).test(notify) || notify.includes(`@${DOMAIN}>`)) {
    bad.push(`scripts/ops/notify.mjs: an employee can now be addressed at ${DOMAIN}.`);
  }
  if (!/sequoiataylor\.com/.test(notify)) {
    bad.push("scripts/ops/notify.mjs: no longer sends from sequoiataylor.com. Boss OS employees write from that domain and nowhere else.");
  }
  return bad;
}

// ─── Self-test ───────────────────────────────────────────────────────────────

if (process.argv.includes("--self-test")) {
  const CAT_OK = 'export const OUTREACH_MAILBOX = "st@time-2-read.com";';
  const OUT_OK = [
    'const SCOPE_COMPOSE = "https://www.googleapis.com/auth/gmail.compose";',
    'const claims = { iss, sub: OUTREACH_MAILBOX, aud: "https://oauth2.googleapis.com/token" };',
    'async function send(business, raw) { assertSenderAllowed(business); await f(`${GMAIL}/messages/send`); }',
  ].join("\n");
  const CMD_OK = 'import { mintComposeToken } from "../wealth/gmailDraft";\nexport async function sendOne(env, input) {\nif (!mailboxAllowed(input.from)) return x;\nconst tok = await mintComposeToken(creds, input.from, f);\nawait f("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");\n}';
  const ALERT_OK = 'const ALERT_MAILBOX = "a@westpeek.ventures";\nexport async function sendDeveloperAlert(env, draft) {\nconst to = [...new Set([ownerGmail(env), ALERT_MAILBOX])].join(", ");\nconst tok = await mintComposeToken(creds, ALERT_MAILBOX, f, now);\nawait f(`${GMAIL}/messages/send`);\n}';
  const RUN_OK = 'async function sendApprovedEmail(row) {\nif (row.state !== "approved") return no;\nawait sendOne(env, m);\n}';
  const TAP_OK = 'export async function claimTap(db, t) { return row; }\nasync function act(env, row) { await sendOne(env, m); }\nexport async function inviteTapPost(c, t) {\nconst row = await claimTap(db, t);\nif (!row) return gone;\nawait act(env, row);\n}';
  const cases = [
    ["a from field on the domain",
     { "scripts/ops/x.mjs": 'const payload = { from: "Monique <monique@spry.vc>", to };' }, true],
    ["an envelope on the domain",
     { "scripts/ops/x.mjs": 'send("Monique · Boss OS <monique@spry.vc>");' }, true],
    ["a reply_to on the domain",
     { "scripts/ops/x.mjs": 'reply_to: "owner@spry.vc",' }, true],
    ["an impersonating script that acquires a send scope",
     { "scripts/ops/x.mjs": 'const creds = JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON);\nconst S = "https://www.googleapis.com/auth/gmail.send";' }, true],
    ["a partner OAuth send path that cannot impersonate, which is allowed",
     { "src/worker/effects/partnerOauth.ts": 'export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";' }, false],
    ["reading it, which is allowed",
     { "scripts/ops/x.mjs": 'const creds = JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON);\nconst MAILBOX = "owner@spry.vc";\nconst SCOPE = "https://www.googleapis.com/auth/gmail.readonly";' }, false],
    ["prose about the rule, which is allowed",
     { "scripts/ops/x.mjs": ' * NEVER SEND FROM spry.vc — she can read owner@spry.vc and never write from it.\nconst MAILBOX = "owner@spry.vc";' }, false],
    ["the draft module, composing and naming only drafts.create, which is allowed",
     { "src/worker/boss/wealth/gmailDraft.ts": 'const S = "https://www.googleapis.com/auth/gmail.compose";\nconst claims = { iss, sub: mailbox, aud: "https://oauth2.googleapis.com/token" };\nawait fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/drafts", { method: "POST" });' }, false],
    ["the LP follow-up drafts, compose and drafts only, which is allowed",
     { "scripts/ops/lp-followups.mjs": 'const MAILBOX = process.env.LP_MAILBOX ?? "sequoia@westpeek.ventures";\nconst S = "https://www.googleapis.com/auth/gmail.compose";\nconst claims = { iss, sub: MAILBOX, aud: "https://oauth2.googleapis.com/token" };\nawait call(t, `${GMAIL}/drafts`, { method: "POST" });' }, false],
    ["the LP follow-up drafts growing a drafts send",
     { "scripts/ops/lp-followups.mjs": 'const MAILBOX = "sequoia@westpeek.ventures";\nconst S = "https://www.googleapis.com/auth/gmail.compose";\nconst claims = { iss, sub: MAILBOX, aud: "https://oauth2.googleapis.com/token" };\nawait call(t, `${GMAIL}/drafts/send`);' }, true],
    ["the LP follow-up drafts pointed at spry.vc",
     { "scripts/ops/lp-followups.mjs": 'const MAILBOX = "owner@spry.vc";\nconst S = "https://www.googleapis.com/auth/gmail.compose";\nconst claims = { iss, sub: MAILBOX, aud: "https://oauth2.googleapis.com/token" };' }, true],
    ["the draft module growing a messages.send call",
     { "src/worker/boss/wealth/gmailDraft.ts": 'const S = "https://www.googleapis.com/auth/gmail.compose";\nconst claims = { iss, sub: mailbox, aud: "https://oauth2.googleapis.com/token" };\nawait fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST" });' }, true],
    ["the draft module growing a drafts.send call",
     { "src/worker/boss/wealth/gmailDraft.ts": 'const S = "https://www.googleapis.com/auth/gmail.compose";\nconst claims = { iss, sub: mailbox, aud: "https://oauth2.googleapis.com/token" };\nawait fetchImpl(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${id}/send`);' }, true],
    ["the draft module asking for gmail.send beside compose",
     { "src/worker/boss/wealth/gmailDraft.ts": 'const S = "https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.send";\nconst claims = { iss, sub: mailbox, aud: "https://oauth2.googleapis.com/token" };' }, true],
    ["the draft module whose prose mentions send is still clean — only code counts",
     { "src/worker/boss/wealth/gmailDraft.ts": '/* no users.messages.send here, and no drafts.send */\nconst S = "https://www.googleapis.com/auth/gmail.compose";\nconst claims = { iss, sub: mailbox, aud: "https://oauth2.googleapis.com/token" };' }, false],
    ["the outreach sender, pinned and asserting, which is allowed",
     { "src/worker/boss/outreach/gmail.ts": OUT_OK, "src/worker/boss/outreach/catalog.ts": CAT_OK }, false],
    ["the outreach sender impersonating a parameter instead of the pinned mailbox",
     { "src/worker/boss/outreach/gmail.ts": OUT_OK.replace("sub: OUTREACH_MAILBOX", "sub: mailbox"), "src/worker/boss/outreach/catalog.ts": CAT_OK }, true],
    ["the catalog re-pointing the outreach mailbox at spry.vc",
     { "src/worker/boss/outreach/gmail.ts": OUT_OK, "src/worker/boss/outreach/catalog.ts": 'export const OUTREACH_MAILBOX = "owner@spry.vc";' }, true],
    ["the outreach sender asking for gmail.send",
     { "src/worker/boss/outreach/gmail.ts": OUT_OK + '\nconst X = "https://www.googleapis.com/auth/gmail.send";', "src/worker/boss/outreach/catalog.ts": CAT_OK }, true],
    ["the outreach sender sending without asserting the sender first",
     { "src/worker/boss/outreach/gmail.ts": OUT_OK.replace("assertSenderAllowed(business);", ""), "src/worker/boss/outreach/catalog.ts": CAT_OK }, true],
    ["the outreach sender naming westpeek.ventures in code",
     { "src/worker/boss/outreach/gmail.ts": OUT_OK + '\nconst FROM = "x@westpeek.ventures";', "src/worker/boss/outreach/catalog.ts": CAT_OK }, true],
    ["Simone's send-on-her-word, checked and gated, which is allowed",
     { [COMMAND_SENDER]: CMD_OK, [COMMAND_RUNNER]: RUN_OK }, false],
    ["Simone's sender minting before it checks the mailbox",
     { [COMMAND_SENDER]: CMD_OK.replace('if (!mailboxAllowed(input.from)) return x;', "").replace("await f(", 'if (!mailboxAllowed(input.from)) return x;\nawait f('), [COMMAND_RUNNER]: RUN_OK }, true],
    ["Simone's runner sending without checking her Send",
     { [COMMAND_SENDER]: CMD_OK, [COMMAND_RUNNER]: RUN_OK.replace('if (row.state !== "approved") return no;', "") }, true],
    ["the Go? card tap, claiming before it acts, which is allowed",
     { [COMMAND_SENDER]: CMD_OK, [COMMAND_RUNNER]: RUN_OK, [INVITE_TAP]: TAP_OK }, false],
    ["the Go? card tap acting before it claims her tap",
     { [COMMAND_SENDER]: CMD_OK, [COMMAND_RUNNER]: RUN_OK, [INVITE_TAP]: TAP_OK.replace("const row = await claimTap(db, t);\nif (!row) return gone;\nawait act(env, row);", "await act(env, {});\nconst row = await claimTap(db, t);\nif (!row) return gone;") }, true],
    ["the Go? card tap sending outside act()",
     { [COMMAND_SENDER]: CMD_OK, [COMMAND_RUNNER]: RUN_OK, [INVITE_TAP]: "async function early() { await sendOne(env, m); }\n" + TAP_OK }, true],
    ["the Go? card tap naming spry.vc in code",
     { [COMMAND_SENDER]: CMD_OK, [COMMAND_RUNNER]: RUN_OK, [INVITE_TAP]: TAP_OK + '\nconst FROM = "owner@spry.vc";' }, true],
    ["a third file calling sendOne",
     { [COMMAND_SENDER]: CMD_OK, [COMMAND_RUNNER]: RUN_OK, "src/worker/boss/x.ts": "await sendOne(env, m);" }, true],
    ["another file calling Simone's sendOne",
     { [COMMAND_SENDER]: CMD_OK, [COMMAND_RUNNER]: RUN_OK, "src/worker/boss/routes/x.ts": "await sendOne(env, m);" }, true],
    ["another file borrowing the compose token to send",
     { "src/worker/boss/routes/x.ts": 'import { mintComposeToken } from "../wealth/gmailDraft";\nawait fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");' }, true],
    ["the developer alert sender as written", { [ALERT_SENDER]: ALERT_OK, [ALERT_CALLERS[0]]: "await sendDeveloperAlert(env, d);", [ALERT_CALLERS[1]]: "await sendDeveloperAlert(env, d);" }, false],
    ["the alert sender taking a recipient from its caller", { [ALERT_SENDER]: ALERT_OK.replace('[ownerGmail(env), ALERT_MAILBOX]', '[draft.to]') }, true],
    ["the alert sender adding a Cc", { [ALERT_SENDER]: ALERT_OK + "\nconst h = `Cc: ${x}`;" }, true],
    ["the alert sender signing in as someone else", { [ALERT_SENDER]: ALERT_OK.replace("creds, ALERT_MAILBOX", "creds, draft.from") }, true],
    ["the alert sender pinned off westpeek.ventures", { [ALERT_SENDER]: ALERT_OK.replace("a@westpeek.ventures", "a@example.com") }, true],
    ["a second file calling the alert sender", { [ALERT_SENDER]: ALERT_OK, "src/worker/boss/x.ts": "await sendDeveloperAlert(env, d);" }, true],
    ["ANY OTHER impersonating file asking for compose",
     { "src/worker/boss/routes/wealth.ts": 'const S = "https://www.googleapis.com/auth/gmail.compose";\nconst claims = { iss, sub: mailbox, aud: "https://oauth2.googleapis.com/token" };' }, true],
  ];
  let failed = 0;
  for (const [name, files, shouldCatch] of cases) {
    const caught = violations(files).bad.length > 0;
    if (caught !== shouldCatch) { console.error(`  ✗ self-test: ${name} — expected ${shouldCatch ? "caught" : "clean"}`); failed += 1; }
    else console.log(`  ✓ ${name}`);
  }
  const rosterCaught = rosterViolations('const ROSTER = { monique: "monique" };\nreturn [{ from: `${label} <${local}@spry.vc>` }];').length > 0;
  if (!rosterCaught) { console.error("  ✗ self-test: a roster mapping onto spry.vc was not caught"); failed += 1; }
  else console.log("  ✓ a roster mapping onto spry.vc");
  if (failed) { console.error(`SPRY SENDER SELF-TEST FAILED (${failed})`); process.exit(1); }
  console.log("SPRY SENDER SELF-TEST PASSED");
  process.exit(0);
}

// ─── The real scan ───────────────────────────────────────────────────────────

const files = sources();
if (!(DRAFT_MODULE in files)) {
  console.error(`SPRY SENDER SCAN FAILED — ${DRAFT_MODULE} is missing. The one file allowed to compose has moved or gone; the exception must move with it or be removed.`);
  process.exit(2);
}
if (Object.keys(files).length === 0) {
  console.error(`SPRY SENDER SCAN FAILED — examined 0 files under ${SCAN_DIRS.join(", ")}.`);
  process.exit(2);
}

const { bad, mentions } = violations(files);
const notify = files["scripts/ops/notify.mjs"] ?? null;
bad.push(...rosterViolations(notify));

/*
 * RULE 0. A scan that finds no reference to the mailbox is not a clean repository — it is a scan
 * pointed at the wrong place, standing guard over an empty room.
 */
if (mentions === 0) {
  console.error(`SPRY SENDER SCAN FAILED — ${DOMAIN} appears in no source file at all.`);
  console.error("  The brokerage mailbox has been renamed or moved. This guard is now watching");
  console.error("  nothing while the real mailbox is unguarded. Point it at the new name deliberately.");
  process.exit(2);
}

if (bad.length) {
  console.error(`SPRY SENDER SCAN FAILED — ${bad.length} violation(s):`);
  for (const v of bad) console.error(`  ✗ ${v}`);
  console.error(`\n  "monique can read ${DOMAIN} she just cant send from it".`);
  console.error("  It is her mailbox at a FINRA-registered broker-dealer. Reading it is a private");
  console.error("  convenience; writing from it is an unsupervised communication from a regulated");
  console.error("  person. Send as monique@sequoiataylor.com through scripts/ops/notify.mjs.");
  process.exit(1);
}

console.log(`SPRY SENDER SCAN PASSED: ${DOMAIN} is referenced by ${mentions} source file(s), `
  + "every one of them reading it; no outbound identity, no envelope and no Gmail write scope anywhere.");
