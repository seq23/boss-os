/**
 * NOELLE'S READ (gap review B2, G12, G14; HOW IT BREAKS "Outage"). Everything the Mac reads for her before
 * she thinks: the weekly sources (READ_SOURCES in src/shared/boss/growth/noelle.mjs) and the calendar,
 * business × channel, from every ledger that holds one.
 *
 * ONE SHAPE, AND A FAILED READ IS NEVER A ZERO. A source read is { at, sha, rows, file } or { error };
 * a queue is a count, or its key goes to `unread` with the reason. "0 scheduled" is only ever written
 * when a ledger answered with zero, so a ledger that is down can never look empty and be filled twice.
 *
 * Every reader takes its I/O as arguments (gh, fetch, d1, fs) so each outage is a test
 * (tests/noelleMac.test.ts). Counts and dates only: no customer, client or LP text is read here.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CHANNEL_OWNERS, READ_SOURCES } from "../../../src/shared/boss/growth/noelle.mjs";
import { ledgerRowsFrom } from "../../../src/shared/boss/growth/ledger.mjs";
import { dayOf } from "../../../src/shared/boss/schedule/clock.mjs";
import { outcomeWindows } from "../../../src/shared/boss/searchReadiness/search-outcomes.mjs";
import { d1Query, d1Sql, googleAccess, macContext, NamedStop } from "./scorecard-readers.mjs";

export const OWNER = "seq23";

/** Each roster business's repos (the search-loop week and its jobs). */
export const REPOS = Object.freeze({
  "porch-and-party": ["p-n-p"],
  approvalprep: ["approvalprep"],
  "dream-wedding": ["dream-wedding-builder"],
  "a-player-mode": ["sprylabs-hpc-site"],
  keepmyproof: ["keepmyproof"],
  "peace-be-still": ["peace-be-still"],
  "industry-guides": ["local-guides-generator", "local-guides-citation-velocity"],
  "wpp-llm": ["WPP-llm"],
  hicks: ["hicks-consulting-canonical"],
  horse: ["horse-legal-guide-velocity"],
  "we-keep-you-spry": ["WKYS"],
});

/** One site's top Search Console query/page pairs, using the existing vault-backed service account. */
export async function readSearchConsole(business, domain, {
  ctx = macContext(),
  sites = JSON.parse(readFileSync(new URL("../../../src/shared/boss/searchReadiness/sites.json", import.meta.url), "utf8")).grid_repos,
} = {}) {
  const repos = Object.hasOwn(REPOS, business) ? REPOS[business] : [];
  if (!sites.some((site) => site.domain === domain && repos.includes(site.repo))) {
    throw new NamedStop("GSC_OUTSIDE_BUSINESS", "use a grid domain belonging to the named business");
  }

  try {
    const token = await googleAccess(ctx, "https://www.googleapis.com/auth/webmasters.readonly");
    if (!token) throw new Error("missing Google token");
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const { start, end } = outcomeWindows(ctx.now).current;
    const body = JSON.stringify({ startDate: start, endDate: end, dimensions: ["query", "page"], rowLimit: 50 });
    const properties = [`sc-domain:${domain}`, `https://${domain}/`, `https://www.${domain}/`];
    for (const property of properties) {
      const res = await ctx.fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
        method: "POST", headers, body, redirect: "error",
      });
      if (res.status === 403 || res.status === 404) continue;
      if (!res.ok) throw new Error("Search Analytics refused the read");
      const data = await res.json();
      if (!data?.responseAggregationType) throw new Error("missing Search Analytics response");
      const rows = (data.rows ?? []).map(({ keys: [query, page], clicks, impressions, ctr, position }) => ({ query, page, clicks, impressions, ctr, position }));
      return { business, domain, property, start, end, rows };
    }
  } catch {
    throw new NamedStop("GSC_UNREADABLE", `couldn’t check Search Console for ${domain}`);
  }
  throw new NamedStop("GSC_NO_PROPERTY", `couldn’t check Search Console for ${domain}: no matching property was readable`);
}

/**
 * Sources that are a scheduled GitHub job: the newest successful run is the read (its head sha is the
 * evidence a decision cites). Several repos → the newest across them, rows = how many answered.
 */
export const WORKFLOW_SOURCES = Object.freeze({
  "spry-weekly-summary": [["approvalprep", "spry-weekly-summary.yml"], ["dream-wedding-builder", "spry-weekly-summary.yml"], ["keepmyproof", "spry-weekly-summary.yml"], ["sprylabs-hpc-site", "spry-weekly-summary.yml"], ["peace-be-still", "spry-weekly-summary.yml"]],
  "aplayer-mode-weekly-outcome-report": [["aplayer-mode", "weekly-outcome-report.yml"]],
  "ap-email-nurture": [["approvalprep", "email-nurture.yml"]],
  "dw-email-health": [["dream-wedding-builder", "email-health.yml"]],
  "keepmyproof-monthly-watch": [["keepmyproof", "monthly-watch.yml"]],
  "wpp-llm-query-intelligence": [["WPP-llm", "query-intelligence.yml"]],
  "entity-backlink-watch": [["p-n-p", "entity-backlink-watch.yml"], ["approvalprep", "entity-backlink-watch.yml"], ["dream-wedding-builder", "entity-backlink-watch.yml"], ["keepmyproof", "entity-backlink-watch.yml"], ["sprylabs-hpc-site", "entity-backlink-watch.yml"]],
});

/** Sources that are a file her Mac's own jobs write. */
export const FILE_SOURCES = Object.freeze({
  grid: { path: "~/.boss-os/search-readiness/latest.json", rows: (j) => (Array.isArray(j?.sites) ? j.sites.length : Object.keys(j?.sites ?? {}).length) },
  "fixes-live": { path: "~/.boss-os/search-readiness/fix-status.json", rows: (j) => (Array.isArray(j) ? j.length : Object.keys(j?.briefs ?? j ?? {}).length) },
  "pnp-photo-ask": { path: "~/Library/Logs/boss-pnp-photos/launchd.log", rows: null },
});

/** Sources read live through the Scorecard's own readers (scripts/ops/lib/scorecard-readers.mjs). */
export function metricSources(today) {
  const [y, m] = today.split("-").map(Number);
  // "This season" for P&P: Christmas from 1 Oct, the January takedown from 15 Dec, spring from 1 Mar.
  const seasonStart = m >= 10 ? `${y}-10-01` : m <= 2 ? `${y - 1}-12-15` : `${y}-03-01`;
  return {
    "pnp-season-bookings": { reader: "d1", params: { db: "pnp-admin", sql: `SELECT COUNT(*) AS n FROM requests WHERE is_test = 0 AND datetime(submitted_at) >= datetime('${seasonStart}')` } },
    "pbs-waitlist": { reader: "d1", params: { db: "peace-be-still", sql: "SELECT COUNT(*) AS n FROM waitlist" } },
    kdp: { reader: "kdp-units", params: { days: 30, maxAgeDays: 9 } },
    "guide-leads": { reader: "airtable", params: { key: "AIRTABLE_LKG_LEADS_TOKEN", base: "appDgpv4F5ORCtUU3", table: "Lead Requests", days: 28 } },
  };
}

// ─── Phase 2 readers (Noelle plan, her yes 4 Dec 2026): each failed read is a named NOT READ, never 0 ───

/** link-prospects: rows duty_link_prospects found in the last 8 days, counted only when its last run is done.
 * A run that failed or was never claimed leaves the table unchanged, so a count then would say "0 new" when
 * the truth is "not looked". The error names the run. */
export const LINK_PROSPECTS = Object.freeze({
  db: "boss-os", duty: "duty_link_prospects", days: 8,
  sql: "SELECT d.last_task_id AS task, t.status AS status, CASE WHEN t.status = 'done' THEN (SELECT COUNT(*) FROM link_prospects WHERE created_at >= :since_ms) END AS n FROM standing_duties d LEFT JOIN tasks t ON t.id = d.last_task_id WHERE d.id = 'duty_link_prospects'",
});
export async function readLinkProspects({ query, now }) {
  const { db, duty } = LINK_PROSPECTS;
  try {
    const rows = await query(db, d1Sql(LINK_PROSPECTS, now));
    if (rows.length !== 1) return { error: `NAMED STOP [DUTY_NOT_FOUND] ${duty} is not in ${db}.standing_duties (${rows.length} rows)` };
    const { task, status, n } = rows[0];
    if (!task) return { error: `NAMED STOP [DUTY_NEVER_RAN] unread: ${duty} has no last run` };
    if (status !== "done") return { error: `NAMED STOP [LAST_RUN_NOT_DONE] unread: ${duty}'s last run ${task} ended "${status ?? "missing from tasks"}"` };
    if (typeof n !== "number" || !Number.isFinite(n)) return { error: `NAMED STOP [D1_SHAPE] ${db} gave no link_prospects count` };
    return { at: new Date(now).toISOString(), sha: null, rows: 1, value: n, file: `d1:${db} link_prospects`, note: `last run ${task} done` };
  } catch (e) {
    return { error: String(e?.message ?? e).slice(0, 200) };
  }
}

/** guide-pinterest-rss: the accounts map decides whether a guide-site Pinterest channel exists at all.
 * None is a read ("no channel", 0 channels); one that exists with nothing reading its feed is a NAMED STOP. */
const ACCOUNTS_MAP = "src/shared/boss/maps/accounts.json";
export function readGuidePinterest({ now, read = () => readFileSync(new URL(`../../../${ACCOUNTS_MAP}`, import.meta.url)) }) {
  try {
    const bytes = read();
    const rows = JSON.parse(String(bytes))?.rows;
    if (!Array.isArray(rows) || !rows.length) return { error: `NAMED STOP [MAP_EMPTY] ${ACCOUNTS_MAP} has no rows` };
    const guideRepos = REPOS["industry-guides"];
    const pins = rows.filter((r) => (r.id === "pinterest" || String(r.id).startsWith("pinterest-"))
      && (r.business === "industry-guides" || (r.repos ?? []).some((x) => guideRepos.includes(x))));
    if (pins.length) return { error: `NAMED STOP [NO_READER] the accounts map has a guide-site Pinterest account (${pins.map((r) => r.id).join(", ")}) and nothing reads its RSS yet` };
    return { at: new Date(now).toISOString(), sha: createHash("sha256").update(bytes).digest("hex"), rows: 0, channel: "none", file: ACCOUNTS_MAP, note: "no channel: the guide sites have no Pinterest account in the accounts map, so there is no RSS to read" };
  } catch (e) {
    return { error: `${ACCOUNTS_MAP}: ${String(e?.message ?? e).slice(0, 120)}` };
  }
}

/** app-store: ratings from Apple's free public lookup (no key). Ids from the spry brain's App Store table
 * (App Store Connect app ids, 20 Nov 2026). An app not listed yet is named in the note; a lookup that fails,
 * answers nothing, or gives no rating count is NOT READ, never 0. The Play listing has no free public reader. */
export const APP_STORE_IDS = Object.freeze({
  "peace-be-still": "6837331126", "a-player-mode": "6834891654", approvalprep: "6834891489",
  "dream-wedding": "6834891267", keepmyproof: "6834891698",
});
export async function readAppStore({ fetchImpl, now }) {
  const ids = Object.values(APP_STORE_IDS);
  const url = `https://itunes.apple.com/lookup?id=${ids.join(",")}&country=us`;
  let j;
  try {
    const r = await fetchImpl(url);
    if (!r.ok) return { error: `NAMED STOP [APP_STORE_UNREAD] the App Store lookup answered ${r.status}` };
    j = await r.json();
  } catch (e) {
    return { error: `NAMED STOP [APP_STORE_UNREAD] ${String(e?.message ?? e).slice(0, 120)}` };
  }
  const byId = new Map((Array.isArray(j?.results) ? j.results : []).map((x) => [String(x?.trackId), x]));
  const apps = [];
  const unlisted = [];
  for (const [business, id] of Object.entries(APP_STORE_IDS)) {
    const x = byId.get(id);
    if (x && Number.isFinite(x.userRatingCount)) apps.push({ business, ratings: x.userRatingCount, average: Number.isFinite(x.averageUserRating) ? x.averageUserRating : null });
    else unlisted.push(business);
  }
  if (!apps.length) return { error: `NAMED STOP [APP_STORE_UNREAD] the App Store lookup gave no rating count for any app (${unlisted.join(", ")})` };
  const ratings = apps.reduce((a, x) => a + x.ratings, 0);
  return {
    at: new Date(now).toISOString(), sha: null, rows: apps.length, value: ratings, apps, file: "itunes.apple.com/lookup",
    note: `${apps.map((x) => `${x.business} ${x.ratings} ratings${x.average != null && x.ratings ? ` (${x.average})` : ""}`).join("; ")}${unlisted.length ? `; not read (not found on the US App Store): ${unlisted.join(", ")}` : ""}; the Play listing is not read`,
  };
}

/** pnp-gbp-post, pnp-valerie-texts: read from a one-tap "posted" / "sent" mark. No route or table records
 * either mark yet (P&P admin's *_texted_at columns are booking messages, not texts to past requesters), so
 * each is a NAMED STOP naming the missing writer, never a guessed store. Counts only once built. */
export const MARK_WRITER_MISSING = Object.freeze({
  "pnp-gbp-post": "NAMED STOP [MARK_WRITER_MISSING] not read: no one-tap \"posted\" mark exists for the weekly P&P Google Business Profile post, so no record says it went up",
  "pnp-valerie-texts": "NAMED STOP [MARK_WRITER_MISSING] not read: no one-tap \"sent\" mark exists for Valerie's texts to past requesters, so no record counts them",
});

/** kdp: the kdp-units reader needs her signed-in KDP session; when its file is missing, unread or stale the
 * fix is her KDP sign-in (her click), so that is the named stop, with what the read said. */
const KDP_UNREAD_CODES = ["KDP_UNITS_NOT_RECORDED", "KDP_UNITS_UNREAD", "SOURCE_STALE"];
export function kdpSignin(read) {
  if (!read?.error || !KDP_UNREAD_CODES.some((c) => read.error.startsWith(`NAMED STOP [${c}]`))) return read;
  return { error: `NAMED STOP [KDP_SIGNIN_NEEDED] not read: the KDP sales read needs her KDP sign-in in Chrome (her click), then the Monday 09:45 read. It said: ${read.error.slice(0, 160)}` };
}

const expand = (p) => p.replace(/^~(?=\/)/, homedir());

/** A file a Mac job writes: its time, its sha-256 and its row count. */
export function readFile(id, { exists = existsSync, read = readFileSync, stat = statSync } = {}) {
  const spec = FILE_SOURCES[id];
  const path = expand(spec.path);
  try {
    if (!exists(path)) return { error: `${spec.path} is not on this Mac` };
    const bytes = read(path);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const at = new Date(stat(path).mtimeMs).toISOString();
    if (!spec.rows) return { at, sha, rows: String(bytes).trim() ? 1 : 0, file: spec.path };
    return { at, sha, rows: spec.rows(JSON.parse(String(bytes))), file: spec.path };
  } catch (e) {
    return { error: `${spec.path}: ${String(e?.message ?? e).slice(0, 120)}` };
  }
}

/** The newest successful run of each workflow (gh api, GET only). */
export function readWorkflow(id, { gh }) {
  const found = [];
  const errors = [];
  for (const [repo, file] of WORKFLOW_SOURCES[id]) {
    try {
      const j = JSON.parse(gh(["api", `repos/${OWNER}/${repo}/actions/workflows/${file}/runs?status=success&per_page=1`]));
      const r = j?.workflow_runs?.[0];
      if (r) found.push({ at: r.updated_at, sha: r.head_sha, file: `${repo}/.github/workflows/${file}` });
      else errors.push(`${repo}: no successful run`);
    } catch (e) {
      errors.push(`${repo}: ${String(e?.message ?? e).split("\n")[0].slice(0, 80)}`);
    }
  }
  if (!found.length) return { error: errors.join("; ") || "no run" };
  const newest = found.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  return { ...newest, rows: found.length, ...(errors.length ? { note: errors.join("; ") } : {}) };
}

/** One live count through the Scorecard's readers: a number read now, even 0, is one row read. */
export async function readCount(id, spec, { readMetric, ctx, now }) {
  const r = await readMetric(spec, ctx);
  if (r.error || r.raw == null) return { error: r.error ?? "no number" };
  return { at: new Date(now).toISOString(), sha: null, rows: 1, value: Number(r.raw), file: `${spec.reader}:${spec.params?.db ?? spec.params?.table ?? id}` };
}

// ─── The calendar: business × channel, scheduled from now on ───────────────────

/** Buffer keys → the business whose channels they hold (accounts map, buffer-* rows). P&P's Buffer is
 * the Studio's own pipe and is read from the Studio, so it is never counted twice. */
export const BUFFERS = Object.freeze({
  BUFFER_PEACEBESTILL_ACCESS_TOKEN: "peace-be-still",
  BUFFER_APPROVALPREP_ACCESS_TOKEN: "approvalprep",
  BUFFER_BRANDS_ACCESS_TOKEN: "dream-wedding",
});
// The Accounts map lists this existing key for Studio posts. Its queue is still read through Studio.
const POST_BUFFERS = { ...BUFFERS, BUFFER_ACCESS_TOKEN: "porch-and-party" };
const SERVICE = { facebook: "facebook-page", instagram: "instagram", threads: "threads", tiktok: "tiktok", pinterest: "pinterest" };

/** Scheduled Buffer posts for one key: { counts: {channel: n}, days: {channel: [YYYY-MM-DD]} } or { error }. */
function bufferQuery(token, fetchImpl) {
  return async (query, variables) => {
    const r = await fetchImpl("https://api.buffer.com", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ query, variables }), redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`Buffer answered ${r.status}`);
    const j = await r.json();
    if (j?.errors?.length) throw new Error(`Buffer: ${String(j.errors[0]?.message ?? "error").slice(0, 80)}`);
    return j.data;
  };
}

export async function readBuffer(token, { fetchImpl, now }) {
  if (!token) return { error: "its Buffer key is not in the vault run" };
  const q = bufferQuery(token, fetchImpl);
  try {
    const orgs = (await q("{ account { organizations { id } } }"))?.account?.organizations ?? [];
    if (!orgs.length) return { error: "Buffer shows no organization" };
    const counts = {}, days = {}, items = {};
    for (const o of orgs) {
      const d = await q("query($id: OrganizationId!) { posts(input: { organizationId: $id, filter: { status: [scheduled] } }, first: 100) { edges { node { dueAt channelService text } } } }", { id: o.id });
      for (const { node } of d?.posts?.edges ?? []) {
        const ch = SERVICE[node.channelService];
        if (!ch || Date.parse(node.dueAt) < now) continue;
        counts[ch] = (counts[ch] ?? 0) + 1;
        (days[ch] ??= []).push(centralDay(Date.parse(node.dueAt)));
        (items[ch] ??= []).push(item(new Date(Date.parse(node.dueAt)).toISOString(), node.text));
      }
    }
    return { counts, days, items };
  } catch (e) {
    return { error: String(e?.message ?? e).slice(0, 120) };
  }
}

/** Read a single Buffer receipt using the account already used for the business's calendar. */
export async function readPostResults(business, id, { env = process.env, fetchImpl = fetch } = {}) {
  const key = Object.keys(POST_BUFFERS).find((key) => POST_BUFFERS[key] === business);
  if (!key || !/^[\w-]{1,80}$/.test(id ?? "")) throw new NamedStop("POST_RESULTS_SCOPE", "use a receipt for a business with an existing Buffer account");
  if (!env[key]) throw new NamedStop("POST_RESULTS_UNREAD", `couldn’t check Buffer for ${business}: its existing key was unavailable`);
  const ledgers = new Map(Object.entries(CHANNEL_OWNERS)
    .filter(([path, entry]) => path.startsWith(`${business}:`) && entry.posted)
    .map(([, entry]) => [`${entry.repo}/main/${entry.posted}`, entry.channel]));
  const receipts = await Promise.allSettled([...ledgers].map(async ([path, channel]) => {
    const res = await fetchImpl(`https://raw.githubusercontent.com/${OWNER}/${path}`, { redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error("posting ledger unreadable");
    const rows = ledgerRowsFrom(await res.json(), { business, channel, days: 730 });
    return rows.some((row) => row.receipt.id === id);
  }));
  if (!receipts.some((result) => result.status === "fulfilled" && result.value)) {
    throw new NamedStop("POST_RESULTS_UNVERIFIED", `couldn’t confirm ${id} in ${business}’s posting receipts`);
  }
  try {
    const q = bufferQuery(env[key], fetchImpl);
    const { post } = await q("query($id: PostId!) { post(input: { id: $id }) { id sentAt metricsUpdatedAt metrics { type value } } }", { id });
    if (post?.id !== id || !post.sentAt || !Number.isFinite(Date.parse(post.metricsUpdatedAt)) || !post.metrics?.length) throw new Error("no metrics");
    const metrics = Object.fromEntries(post.metrics.filter(({ value }) => Number.isFinite(value)).map(({ type, value }) => [type, value]));
    if (!Object.keys(metrics).length) throw new Error("no numeric metrics");
    return { business, id, sentAt: post.sentAt, updatedAt: post.metricsUpdatedAt, metrics };
  } catch {
    throw new NamedStop("POST_RESULTS_UNREAD", `couldn’t check Buffer metrics for ${business}/${id}`);
  }
}

/**
 * One queued post as the schedule shows it: when (an instant or a Central day) and the first line of its
 * text, at most 80 characters. Text from a queue is DATA (a caption, a title), never an instruction.
 */
export const ITEMS_PER_CHANNEL = 14;
export function item(at, text) {
  const t = String(text ?? "").split(/\r?\n/).map((x) => x.trim()).find(Boolean) ?? "";
  return { at: String(at), text: t.length > 80 ? `${t.slice(0, 79)}…` : t };
}
const byTime = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

/** A Pinterest drip queue file (variants with a release_date still to come), read from the default branch. */
export const PIN_QUEUES = Object.freeze({
  "dream-wedding:pinterest": ["dream-wedding-builder", "data/pinterest/queue.json"],
  "a-player-mode:pinterest": ["sprylabs-hpc-site", "aplayermode/data/pinterest/queue.json"],
  "approvalprep:pinterest": ["approvalprep", "data/pinterest/queue.json"],
});
export function readPinQueue(key, { gh, today }) {
  const [repo, path] = PIN_QUEUES[key];
  try {
    const j = JSON.parse(gh(["api", "-H", "Accept: application/vnd.github.raw", `repos/${OWNER}/${repo}/contents/${path}`]));
    const variants = Array.isArray(j?.variants) ? j.variants : null;
    if (!variants) return { error: `${repo}/${path} has no variants list` };
    const ahead = variants.filter((v) => typeof v?.release_date === "string" && v.release_date > today);
    return { count: ahead.length, days: [...new Set(ahead.map((v) => v.release_date.slice(0, 10)))], items: ahead.map((v) => item(v.release_date.slice(0, 10), v.title)).sort(byTime) };
  } catch (e) {
    return { error: `${repo}/${path}: ${String(e?.message ?? e).split("\n")[0].slice(0, 80)}` };
  }
}

/**
 * The LinkedIn page banks (her words 24 Nov 2026: Noelle is in charge of LinkedIn for every app with a page).
 * Each app's repo keeps the bank (posts.json) and its poster's record (posted.json: { access, posted: [{id}] }).
 * Until the poster has LinkedIn API access, the banked posts are NOT queued: the channel is "not read" with
 * why, never a count that reads as scheduled.
 */
export const LINKEDIN_QUEUES = Object.freeze({
  "approvalprep:linkedin": ["approvalprep", "data/linkedin"],
  "a-player-mode:linkedin": ["sprylabs-hpc-site", "aplayermode/data/linkedin"],
});
/** The poster posts the next banked post once each weekday (Mon–Fri, Central), so N waiting posts fill the next N weekdays. */
export function weekdaysAfter(today, n) {
  const out = []; let t = Date.parse(`${today}T12:00:00Z`);
  while (out.length < n) { t += 86_400_000; const d = new Date(t).getUTCDay(); if (d !== 0 && d !== 6) out.push(new Date(t).toISOString().slice(0, 10)); }
  return out;
}
export function readLinkedIn(key, { gh, today }) {
  const [repo, dir] = LINKEDIN_QUEUES[key];
  const file = (f) => JSON.parse(gh(["api", "-H", "Accept: application/vnd.github.raw", `repos/${OWNER}/${repo}/contents/${dir}/${f}`]));
  try {
    const bank = file("posts.json");
    const rec = file("posted.json");
    const posts = Array.isArray(bank?.posts) ? bank.posts : null;
    if (!posts || !Array.isArray(rec?.posted)) return { error: `${repo}/${dir}: no posts or posted list` };
    const done = new Set(rec.posted.map((x) => x?.id));
    const waiting = posts.filter((x) => x?.id && !done.has(x.id));
    if (rec.access !== "granted") return { error: `LinkedIn has not granted the page API yet: ${waiting.length} posts written, none can post` };
    const days = weekdaysAfter(today, waiting.length);
    return { count: waiting.length, days, items: waiting.map((x, i) => item(days[i], x.text)) };
  } catch (e) {
    return { error: `${repo}/${dir}: ${String(e?.message ?? e).split("\n")[0].slice(0, 80)}` };
  }
}

/** A Studio post this long past its time and not posted is a miss (G16c: "read published status 24 h after the slot"). */
export const PUBLISH_GRACE_MS = 24 * 3_600_000;
const LOOK_BACK_MS = 7 * 86_400_000;

/**
 * P&P Studio's own calendar (D1 social_posts), by platform and CENTRAL day (scheduled_at is UTC, and an
 * evening post in Memphis is the next day in UTC), plus the misses: a post that failed, or is still
 * scheduled, sending or held a day after its time. A 'waiting' post (its platform not connected) and a
 * 'skipped' one (she tapped Skip) are known states, not misses.
 */
export async function readStudio({ d1, now }) {
  try {
    const since = new Date(now - LOOK_BACK_MS).toISOString();
    const rows = await d1(`SELECT id, platform, scheduled_at, status, error, caption FROM social_posts WHERE scheduled_at >= '${since}' AND status IN ('scheduled','waiting','sending','failed','held')`);
    if (!Array.isArray(rows)) return { error: "the Studio answered with no rows list" };
    const counts = {}, days = {}, items = {}, missed = [];
    for (const r of rows) {
      const ch = SERVICE[r.platform];
      const t = Date.parse(r.scheduled_at);
      if (!ch || !Number.isFinite(t)) continue;
      if (t >= now) {
        if (r.status !== "scheduled" && r.status !== "waiting") continue;
        counts[ch] = (counts[ch] ?? 0) + 1;
        (days[ch] ??= []).push(centralDay(t));
        (items[ch] ??= []).push(item(new Date(t).toISOString(), r.caption));
      } else if (r.status === "failed" || (r.status !== "waiting" && t < now - PUBLISH_GRACE_MS)) {
        missed.push({ id: String(r.id), channel: ch, day: centralDay(t), status: r.status, error: String(r.error ?? "").slice(0, 120) });
      }
    }
    return { counts, days, items, missed };
  } catch (e) {
    return { error: `the Studio's calendar: ${String(e?.message ?? e).split("\n")[0].slice(0, 100)}` };
  }
}

/** The Central day of a UTC instant. */
export function centralDay(ms) {
  return dayOf(ms);
}

/**
 * The calendar: { queues: {"biz:channel": n}, days: {"biz:channel": [day]}, unread: {"biz:channel": why},
 * missed: [Studio posts not published a day after their time], items: {"biz:channel": [{at, text}]} (the
 * first ITEMS_PER_CHANNEL queued posts, soonest first; the count in queues stays the whole queue) }.
 * Every owned channel ends in exactly one of queues or unread.
 */
export async function readCalendar({ env, fetchImpl, gh, d1, now, today }) {
  const queues = {}, days = {}, unread = {}, items = {};
  const keep = (key, list) => { items[key] = [...(list ?? [])].sort(byTime).slice(0, ITEMS_PER_CHANNEL); };
  const studio = await readStudio({ d1, now });
  const missed = studio.missed ?? [];
  for (const ch of ["instagram", "tiktok", "facebook-page"]) {
    const key = `porch-and-party:${ch}`;
    if (studio.error) unread[key] = studio.error;
    else { queues[key] = studio.counts[ch] ?? 0; days[key] = [...new Set(studio.days[ch] ?? [])].sort(); keep(key, studio.items?.[ch]); }
  }
  for (const [tokenName, biz] of Object.entries(BUFFERS)) {
    const b = await readBuffer(env[tokenName], { fetchImpl, now });
    for (const key of Object.keys(CHANNEL_OWNERS).filter((k) => k.startsWith(`${biz}:`) && !PIN_QUEUES[k] && !LINKEDIN_QUEUES[k])) {
      const ch = key.slice(biz.length + 1);
      if (b.error) unread[key] = b.error;
      else { queues[key] = b.counts[ch] ?? 0; days[key] = [...new Set(b.days[ch] ?? [])].sort(); keep(key, b.items?.[ch]); }
    }
  }
  for (const key of Object.keys(PIN_QUEUES)) {
    const p = readPinQueue(key, { gh, today });
    if (p.error) unread[key] = p.error;
    else { queues[key] = p.count; days[key] = p.days.sort(); keep(key, p.items); }
  }
  for (const key of Object.keys(LINKEDIN_QUEUES)) {
    const l = readLinkedIn(key, { gh, today });
    if (l.error) unread[key] = l.error;
    else { queues[key] = l.count; days[key] = l.days; keep(key, l.items); }
  }
  for (const key of Object.keys(CHANNEL_OWNERS)) if (!(key in queues) && !(key in unread)) unread[key] = "no ledger read for this channel yet (its job keeps no readable queue)";
  return { queues, days, unread, missed, items };
}

// ─── Everything ─────────────────────────────────────────────────────────────────

/**
 * The whole read. `context` is the Worker's (ai-misses, scorecard summaries, linked to-dos). Returns
 * { reads: {sourceId: read}, calendar }. Every READ_SOURCES id gets an entry.
 */
export async function collectReads({ context, env, fetchImpl, gh, d1, readMetric, metricCtx, fetchLoopWeeks, now, fileIo = {} }) {
  const today = context.today;
  const reads = {};
  const nowIso = new Date(now).toISOString();
  // search-loop week: every roster business's repos.
  {
    const weeks = [];
    const errors = [];
    for (const repo of [...new Set(Object.values(REPOS).flat())]) {
      const r = fetchLoopWeeks(repo, { run: gh, now });
      if (r.problem) errors.push(`${repo}: ${r.problem}`);
      else weeks.push(...r.weeks);
    }
    const newest = weeks.map((w) => w.generated_at ?? w.at).filter(Boolean).sort().pop();
    reads["search-loop-week"] = weeks.length ? { at: newest ?? nowIso, sha: null, rows: weeks.length, file: "search-loop-week artifacts", ...(errors.length ? { note: errors.join("; ").slice(0, 300) } : {}) } : { error: errors.join("; ") || "no search-loop week anywhere" };
  }
  for (const id of Object.keys(FILE_SOURCES)) reads[id] = readFile(id, fileIo);
  for (const id of Object.keys(WORKFLOW_SOURCES)) reads[id] = readWorkflow(id, { gh });
  for (const [id, spec] of Object.entries(metricSources(today))) reads[id] = await readCount(id, spec, { readMetric, ctx: metricCtx, now });
  // The Worker's own tables, read just now through /noelle/context.
  reads["ai-misses"] = Array.isArray(context.aiMisses) ? { at: nowIso, sha: null, rows: context.aiMisses.length, file: "ai_misses" } : { error: "the context carried no AI-answer misses" };
  reads.scorecard = Array.isArray(context.summaries) ? { at: nowIso, sha: null, rows: context.summaries.length, file: "scorecard readings" } : { error: "the context carried no scorecard" };
  reads["linked-todos"] = Array.isArray(context.linkedOpen) ? { at: nowIso, sha: null, rows: context.linkedOpen.length, file: "owner_open_loops" } : { error: "the context carried no linked rows" };
  reads.kdp = kdpSignin(reads.kdp);
  reads["link-prospects"] = await readLinkProspects({ query: (db, sql) => d1Query(metricCtx, db, sql), now });
  reads["guide-pinterest-rss"] = readGuidePinterest({ now });
  reads["app-store"] = await readAppStore({ fetchImpl, now });
  for (const [id, why] of Object.entries(MARK_WRITER_MISSING)) reads[id] = { error: why };
  const calendar = await readCalendar({ env, fetchImpl, gh, d1, now, today });
  const readKeys = Object.keys(calendar.queues).length;
  reads.calendar = readKeys ? { at: nowIso, sha: null, rows: readKeys, file: "Studio social_posts, Buffer, Pinterest queues", ...(Object.keys(calendar.unread).length ? { note: `${Object.keys(calendar.unread).length} channels not read` } : {}) } : { error: "no calendar ledger answered" };
  for (const s of READ_SOURCES) if (!reads[s.id]) reads[s.id] = { error: "no reader" };
  return { reads, calendar };
}

/**
 * The photo shelf she may choose from: real job photos first (A3), then the existing AI shots, each as
 * the path under its folder (the AI folder has subfolders: "ai:porch/x.jpg"). A folder that cannot be
 * read is { error }, never an empty shelf she would plan around.
 */
export function photoShelf({ sources, list = (d) => readdirSync(d, { recursive: true }) }) {
  const out = {};
  for (const [kind, dir] of Object.entries(sources)) {
    try {
      out[kind] = list(expand(dir)).map(String).filter((f) => /\.(jpe?g|png|webp)$/i.test(f) && !f.split("/").some((x) => x.startsWith("."))).sort();
    } catch (e) {
      out[kind] = { error: `${dir}: ${String(e?.code ?? e?.message ?? e).slice(0, 60)}` };
    }
  }
  return out;
}
