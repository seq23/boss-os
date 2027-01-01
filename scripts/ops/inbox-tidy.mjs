#!/usr/bin/env node
/**
 * SIMONE'S DAILY INBOX CLEAN-OUT (owner, 29 Nov 2026: "she should also clean out my inbox daily and divide things
 * into labels and keep the things she thinks i will read she can do the math about what i read and what i dont";
 * her yes to the label permission the same day).
 *
 *   npm run inbox-tidy                 dry run (the default): reads, decides, writes the report, changes nothing
 *   npm run inbox-tidy -- --live       archives, only when the Boss OS setting inbox_tidy_live is "true"
 *   npm run inbox-tidy -- --auto       the daily duty: --live when that setting is "true", else a dry run (also when it cannot be read)
 *   npm run inbox-tidy -- --undo <YYYY-MM-DD>   puts that day's archived threads back in the inbox
 *
 * THE MATH ("what i read and what i dont"). Over her last 180 days of mail, per sender (the List-Id when the mail
 * has one, else the From address): how many messages, the share she opened (Gmail's UNREAD label gone), and
 * whether she ever wrote in a thread with them. An inbox thread is KEPT when she wrote in it, when it is starred,
 * when it is newer than 2 hours, or when ANY sender in it is one she opens at least half the time or has written to.
 * Everything else is read by a model for what it IS (her ask, 15 Dec 2026: "distinguish junk solicitations from
 * newsletters from real messages"): a real message (a person writing to her, or anything she must act on) is KEPT,
 * and so is anything the model is unsure of or does not answer; only a solicitation, newsletter, promotion,
 * notification, receipt or booking is archived under its Tidy/ label. A first-time sender is no longer kept on
 * structure alone, because a cold pitch is always a first-time sender: the model must call it real or junk.
 *
 * WHAT THIS FILE CAN WRITE, AND NOTHING ELSE. Its token (TIDY_GMAIL_REFRESH_TOKEN, gmail.modify) could trash, mark
 * read or send: the code confines it. `tidyModify` is the one Gmail write call and accepts exactly two shapes:
 *   archive: remove INBOX, add one Tidy/ label        undo: add INBOX, remove that Tidy/ label
 * Anything else (TRASH, SPAM, UNREAD, a label not under Tidy/, two labels) throws before a request is made.
 * The only other write is creating a missing Tidy/ label. Reads use the read-only grant, never the modify token.
 * scripts/validate/gmail-metadata-only.mjs holds these lines, and that the token is read nowhere else.
 *
 * Every live run writes ~/.boss-os/inbox-tidy/<date>.json (thread, message ids, label, reason), built from a
 * re-read of each thread after the write, so any day can be undone exactly. Sender, subject and snippet go to the
 * Boss OS model chain (Boss OS reads unmasked, her ruling); the example subjects for each label go only to
 * ~/.boss-os/inbox-tidy/dry-run-<date>.txt, never stdout, a log, CI or a PR.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { bossApi } from "./lib/duty-kit.mjs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { personalToken, readGmailJson } from "./lib/toni-mail.mjs";
import { readAnyModel } from "./lib/any-model.mjs";
import { blankNumbers } from "../../src/shared/boss/mail/maskNames.mjs";
import { readJsonObject } from "../../src/worker/boss/router/types.ts";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

export const MODIFY = "https://www.googleapis.com/auth/gmail.modify";
export const TIDY_LABELS = Object.freeze(["Solicitations", "Newsletters", "Promotions", "Notifications", "Receipts & Bills", "Calendar & Travel"]);
/** The model's answer for a real message: kept in the inbox, never a label. */
export const REAL = "Real";
export const PARENT = "Tidy";
export const ARCHIVE_CAP = 300;
// Sorting by meaning (15 Dec 2026) files most of a pitch- and newsletter-heavy inbox: the first dry run would file
// 61 of 81 threads (75%). The stop is for broken output (nearly everything filed), not for a busy junk day.
export const SHARE_CAP = 0.9;
export const KEEP_OPEN_SHARE = 0.5;
export const MIN_HISTORY = 3;
/** Sender history (who she opens, who she writes to): read for judging only, never acted on. */
export const WINDOW_DAYS = 30;
/**
 * Forward only (her ruling, 15 Dec 2026: "keep going forward with emails no need to clean out old ones"): only
 * inbox mail from the last FORWARD_DAYS is ever judged or archived; the old backlog is never touched. Three days
 * covers a missed morning or a weekend the Mac was off.
 */
export const FORWARD_DAYS = 3;
/** Mail this fresh is never touched, so nothing vanishes while she reads; the 05:30 run clears the night's junk. */
export const RECENT_MS = 2 * 3600_000;
export const READS_PER_RUN = Number(process.env.INBOX_TIDY_READS_PER_RUN ?? 1000);
/**
 * Gmail's "units per minute per user" quota on this sign-in app stopped a run after 163 thread reads in 21 s
 * (measured 29 Nov 2026, 403 rateLimitExceeded). 100 a minute keeps under it with room for Toni's reads.
 */
export const READS_PER_MINUTE = 100;
export const MODEL_BATCH = 25;
const MAX_IDS = 1000;
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const TOKEN = "https://oauth2.googleapis.com/token";
export const DIR = process.env.INBOX_TIDY_DIR ?? join(homedir(), ".boss-os", "inbox-tidy");

export class TidyStop extends Error {
  constructor(code, message, exit = 2) {
    super(`NAMED STOP [${code}] ${message}`);
    this.code = code;
    this.exit = exit;
  }
}

// ─── the token: exactly gmail.modify, or a named stop ───────────────────────────────────────────────────────

const REGRANT = "Run `cd ~/GitHub/boss-os && npm run gmail:grant-tidy` and click Allow.";

/** The clean-out's own grant, refreshed and refused unless Google answers with exactly gmail.modify. */
export async function tidyToken({ env = process.env, fetchImpl = fetch } = {}) {
  const { TONI_GMAIL_CLIENT_ID: id, TONI_GMAIL_CLIENT_SECRET: secret, TIDY_GMAIL_REFRESH_TOKEN: refresh } = env;
  if (!id || !secret || !refresh) throw new TidyStop("NO_LABEL_GRANT", `The inbox clean-out has no permission to file mail yet. ${REGRANT}`);
  let response;
  try {
    response = await fetchImpl(TOKEN, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
      body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" }),
    });
  } catch {
    throw new TidyStop("GOOGLE_UNREACHABLE", "Google could not be reached to renew the clean-out's permission. Nothing was changed.");
  }
  if (response.status === 400 || response.status === 401) {
    throw new TidyStop("TIDY_GRANT_EXPIRED", `Google refused the clean-out's saved permission (a password change, a removed grant, or the sign-in app still in Testing mode, where Google ends it after 7 days). ${REGRANT} If it dies again within a week: console.cloud.google.com → APIs & Services → OAuth consent screen → Publish app.`);
  }
  if (!response.ok) throw new TidyStop("GOOGLE_UNREACHABLE", `Google did not renew the clean-out's permission (${response.status}). Nothing was changed.`);
  const grant = await response.json().catch(() => null);
  if (!grant?.access_token || grant.scope !== MODIFY) throw new TidyStop("TIDY_GRANT_WRONG_SCOPE", `The saved permission is not exactly gmail.modify. ${REGRANT}`);
  return grant.access_token;
}

// ─── the ONE write call ─────────────────────────────────────────────────────────────────────────────────────

/** The two write shapes this file may send. Throws on anything else, before any request. */
export function writeShape(shape, labelId, tidyIds) {
  if (!tidyIds?.has?.(labelId)) throw new Error("tidyModify refused: the label is not one of the Tidy/ labels");
  if (shape === "archive") return { addLabelIds: [labelId], removeLabelIds: ["INBOX"] };
  if (shape === "undo") return { addLabelIds: ["INBOX"], removeLabelIds: [labelId] };
  throw new Error("tidyModify refused: only archive and undo exist");
}

/**
 * Archive or undo `ids` under one Tidy/ label: POST users/me/messages/batchModify, nothing else. Gmail answers
 * 204 with no per-message result, so the caller re-reads the threads to know what happened.
 */
export async function tidyModify(ids, shape, labelId, { access, tidyIds, fetchImpl = fetch }) {
  const body = writeShape(shape, labelId, tidyIds);
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_IDS || !ids.every((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id))) {
    throw new Error("tidyModify refused: 1 to 1000 message ids");
  }
  const response = await fetchImpl(`${API}/messages/batchModify`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
    body: JSON.stringify({ ids, ...body }),
  });
  if (!response.ok) throw new TidyStop("GMAIL_WRITE_FAILED", `Gmail refused the ${shape} (${response.status}). The ledger says what was applied.`);
}

/** The Tidy/ labels, created only when missing (the parent first). Returns name → id. */
export async function ensureLabels(access, { readAccess = access, read = readGmailJson, fetchImpl = fetch, create = true } = {}) {
  const have = new Map(((await read(`${API}/labels`, readAccess, { fetch: fetchImpl })).labels ?? []).map((l) => [l.name, l.id]));
  const out = new Map();
  for (const name of [PARENT, ...TIDY_LABELS.map((n) => `${PARENT}/${n}`)]) {
    if (have.has(name)) { out.set(name, have.get(name)); continue; }
    if (!create) continue;
    const response = await fetchImpl(`${API}/labels`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
      body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }),
    });
    if (!response.ok) throw new TidyStop("LABEL_NOT_MADE", `Gmail did not create the label ${name} (${response.status}). Nothing was archived.`);
    out.set(name, (await response.json()).id);
  }
  return out;
}

// ─── the read model ─────────────────────────────────────────────────────────────────────────────────────────

const header = (m, name) => (m.payload?.headers ?? []).find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";

/** Who a message is from, for the math: its List-Id when it has one, else the From address, lower-cased. */
export function senderKey(from, listId) {
  const list = /<([^>]+)>/.exec(listId ?? "")?.[1] ?? String(listId ?? "").trim();
  if (list) return `list:${list.toLowerCase()}`;
  const address = /<([^>]+)>/.exec(from ?? "")?.[1] ?? String(from ?? "").trim();
  return address.toLowerCase();
}

/** A thread as the model keeps it: per message, who, when, and the labels that matter. Subject/snippet of the newest. */
export function summarizeThread(thread) {
  const messages = (thread.messages ?? []).map((m) => {
    const labels = new Set(m.labelIds ?? []);
    return {
      id: m.id, from: senderKey(header(m, "From"), header(m, "List-Id")), name: header(m, "From").replace(/<[^>]*>/, "").replace(/"/g, "").trim(),
      date: Number(m.internalDate) || 0, unread: labels.has("UNREAD"), sent: labels.has("SENT"), starred: labels.has("STARRED"), inbox: labels.has("INBOX"),
    };
  });
  const last = [...(thread.messages ?? [])].reverse().find((m) => !(m.labelIds ?? []).includes("SENT")) ?? thread.messages?.at(-1);
  return { h: String(thread.historyId ?? ""), messages, subject: last ? header(last, "Subject").slice(0, 200) : "", snippet: String(last?.snippet ?? "").slice(0, 240) };
}

/** Per sender over the window: messages, opened, whether she wrote in any of their threads. Pure. */
export function senderStats(threads, now = Date.now()) {
  const since = now - WINDOW_DAYS * 86_400_000;
  const stats = new Map();
  for (const t of Object.values(threads)) {
    const wrote = t.messages.some((m) => m.sent);
    for (const m of t.messages) {
      if (m.sent || m.date < since) continue;
      const s = stats.get(m.from) ?? { n: 0, opened: 0, replied: false, lastOpened: 0 };
      s.n += 1;
      if (!m.unread) { s.opened += 1; s.lastOpened = Math.max(s.lastOpened, m.date); }
      if (wrote) s.replied = true;
      stats.set(m.from, s);
    }
  }
  return stats;
}

/** Why a sender is kept on structure alone, or null (a sender with little history goes to the model as a first-timer). */
export function keptSender(s) {
  if (!s) return null;
  if (s.replied) return "she writes to them";
  if (s.n >= MIN_HISTORY && s.opened / s.n >= KEEP_OPEN_SHARE) return "she opens them";
  return null;
}

/** KEEP (with why) or OFFER (to the model for a label). Per THREAD: one kept sender keeps it all. Pure. */
export function decideThread(t, stats, now = Date.now()) {
  if (!t) return { keep: "not read yet" };
  const inbox = t.messages.filter((m) => m.inbox);
  if (!inbox.length) return { keep: "not in the inbox" };
  if (t.messages.some((m) => m.starred)) return { keep: "starred" };
  if (t.messages.some((m) => m.sent)) return { keep: "she wrote in it" };
  if (Math.max(...t.messages.map((m) => m.date)) > now - RECENT_MS) return { keep: "newer than 2 hours" };
  for (const m of t.messages) {
    const why = keptSender(stats.get(m.from));
    if (why) return { keep: why };
  }
  return { offer: true };
}

// ─── reading her mailbox (read-only grant) ──────────────────────────────────────────────────────────────────

async function listThreads(access, params, read, fetchImpl, cap = 100_000) {
  const out = [];
  let pageToken = "";
  do {
    const q = new URLSearchParams({ ...params, maxResults: "500", ...(pageToken ? { pageToken } : {}) });
    const page = await read(`${API}/threads?${q}`, access, { fetch: fetchImpl });
    out.push(...(page.threads ?? []));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken && out.length < cap);
  return out;
}

const THREAD_FIELDS = "format=metadata&metadataHeaders=From&metadataHeaders=List-Id&metadataHeaders=Subject";

/**
 * The model, built incrementally: every thread in the window and the inbox's last FORWARD_DAYS, re-read only when its
 * historyId moved, at most READS_PER_RUN reads a run (inbox first). Returns the cache and how many are still unread.
 */
export async function refreshModel(access, { cache, read = readGmailJson, fetchImpl = fetch, readsPerRun = READS_PER_RUN,
  perMinute = READS_PER_MINUTE, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = Date.now }) {
  const inbox = await listThreads(access, { q: `in:inbox newer_than:${FORWARD_DAYS}d` }, read, fetchImpl);
  const recent = await listThreads(access, { q: `newer_than:${WINDOW_DAYS}d` }, read, fetchImpl);
  const want = new Map();
  for (const t of [...inbox, ...recent]) if (!want.has(t.id)) want.set(t.id, String(t.historyId ?? ""));
  const stale = [...want].filter(([id, h]) => cache.threads[id]?.h !== h);
  let reads = 0;
  const start = clock();
  for (const [id] of stale) {
    if (reads >= readsPerRun) break;
    const due = start + (reads * 60_000) / perMinute;
    if (clock() < due) await sleep(due - clock());
    cache.threads[id] = summarizeThread(await read(`${API}/threads/${encodeURIComponent(id)}?${THREAD_FIELDS}`, access, { fetch: fetchImpl }));
    reads += 1;
  }
  for (const id of Object.keys(cache.threads)) if (!want.has(id)) delete cache.threads[id];
  return { inboxIds: inbox.map((t) => t.id), reads, behind: stale.length - reads };
}

// ─── the label, read by a model ─────────────────────────────────────────────────────────────────────────────

const LABEL_SCHEMA = {
  type: "object", required: ["items"],
  properties: { items: { type: "array", items: { type: "object", required: ["n", "label"], properties: { n: { type: "integer" }, label: { type: "string", enum: [REAL, ...TIDY_LABELS, "unknown"] } } } } },
};
const INSTRUCTION = `You sort a busy founder's inbox. For each numbered email, say what it IS, one of: ${[REAL, ...TIDY_LABELS].join(", ")}. `
  + `Real: a person writing to her personally or about her work (a client, partner, investor, colleague, friend, family, a reply, a question, an introduction), `
  + `or anything she must act on (a bill due or a failed payment, a security alert or sign-in code, a legal or tax notice, a deadline, an automated alert that a customer, form or request did not get through, `
  + `a new customer review to answer, a platform or payment provider saying action is required). `
  + `Solicitations: unrequested pitches and cold sales outreach from people or firms she has no relationship with (agencies, SEO, lead lists, app development, `
  + `"quick question", guest posts, partnership or podcast asks, fake follow-ups to a pitch she never answered). `
  + `Newsletters: editorial mail she subscribed to (publications, creators, digests). Promotions: a store's or brand's sales and marketing. `
  + `Notifications: routine automated account, app and service updates that need nothing from her. Receipts & Bills: receipts and statements for payments already made. `
  + `Calendar & Travel: bookings, itineraries and automated calendar mail. "first time" means the sender has rarely or never written to her; `
  + `a first-time PERSON with a genuine, specific, personal reason to write is Real, a templated pitch is a Solicitation. `
  + `If you are not sure whether it is Real, answer "Real". Answer {"items":[{"n":<number>,"label":"<label>"}]} with one item per email.`;

/**
 * Read each offered thread for what it is: the map holds REAL or one Tidy/ label. Only a Tidy/ label is ever
 * archived; REAL, "unknown", any other answer or no answer KEEPS the thread.
 */
export async function labelThreads(offered, { read = readAnyModel } = {}) {
  const labels = new Map();
  for (let i = 0; i < offered.length; i += MODEL_BATCH) {
    const batch = offered.slice(i, i + MODEL_BATCH);
    const source = batch.map((t, k) => {
      const from = t.messages.find((m) => !m.sent) ?? t.messages[0];
      const hints = [from?.from?.startsWith("list:") ? "mailing list" : "", t.firstTime ? "first time" : ""].filter(Boolean).join(", ");
      // The preview may reach a free lane with its names; SSN, card and account shapes never do.
      return blankNumbers(`${k + 1}. From: ${from?.name || from?.from}${hints ? ` (${hints})` : ""} | Subject: ${t.subject} | Snippet: ${t.snippet}`);
    }).join("\n");
    let answer = null;
    try {
      const r = await read({ worker: "simone", instruction: INSTRUCTION, source, maxOutputTokens: 1200, json: { name: "inbox_labels", schema: LABEL_SCHEMA } }, process.env);
      if (r?.status === "ok") answer = readJsonObject(String(r.text));
    } catch { answer = null; }
    for (const item of Array.isArray(answer?.items) ? answer.items : []) {
      const t = batch[Number(item?.n) - 1];
      if (t && (item.label === REAL || TIDY_LABELS.includes(item.label)) && !labels.has(t.id)) labels.set(t.id, item.label);
    }
  }
  return labels;
}

// ─── a run ──────────────────────────────────────────────────────────────────────────────────────────────────

const today = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(now));

function loadCache(dir) {
  try { const c = JSON.parse(readFileSync(join(dir, "model.json"), "utf8")); if (c?.version === 1 && c.threads) return c; } catch { /* first run */ }
  return { version: 1, threads: {} };
}

/** The plan: which inbox threads go under which label, capped, with the share stop. Pure over the model. */
export function planRun({ cache, inboxIds, labels, now = Date.now() }) {
  const stats = senderStats(cache.threads, now);
  const kept = {};
  const offered = [];
  for (const id of inboxIds) {
    const t = cache.threads[id];
    const d = decideThread(t, stats, now);
    if (d.keep) { kept[d.keep] = (kept[d.keep] ?? 0) + 1; continue; }
    offered.push({ id, ...t, firstTime: t.messages.some((m) => !m.sent && (stats.get(m.from)?.n ?? 0) < MIN_HISTORY) });
  }
  return { stats, kept, offered };
}

/** A dry run never stops here: it writes its list with the stop named, so the stop can be read before going live. */
export const overShare = (n, inboxCount) => inboxCount > 0 && n / inboxCount > SHARE_CAP;

export function capArchive(offered, labels, inboxCount, { enforce = true } = {}) {
  const archive = offered.filter((t) => TIDY_LABELS.includes(labels.get(t.id)))
    .sort((a, b) => Math.max(...a.messages.map((m) => m.date)) - Math.max(...b.messages.map((m) => m.date)))
    .slice(0, ARCHIVE_CAP);
  if (enforce && overShare(archive.length, inboxCount)) {
    throw new TidyStop("TOO_MANY", `This run would archive ${archive.length} of ${inboxCount} inbox threads (over ${Math.round(SHARE_CAP * 100)}%), so it archived nothing. Read the dry run before changing the rule.`);
  }
  return archive;
}

/** The switch: Boss OS setting inbox_tidy_live. Throws when it cannot be read; the caller then runs dry. */
export async function readLiveSwitch() {
  const api = await bossApi();
  const r = await api.get("/duties/inbox-tidy/config");
  return r?.live === true;
}

/** Saves the run's report where she can read it (GET /api/boss/duties/inbox-tidy/report?format=text). Best effort: returns a reason, or null when saved. */
export async function postReport(body) {
  try { await (await bossApi()).post("/duties/inbox-tidy/report", body); return null; } catch (e) { return String(e?.message ?? e).slice(0, 120); }
}

/**
 * Just before anything is written (and in a dry run, so its list is honest): re-read each candidate thread's labels
 * and hold back what she starred or Gmail marks important since the cached read. A thread that cannot be re-read is
 * held back too. Returns { safe, heldBack }.
 */
export async function freshCheck(candidates, { access, read, fetchImpl }) {
  const safe = [];
  let heldBack = 0;
  for (const t of candidates) {
    let ok = false;
    try {
      const th = await read(`${API}/threads/${encodeURIComponent(t.id)}?format=minimal`, access, { fetch: fetchImpl });
      const now = (th.messages ?? []).flatMap((m) => m.labelIds ?? []);
      ok = (th.messages ?? []).length > 0 && !now.includes("STARRED") && !now.includes("IMPORTANT");
    } catch { ok = false; }
    if (ok) safe.push(t); else heldBack += 1;
  }
  return { safe, heldBack };
}

export async function run({
  mode = "dry", env = process.env, now = Date.now(), dir = DIR, fetchImpl = fetch, read = readGmailJson, model = readAnyModel,
  readToken = () => personalToken({ env, fetchImpl }), writeToken = () => tidyToken({ env, fetchImpl }), say = (l) => console.log(l), pace = null,
  isLive = readLiveSwitch, saveReport = postReport,
} = {}) {
  mkdirSync(dir, { recursive: true });
  // THE SWITCH is the Boss OS setting inbox_tidy_live, read through the API (a file never reached the cloud container).
  // Anything but a clear "true" (off, unreadable, Boss OS down) is a dry run: unknown is never live.
  let live = false;
  let switchNote = null;
  if (mode === "auto" || mode === "live") {
    try { live = (await isLive()) === true; } catch (e) { switchNote = `NOTE [SWITCH_UNREADABLE] The inbox clean-out switch could not be read (${String(e?.message ?? e).slice(0, 100)}), so this is a dry run and nothing was changed.`; }
  }
  if (mode === "auto") mode = live ? "live" : "dry";
  if (mode === "live" && !live) throw new TidyStop("TIDY_NOT_LIVE", `Live mode is off: the Boss OS setting inbox_tidy_live is not "true"${switchNote ? " (and could not be read)" : ""}. Nothing was changed.`);
  const write = mode === "live" ? await writeToken() : null;
  let access;
  try { access = await readToken(); } catch (e) {
    throw new TidyStop("NO_READ_GRANT", `Her Gmail could not be read (${e.rejected ? "the read-only permission was refused" : "Google did not answer"}). Nothing was changed.`);
  }
  const cache = loadCache(dir);
  let model0;
  try { model0 = await refreshModel(access, { cache, read, fetchImpl, ...(pace ? { sleep: pace } : {}) }); } catch (e) {
    throw new TidyStop("GMAIL_READ_FAILED", `Reading her mailbox failed part-way (${String(e?.message ?? e).slice(0, 80)}), so nothing was archived.`);
  } finally {
    writeFileSync(join(dir, "model.json"), JSON.stringify(cache), { mode: 0o600 });
  }
  const { inboxIds, reads, behind } = model0;
  const { kept, offered } = planRun({ cache, inboxIds, now });
  const labels = await labelThreads(offered, { read: model });
  const unknown = offered.filter((t) => !labels.has(t.id)).length;
  const real = offered.filter((t) => labels.get(t.id) === REAL);
  if (real.length) kept["a real message"] = real.length;
  const candidates = capArchive(offered, labels, inboxIds.length, { enforce: mode === "live" });
  // The cached copy can be hours old: look at each thread's labels NOW and keep anything she starred or Gmail marks
  // important. A thread that cannot be read again is kept (unknown is never archived).
  const { safe: archive, heldBack } = await freshCheck(candidates, { access, read, fetchImpl });
  const day = today(now);
  const byLabel = {};
  for (const t of archive) byLabel[labels.get(t.id)] = (byLabel[labels.get(t.id)] ?? 0) + 1;

  let archived = 0;
  let unapplied = 0;
  if (mode === "live" && archive.length) {
    const ids = await ensureLabels(write, { readAccess: access, read, fetchImpl });
    const tidyIds = new Set(TIDY_LABELS.map((n) => ids.get(`${PARENT}/${n}`)));
    const ledgerPath = join(dir, `${day}.json`);
    const prior = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")) : { date: day, items: [] };
    const items = archive.map((t) => ({ thread: t.id, messages: t.messages.filter((m) => m.inbox).map((m) => m.id), label: labels.get(t.id), labelId: ids.get(`${PARENT}/${labels.get(t.id)}`), status: "pending" }));
    prior.items.push(...items);
    writeFileSync(ledgerPath, JSON.stringify(prior, null, 1), { mode: 0o600 });
    for (const name of TIDY_LABELS) {
      const group = items.filter((i) => i.label === name);
      const msgIds = group.flatMap((i) => i.messages);
      for (let k = 0; k < msgIds.length; k += MAX_IDS) await tidyModify(msgIds.slice(k, k + MAX_IDS), "archive", group[0].labelId, { access: write, tidyIds, fetchImpl });
    }
    for (const item of items) {
      const t = await read(`${API}/threads/${encodeURIComponent(item.thread)}?format=minimal`, access, { fetch: fetchImpl });
      const done = (t.messages ?? []).filter((m) => item.messages.includes(m.id) && !(m.labelIds ?? []).includes("INBOX") && (m.labelIds ?? []).includes(item.labelId));
      item.status = done.length === item.messages.length ? "archived" : done.length ? "partly archived" : "not applied";
      item.messages = done.map((m) => m.id);
      if (done.length) archived += 1;
      if (item.status !== "archived") unapplied += 1;
    }
    writeFileSync(ledgerPath, JSON.stringify(prior, null, 1));
  }

  const census = `INBOX TIDY ${mode === "live" ? "LIVE" : "DRY RUN"} ${day}: new mail (last ${FORWARD_DAYS} days) ${inboxIds.length} threads; ${mode === "live" ? "archived" : "would archive"} ${mode === "live" ? archived : archive.length} `
    + `(${Object.entries(byLabel).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}); kept ${Object.values(kept).reduce((a, b) => a + b, 0)} `
    + `(${Object.entries(kept).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}); held back at the last look (starred, important or unreadable) ${heldBack}; model unsure, kept ${unknown}; read ${reads} threads this run`;
  const who = (t) => `${t.messages.find((m) => !m.sent)?.name ?? ""} — ${t.subject}`;
  const lines = [census, ""];
  if (overShare(archive.length, inboxIds.length)) lines.push(`STOP: a live run would stop by name (TOO_MANY): ${archive.length} of ${inboxIds.length} is over ${Math.round(SHARE_CAP * 100)}% of the inbox.`, "");
  for (const name of TIDY_LABELS) {
    const group = archive.filter((t) => labels.get(t.id) === name);
    lines.push(`## ${name} (${group.length}) ${mode === "live" ? "archived under Tidy/" + name : "would be archived"}`, ...group.slice(0, 60).map((t) => `- ${who(t)}`), "");
  }
  lines.push(`## Kept as a real message (${real.length})`, ...real.slice(0, 30).map((t) => `- ${who(t)}`), "");
  lines.push(mode === "live" ? "To undo: each archived thread is in Gmail under its Tidy/ label; move it back to the inbox from there." : "Nothing was changed.");
  let reportNote = null;
  if (mode !== "live") writeFileSync(join(dir, `dry-run-${day}.txt`), lines.join("\n"), { mode: 0o600 });
  const why = await saveReport({ day, mode, text: lines.join("\n") });
  if (why) reportNote = `NOTE [REPORT_NOT_SAVED] The report could not be saved to Boss OS (${why}); the run itself is unaffected.`;
  say(census);
  if (switchNote) say(switchNote);
  if (reportNote) say(reportNote);
  say(why ? "Report: not saved." : "Report: boss.sequoiataylor.com/api/boss/duties/inbox-tidy/report?format=text");
  if (mode === "live") say(`Undo: npm run inbox-tidy -- --undo ${day}`);
  if (!inboxIds.length) say("Inbox already clean: 0 to archive.");
  const out = outputLines({ mode, planned: archive.length, archived, unapplied, kept: Object.values(kept).reduce((a, b) => a + b, 0) });
  // Owed: one clean inbox a live run. Switched off (not live), nothing is archived, so nothing is owed, and it says why.
  console.log(owedLines(mode === "live" ? 1 : 0, "inbox cleaned out", "live mode is off, so the clean-out archives nothing"));
  for (const l of out) say(l);
  return { mode, archive, archived, kept, unknown, behind, census };
}

/**
 * The run's census in the shape duty-run.sh and the Agents page read (12 Dec 2026, Simone amber: 7 OK runs that
 * "made 0"). What this duty owes is "the inbox cleaned out", once a day (migration 0408), so the count is that:
 * 1 when a live run left the inbox holding only what she reads (every planned archive applied, or none needed),
 * else 0 with a named NOTE saying why. A dry run never counts: until the inbox_tidy_live setting is "true" the
 * duty has cleaned nothing, and the Agents page must keep saying so (amber), with the reason on the line.
 * The OUTPUT line is last, so it is the one duty-run.sh keeps.
 */
export function outputLines({ mode, planned, archived, unapplied = 0, kept }) {
  if (mode !== "live") {
    return [
      `NOTE [DRY_RUN] Live mode is off (the Boss OS setting inbox_tidy_live is not "true"), so nothing was archived; a live run would have archived ${planned}.`,
      `OUTPUT 0 inbox cleaned out (dry run, LIVE off; would archive ${planned})`,
    ];
  }
  if (unapplied > 0) {
    return [
      `NOTE [NOT_ALL_ARCHIVED] ${unapplied} of ${planned} threads did not leave the inbox (see today's ledger), so the inbox is not clean.`,
      `OUTPUT 0 inbox cleaned out (${archived} archived, ${unapplied} not applied)`,
    ];
  }
  const why = kept === 0 ? "The inbox was empty" : `Every one of the ${kept} inbox threads is one she reads`;
  const lines = planned === 0 ? [`NOTE [ALREADY_CLEAN] ${why}, so there was nothing to archive.`] : [];
  return [...lines, `OUTPUT 1 inbox cleaned out (${archived} archived, ${kept} kept)`];
}

/** Undo one day: threads that still carry their Tidy/ label and are not in TRASH or SPAM go back to the inbox. */
export async function undo(day, { env = process.env, dir = DIR, fetchImpl = fetch, read = readGmailJson,
  readToken = () => personalToken({ env, fetchImpl }), writeToken = () => tidyToken({ env, fetchImpl }), say = (l) => console.log(l) } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) throw new TidyStop("UNDO_NEEDS_DATE", "Say which day: npm run inbox-tidy -- --undo YYYY-MM-DD.");
  const path = join(dir, `${day}.json`);
  if (!existsSync(path)) throw new TidyStop("NO_LEDGER", `Nothing was archived on ${day} (no ledger).`);
  const ledger = JSON.parse(readFileSync(path, "utf8"));
  const write = await writeToken();
  const access = await readToken();
  // The real Tidy/ labels, read from Gmail: a ledger can name only those, never TRASH, SPAM or another label.
  const real = await ensureLabels(write, { readAccess: access, read, fetchImpl, create: false });
  const tidyIds = new Set(TIDY_LABELS.map((n) => real.get(`${PARENT}/${n}`)).filter(Boolean));
  let restored = 0, skipped = 0;
  for (const item of ledger.items) {
    if (!item.messages?.length || item.status === "restored" || !tidyIds.has(item.labelId)) { if (item.status !== "restored") skipped += 1; continue; }
    const t = await read(`${API}/threads/${encodeURIComponent(item.thread)}?format=minimal`, access, { fetch: fetchImpl });
    const back = (t.messages ?? []).filter((m) => item.messages.includes(m.id)).filter((m) => {
      const l = m.labelIds ?? [];
      return l.includes(item.labelId) && !l.includes("TRASH") && !l.includes("SPAM") && !l.includes("INBOX");
    }).map((m) => m.id);
    if (!back.length) { skipped += 1; continue; }
    await tidyModify(back, "undo", item.labelId, { access: write, tidyIds, fetchImpl });
    item.status = "restored";
    restored += 1;
  }
  writeFileSync(path, JSON.stringify(ledger, null, 1));
  say(`INBOX TIDY UNDO ${day}: ${restored} threads back in the inbox; ${skipped} left alone (she had moved, trashed or re-filed them).`);
  say(`OUTPUT ${restored} threads restored`);
  return { restored, skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const u = args.indexOf("--undo");
  const job = u >= 0 ? undo(args[u + 1]) : run({ mode: args.includes("--live") ? "live" : args.includes("--auto") ? "auto" : "dry" });
  job.then(() => { process.exitCode = 0; }, (e) => {
    console.error(e instanceof TidyStop ? e.message : `NAMED STOP [TIDY_FAILED] ${String(e?.message ?? e).slice(0, 160)} Nothing more was changed.`);
    process.exitCode = e instanceof TidyStop ? e.exit : 1;
  });
}
