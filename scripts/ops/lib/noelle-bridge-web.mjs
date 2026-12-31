/**
 * WHERE A BRIDGE RUN READS THE WEB (Agent Bridge design 10: "browse on her own public domains, never a link an agent
 * supplied"). Held by the address, never by guessing where a string came from: https only, one of her own live public
 * sites exactly (from the sites map), no query or fragment (so no link that carries a token or a value), and every
 * redirect judged before it is followed. Client, friend, brokerage and West Peek sites are not hers to read here.
 */
import { readFileSync } from "node:fs";

export const SITES_FILE = new URL("../../../src/shared/boss/maps/sites.json", import.meta.url);
export const OWN_BUSINESSES = Object.freeze(["spry", "porch-and-party", "time-2-read", "personal"]);
/** Under her businesses on the map, but the pages are her clients' studios. */
const CLIENT_DOMAINS = ["spryexecutiveos.com"];

/** Her own public hosts, each bare and www. A map that cannot be read throws. */
export function ownHosts(file = SITES_FILE) {
  const rows = JSON.parse(readFileSync(file, "utf8")).rows;
  const domains = rows.filter((r) => r.status === "live" && OWN_BUSINESSES.includes(r.business) && r.domain && !CLIENT_DOMAINS.includes(r.domain)).map((r) => r.domain.toLowerCase());
  if (!domains.length) throw new Error("the sites map names none of her sites");
  return new Set(domains.flatMap((d) => [d, `www.${d}`]));
}

/** null when a bridge run may read this address, else { refusal }. */
export function ownProblem(address, { file = SITES_FILE } = {}) {
  const no = (why) => ({ refusal: `NAMED STOP [BRIDGE_BROWSE] ${why}. While you work on bridge items you read only your own public sites, never a link someone sent you.\nOUTPUT 0` });
  let url;
  try { url = new URL(address); } catch { return no("that is not a web address"); }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return no("only a plain https address is read");
  if (url.href.includes("?") || url.href.includes("#")) return no("an address with a query or a fragment is not read");
  let hosts;
  try { hosts = ownHosts(file); } catch { return no("your list of sites could not be read, so nothing was read"); }
  return hosts.has(url.hostname.toLowerCase().replace(/\.$/, "")) ? null : no(`${url.hostname} is not one of your own public sites`);
}

/**
 * One top navigation in a bridge run: fetched with redirects off. A redirect is judged first; one on her own sites is
 * handed to the caller to go to, one anywhere else is refused and its server is never contacted.
 * `judge` is ownProblem; only a test swaps it, to stand local servers in for her sites.
 */
export async function followOwn(route, url, { moved, refuse, judge = ownProblem }) {
  let response;
  try { response = await route.fetch({ maxRedirects: 0 }); } catch { return route.abort(); }
  const to = response.status() >= 300 && response.status() < 400 ? response.headers().location : null;
  if (!to) return route.fulfill({ response });
  let target = null;
  try { target = new URL(to, url).href; } catch { /* refused below */ }
  const bad = judge(target);
  if (bad) refuse(bad.refusal);
  else moved(target);
  return route.abort();
}
