/**
 * THE SCORECARD'S READERS — one function per reader id a scorecard row may name
 * (src/shared/boss/scorecard/scorecard.mjs READER_IDS; tests/scorecard.test.ts pins that both lists match).
 *
 * Each reader takes the row's `params` and a context `{ env, now, fetch, gh, home }` and returns
 * `{ raw, at? }`: one number (or, for a start condition, a date), never a name, an address or a row of
 * data. Counts only: LP, prospect and customer names never leave their source.
 *
 * A source that cannot be read THROWS a NamedStop: `NAMED STOP [CODE] what happened`. A key the vault
 * does not hold is `KEY_MISSING` and names the key, so the row shows "No number" with the key to add.
 * A report older than the row allows is `SOURCE_STALE` — an old number is never passed off as this week's.
 *
 * Runs on her Mac through the vault (`npm run scorecard:monday`), where every key lives.
 */
import { createSign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DAY_MS } from "../../../src/shared/boss/scorecard/scorecard.mjs";
import { PEOPLE_METRICS } from "../../../src/shared/boss/growth/scoreboard.mjs";
import { peopleCount } from "./revenuecat-people.mjs";
import { readSupabase, parseExcludeList, isExcludedUser, EXCLUDE_FILE, DEFAULT_TRIAL_DAYS } from "../../brains/t2r-numbers.mjs";

export class NamedStop extends Error {
  constructor(code, sentence) { super(`NAMED STOP [${code}] ${sentence}`); this.code = code; }
}
const need = (env, key) => {
  if (!env[key]) throw new NamedStop("KEY_MISSING", `${key} is not in the Boss OS vault, so this number cannot be read. Add it with vault:set ${key}.`);
  return env[key];
};
const sinceMs = (now, days) => now - days * DAY_MS;
const sinceIso = (now, days) => new Date(sinceMs(now, days)).toISOString().replace("T", " ").slice(0, 19);

// ─── Cloudflare D1 (counts from her own databases, read-only) ─────────────────────────────────────

const dbIds = new Map();
export async function d1Query(ctx, db, sql) {
  const acct = need(ctx.env, "CLOUDFLARE_ACCOUNT_ID");
  const tok = need(ctx.env, "CLOUDFLARE_API_TOKEN");
  const h = { authorization: `Bearer ${tok}`, "content-type": "application/json" };
  if (!dbIds.size) {
    const r = await ctx.fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/d1/database?per_page=100`, { headers: h });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new NamedStop("D1_UNREADABLE", `Cloudflare refused the database list (${r.status}).`);
    for (const d of j.result ?? []) dbIds.set(d.name, d.uuid);
  }
  const id = dbIds.get(db);
  if (!id) throw new NamedStop("D1_NOT_FOUND", `no database named ${db} in the Cloudflare account.`);
  const r = await ctx.fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/d1/database/${id}/query`, { method: "POST", headers: h, body: JSON.stringify({ sql }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.success) throw new NamedStop("D1_QUERY_FAILED", `${db}: ${String(j?.errors?.[0]?.message ?? r.status).slice(0, 160)}`);
  return j.result?.[0]?.results ?? [];
}

/** `params.sql` returns one row with `n`. `:since_ms` / `:since_iso` are `params.days` before now. */
export function d1Sql(params, now) {
  let sql = String(params.sql);
  if (/:since_(ms|iso)/.test(sql)) {
    if (!params.days) throw new NamedStop("ROW_SHAPE", "the query uses a window but the row gives no days.");
    sql = sql.replaceAll(":since_ms", String(sinceMs(now, params.days))).replaceAll(":since_iso", `'${sinceIso(now, params.days)}'`);
  }
  return sql;
}

async function d1(params, ctx) {
  const rows = await d1Query(ctx, params.db, d1Sql(params, ctx.now));
  if (rows.length !== 1 || !("n" in rows[0])) throw new NamedStop("D1_SHAPE", `${params.db} returned ${rows.length} rows, not one number.`);
  const n = rows[0].n;
  return { raw: n == null ? null : typeof n === "number" ? n : /^\d{4}-\d\d-\d\d/.test(String(n)) ? String(n) : Number(n) };
}

// ─── Google (Search Console through the service account) ──────────────────────────────────────────

const b64url = (b) => Buffer.from(b).toString("base64url");
export async function googleAccess(ctx, scope, sub = null) {
  const raw = need(ctx.env, "GSC_SERVICE_ACCOUNT_JSON");
  const creds = JSON.parse(raw);
  const t = Math.floor(ctx.now / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: creds.client_email, ...(sub ? { sub } : {}), scope, aud: "https://oauth2.googleapis.com/token", iat: t, exp: t + 3600 }));
  const s = createSign("RSA-SHA256"); s.update(`${head}.${claims}`);
  const r = await ctx.fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${b64url(s.sign(creds.private_key))}` }) });
  if (!r.ok) throw new NamedStop("GOOGLE_REFUSED", `Google refused the service account (${r.status}).`);
  return (await r.json()).access_token;
}

/** The Spry Labs sites, from the one list (src/shared/boss/searchReadiness/sites.json), never retyped here. */
export function spryLabsDomains(sitesJson) {
  return (sitesJson.grid_repos ?? []).filter((s) => s.entity_parent === "spry-labs" && s.category !== "client" && !/^(?:levels\.)?time-2-read\.com$/.test(s.domain)).map((s) => s.domain);
}

async function gsc(params, ctx) {
  const tok = await googleAccess(ctx, "https://www.googleapis.com/auth/webmasters.readonly");
  const h = { authorization: `Bearer ${tok}`, "content-type": "application/json" };
  const list = await ctx.fetch("https://www.googleapis.com/webmasters/v3/sites", { headers: h }).then((r) => r.json());
  const have = new Set((list.siteEntry ?? []).map((s) => s.siteUrl));
  const domains = params.sites ?? spryLabsDomains(ctx.sites);
  if (!domains.length) throw new NamedStop("GSC_NO_SITES", "the row names no site.");
  // Search Console lags about three days; the window ends there so a fresh week is not read as empty.
  const end = new Date(ctx.now - 3 * DAY_MS).toISOString().slice(0, 10);
  const start = new Date(ctx.now - (3 + params.days) * DAY_MS).toISOString().slice(0, 10);
  let total = 0; const unread = [];
  for (const d of domains) {
    const site = [`sc-domain:${d}`, `https://${d}/`, `https://www.${d}/`].find((s) => have.has(s));
    if (!site) { unread.push(d); continue; }
    // `pages`: only the pages whose address contains one of these (a launch of a few pages on a bigger
    // site, 8 Nov 2026: the WPP Hopin and community answers). Each is its own query, summed.
    const filters = params.pages?.length ? params.pages.map((pg) => ({ dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "contains", expression: pg }] }] })) : [{}];
    let bad = false;
    for (const extra of filters) {
      const r = await ctx.fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, { method: "POST", headers: h, body: JSON.stringify({ startDate: start, endDate: end, ...extra }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { bad = true; break; }
      total += Number(j.rows?.[0]?.[params.metric] ?? 0);
    }
    if (bad) { unread.push(d); continue; }
  }
  if (unread.length === domains.length) throw new NamedStop("GSC_UNREADABLE", `Search Console would not give numbers for ${unread.join(", ")}.`);
  return { raw: total, note: unread.length ? `not read: ${unread.join(", ")}` : undefined };
}

// ─── Gumroad, Stripe, Airtable ────────────────────────────────────────────────────────────────────

async function gumroad(params, ctx) {
  const tok = need(ctx.env, "GUMROAD_ACCESS_TOKEN");
  const after = new Date(sinceMs(ctx.now, params.days)).toISOString().slice(0, 10);
  // `product` (a permalink) counts one product's sales: Gumroad's own product_id filter, the id looked
  // up from the product list. An unknown permalink is a named stop, never "every product".
  let productId = null;
  if (params.product) {
    const r = await ctx.fetch("https://api.gumroad.com/v2/products", { headers: { authorization: `Bearer ${tok}` } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new NamedStop("KEY_REFUSED", "Gumroad refused GUMROAD_ACCESS_TOKEN (401).");
    if (!r.ok || !j.success) throw new NamedStop("GUMROAD_UNREADABLE", `Gumroad products did not load (${r.status}).`);
    productId = (j.products ?? []).find((p) => [p.custom_permalink, p.permalink, p.id].includes(params.product))?.id ?? null;
    if (!productId) throw new NamedStop("GUMROAD_NO_PRODUCT", `no Gumroad product is called ${params.product}.`);
  }
  let url = `https://api.gumroad.com/v2/sales?after=${after}${productId ? `&product_id=${encodeURIComponent(productId)}` : ""}`; let n = 0;
  for (let page = 0; url && page < 50; page++) {
    const r = await ctx.fetch(url, { headers: { authorization: `Bearer ${tok}` } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new NamedStop("KEY_REFUSED", "Gumroad refused GUMROAD_ACCESS_TOKEN (401).");
    if (!r.ok || !j.success) throw new NamedStop("GUMROAD_UNREADABLE", `Gumroad sales did not load (${r.status}).`);
    for (const s of j.sales ?? []) if ((Number(s.price) > 0) === (params.kind === "paid") && !s.refunded) n++;
    url = j.next_page_url ? `https://api.gumroad.com${j.next_page_url}` : null;
  }
  return { raw: n };
}

async function stripe(params, ctx) {
  const key = need(ctx.env, params.key);
  const since = Math.floor(sinceMs(ctx.now, params.days) / 1000);
  let n = 0; let after = null;
  for (let page = 0; page < 20; page++) {
    const r = await ctx.fetch(`https://api.stripe.com/v1/charges?limit=100&created[gte]=${since}${after ? `&starting_after=${after}` : ""}`, { headers: { authorization: `Bearer ${key}` } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new NamedStop("KEY_REFUSED", `Stripe refused ${params.key} (401).`);
    if (!r.ok) throw new NamedStop("STRIPE_UNREADABLE", `Stripe charges did not load (${r.status}).`);
    for (const c of j.data ?? []) if (c.paid && c.status === "succeeded" && !c.refunded && c.livemode) n++;
    if (!j.has_more) break;
    after = j.data.at(-1).id;
  }
  return { raw: n };
}

async function airtable(params, ctx) {
  const tok = need(ctx.env, params.key);
  // `where` narrows the count (the site's leads in a table several sites share); `only_field` asks
  // Airtable for one non-personal column, so no contact detail is even fetched to be counted.
  const since = `IS_AFTER(CREATED_TIME(), DATEADD(NOW(), -${Number(params.days)}, 'days'))`;
  const formula = params.where ? `AND(${since}, ${params.where})` : since;
  let n = 0; let offset = null;
  for (let page = 0; page < 50; page++) {
    const q = new URLSearchParams({ filterByFormula: formula, pageSize: "100", ...(offset ? { offset } : {}) });
    if (params.only_field) q.append("fields[]", params.only_field);
    const r = await ctx.fetch(`https://api.airtable.com/v0/${params.base}/${encodeURIComponent(params.table)}?${q}`, { headers: { authorization: `Bearer ${tok}` } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) throw new NamedStop("KEY_REFUSED", `Airtable refused ${params.key} for the lead table (${r.status}).`);
    if (!r.ok) throw new NamedStop("AIRTABLE_UNREADABLE", `Airtable did not load the lead table (${r.status} ${String(j?.error?.type ?? "").slice(0, 60)}).`);
    n += (j.records ?? []).length;
    offset = j.offset ?? null;
    if (!offset) break;
  }
  return { raw: n };
}

// ─── RevenueCat (each app's own project, V2 secret key, read-only) ────────────────────────────────

/**
 * RevenueCat counts every phone that opened the app: before it is in a store those are test
 * devices, App Review and our own test runs, never people (23 Nov 2026: KeepMyProof's 39 "new
 * users" while it sat in App Review read as a free-to-paid gap). A people count is read only once
 * the app is public in the App Store or Google Play (`params.storeId`, the bundle id and package).
 * A store that cannot be read is "couldn't check", never "live".
 */
export async function mustBeInAStore(storeId, ctx) {
  const apple = await ctx.fetch(`https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(storeId)}`).catch(() => null);
  const aj = apple?.ok ? await apple.json().catch(() => null) : null;
  if (Number(aj?.resultCount) > 0) return;
  const play = await ctx.fetch(`https://play.google.com/store/apps/details?id=${encodeURIComponent(storeId)}&hl=en`).catch(() => null);
  if (play?.status === 200) return;
  if (!aj || !play || play.status !== 404) throw new NamedStop("STORE_UNREADABLE", `couldn't check whether ${storeId} is in the App Store or Google Play.`);
  throw new NamedStop("NOT_IN_STORE", `${storeId} is not in the App Store or Google Play yet: RevenueCat's count is test and review devices, not people.`);
}

/** The one project a RevenueCat key sees, or a named stop. */
export async function revenuecatProject(keyName, ctx) {
  const pr = await ctx.fetch("https://api.revenuecat.com/v2/projects", { headers: { authorization: `Bearer ${need(ctx.env, keyName)}` } });
  const pj = await pr.json().catch(() => ({}));
  if (pr.status === 401) throw new NamedStop("KEY_REFUSED", `RevenueCat refused ${keyName} (401).`);
  if (!pr.ok) throw new NamedStop("REVENUECAT_UNREADABLE", `RevenueCat projects did not load (${pr.status}).`);
  const projects = pj.items ?? [];
  if (projects.length !== 1) throw new NamedStop("REVENUECAT_SHAPE", `${keyName} sees ${projects.length} projects, not one.`);
  return projects[0].id;
}

/**
 * One number from a RevenueCat project (`params.metric`). Money and subscription numbers come from its
 * overview (revenue is its last 28 days; the active_* numbers are today's; it needs
 * charts_metrics:overview:read, or the cell is KEY_REFUSED and says so). The two people numbers never do:
 * the overview counts our own test runs, so they come from revenuecat-people.mjs. Totals only: no customer,
 * no transaction, no device leaves RevenueCat.
 */
async function revenuecat(params, ctx) {
  const key = need(ctx.env, params.key);
  if (params.storeId && PEOPLE_METRICS.has(params.metric)) await mustBeInAStore(params.storeId, ctx);
  const h = { authorization: `Bearer ${key}` };
  const project = await revenuecatProject(params.key, ctx);
  if (PEOPLE_METRICS.has(params.metric)) return peopleCount(ctx, { key, keyName: params.key, project, metric: params.metric });
  const r = await ctx.fetch(`https://api.revenuecat.com/v2/projects/${project}/metrics/overview`, { headers: h });
  const j = await r.json().catch(() => ({}));
  if (r.status === 403) throw new NamedStop("KEY_REFUSED", `${params.key} lacks RevenueCat's charts_metrics:overview:read permission.`);
  if (!r.ok) throw new NamedStop("REVENUECAT_UNREADABLE", `RevenueCat overview did not load (${r.status}).`);
  const m = (j.metrics ?? []).find((x) => x.id === params.metric);
  if (!m || !Number.isFinite(Number(m.value))) throw new NamedStop("REPORT_EMPTY", `RevenueCat's overview has no ${params.metric}.`);
  return { raw: Number(m.value) };
}

// ─── Reports her repos already publish ────────────────────────────────────────────────────────────

export function pick(obj, path) {
  return String(path).split(".").reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);
}

async function repoJson(params, ctx) {
  const vals = [];
  for (const f of params.files) {
    let text;
    try { text = ctx.gh(["api", `repos/seq23/${f.repo}/contents/${f.path}`, "-H", "Accept: application/vnd.github.raw"]); }
    catch {
      // A private repo the signed-in token cannot open answers "not found". Its own read-only key opens
      // that one repo and nothing else (her yes, 21 Dec 2026); without the key the row still says so.
      const deployKey = f.deployKey ? ctx.env?.[f.deployKey] : null;
      if (!deployKey || !ctx.readByDeployKey) throw new NamedStop("REPORT_MISSING", `${f.repo} has no ${f.path} on its default branch${f.deployKey ? `, or this run holds no ${f.deployKey} to open it` : ""}.`);
      try { text = ctx.readByDeployKey({ repo: f.repo, path: f.path, key: deployKey }); }
      catch { throw new NamedStop("REPORT_MISSING", `${f.repo}'s ${f.path} could not be read with ${f.deployKey}.`); }
    }
    let j; try { j = JSON.parse(text); } catch { throw new NamedStop("REPORT_UNREADABLE", `${f.repo}'s report is not JSON.`); }
    if (f.countSince) {
      // A ledger (an array of posts, each with a date at `countSince`): how many fall in the last
      // `params.days` days (8 Nov 2026: the publications' and KeepMyProof's daily posts are counted
      // from the ledgers their posting jobs already commit, never from the job's own success line).
      const list = f.field ? pick(j, f.field) : j;
      if (!Array.isArray(list)) throw new NamedStop("REPORT_EMPTY", `${f.repo}'s ${f.path} is not a list.`);
      const since = ctx.now - (params.days ?? 28) * DAY_MS;
      vals.push(list.filter((e) => Date.parse(pick(e, f.countSince)) >= since).length);
      continue;
    }
    if (f.date) {
      // A start condition: a "YYYY-MM-DD" date once it has happened, null while it has not.
      const d = pick(j, f.field);
      if (d === null) return { raw: null };
      if (typeof d !== "string" || !/^\d{4}-\d\d-\d\d/.test(d)) throw new NamedStop("REPORT_EMPTY", `${f.repo}'s report has no date at ${f.field}.`);
      return { raw: d.slice(0, 10) };
    }
    const v = Number(pick(j, f.field));
    if (!Number.isFinite(v)) throw new NamedStop("REPORT_EMPTY", `${f.repo}'s report has no number at ${f.field}.`);
    if (params.maxAgeDays && f.at) {
      const at = Date.parse(pick(j, f.at));
      if (!Number.isFinite(at) || ctx.now - at > params.maxAgeDays * DAY_MS) throw new NamedStop("SOURCE_STALE", `${f.repo}'s report is older than ${params.maxAgeDays} days.`);
    }
    vals.push(v);
  }
  const combine = params.combine ?? "sum";
  return { raw: combine === "min" ? Math.min(...vals) : vals.reduce((a, b) => a + b, 0) };
}

// ─── Files Boss OS jobs keep on her Mac (counts only) ─────────────────────────────────────────────

function lpOutcomes(params, ctx) {
  const file = join(ctx.home, ".boss-os", "lp", "outcomes.json");
  if (!existsSync(file)) throw new NamedStop("LP_OUTCOMES_MISSING", "the weekly LP outcomes count has not been written on this Mac.");
  const o = JSON.parse(readFileSync(file, "utf8"));
  const at = Date.parse(o.generated_at);
  if (!Number.isFinite(at) || ctx.now - at > (params.maxAgeDays ?? 9) * DAY_MS) throw new NamedStop("SOURCE_STALE", "the LP outcomes count is more than a week old.");
  // `replied` is the list of everyone who has replied (its length only — never a name); `tally` is what changed in one run.
  const sent = Number(o.sent_rows); const replied = Array.isArray(o.replied) ? o.replied.length : NaN;
  if (!Number.isFinite(sent) || !Number.isFinite(replied)) throw new NamedStop("REPORT_EMPTY", "the LP outcomes count has no sent or replied total.");
  return { raw: sent > 0 ? Math.round((1000 * replied) / sent) / 10 : null };
}

function kdpUnits(params, ctx) {
  const file = join(ctx.home, ".boss-os", "kdp", "units.json");
  if (!existsSync(file)) throw new NamedStop("KDP_UNITS_NOT_RECORDED", "the weekly KDP sales read (scripts/ops/kdp-units.mjs, wired into kdp-publish.sh, Monday 09:45) has not written ~/.boss-os/kdp/units.json yet.");
  const o = JSON.parse(readFileSync(file, "utf8"));
  if (o.unread) throw new NamedStop("KDP_UNITS_UNREAD", `not read: ${o.unread}`);
  const at = Date.parse(o.at);
  if (!Number.isFinite(at) || ctx.now - at > (params.maxAgeDays ?? 35) * DAY_MS) throw new NamedStop("SOURCE_STALE", "the KDP units count is more than a month old.");
  if (params.line) return { raw: kdpLineValue(o, params, lineTitles(params.line)) };
  const since = new Date(sinceMs(ctx.now, params.days)).toISOString().slice(0, 10);
  return { raw: Object.entries(o.days ?? {}).filter(([d]) => d >= since).reduce((a, [, u]) => a + Number(u || 0), 0) };
}

/** A Kindle line's series titles, from its spec (scripts/ops/kdp-books/<line>.json `series_books`). */
function lineTitles(line) {
  const file = join(new URL("../kdp-books/", import.meta.url).pathname, `${line}.json`);
  if (!existsSync(file)) throw new NamedStop("KDP_LINE_UNKNOWN", `there is no Kindle line spec for ${line}.`);
  return (JSON.parse(readFileSync(file, "utf8")).series_books ?? []).map((b) => b.title);
}

/**
 * One Kindle line's number from units.json's per-title totals (the 60-day window kdp-units.mjs reads),
 * for the batch's scorecard rows (KDP strategy, spry brain 8 Nov 2026). Titles are matched by name.
 *   free_units  free downloads (the day-30 floor: 100)
 *   day60_pct   share of the day-60 floor: 500 KU pages a month OR a sale a week, whichever is nearer,
 *               as a percentage (100 = met). Pure.
 */
export function kdpLineValue(o, params, titles) {
  const norm = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const want = titles.map(norm);
  const mine = Object.values(o.titles ?? {}).filter((t) => want.some((w) => norm(t.title).startsWith(w)));
  if (!mine.length) throw new NamedStop("KDP_LINE_NOT_ON_SALE", "none of this line's books is in the KDP reports yet.");
  const sum = (k) => mine.reduce((a, t) => a + Number(t[k] || 0), 0);
  if (params.metric === "free_units") return sum("free_units");
  if (params.metric === "day60_pct") {
    const months = 2, weeks = 60 / 7;
    return Math.round(100 * Math.max(sum("kenp") / (500 * months), (sum("units") - sum("free_units")) / weeks));
  }
  return sum(params.metric ?? "units");
}

async function t2r(params, ctx) {
  const key = need(ctx.env, "DAILYSTORY_SUPABASE_SERVICE_ROLE_KEY");
  if (!existsSync(EXCLUDE_FILE)) throw new NamedStop("T2R_TEST_LIST_MISSING", "the Time-2-Read test-account list is not on this Mac, so her own accounts would be counted.");
  const excluded = parseExcludeList(readFileSync(EXCLUDE_FILE, "utf8"));
  const { subscribers, redemptions, users } = await readSupabase({ key, fetchImpl: ctx.fetch });
  if (!users.length) throw new NamedStop("REPORT_EMPTY", "Supabase returned no accounts at all.");
  const since = sinceMs(ctx.now, params.days);
  if (params.metric === "signups") return { raw: users.filter((u) => !isExcludedUser(u, excluded) && Date.parse(u.created_at) >= since).length };
  const bad = new Set(users.filter((u) => isExcludedUser(u, excluded)).map((u) => u.id));
  const trial = new Map(redemptions.filter((r) => r.trial_days > 0).map((r) => [r.user_id, r.trial_days]));
  // A parent becomes paying when the trial after checkout ends (the same rule as t2r-numbers' countSubscribers).
  const n = subscribers.filter((r) => {
    if (!r?.subscribed || !r.stripe_customer_id || bad.has(r.user_id)) return false;
    const paidFrom = Date.parse(r.updated_at ?? r.created_at ?? "") + (trial.get(r.user_id) ?? DEFAULT_TRIAL_DAYS) * DAY_MS;
    return paidFrom >= since && paidFrom <= ctx.now;
  }).length;
  return { raw: n };
}

async function sum(params, ctx) {
  let total = 0;
  for (const p of params.of) { const r = await READERS[p.reader](p.params, ctx); total += Number(r.raw ?? 0); }
  return { raw: total };
}

/**
 * Page views of a site's thank-you path from Cloudflare Web Analytics, last 28 days: the count of requests
 * through an own site's form (the business kit's WKYS row, 4 Dec 2026). Counts only; who asked is never read.
 */
async function siteLeads(params, ctx) {
  const { rumCount } = await import("./site-leads-read.mjs");
  const { leadWindows } = await import("../../../src/shared/boss/searchReadiness/site-leads.mjs");
  const w = leadWindows(ctx.now).current;
  return { raw: await rumCount(ctx, params, w.from, w.to) };
}

export const READERS = Object.freeze({
  "site-leads": siteLeads, d1, gsc, gumroad, stripe, airtable, "repo-json": repoJson, "lp-outcomes": lpOutcomes, t2r, "kdp-units": kdpUnits, revenuecat, sum,
});

// GitHub's own published host key (https://api.github.com/meta, read 21 Dec 2026): pinned, never trusted on first use.
const GITHUB_HOST_KEY = "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl";

/** One file from a private repo through its read-only deploy key (base64). The key's file is removed either way. */
export function readByDeployKey({ repo, path, key }) {
  const dir = mkdtempSync(join(tmpdir(), "scorecard-repo-"));
  try {
    writeFileSync(join(dir, "key"), Buffer.from(key, "base64"), { mode: 0o600 });
    writeFileSync(join(dir, "hosts"), `${GITHUB_HOST_KEY}\n`);
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: `ssh -F /dev/null -i "${join(dir, "key")}" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o ConnectTimeout=20 -o UserKnownHostsFile="${join(dir, "hosts")}" -o StrictHostKeyChecking=yes` };
    const git = (args) => execFileSync("git", args, { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 << 20, timeout: 120_000 });
    git(["clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", `git@github.com:seq23/${repo}.git`, join(dir, "r")]);
    return git(["-C", join(dir, "r"), "show", `HEAD:${path}`]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** The default context on her Mac. */
export function macContext({ env = process.env, now = Date.now(), sites } = {}) {
  return {
    env, now, sites, home: homedir(), fetch: globalThis.fetch, readByDeployKey,
    gh: (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 << 20 }),
  };
}

/** Read one metric: `{ raw, error }`, never throwing. */
export async function readMetric(metric, ctx) {
  try {
    const fn = READERS[metric.reader];
    if (!fn) throw new NamedStop("UNKNOWN_READER", `no reader named ${metric.reader}.`);
    const r = await fn(metric.params ?? {}, ctx);
    return { raw: r.raw ?? null, note: r.note ?? null, error: null };
  } catch (e) {
    const msg = String(e?.message ?? e);
    return { raw: null, error: msg.startsWith("NAMED STOP") ? msg : `NAMED STOP [SOURCE_FAILED] ${msg.slice(0, 200)}` };
  }
}
