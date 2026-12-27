/**
 * NOELLE'S PINTEREST AND YOUTUBE NUMBERS BY API (task 47): a figure is read from the service, never scraped off a
 * signed-in page. Her signed-in browser is for doing her own work there, not for counting. Read-only, free:
 *   Pinterest  API v5 (a free Pinterest developer app; OAuth, scopes user_accounts:read pins:read boards:read):
 *              GET /v5/user_account/analytics, last 28 days: impressions, saves, pin clicks, outbound clicks.
 *   YouTube    YouTube Analytics API v2 on the existing Google OAuth client (GOOGLE_OAUTH_CLIENT_ID/SECRET; scope
 *              yt-analytics.readonly): views, watch minutes, subscribers gained, last 28 days, channel==MINE.
 * Each needs ONE consent click from Sequoia (scripts/ops/growth-consent.mjs prints the page and saves the refresh token
 * to the vault); until then a read is "not connected" with the key it waits for, never 0. Posting is untouched: it stays
 * on Buffer and the pin feeds. A failed or refused read is "unread" with the reason, never a number.
 */
export const KEYS = Object.freeze({
  pinterest: { app: ["PINTEREST_APP_ID", "PINTEREST_APP_SECRET"], refresh: "PINTEREST_REFRESH_TOKEN" },
  youtube: { app: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"], refresh: "YOUTUBE_ANALYTICS_REFRESH_TOKEN" },
});
export const SCOPES = Object.freeze({
  pinterest: "user_accounts:read,pins:read,boards:read",
  youtube: "https://www.googleapis.com/auth/yt-analytics.readonly https://www.googleapis.com/auth/youtube.readonly",
});
export const REDIRECT = "http://localhost:8766/callback";
const PIN_TOKEN = "https://api.pinterest.com/v5/oauth/token";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";

/** The 28 days that end yesterday (Central days are close enough for a 28-day total). */
export function window28(today) {
  const end = new Date(`${today}T12:00:00Z`); end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 27);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** The keys a platform still waits for (empty = connected). */
export function missingKeys(platform, env = process.env) {
  const k = KEYS[platform];
  return [...k.app, k.refresh].filter((n) => !String(env[n] ?? "").trim());
}

const notConnected = (platform, missing) => ({ platform, status: "not_connected", missing, line: `${platform}: not connected yet (waits on ${missing.join(", ")}: Sequoia's one consent click); not read, not 0` });
const unread = (platform, why) => ({ platform, status: "unread", why, line: `${platform}: not read (${why})` });
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

async function json(res, what) {
  let body = null; try { body = await res.json(); } catch { /* named below */ }
  if (!res.ok) throw new Error(`${what} answered ${res.status}${body?.message ? `: ${String(body.message).slice(0, 120)}` : body?.error ? `: ${String(body.error_description ?? body.error).slice(0, 120)}` : ""}`);
  if (!body || typeof body !== "object") throw new Error(`${what} answered with no JSON`);
  return body;
}

/** A fresh access token from a refresh token. */
export async function accessToken(platform, env, fetchImpl = fetch) {
  const [id, secret] = KEYS[platform].app.map((n) => env[n]);
  const refresh = env[KEYS[platform].refresh];
  if (platform === "pinterest") {
    const b = await json(await fetchImpl(PIN_TOKEN, { method: "POST", headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh }).toString(), signal: AbortSignal.timeout(15_000) }), "Pinterest token");
    if (!b.access_token) throw new Error("Pinterest token answer had no access_token");
    return b.access_token;
  }
  const b = await json(await fetchImpl(GOOGLE_TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: id, client_secret: secret }).toString(), signal: AbortSignal.timeout(15_000) }), "Google token");
  if (!b.access_token) throw new Error("Google token answer had no access_token");
  return b.access_token;
}

/** Pinterest, last 28 days → { status: "ok", impressions, saves, pinClicks, outboundClicks, line } | not_connected | unread. */
export async function readPinterest({ env = process.env, fetchImpl = fetch, today }) {
  const missing = missingKeys("pinterest", env);
  if (missing.length) return notConnected("pinterest", missing);
  try {
    const token = await accessToken("pinterest", env, fetchImpl);
    const { start, end } = window28(today);
    const q = new URLSearchParams({ start_date: start, end_date: end, metric_types: "IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK" });
    const b = await json(await fetchImpl(`https://api.pinterest.com/v5/user_account/analytics?${q}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }), "Pinterest analytics");
    const m = b?.all?.summary_metrics;
    if (!m || typeof m !== "object") return unread("pinterest", "the analytics answer had no summary for the 28 days");
    const r = { impressions: num(m.IMPRESSION), saves: num(m.SAVE), pinClicks: num(m.PIN_CLICK), outboundClicks: num(m.OUTBOUND_CLICK) };
    if (Object.values(r).every((v) => v === null)) return unread("pinterest", "the summary held no numbers");
    return { platform: "pinterest", status: "ok", start, end, ...r, line: `pinterest ${start}..${end}: ${r.impressions ?? "?"} impressions, ${r.saves ?? "?"} saves, ${r.pinClicks ?? "?"} pin clicks, ${r.outboundClicks ?? "?"} outbound clicks` };
  } catch (e) { return unread("pinterest", String(e?.message ?? e).slice(0, 200)); }
}

/** YouTube (her channel), last 28 days → { status: "ok", views, watchMinutes, subscribersGained, line } | not_connected | unread. */
export async function readYouTube({ env = process.env, fetchImpl = fetch, today }) {
  const missing = missingKeys("youtube", env);
  if (missing.length) return notConnected("youtube", missing);
  try {
    const token = await accessToken("youtube", env, fetchImpl);
    const { start, end } = window28(today);
    const q = new URLSearchParams({ ids: "channel==MINE", startDate: start, endDate: end, metrics: "views,estimatedMinutesWatched,subscribersGained" });
    const b = await json(await fetchImpl(`https://youtubeanalytics.googleapis.com/v2/reports?${q}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }), "YouTube Analytics");
    const row = Array.isArray(b.rows) ? b.rows[0] : null;
    const cols = (b.columnHeaders ?? []).map((c) => c?.name);
    if (!row || !cols.length) return unread("youtube", "the report had no row for the 28 days");
    const at = (n) => num(row[cols.indexOf(n)]);
    const r = { views: at("views"), watchMinutes: at("estimatedMinutesWatched"), subscribersGained: at("subscribersGained") };
    return { platform: "youtube", status: "ok", start, end, ...r, line: `youtube ${start}..${end}: ${r.views ?? "?"} views, ${r.watchMinutes ?? "?"} watch minutes, ${r.subscribersGained ?? "?"} subscribers gained` };
  } catch (e) { return unread("youtube", String(e?.message ?? e).slice(0, 200)); }
}

/** Both, never throwing: what her reads carry as context.numbers. */
export async function readGrowthNumbers({ env = process.env, fetchImpl = fetch, today }) {
  const [pinterest, youtube] = await Promise.all([readPinterest({ env, fetchImpl, today }), readYouTube({ env, fetchImpl, today })]);
  return { pinterest, youtube };
}

/** The consent page Sequoia clicks once (state ties the answer to this run). */
export function consentUrl(platform, env, state) {
  const id = env[KEYS[platform].app[0]];
  if (!id) throw new Error(`NAMED STOP [CONSENT_APP_MISSING] ${KEYS[platform].app[0]} is not in the vault`);
  if (platform === "pinterest") return `https://www.pinterest.com/oauth/?${new URLSearchParams({ client_id: id, redirect_uri: REDIRECT, response_type: "code", scope: SCOPES.pinterest, state })}`;
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: id, redirect_uri: REDIRECT, response_type: "code", scope: SCOPES.youtube, access_type: "offline", prompt: "consent", state })}`;
}

/** The consent answer's code → the refresh token to save (never printed). */
export async function exchangeCode(platform, code, env, fetchImpl = fetch) {
  const [id, secret] = KEYS[platform].app.map((n) => env[n]);
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT });
  const b = platform === "pinterest"
    ? await json(await fetchImpl(PIN_TOKEN, { method: "POST", headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" }, body: body.toString() }), "Pinterest token")
    : await json(await fetchImpl(GOOGLE_TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...Object.fromEntries(body), client_id: id, client_secret: secret }).toString() }), "Google token");
  if (!b.refresh_token) throw new Error(`NAMED STOP [NO_REFRESH_TOKEN] ${platform} gave no refresh token (Google: the consent must be prompt=consent with access_type=offline)`);
  return b.refresh_token;
}
