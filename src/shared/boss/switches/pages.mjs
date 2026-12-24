/**
 * PAUSE NEW PAGES, PER SITE (B6, 24 Dec 2026). Her words: "yes fix everything and finish everythign".
 *
 * A site's pages can come from more than one job (the search engine, a publisher, reposting), and one job can
 * serve more than one site. A pause holds every job on the site's list (pageMakers.json) with the same wants
 * the On and off page already uses: her Mac switches the workflow off and the Worker reads it back. A site is
 * "paused" only when EVERY job on its list is read back off. Asked and not read back is "pausing"; a state
 * that could not be read, or went stale, is "not checked". Pure.
 */
import DATA from "./pageMakers.json" with { type: "json" };
import { publicName, siteInfo, OURS } from "../searchWatch/sites.mjs";

export const MAKERS = Object.freeze(DATA.makers);
const SITES = DATA.sites;
/** The GitHub state is read hourly; older than this is not a read (the same bound as the flipper's). */
const STALE_MS = 2 * 3600_000;

/** Her own watched sites: never a client's or a friend's. */
export const ownSites = () => OURS.filter((d) => siteInfo(d).kind !== "client" && publicName(d) === d);
export const makersOf = (domain) => SITES[domain]?.makers ?? [];
export const noPauseReason = (domain) => SITES[domain]?.none ?? null;
export const listedSites = () => Object.keys(SITES);
export const makerKey = (id) => `workflow:${id}`;
export const makerIds = () => Object.keys(MAKERS);
export const ghReadKey = (id) => `gh:${id.replace("/", "/.github/workflows/")}`;

/** The other own sites a job on this site's list also serves: pausing here pauses them too. */
export function sharedWith(domain, id) {
  const ids = id ? [id] : makersOf(domain);
  return Object.keys(SITES).filter((d) => d !== domain && makersOf(d).some((m) => ids.includes(m)));
}

export const pageHolder = (domain) => `pages:${domain}`;
export const watchHolder = (domain) => `watch:${domain}`;

/** A holder of these two kinds in her words; null for any other holder or a domain not listed. */
export function pageHolderName(h) {
  const m = /^(pages|watch):(.+)$/.exec(typeof h === "string" ? h : "");
  if (!m || !Object.hasOwn(SITES, m[2])) return null;
  return m[1] === "pages" ? `the page pause on ${m[2]}` : `the search watch (${m[2]} fell)`;
}

/**
 * What the watch may switch by itself when one site falls: the jobs that serve that site and no other. The
 * engine is left to its own settings file (which can ease back slowly), and a shared job is never stopped by a
 * machine, because its other sites did not fall.
 */
export function watchExtras(domain) {
  return makersOf(domain).filter((id) => !MAKERS[id].engine && sharedWith(domain, id).length === 0);
}

function makerState(id, reads, now) {
  const r = reads.get(ghReadKey(id));
  const state = r && now - r.at <= STALE_MS ? r.v?.state : null;
  if (typeof state !== "string") return "unread";
  if (state === "active") return "on";
  return state.startsWith("disabled") ? "off" : "unread";
}

/**
 * One row per own site.
 * `reads`: Map of `gh:repo/.github/workflows/file` to `{ v: { state }, at }`; `wants`: switch_wants rows.
 * `state`: paused | pausing | off | on | unchecked | cannot.
 */
export function pageRows({ reads, wants, now }) {
  const open = wants.filter((w) => w.lifted_at == null);
  return ownSites().map((domain) => {
    const why = noPauseReason(domain);
    if (why || !makersOf(domain).length) return { domain, state: "cannot", why: why ?? "Its page jobs are not listed yet, so it cannot be paused from here.", makers: [], heldBy: [], mine: false, resumable: false, with: [], confirm: "" };
    const makers = makersOf(domain).map((id) => ({
      id,
      what: MAKERS[id].what,
      state: makerState(id, reads, now),
      held: open.some((w) => w.key === makerKey(id)),
    }));
    const holders = [...new Set(open.filter((w) => makers.some((m) => w.key === makerKey(m.id))).map((w) => w.holder))];
    const allOff = makers.every((m) => m.state === "off");
    // Held in full means every job on the list has someone holding it: one job held by another site's pause is not this site paused.
    const asked = holders.includes(pageHolder(domain)) || makers.every((m) => m.held);
    const state = allOff ? (asked ? "paused" : "off") : asked ? "pausing" : makers.some((m) => m.state === "on") ? "on" : "unchecked";
    return {
      domain,
      state,
      why: null,
      makers,
      heldBy: holders.filter((h) => h !== pageHolder(domain)),
      mine: holders.includes(pageHolder(domain)),
      // Resume lets go of her own pause and of the search watch's, never of a stop or another site's pause.
      resumable: holders.includes(pageHolder(domain)) || holders.includes(watchHolder(domain)),
      with: sharedWith(domain),
      confirm: pauseConfirm(domain),
    };
  });
}

/** The words the second tap shows before a pause. */
export function pauseConfirm(domain) {
  const jobs = makersOf(domain).map((id) => MAKERS[id].what).join(", ");
  const others = sharedWith(domain);
  return `Pause new pages on ${domain}? This switches off ${jobs}.${others.length ? ` The same jobs write ${others.join(", ")}, so those pause too.` : ""} Pages already live stay up.`;
}
