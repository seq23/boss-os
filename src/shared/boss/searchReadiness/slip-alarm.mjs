/**
 * THE WEEKLY AUDIT'S SLOW FALL FEEDS THE SAME ONE ALARM (owner, 23 Dec 2026: "an alarm with a named owner
 * when a site's Google views fall"). The daily watch sees sharp falls only; a site a quarter down two
 * weekly audits running had a line in the Monday email and no owner. This hands each one to
 * `POST /api/boss/search-watch/falls` with `source: "slip"`; the Worker joins it to any alarm the site
 * already has, so a site never has two.
 *
 * The memory holds, per site, the day the slip was first seen and the four-week views before it. Those
 * views are the bar for "back": once a drop is eight weeks old both windows are low and the verdict reads
 * green, which is not a recovery. A site that was not read is left as it was: never raised, never closed.
 */
import { siteInfo } from "../searchWatch/sites.mjs";
import { OUTCOME } from "./search-outcomes.mjs";

export const emptySlips = () => ({ version: 1, sites: {} });
export const readableSlips = (raw) => (raw?.version === 1 && raw.sites && typeof raw.sites === "object" ? raw : emptySlips());

/** Views a quarter or more down two audits running, gold or red. A clicks or pages-per-view red is not a fall in views. */
export const isSlipping = (o) => o?.status !== "not_read" && (o?.slipping_weeks === 2 || Boolean(o?.reasons?.some((r) => r.rule === "impressions_drop")));

/** `post(body)` answers `{ done, why, owner? }` or throws. → { memory, lines, did, owners } (owners: domain → who owns a raised alarm) */
export async function feedSlips({ memory, siteResults, day, post, info = siteInfo }) {
  const sites = structuredClone(readableSlips(memory).sites);
  const lines = [];
  const did = { raised: 0, closed: 0, failed: 0 };
  const owners = {};
  const send = async (body) => { try { return await post(body); } catch (e) { return { done: false, why: String(e?.message ?? e).slice(0, 120) }; } };
  for (const s of siteResults ?? []) {
    const domain = s.site?.domain, o = s.outcome;
    if (!domain || !info(domain).tell || !o?.current || !o.previous || o.status === "not_read") continue;
    const slipping = isSlipping(o), now = o.current.impressions;
    if (!sites[domain] && !slipping) continue;
    const m = (sites[domain] ??= { opened: day, from: o.previous.impressions });
    const back = !slipping && now >= m.from * (1 - OUTCOME.SLIP);
    const r = await send(back
      ? { action: "clear", source: "slip", domain, opened: m.opened }
      : { action: "raise", source: "slip", domain, opened: m.opened, from: m.from, to: now, cause: s.diagnosis?.lines?.[0]?.text ?? "" });
    if (!r?.done) { did.failed++; lines.push(`${domain}: NAMED STOP [SLIP_ALARM_NOT_SENT] ${r?.why ?? "no answer"}; the next audit tries again.`); continue; }
    if (back) did.closed++; else { did.raised++; if (r.owner) owners[domain] = r.owner; }
    lines.push(`${domain}: ${back ? "views are back, alarm" : "slip alarm"} ${r.why}${r.owner ? `, ${r.owner}'s` : ""}`);
    // Someone wrote its cause and it is no longer slipping: a later slip is a new one.
    if (back || (r.why === "closed" && !slipping)) delete sites[domain];
  }
  return { memory: { version: 1, sites }, lines, did, owners };
}
