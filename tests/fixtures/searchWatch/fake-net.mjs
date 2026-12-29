/**
 * Loaded with `node --import` by tests/searchWatchMainPagesRun.test.ts: the whole watch runs with only the
 * network replaced. Every property reads the same flat views; one site has two invented pages; every other address answers 404. Each call
 * to Google's URL check and to Boss OS is written to FAKE_NET_LOG.
 */
import { appendFileSync } from "node:fs";
import { OURS } from "../../../src/shared/boss/searchWatch/sites.mjs";

const SITE = "https://keepmyproof.com";
const note = (line) => appendFileSync(process.env.FAKE_NET_LOG, `${line}\n`);
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const html = (body) => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

const days = (from, to) => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input);
  const body = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : {};
  if (url === "https://oauth2.googleapis.com/token") return json({ access_token: "invented" });
  if (url === "https://www.googleapis.com/webmasters/v3/sites") return json({ siteEntry: OURS.map((d) => ({ siteUrl: `sc-domain:${d}`, permissionLevel: "siteOwner" })) });
  if (url.endsWith("/searchAnalytics/query")) {
    const rows = body.dimensions?.[0] === "date" ? days(body.startDate, body.endDate).map((d) => ({ keys: [d], impressions: 10 })) : [{ keys: [`${SITE}/`], impressions: 10 }];
    return json({ rows });
  }
  if (url.endsWith("/sitemaps")) return json({ sitemap: [] });
  if (url.endsWith("/urlInspection/index:inspect")) {
    note(`inspect ${body.inspectionUrl}`);
    if (process.env.FAKE_NET === "inspect-down") return json({}, 503);
    const listed = body.inspectionUrl === `${SITE}/`;
    return json({ inspectionResult: { indexStatusResult: { verdict: listed ? "PASS" : "NEUTRAL", coverageState: listed ? "Submitted and indexed" : "URL is unknown to Google" } } });
  }
  if (process.env.FAKE_NET === "home-down" && url.startsWith(SITE)) return new Response("down", { status: 500 });
  if (url === `${SITE}/`) return html('<a href="/pricing">Pricing</a>');
  if (url === `${SITE}/pricing`) return html('<script type="application/ld+json">{"datePublished":"2025-01-01"}</script>');
  if (url.startsWith("https://boss.invalid/")) {
    const path = new URL(url).pathname;
    note(`boss ${path} ${body.action ?? ""}`.trim());
    if (path === "/api/boss/auth/unlock") return json({}, 200, { "set-cookie": "s=1" });
    return json({ data: { done: true, why: "opened" } });
  }
  return new Response("not here", { status: 404, headers: { "content-type": "text/plain" } });
};
