/**
 * SEARCH ALERT CHAIN (29 Nov 2026 Chief of Staff plan, Step 5).
 *
 * Google Search Console & Ahrefs alert emails ->
 *   1. Simone routes the alert to Danielle (fixes at source)
 *   2. Noelle chases when an alert stays unresolved past the chase window (default 3 days)
 *   3. Simone's monthly/quarterly catch-all check confirms both Danielle and Noelle did their jobs
 */

export const CHASE_AFTER_DAYS = 3;

const GSC_FROM_RE = /sc-noreply@google\.com|search-console|google\.com$/i;
const GSC_SUBJECT_RE = /\b(?:search console|indexing|coverage|crawl|page experience|core web vitals|manual action|security issue|new .* issues? detected for)\b/i;

const AHREFS_FROM_RE = /@ahrefs\.com$/i;
const AHREFS_SUBJECT_RE = /\b(?:ahrefs|site audit|health score|backlinks?|new broken|lost backlinks?|rank tracker)\b/i;

const DOMAIN_RE = /\b(?:https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/i;

export function classifySearchAlert({ from = "", subject = "", body = "" } = {}) {
  const fromStr = String(from).trim();
  const subjStr = String(subject).trim();
  const bodyStr = String(body).trim();
  const combined = `${subjStr}\n${bodyStr}`;

  let source = null;
  if (GSC_FROM_RE.test(fromStr) && GSC_SUBJECT_RE.test(combined)) {
    source = "gsc";
  } else if (AHREFS_FROM_RE.test(fromStr) && AHREFS_SUBJECT_RE.test(combined)) {
    source = "ahrefs";
  }
  if (!source) return null;

  const siteMatch = DOMAIN_RE.exec(subjStr) ?? DOMAIN_RE.exec(bodyStr);
  const site = siteMatch ? siteMatch[1].toLowerCase().replace(/^www\./, "") : "unknown-site";
  const severity = /manual action|security issue|dropped to 0|not indexed|5xx|broken/i.test(combined) ? "high" : "normal";

  return {
    source,
    site,
    severity,
    subject: subjStr,
    summary: `${source.toUpperCase()} alert for ${site}: ${subjStr}`,
  };
}

/** Route a classified search alert into the Danielle -> Noelle -> Simone chain. */
export function routeSearchAlert(alert) {
  if (!alert || !alert.source) return null;
  return {
    owner: "danielle",
    action: "fix_at_source",
    chaser: "noelle",
    chaseAfterDays: CHASE_AFTER_DAYS,
    verifier: "simone",
    verifyCadence: "monthly",
    source: alert.source,
    site: alert.site,
    severity: alert.severity,
    summary: alert.summary,
  };
}

/**
 * Simone's monthly catch-all audit of the search alert chain.
 * Confirms every alert had a Danielle fix attempt, and any stale unresolved alert had a Noelle chase.
 */
export function auditSearchAlertChain(alerts, { danielleFixes = [], noelleChases = [], now = Date.now(), chaseAfterDays = CHASE_AFTER_DAYS } = {}) {
  if (!Array.isArray(alerts)) {
    return { ok: false, stop: "NAMED STOP [SEARCH_ALERTS_UNREAD] Search alert list could not be read.", issues: [] };
  }
  const fixByAlert = new Map(danielleFixes.map((f) => [f.alertId, f]));
  const chaseByAlert = new Map(noelleChases.map((c) => [c.alertId, c]));
  const chaseMs = chaseAfterDays * 86_400_000;
  const issues = [];

  for (const alert of alerts) {
    const fix = fixByAlert.get(alert.id);
    const ageMs = now - Number(alert.receivedAt ?? now);
    if (!fix) {
      issues.push(`NOT WORKING: Danielle never opened a fix for ${alert.source?.toUpperCase() ?? "search"} alert on ${alert.site} (${alert.id}).`);
    }
    const resolved = fix?.status === "fixed" || fix?.status === "closed";
    if (!resolved && ageMs >= chaseMs && !chaseByAlert.has(alert.id)) {
      issues.push(`NOT WORKING: Noelle did not chase stale ${alert.source?.toUpperCase() ?? "search"} alert on ${alert.site} (${alert.id}, open ${Math.floor(ageMs / 86_400_000)}d).`);
    }
  }

  return {
    ok: issues.length === 0,
    stop: null,
    checked: alerts.length,
    issues,
  };
}
