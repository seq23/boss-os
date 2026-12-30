#!/usr/bin/env node
/**
 * Porch & Party inbox test (30 Dec 2026). Customer email from porchandparty901.com landed in Gmail spam;
 * once a week this sends ONE plain TEST email from hello@porchandparty901.com to one Gmail test inbox and
 * reads where Gmail filed it. "Delivered" is never read as placement.
 *
 * The message is only looked for and its labels read: never opened, moved, marked or answered, which
 * would train Gmail and bias the next measurement.
 *
 * A read is "inbox" or "spam" (both are a good run). Anything else is a NAMED STOP and is never stored
 * or reported as either. "Cleared" = 3 weekly inbox results in a row.
 *
 * The result, the line and the dated history are one Boss OS morning section (pnp_inbox): the morning
 * email prints the line and Noelle's context reads the same row. BOSS_MORNING_STORE=off (a trial run on
 * a Mac) reads and keeps no history, and says so.
 *
 * Secrets (by name): PNP_RESEND_SMTP_KEY (send-only, that domain), GMAIL_CRYPTOCLEARR_REFRESH_TOKEN and
 * its OAuth client RCLONE_MAC_BACKUP_OAUTH_CLIENT_ID / _SECRET. The test inbox's address is read from
 * Gmail, never written here (this repo is public).
 */
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { writeMorningSection } from "../../src/shared/boss/mail/morning.mjs";
import { bossApi } from "./lib/duty-kit.mjs";
import { PLACEMENT_FROM, postPlacementProbe } from "./notify.mjs";

export const SECTION = "pnp_inbox";
export const CLEAR_AFTER = 3;
export const KEEP_WEEKS = 52;
export const POLLS = 12;
export const POLL_MS = 10_000;
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const METRIC = "placement reads";

class Stop extends Error {
  constructor(code, what) { super(what); this.code = code; }
}

/** An error from a mail service can echo an address; this repo's logs never carry one. */
const scrub = (s) => String(s ?? "").replace(/[^\s<>"']+@[^\s<>"']+/g, "[address]").slice(0, 200);

export const centralDay = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(now);
const said = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");

/** The Monday of a day's week: one result per week, and "in a row" means Mondays seven days apart. */
export function weekOf(day) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** The plain note a planner would send: no links, no money words, TEST first and a one-run token. */
export function probeMail(seed, token) {
  return {
    from: PLACEMENT_FROM,
    to: [seed],
    subject: `TEST ideas for the birthday afternoon (${token})`,
    text: [
      "TEST: this is our weekly inbox check.",
      "",
      "Hi there,",
      "",
      "It was lovely talking about the birthday. A few ideas for the afternoon: soft linen on a long table, garden flowers in small jars, lemonade by the door, and a shady corner with comfortable chairs for the grandparents.",
      "",
      "Which of these sounds most like her?",
      "",
      "Warmly,",
      "Porch & Party",
    ].join("\n"),
  };
}

/** Gmail's labels → "spam" | "inbox" | null (null = filed somewhere that says neither). */
export function placementOf(labels) {
  if (!Array.isArray(labels)) return null;
  if (labels.includes("SPAM")) return "spam";
  if (labels.includes("TRASH")) return null;
  return labels.some((l) => l === "INBOX" || String(l).startsWith("CATEGORY_")) ? "inbox" : null;
}

/** The history with today's read in it: one row per week, and spam in a week beats a later inbox. */
export function addResult(history, { day, result }) {
  const week = weekOf(day);
  const had = history.find((h) => weekOf(h.day) === week);
  const row = had?.result === "spam" && result !== "spam" ? had : { day, result };
  return [...history.filter((h) => weekOf(h.day) !== week), row].sort((a, b) => a.day.localeCompare(b.day)).slice(-KEEP_WEEKS);
}

/** How many weeks running, ending at the newest row, read inbox. A week with no result ends the run. */
export function streak(history) {
  let n = 0;
  let next = null;
  for (const h of [...history].reverse()) {
    const week = weekOf(h.day);
    if (h.result !== "inbox" || (next && (Date.parse(next) - Date.parse(week)) / 86_400_000 !== 7)) break;
    n += 1;
    next = week;
  }
  return n;
}

const LIMIT = "This is one Gmail test inbox, not every customer.";
const head = (day) => `P&P email test ${said(day)}: one TEST email from hello@porchandparty901.com`;

/** `history` null = this run neither read nor kept it, so it claims nothing about weeks in a row. */
export function resultLine({ day, result, history }) {
  const where = result === "spam" ? "went to SPAM" : "reached the inbox";
  if (!history) return `${head(day)} ${where}. Earlier weeks were not read on this trial run. ${LIMIT}`;
  const week = history.find((h) => weekOf(h.day) === weekOf(day));
  if (result === "inbox" && week?.result === "spam") return `${head(day)} reached the inbox, but the ${said(week.day)} test this week went to spam, so the week counts as spam. ${LIMIT}`;
  if (result === "spam") return `${head(day)} ${where}. Not cleared: that takes ${CLEAR_AFTER} weekly inbox results in a row. ${LIMIT}`;
  const n = streak(history);
  return n >= CLEAR_AFTER
    ? `${head(day)} ${where}. Cleared: ${n} weekly inbox results in a row. ${LIMIT}`
    : `${head(day)} ${where}. ${n} of ${CLEAR_AFTER} weekly inbox results in a row, so not cleared yet. ${LIMIT}`;
}

/** Why there is no result, in her words (the code stays in the run log: her email drops codes). */
const WHY = {
  GMAIL_TOKEN_REFUSED: "Google refused access to the test inbox",
  GMAIL_NOT_READ: "the test inbox could not be read",
  SEND_REFUSED: "the TEST email was not accepted for sending",
  NOT_FOUND: "the TEST email was sent but showed up in neither the inbox nor spam",
  PLACEMENT_UNCLEAR: "Gmail filed it somewhere that is neither the inbox nor spam",
};

export function stopLine({ day, code, history }) {
  const last = history?.at(-1);
  return `P&P email test ${said(day)}: not read, because ${WHY[code] ?? "the run broke before it had a result"}, so there is no result for this run. ${last ? `Last result: ${last.result === "spam" ? "spam" : "inbox"} on ${said(last.day)}.` : "No earlier result."}`;
}

const validRow = (h) => h && /^\d{4}-\d{2}-\d{2}$/.test(h.day) && (h.result === "inbox" || h.result === "spam");

/** The dated history from Boss OS. Throws when it was not read: an unread history is never an empty one. */
export async function readHistory({ env, fetchImpl }) {
  const api = await bossApi(fetchImpl, env);
  const d = await api.get(`/morning/sections?section=${SECTION}`);
  if (d?.section !== SECTION || !Array.isArray(d.rows)) throw new Error("Boss OS did not answer for that one section (is the Worker deployed?)");
  if (!d.rows.length) return [];
  const history = d.rows[0]?.body?.history;
  if (!Array.isArray(history) || !history.every(validRow)) throw new Error("the kept section holds no readable history");
  return history;
}

async function asJson(fetchImpl, url, init, code, what) {
  let res;
  try { res = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000) }); } catch (e) { throw new Stop(code, `${what}: no answer (${scrub(e?.message ?? e)})`); }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Stop(code, `${what} answered ${res.status}`);
  return body;
}

const secretsOf = (env) => {
  const client = env.GMAIL_CRYPTOCLEARR_CLIENT || "RCLONE_MAC_BACKUP_OAUTH_CLIENT";
  return ["PNP_RESEND_SMTP_KEY", "GMAIL_CRYPTOCLEARR_REFRESH_TOKEN", `${client}_ID`, `${client}_SECRET`].map((name) => ({ name, value: String(env[name] ?? "").trim() }));
};

/** Send one probe and read where it landed → "inbox" | "spam", or a Stop. */
export async function measure({ env, fetchImpl, sleep, token }) {
  const [key, refresh, id, secret] = secretsOf(env).map((s) => s.value);
  const grant = await asJson(fetchImpl, TOKEN_URL, { method: "POST", body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" }) }, "GMAIL_TOKEN_REFUSED", "Google's token renewal for the test inbox");
  if (!grant.access_token) throw new Stop("GMAIL_TOKEN_REFUSED", "Google's answer held no access token");
  const auth = { headers: { authorization: `Bearer ${grant.access_token}` } };
  const profile = await asJson(fetchImpl, `${GMAIL}/profile`, auth, "GMAIL_NOT_READ", "the test inbox's profile");
  if (!profile.emailAddress) throw new Stop("GMAIL_NOT_READ", "the test inbox's profile held no address");

  let res;
  try {
    res = await postPlacementProbe(probeMail(profile.emailAddress, token), { key, idempotencyKey: `pnp-inbox-test/${token}` }, fetchImpl);
  } catch (e) {
    throw new Stop("SEND_REFUSED", `the TEST email was not accepted for sending (${scrub(e?.message ?? e)})`);
  }
  const sent = await res.json().catch(() => null);
  if (!res.ok || !sent?.id) throw new Stop("SEND_REFUSED", `Resend did not accept the TEST email (${res.status} ${scrub(sent?.message)})`);

  for (let i = 0; i < POLLS; i += 1) {
    await sleep(POLL_MS);
    const list = await asJson(fetchImpl, `${GMAIL}/messages?${new URLSearchParams({ q: `subject:${token}`, includeSpamTrash: "true", maxResults: "5" })}`, auth, "GMAIL_NOT_READ", "the search of the test inbox");
    for (const m of list.messages ?? []) {
      const msg = await asJson(fetchImpl, `${GMAIL}/messages/${encodeURIComponent(m.id)}?${new URLSearchParams({ format: "metadata", metadataHeaders: "Subject" })}`, auth, "GMAIL_NOT_READ", "the found message");
      if (!msg.payload?.headers?.some((h) => h.name?.toLowerCase() === "subject" && String(h.value).includes(token))) continue;
      const result = placementOf(msg.labelIds);
      if (!result) throw new Stop("PLACEMENT_UNCLEAR", `the TEST email is in neither the inbox nor spam (labels ${scrub((msg.labelIds ?? []).join(" ")) || "none"})`);
      return result;
    }
  }
  throw new Stop("NOT_FOUND", `the TEST email was sent but is not in the test inbox or its spam after ${(POLLS * POLL_MS) / 60_000} minutes`);
}

const NEXT = {
  SECRET_MISSING: "Add the named secret to the reviewed-main GitHub environment.",
  HISTORY_NOT_READ: "Nothing was sent. Check Boss OS answers GET /api/boss/morning/sections, then re-run the job.",
  GMAIL_TOKEN_REFUSED: "The test inbox's Google permission needs granting again, then re-run the job.",
  GMAIL_NOT_READ: "Re-run the job; if it repeats, check the test inbox's Google permission.",
  SEND_REFUSED: "Check the send-only Resend key and the domain in Resend, then re-run the job.",
  NOT_FOUND: "Check the message in Resend's log, then re-run the job.",
  PLACEMENT_UNCLEAR: "Look at the test inbox's filters for hello@porchandparty901.com, then re-run the job.",
  HISTORY_NOT_KEPT: "The result above was read but not kept. Fix the Boss OS post, then re-run the job.",
};

/** One run → { code: 0 | 1, line }. Prints the line, the census line, and on a stop its name. */
export async function run({
  env = process.env, fetchImpl = fetch, now = Date.now(), token = `pnp${randomBytes(6).toString("hex")}`,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), write = writeMorningSection, log = console.log,
} = {}) {
  const day = centralDay(now);
  const keep = env.BOSS_MORNING_STORE !== "off";
  let history = null;
  const save = (line, rows) => write(SECTION, { title: "Porch & Party email test", lines: [line], history: rows }, { now });
  try {
    const missing = secretsOf(env).filter((s) => !s.value).map((s) => s.name);
    if (missing.length) throw new Stop("SECRET_MISSING", `not set: ${missing.join(", ")}`);
    if (keep) {
      try { history = await readHistory({ env, fetchImpl }); } catch (e) { throw new Stop("HISTORY_NOT_READ", `the earlier weeks were not read (${scrub(e?.message ?? e)})`); }
    }
    const result = await measure({ env, fetchImpl, sleep, token });
    const rows = history && addResult(history, { day, result });
    const line = resultLine({ day, result, history: rows });
    if (keep) {
      try { save(line, rows); } catch (e) {
        log(line);
        throw new Stop("HISTORY_NOT_KEPT", scrub(e?.message ?? e));
      }
    }
    log(line);
    log(`OUTPUT 1 ${METRIC}: ${result}${keep ? "" : " (trial run: history neither read nor kept)"}`);
    return { code: 0, result, line };
  } catch (e) {
    const code = e instanceof Stop ? e.code : "RUN_FAILED";
    const line = stopLine({ day, code, history });
    // The stale line of an earlier week must not stand as this week's. History is rewritten unchanged,
    // and only when it was read: an unread one is never overwritten.
    if (keep && history && code !== "HISTORY_NOT_KEPT") {
      try { save(line, history); } catch (err) { log(`the "not read" line was not kept (${scrub(err?.message ?? err)})`); }
    }
    log(`OUTPUT 0 ${METRIC}`);
    log(`NAMED STOP [${code}] ${scrub(e?.message ?? e)}. ${NEXT[code] ?? "Read the run log, then re-run the job."}`);
    return { code: 1, line };
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log("OWED 1 placement reads");
  process.exitCode = (await run()).code;
}
