/**
 * UNLINKED MENTIONS: pages that name one of our sites without linking to it (her words 25 Dec 2026: "u should be done
 * iwth some of these if not get on it today too"; PR #1106 listed this under Not built).
 *
 * THE POOL IS NAMED, ALWAYS: the pages AI engines cited this week for the buyer questions we track (OpenSEO's weekly
 * run, sources grouped by url, already paid for), not the whole web. Every line that reports a count says so.
 *
 * CODE READS STRUCTURE, A MODEL JUDGES MEANING. A link to the site is "linked". The site's address written out with no
 * link is a mention of us (an address means one thing). The product's NAME alone can mean something else ("Peace Be
 * Still" is a hymn), so code only finds the passage and a model says whether it is about us: us, not us or unsure.
 *
 * NOT READ IS NEVER "NO MENTION": a page that failed, was not a web page or showed almost no words is "not read".
 */

/** Fewer visible characters than this is a shell, a wall or a script-only page: nothing was read. */
export const MIN_TEXT = 200;
/** A passage around a name, for the model. */
export const PASSAGE = 400;
/** New mentions listed in the morning email; the rest are counted there and listed in the log. */
export const SHOWN = 10;

const bare = (h) => String(h ?? "").toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function hostOf(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? bare(u.hostname) : ""; } catch { return ""; }
}

export const onSite = (h, site) => bare(h) === site || bare(h).endsWith(`.${site}`);

/** Why a fetched page cannot be judged, or null when its words were read. `text` is its visible text. */
export function notReadWhy(res, text) {
  if (!res || res.error) return res?.error ?? "no reply";
  if (res.status !== 200) return `status ${res.status}`;
  if (res.type && !/html|xml|text\/plain/i.test(res.type)) return "not a web page";
  if (String(text ?? "").length < MIN_TEXT) return "almost no words on the page";
  return null;
}

/** The words around the first place `needle` stands as a whole word, or null. */
export function passageOf(text, needle) {
  const m = new RegExp(`(?<![\\p{L}\\p{N}-])${esc(needle)}(?![\\p{L}\\p{N}-])`, "iu").exec(text);
  return m ? text.slice(Math.max(0, m.index - PASSAGE), m.index + needle.length + PASSAGE) : null;
}

/**
 * One site on one read page: { kind: "linked" | "by_address" | "by_name" | "none", passage? }.
 * `links` are the page's absolute link targets.
 */
export function findOnPage({ text, links }, site, names = []) {
  if ((links ?? []).some((l) => onSite(hostOf(l), site))) return { kind: "linked" };
  const address = new RegExp(`(?<![\\p{L}\\p{N}-])${esc(site)}(?![\\p{L}\\p{N}-]|\\.[\\p{L}\\p{N}])`, "iu").exec(text);
  if (address) return { kind: "by_address", passage: text.slice(Math.max(0, address.index - PASSAGE), address.index + site.length + PASSAGE) };
  for (const name of names) {
    const passage = passageOf(text, name);
    if (passage) return { kind: "by_name", passage };
  }
  return { kind: "none" };
}

const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * The morning lines: only when a page is new since last week (a block with nothing in it is left out, and each page is
 * told once). `found` rows: { site, url, how: "address" | "name", fresh, rival }. Every number carries its pool and
 * its date; unread pages and unread sites are said, never folded into "none".
 */
export function mentionLines({ day, found, unsure, pages, read, notRead, sitesNotRead }) {
  const fresh = found.filter((f) => f.fresh);
  if (!fresh.length) return [];
  const lines = [{
    text: `${day}: ${n(fresh.length, "new page names", "new pages name")} a site of yours with no link. Looked at ${read} of the ${n(pages, "page")} AI engines cited for your questions this week, not the whole web.`
      + (notRead ? ` ${notRead} could not be read, so nothing is known about ${notRead === 1 ? "it" : "them"}.` : ""),
    links: [],
  }];
  for (const f of fresh.slice(0, SHOWN)) {
    lines.push({ text: `${f.site}: ${hostOf(f.url)} names it by ${f.how}, no link.${f.rival ? " This is a rival's page." : ""}`, links: [{ label: "Open ›", url: f.url }] });
  }
  if (fresh.length > SHOWN) lines.push({ text: `${fresh.length - SHOWN} more are saved in Boss OS and listed in the weekly run's log.`, links: [] });
  if (unsure) lines.push({ text: `${n(unsure, "page uses", "pages use")} a product's name and it could not be told whether it means yours.`, links: [] });
  if (sitesNotRead.length) lines.push({ text: `No cited pages were read for ${sitesNotRead.join(", ")}: not known, not zero.`, links: [] });
  return lines;
}
