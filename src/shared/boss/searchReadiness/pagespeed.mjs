// Google PageSpeed Insights for the search check (a10), signed in as the Search Console service account.
// Until 23 Dec 2026 the call carried no login; Google's shared daily quota for such calls was used up and
// no site had been scored since 25 Oct. The API is enabled on the service account's own project.
// Docs: https://developers.google.com/speed/docs/insights/rest/v5/pagespeedapi/runpagespeed
//       https://developers.google.com/identity/protocols/oauth2/service-account
// Rule: a refused login, a used-up quota or an answer with a score missing is "not checked" with the
// reason. It is never a pass, and never a score of 0.
import { createSign } from "node:crypto";

export const PSI_SCOPE = "openid";
export const PSI_CATEGORIES = Object.freeze(["performance", "seo", "accessibility"]);
const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** A token for one scope from a service account key (JSON text). `name` is what the key is called in the reason. */
export async function serviceToken(raw, scope, name, fetchImpl = fetch) {
  if (!raw) return { ok: false, why: `no ${name} key in this process (run it as npm run sites:audit, which goes through the vault)` };
  let jwt;
  try {
    const creds = JSON.parse(raw);
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: creds.client_email, scope, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
    const s = createSign("RSA-SHA256"); s.update(unsigned);
    jwt = `${unsigned}.${s.sign(creds.private_key).toString("base64url")}`;
  } catch { return { ok: false, why: `the ${name} key in the vault does not parse` }; }
  const res = await fetchImpl(TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }) }).catch(() => null);
  const token = res?.ok ? (await res.json().catch(() => null))?.access_token : null;
  return token ? { ok: true, token } : { ok: false, why: `${name} token refused (${res?.status ?? "no answer"})` };
}

// Google's reason, short, with no address or project number in it.
const reason = (error) => [error?.status, String(error?.message ?? "").replace(/[\w.+-]+@[\w.-]+/g, "(account)").replace(/\d{6,}/g, "(number)").slice(0, 120)].filter(Boolean).join(" ");

/** Mobile scores of one host's homepage: `{ ok: true, scores }`, or `{ ok: false, why }` for "not checked". */
export async function pageSpeed(host, login, fetchImpl = fetch, timeoutMs = 90_000) {
  const no = (why) => ({ ok: false, why: `${why}; not checked` });
  if (!login.ok) return no(`PageSpeed Insights not run: ${login.why}`);
  const url = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(`https://${host}/`)}&strategy=mobile&${PSI_CATEGORIES.map((c) => `category=${c}`).join("&")}`;
  let status, body;
  try {
    const res = await fetchImpl(url, { headers: { authorization: `Bearer ${login.token}` }, signal: AbortSignal.timeout(timeoutMs) });
    status = res.status;
    body = await res.json().catch(() => null);
  } catch (e) { return no(`PageSpeed Insights did not answer (${e?.name ?? "network error"})`); }
  if (status !== 200) return no(`PageSpeed Insights answered ${status}${body?.error ? ` (${reason(body.error)})` : ""}`);
  const lh = body?.lighthouseResult;
  if (lh?.runtimeError?.code) return no(`Lighthouse could not measure the page (${String(lh.runtimeError.code).slice(0, 60)})`);
  const scores = {};
  for (const k of PSI_CATEGORIES) {
    const v = lh?.categories?.[k]?.score;
    if (typeof v !== "number") return no(`PageSpeed Insights answered without a ${k} score`);
    scores[k] = Math.round(v * 100);
  }
  return { ok: true, scores };
}
