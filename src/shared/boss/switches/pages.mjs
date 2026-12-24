/**
 * PAUSE NEW PAGES, PER SITE (B6, 24 Dec 2026). Her words: "yes fix everything and finish everythign".
 *
 * A site's pages can come from more than one job (the search engine, a publisher, reposting), and one job can
 * serve more than one site. A pause holds every job on the site's list (pageMakers.json) with the same wants
 * the On and off page already uses: her Mac switches the workflow off and the Worker reads it back. A site is
 * "paused" only when EVERY job on its list is read back off. Asked and not read back is "pausing"; a state
 * that could not be read, or went stale, is "not checked". Pure.
 *
 * A search engine also has its own settings file: one that says off (or holds that site) adds no pages there,
 * whatever its workflow says. That file is read with the same hourly read and counts as off.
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

/** The one job on a site's list that obeys a settings file, or null. */
export const engineOf = (domain) => makersOf(domain).find((id) => MAKERS[id].engine) ?? null;

/** Where that site's engine settings are, and the site the file names them under (one file can serve several). */
export function settingsOf(domain) {
  const engine = engineOf(domain);
  if (!engine) return null;
  return { repo: engine.split("/")[0], file: SITES[domain].settings?.file ?? "search-loop.config.json", names: SITES[domain].settings?.site ?? domain };
}

export const settingsReadKey = (repo, file) => `cfg:${repo}/${file}`;

/** Every settings file the hourly read opens, once each. */
export function settingsFiles() {
  const all = new Map(Object.keys(SITES).map(settingsOf).filter(Boolean).map((s) => [settingsReadKey(s.repo, s.file), { repo: s.repo, file: s.file }]));
  return [...all.values()];
}

/** The one switch over every engine (seq23/search-loop), read the same way. */
export const GLOBAL_MODE = Object.freeze({ repo: "search-loop", file: "control/mode.json" });

/**
 * A settings file as { site: "on" | "off" | "watch" }; "watch" is off because the search watch wrote it. A file
 * that names no site, or cannot be parsed, is null: nothing was read.
 */
export function readSettings(text) {
  let c;
  try { c = JSON.parse(text); } catch { return null; }
  if (!c || typeof c !== "object") return null;
  const out = {};
  for (const s of [c, ...(Array.isArray(c.sites) ? c.sites : [])]) {
    if (typeof s?.site !== "string") continue;
    const off = c.mode === "off" || s.mode === "off" || Boolean(s.frozen);
    out[s.site] = !off ? "on" : c.mode === "off" && c.search_watch_hold ? "watch" : "off";
  }
  return Object.keys(out).length ? out : null;
}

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

const fresh = (reads, key, now) => {
  const r = reads.get(key);
  return r && now - r.at <= STALE_MS ? r.v : null;
};

/** What the settings say for one site's engine: off (by hand), watch (off by the watch), global, on, or unread. */
function settingsState(domain, reads, now) {
  const { repo, file, names } = settingsOf(domain);
  const mine = fresh(reads, settingsReadKey(repo, file), now)?.sites?.[names];
  if (mine === "off" || mine === "watch") return mine;
  const all = fresh(reads, settingsReadKey(GLOBAL_MODE.repo, GLOBAL_MODE.file), now)?.mode;
  if (all === "off") return "global";
  return mine === "on" && typeof all === "string" ? "on" : "unread";
}

/** What she is told about an engine its settings turn off. */
function settingsNote(domain, settings) {
  if (settings === "off") return "The search engine is switched off in its own settings file. That was set by hand, and this page never changes it.";
  if (settings === "global") return "Every search engine is switched off by its one shared setting.";
  if (settings !== "watch") return "";
  const { names } = settingsOf(domain);
  return names === domain
    ? "The search watch switched the search engine off in its settings file. Resume gives it back."
    : `The search watch switched off the search engine this site shares with ${names}. Resume ${names} to give it back.`;
}

function workflowState(id, reads, now) {
  const state = fresh(reads, ghReadKey(id), now)?.state;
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
    if (why || !makersOf(domain).length) return { domain, state: "cannot", why: why ?? "Its page jobs are not listed yet, so it cannot be paused from here.", makers: [], heldBy: [], mine: false, pausable: false, resumable: false, note: "", with: [], confirm: "" };
    const settings = engineOf(domain) ? settingsState(domain, reads, now) : null;
    const makers = makersOf(domain).map((id) => {
      const workflow = workflowState(id, reads, now);
      const held = open.some((w) => w.key === makerKey(id));
      // Settings that say off mean no pages, whatever the workflow says; settings not read mean "on" is not known.
      const own = Boolean(MAKERS[id].engine) && ["off", "watch", "global"].includes(settings);
      const state = own ? "off" : MAKERS[id].engine && settings === "unread" && workflow === "on" ? "unread" : workflow;
      return { id, what: MAKERS[id].what, state, own, held, running: workflow !== "off" };
    });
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
      // A pause still has something to do while any job's workflow is not read off, whatever the settings say.
      pausable: !holders.includes(pageHolder(domain)) && makers.some((m) => m.running),
      // Resume lets go of her own pause and of the search watch's, never of a stop or another site's pause.
      // A settings pause is given back on the site the file names; a site that only shares it cannot.
      resumable: holders.includes(pageHolder(domain)) || holders.includes(watchHolder(domain)) || (settings === "watch" && settingsOf(domain).names === domain),
      note: settingsNote(domain, settings),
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
