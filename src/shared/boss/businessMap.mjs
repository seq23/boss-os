/**
 * THE ONE BUSINESS MAP, read (her yes to the redo plan, 4 Dec 2026, item 7).
 *
 * business-map.json says, for each business, unit, agent and system switch, whether it is live, paused,
 * parked or off, until when or what, and her words. The morning email (scripts/ops/your-day.mjs through
 * morningSections.mjs), the growth dashboard (routes/growth.ts through growth/scoreboard.mjs) and the
 * Schedule page read it through this file; none of them keeps a status of its own.
 * scripts/brains/map-check.mjs holds the map to the brains (`npm run map:check`).
 *
 * A key the map does not know is NOT live: a reader that asks about it gets "not on the business map",
 * so a forgotten entry shows up as paused on her screens instead of running quietly.
 */
import MAP from "./business-map.json" with { type: "json" };

export const BUSINESS_MAP = MAP;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Every entry with a status: businesses, their units, agents and switches, each tagged with its kind. */
export function mapEntries(map = MAP) {
  return [
    ...(map.businesses ?? []).map((e) => ({ ...e, kind: "business" })),
    ...(map.businesses ?? []).flatMap((b) => (b.units ?? []).map((u) => ({ ...u, kind: "unit", parent: b.key }))),
    ...(map.agents ?? []).map((a) => ({ ...a, key: a.name.toLowerCase(), label: a.name, kind: "agent" })),
    ...(map.switches ?? []).map((s) => ({ ...s, kind: "switch" })),
  ];
}

/** The entry for a key, a label or an alias (any case), or null. */
export function findEntry(name, map = MAP) {
  const n = String(name ?? "").trim().toLowerCase();
  if (!n) return null;
  return mapEntries(map).find((e) => e.key === n || String(e.label ?? "").toLowerCase() === n || (e.aliases ?? []).some((a) => a.toLowerCase() === n)) ?? null;
}

/** "Fri 11 Dec 2026" for a YYYY-MM-DD day. */
export function dayWords(day) {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(day);
  return `${DAYS[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Why an entry is not running, in her words: "until Fri 11 Dec 2026 — The Table…", or its trigger. */
export function reasonOf(e) {
  if (!e) return "not on the business map";
  if (e.until) return `until ${dayWords(e.until)}${e.trigger ? ` — ${e.trigger}` : ""}`;
  // A trigger that is not an "until …" phrase is set off by a dash, so a line reads "Noelle: off — she switches
  // Noelle on", never "off she switches" (the 390 px Schedule check, 4 Dec 2026).
  if (!e.trigger) return "until she says";
  return /^until\b/i.test(e.trigger) ? e.trigger : `— ${e.trigger}`;
}

/** null when the key is live; otherwise the plain reason it is not ("not on the business map" for an unknown key). */
export function pausedReason(key, map = MAP) {
  const e = findEntry(key, map);
  if (e && e.status === "live") return null;
  return reasonOf(e);
}

/** The weekly's brokerage line while the map says paused, null once it is live: the pause is read, never typed. */
export function brokeragePauseLine(map = MAP) {
  const e = findEntry("brokerage", map);
  if (!e || e.status === "live") return null;
  const since = e.ruling?.date ? ` since ${dayWords(e.ruling.date).replace(/^\w{3} /, "")}` : "";
  return `Brokerage is paused${since}: actions below are preparation and diligence, nothing is sent.`;
}

/** The entry's status word, "unknown" for a key the map does not know. */
export function statusOf(key, map = MAP) {
  return findEntry(key, map)?.status ?? "unknown";
}

const elsewhere = (e) => Boolean(e.system) && e.system !== "boss-os";

/**
 * The lines the morning email carries from the map on `today` (YYYY-MM-DD, Central):
 *   - an entry that is not live and whose `until` day has come: today is her call;
 *   - an agent or switch that is off and asks on this weekday (`askEvery`): "switch it on?".
 * Nothing on any other day: a paused business is not news every morning.
 */
export function mapLinesFor(today, map = MAP) {
  const weekday = DAYS[new Date(`${today}T12:00:00Z`).getUTCDay()];
  const out = [];
  for (const e of mapEntries(map)) {
    // An agent another system runs is shown on the map and decided there, never in Boss OS's email (21 Dec 2026: Wren and
    // Walker were asked about ten days running while both were working).
    if (e.status === "live" || elsewhere(e)) continue;
    if (e.until && e.until <= today) {
      out.push({ key: e.key, text: `${e.label} is ${e.status}; ${e.until === today ? "today" : `since ${dayWords(e.until)}`} is the day to decide: ${e.trigger ?? "restart it or keep it " + e.status}.` });
    } else if (e.askEvery && e.askEvery === weekday) {
      out.push({ key: e.key, text: `${e.label} is ${e.status} (${e.trigger ?? "until she says"}). Switch ${e.kind === "agent" ? "her" : "it"} on?` });
    }
  }
  return out;
}

/**
 * Is the card `map:<key>` (or the older `map:<key>:<day>`) already settled? Her answer to one is an edit to this map,
 * so the map says: running again, parked to a later day, or paused with no day and no weekday to ask on. On 21 Dec
 * 2026 her email said KET was hers to decide "today", three days after she parked it until 1 Feb. False for any other key. Pure.
 */
export function mapDecisionSettled(key, today, map = MAP) {
  const k = /^map:([^:]+)(?::\d{4}-\d{2}-\d{2})?$/.exec(String(key ?? ""))?.[1];
  if (!k) return false;
  const e = findEntry(k, map);
  if (!e || e.status === "live" || elsewhere(e)) return true;
  return e.until ? e.until > today : !e.askEvery;
}

/**
 * WHAT A PAUSE SILENCES (her ruling 5 Dec 2026, KDP paused and handed to Noelle). An entry that is not live
 * names, under `jobs`, the things it stops: `rows` (Schedule manifest row ids, which duty-run.sh skips through
 * scripts/ops/map-gate.mjs), `workflows` (Schedule
 * rows that run on GitHub, which nothing skips: they are switched off there, and the Schedule check reports any
 * that is on), `scorecard` (Scorecard rows the Monday run neither judges nor emails), `decide`
 * (approval resume kinds the morning email's Decide leaves out; they stay in the Inbox) and `outreach` (outreach
 * business keys: no email sends, no new partner research or prospect reads; Time-2-Read parked, 5 Dec 2026). Flipping
 * the entry back to live resumes all of them; no job keeps a pause of its own.
 *
 * → null when no paused, parked or off entry lists `id` under `jobs[kind]`; otherwise
 *   { key, label, status, line } where `line` is the named skip, e.g.
 *   "SKIPPED [PAUSED_BY_OWNER] kdp-publish: KDP books is paused — Noelle switch-on: … (business map)."
 */
export function pausedBy(kind, id, map = MAP) {
  const want = String(id ?? "").trim();
  if (!want) return null;
  for (const e of mapEntries(map)) {
    if (e.status === "live") continue;
    const list = e.jobs?.[kind];
    if (!Array.isArray(list) || !list.includes(want)) continue;
    return { key: e.key, label: e.label, status: e.status, line: `SKIPPED [PAUSED_BY_OWNER] ${want}: ${e.label} is ${e.status} ${reasonOf(e)} (business map).` };
  }
  return null;
}

/** True when a business/brand slug is explicitly paused, parked, or off on the business map. Pure. */
export function isPausedBusiness(business, map = MAP) {
  if (!business || !map) return false;
  const entry = findEntry(business, map);
  return Boolean(entry && entry.status !== "live");
}

/** True when a Schedule manifest row is paused, retired, or belongs to a paused/parked business on the map. Pure. */
export function isPausedRow(row, map = MAP) {
  if (!row) return false;
  if (row.paused || row.retired) return true;
  if (row.id && map && (pausedBy("rows", row.id, map) || pausedBy("workflows", row.id, map))) return true;
  if (isPausedBusiness(row.business, map)) return true;
  if (isPausedBusiness(row.brand, map)) return true;
  return false;
}
