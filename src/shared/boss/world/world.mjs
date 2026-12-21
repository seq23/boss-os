/**
 * THE WORLD PAGE'S MODEL (her words 21 Dec 2026: "i need an overview of my world when i log in to boss os").
 *
 * Pure. The worker reads each source on its own (world/read.ts), wraps every read as
 *   { ok: true, at: <ms the data was true>, data } | { ok: false, reason }
 * and this file turns the reads into the three bands, the off-seat cards, the business tiles and the
 * since-you-were-last-here line. RULE 0: a number is never invented. A source that did not read is
 * "not read" with its reason, never 0 and never green; a source older than twice its interval says
 * "stale, read <age> ago". Paused, parked and off-in-another-system things are quiet gray, never faults.
 */
import { BUSINESS_MAP, reasonOf } from "../businessMap.mjs";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** How often each source should have news, and so when it is stale (twice the interval). */
export const INTERVAL = Object.freeze({ today: 0, runs: DAY, seats: DAY, growth: 7 * DAY, health: DAY, last_here: 0 });

export const ageWords = (ms) => {
  const m = Math.floor(Number(ms) / 60_000);
  if (!Number.isFinite(m) || m < 0) return "not known";
  if (m < 1) return "just now";
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};

/** One source as the page prints it: the name, whether it read, and how old the data is. */
export function sourceOf(key, label, read, now) {
  if (!read || read.ok !== true) return { key, label, state: "not read", reason: String(read?.reason ?? "no read was made").slice(0, 200), at: null, age: null };
  const at = Number(read.at);
  if (!Number.isFinite(at)) return { key, label, state: "not read", reason: "the source gave no time", at: null, age: null };
  const every = INTERVAL[key] ?? DAY;
  const stale = every > 0 && now - at > 2 * every;
  return { key, label, state: stale ? "stale" : "read", at, age: ageWords(now - at), reason: stale ? `stale, read ${ageWords(now - at)}` : null };
}

const okData = (r) => (r && r.ok === true ? r.data : null);
const lc = (s) => String(s ?? "").toLowerCase();

/** The since-you-were-last-here line. `last_here.data.at` is the earlier visit's time (null = the first). */
export function sinceLine(lastHere, runs, today, now) {
  if (!lastHere || lastHere.ok !== true) return { state: "not read", line: `Since you were last here: not read (${lastHere?.reason ?? "no read"})`, last_at: null };
  const last = lastHere.data?.at ?? null;
  if (last === null) return { state: "first", line: "This is the first visit on record, so there is nothing to compare with.", last_at: null };
  const away = ageWords(now - last).replace(" ago", "");
  const bits = [`You were last here ${away} ago.`];
  const r = okData(runs);
  if (r && Number.isFinite(r.since_ok) && Number.isFinite(r.since_failed)) bits.push(`Since then ${r.since_ok} job runs finished ok and ${r.since_failed} failed.`);
  else bits.push("Job runs since then: not read.");
  const t = okData(today);
  bits.push(t && Number.isFinite(t.needs_you) ? `${t.needs_you} ${t.needs_you === 1 ? "thing waits" : "things wait"} on you now.` : "What waits on you: not read.");
  return { state: "read", line: bits.join(" "), last_at: last };
}

function offSeats(seats, map, runs, owned, now) {
  return (seats ?? []).filter((s) => s.here && s.status === "off").map((s) => {
    const led = (map.businesses ?? []).filter((b) => lc(b.lead) === lc(s.name) && b.status === "live").map((b) => ({ key: b.key, label: b.label }));
    const o = owned && s.id ? owned[s.id] ?? { duties: 0, held: 0 } : null;
    const per = runs?.by_employee ?? null;
    const who = per ? Object.keys(per).filter((id) => id !== s.id && per[id].ok > 0).map((id) => (seats ?? []).find((x) => x.id === id)?.name).filter(Boolean) : null;
    const entry = (map.agents ?? []).find((a) => lc(a.name) === lc(s.name));
    return {
      id: s.id, name: s.name, role: s.role,
      line: `Off. ${s.name} is waiting for you to switch it on.`,
      trigger: entry?.trigger ?? null,
      waits: led,
      duties: o ? o.duties : null,
      runs_anyway: per ? { ok: Object.entries(per).filter(([id]) => id !== s.id).reduce((a, [, v]) => a + v.ok, 0), who: [...new Set(who)].sort() } : null,
    };
  });
}

/** Business tiles: one per business on the map. Paused and parked read in quiet gray with the map's own words. */
function tiles(map, growth) {
  const g = okData(growth);
  return (map.businesses ?? []).map((b) => {
    const base = { key: b.key, label: b.label, status: b.status, lead: b.lead ?? null };
    if (b.status !== "live") return { ...base, quiet: true, line: reasonOf(b) || `${b.status}`, read: null };
    if (!g) return { ...base, quiet: false, line: `Readings: not read (${growth?.reason ?? "no read"})`, read: null };
    const mine = g.businesses.filter((x) => x.brain === b.key);
    if (!mine.length) return { ...base, quiet: false, line: "No growth readings are set up for it.", read: null };
    const read = mine.filter((x) => x.state === "read").length;
    return { ...base, quiet: false, line: `${read} of ${mine.length} measured ${mine.length === 1 ? "site" : "sites"} read`, read: { read, total: mine.length, newest_day: g.newest_day ?? null } };
  });
}

/** What the page shows. Every band names its source and its age, and a band whose source did not read says so. */
export function buildWorld({ now, today, runs, seats, growth, health, last_here, owned }, map = BUSINESS_MAP) {
  const sources = [
    sourceOf("today", "Today list", today, now),
    sourceOf("runs", "Job runs reported, last 24 hours", runs, now),
    sourceOf("seats", "Team seats", seats, now),
    sourceOf("health", "Site checks", health, now),
    sourceOf("growth", "Growth readings", growth, now),
    sourceOf("last_here", "Your last visit", last_here, now),
  ];
  const src = Object.fromEntries(sources.map((s) => [s.key, s]));
  const t = okData(today), r = okData(runs), seatRows = okData(seats), h = okData(health);

  const waiting = {
    source: src.today,
    count: t && Number.isFinite(t.needs_you) ? t.needs_you : null,
    items: t ? (t.items ?? []).slice(0, 8) : [],
  };

  const nameOf = (id) => (seatRows ?? []).find((s) => s.id === id)?.name ?? null;
  const moving = {
    source: src.runs,
    ok: r ? r.ok : null,
    failed: r ? r.failed : null,
    items: r ? Object.entries(r.by_employee ?? {}).filter(([, v]) => v.ok > 0).map(([id, v]) => ({ who: nameOf(id) ?? "Other jobs", ok: v.ok, failed: v.failed })).sort((a, b) => b.ok - a.ok).slice(0, 12) : [],
  };

  const stopped = [];
  const offs = offSeats(seatRows, map, r, okData(owned), now);
  for (const o of offs) stopped.push({ kind: "off", who: o.name, title: `${o.name} is off`, why: o.trigger ? `Waiting for you: ${o.trigger}` : "Waiting for you to switch it on", unblocks: "you", source: src.seats });
  if (r) for (const f of r.failed_duties ?? []) {
    const owner = nameOf(f.employee_id);
    const ownerOff = (seatRows ?? []).find((s) => s.id === f.employee_id)?.status === "off";
    stopped.push({ kind: "failed", who: owner ?? "unowned", title: f.name, why: f.reason ? `Last run failed: ${f.reason}` : "Last run failed, no reason recorded", unblocks: ownerOff || !owner ? "you" : owner, at: f.at ?? null, age: f.at ? ageWords(now - f.at) : null, source: src.runs });
  }
  for (const s of seatRows ?? []) {
    if (!s.here || s.status !== "live") continue;
    const c = s.verdict?.color;
    if (c === "red" || c === "amber") stopped.push({ kind: c, who: s.name, title: `${s.name}: ${c === "red" ? "behind on what it owes" : "slower than owed"}`, why: String(s.verdict.why ?? "").slice(0, 200), unblocks: s.name, source: src.seats });
  }
  if (h && h.blocked > 0) stopped.push({ kind: "blocked", who: "Site checks", title: `${h.blocked} ${h.blocked === 1 ? "site check is" : "site checks are"} blocked`, why: "Blocked on the newest read of each check", unblocks: "the owner of that site", source: src.health });

  const quiet = [];
  for (const b of map.businesses ?? []) if (b.status !== "live") quiet.push({ kind: "business", label: b.label, status: b.status, why: reasonOf(b) || b.status });
  for (const s of seatRows ?? []) {
    if (!s.here && s.status !== "live") quiet.push({ kind: "seat", label: s.name, status: s.status, why: `Runs in ${s.system === "west-peek-os" ? "West Peek OS" : s.system ?? "another system"}, not run here` });
  }

  // Every empty band says whether it is empty because nothing is there or because it was not read.
  const stopSources = [src.runs, src.seats, src.health];
  const stoppedBand = { items: stopped, sources: stopSources, unread: stopSources.filter((s) => s.state === "not read").map((s) => s.label) };

  return {
    generated_at: now,
    since: sinceLine(last_here, runs, today, now),
    waiting, moving,
    stopped: stoppedBand,
    quiet,
    offs,
    tiles: tiles(map, growth),
    seats: (seatRows ?? []).map((s) => ({ id: s.id, name: s.name, role: s.role, status: s.status, here: s.here, color: s.verdict?.color ?? "not read", why: s.verdict?.why ?? "" })),
    sources,
  };
}
