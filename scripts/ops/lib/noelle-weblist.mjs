/**
 * WHERE NOELLE READS THE WEB (26 Dec 2026, agent gaps step s1). One allow-list, in her lane settings
 * (scripts/ops/noelle-permissions.json): `_webDomains` (research hosts; each covers its own subdomains) plus her
 * sandbox's `allowedDomains` (her own sites, GitHub, npm, Boss OS; matched exactly as the sandbox matches them).
 * Judged in code by her guard (WebFetch, WebSearch allowed_domains) and by her browser (noelle-browse.mjs, every
 * top navigation). A refusal names the domain. A list that cannot be read refuses every read (fail closed).
 * Her sandbox cannot write the file, and the sandbox list is not widened by any of this.
 */
import { readFileSync } from "node:fs";

export const SETTINGS_FILE = new URL("../noelle-permissions.json", import.meta.url);

/** { web, own } from her lane settings. Throws when the file or the list cannot be read. */
export function webLists(file = SETTINGS_FILE) {
  const s = JSON.parse(readFileSync(file, "utf8"));
  const web = s._webDomains;
  const own = s.sandbox?.network?.allowedDomains;
  if (!Array.isArray(web) || !web.length || !Array.isArray(own)) throw new Error("no _webDomains list or no sandbox list in her settings");
  return { web: web.map((d) => String(d).toLowerCase()), own: own.map((d) => String(d).toLowerCase()) };
}

export function hostAllowed(host, { web, own }) {
  const h = String(host).toLowerCase().replace(/\.$/, "");
  if (web.some((d) => h === d || h.endsWith(`.${d}`))) return true;
  return own.some((d) => (d.startsWith("*.") ? h.endsWith(d.slice(1)) : h === d));
}

/**
 * The verdict on one web address (a full http(s) URL, or a bare domain as WebSearch's allowed_domains writes it):
 * null when on her list, else { stop: "WEB_DOMAIN", why }.
 */
export function webProblem(address, { file = SETTINGS_FILE } = {}) {
  const refuse = (why) => ({ stop: "WEB_DOMAIN", why });
  let host = "";
  try {
    const raw = String(address ?? "").trim();
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/\.$/, "");
  } catch { /* refused below */ }
  if (!host) return refuse("that names no web address, so it was not read");
  let lists;
  try { lists = webLists(file); } catch { return refuse(`your web reading list could not be read, so ${host} was not read; say so in your handoff`); }
  if (hostAllowed(host, lists)) return null;
  return refuse(`${host} is not on your web reading list (_webDomains in scripts/ops/noelle-permissions.json). Say you could not read it, never guess, and name ${host} and why you need it in your handoff: it is added by a pull request to that list`);
}
