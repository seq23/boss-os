/**
 * THE SCORECARD'S RULES — ONE MODULE THE BUILD CHECK, THE MONDAY RUN, THE EMAIL AND THE PAGE READ
 * (owner ruling, 1 Nov 2026: "nothing runs unmeasured"; plan https://claude.ai/artifact/NA78ECyBGeB5aHfWkeGqZe).
 *
 * The list is src/shared/boss/scorecard/manifest.json. Each row is an initiative with the result that
 * counts, a code-readable source per floor (a reader id, implemented in scripts/ops/lib/scorecard-readers.mjs),
 * a first floor (day 30) and a real floor (day 60; slow channels say longer), a version B written at
 * build time and an owner. Pure: no I/O here.
 *
 * THE EIGHT STATES (judge):
 *   On track          the floor being judged is met
 *   Too early         before the row's first check date (each row's clock starts at its own start date)
 *   Making version B  first miss: version B is asked of the row's agent (a task), or of her when it changes a
 *                     price, a free limit, a paid service or who is contacted. Its clock has NOT started: it
 *                     starts the day the agent confirms B is live (POST /api/boss/scorecard/b-live), so a B
 *                     that never shipped is never judged, and never leads to a pause (expert panel, 16 Dec
 *                     2026, must-fix 1). Not live after 14 days: a repair task, counted in the section.
 *   Trying version B  version B is live; judged again after versionBDays. A miss with too few readings, or
 *                     a count whose floor is inside the range chance alone could give, runs longer to a
 *                     dated check instead (the channel's minWeeks; capped at twice B's window)
 *   Pause proposed    version B missed too: nothing is switched off. The owner decides with one tap,
 *                     "Pause it" or "Keep running" (owner, 16 Dec 2026: "we def need some intelligence
 *                     and POVs by experts behind any changes that could turn something off")
 *   Paused            she tapped "Pause it" and the Mac switched the owning job's own pause switches off
 *                     and read them back: never a deletion; one-tap restart
 *   Recorded          a record-only row (West Peek OS runs it; her separation ruling): its number is kept
 *                     and shown, but Boss OS asks no version B, proposes no pause and writes no lesson
 *   No number         a source could not be read, or a reading has not moved for 3 weeks: broken, never fine
 *
 * A HELD POSTING ROW: a row that posts names `postingSenders` (keys of POSTERS in switches/posting.mjs), the
 * senders whose hold covers it. Unless the posting switch reads "on", no version B is asked and none goes late:
 * the row says why. A held ask is dropped, so it is asked afresh once posting is back on.
 *
 * LESSONS: when version B resolves (it worked, or it missed and a pause is proposed) the run writes one
 * lesson on the record, in numbers only, marked "cause not attributable" when B bundled more than one
 * change. Weekly learn reads them with Noelle's growth bets; the Scorecard page shows them.
 *
 * THE BUILD CHECK (coverageProblems): every job in the Schedule manifest is in exactly one row's `jobs`
 * or in `exempt` with a kind and a reason. A new job with neither fails tests/scorecard.test.ts.
 */
import { dayOf } from "../schedule/clock.mjs";
import { POSTERS } from "../switches/posting.mjs";

export const STATES = Object.freeze(["On track", "Too early", "Making version B", "Trying version B", "Pause proposed", "Paused", "Recorded", "No number"]);
/** Days a version B may stay unmade before it is a repair. */
export const B_LATE_DAYS = 14;
/** What a version B can change that only she decides (manifest versionB.hers). */
export const HERS_WORDS = Object.freeze({ price: "a price, a free limit or a paid service", contacts: "who is contacted" });
/** Reader ids a row may name. scripts/ops/lib/scorecard-readers.mjs implements exactly these (pinned by the test). */
export const READER_IDS = Object.freeze(["site-leads", "d1", "gsc", "gumroad", "stripe", "airtable", "repo-json", "lp-outcomes", "t2r", "kdp-units", "revenuecat", "sum"]);
export const EXEMPT_KINDS = Object.freeze(["system", "helper", "excluded", "parked"]);
export const FLOOR_OPS = Object.freeze([">=", "rising"]);
export const DAY_MS = 86_400_000;

// ─── Dates, on her clock ──────────────────────────────────────────────────────────────────────────

/** "YYYY-MM-DD" in Central time. */
export function centralDay(t = Date.now()) {
  return dayOf(t);
}
export function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY_MS);
/** The Monday on or after `day`. */
export function mondayOnOrAfter(day) {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, (8 - dow) % 7);
}
export const isMonday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
/** The Monday on or before `day`: the week a day belongs to. */
export function mondayOnOrBefore(day) {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, -((dow + 6) % 7));
}
/**
 * Should today's run judge? "monday" on a Monday; "missed" on a later day whose week was never
 * recorded (9 Nov 2026, repair rc_m708yxv6wxmnj13b: the Mac was off at 06:10 on a Monday, and the
 * old Monday-only gate left the whole week unmeasured until the next Monday); otherwise null. Pure.
 */
export function judgeReason(today, lastWeek) {
  if (isMonday(today)) return "monday";
  if (!lastWeek || String(lastWeek) < mondayOnOrBefore(today)) return "missed";
  return null;
}
/** "29 Dec" — how dates read in her email and on the page. */
export function shortDate(day) {
  if (!day) return "";
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
/** A floor's date: `by` is days from the row's start, or a fixed "YYYY-MM-DD". */
export function floorDate(by, start) {
  if (typeof by === "string") return by;
  return start ? addDays(start, by) : null;
}

// ─── Shape and coverage (the build check) ─────────────────────────────────────────────────────────

function metricProblems(id, key, m) {
  const out = [];
  if (!m || typeof m !== "object") return [`${id}: ${key} floor is missing`];
  if (typeof m.label !== "string" || !m.label.trim()) out.push(`${id}: ${key} has no label (what the number is, in plain words)`);
  if (!READER_IDS.includes(m.reader)) out.push(`${id}: ${key} reader "${m.reader}" is not a reader (one of ${READER_IDS.join(", ")})`);
  if (!(typeof m.by === "number" && m.by > 0) && !(typeof m.by === "string" && /^\d{4}-\d\d-\d\d$/.test(m.by))) out.push(`${id}: ${key} has no check date ("by": days from start, or a date)`);
  if (!m.floor || !FLOOR_OPS.includes(m.floor.op)) out.push(`${id}: ${key} has no floor`);
  else if (m.floor.op === ">=" && typeof m.floor.value !== "number") out.push(`${id}: ${key} floor has no number`);
  if (m.reader === "sum") {
    const parts = m.params?.of;
    if (!Array.isArray(parts) || parts.length < 2) out.push(`${id}: ${key} sums fewer than two sources`);
    else for (const p of parts) if (!READER_IDS.includes(p?.reader) || p.reader === "sum") out.push(`${id}: ${key} sums an unknown source "${p?.reader}"`);
  }
  for (const sql of sqlOf(m)) {
    if (!/^SELECT\b/i.test(sql) || /;|\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|ATTACH|PRAGMA)\b/i.test(sql)) out.push(`${id}: ${key} SQL must be one read-only SELECT`);
    if (!/\bAS n\b/.test(sql)) out.push(`${id}: ${key} SQL must return one number named n (counts only, never a name)`);
  }
  return out;
}
/** Every SQL string a metric runs (its own and its summed parts). */
export function sqlOf(m) {
  if (m?.reader === "d1") return [String(m.params?.sql ?? "")];
  if (m?.reader === "sum") return (m.params?.of ?? []).flatMap(sqlOf);
  return [];
}

/** What is wrong with the scorecard list, by name. `[]` = clean. Zero rows is a problem. */
export function shapeProblems(sc) {
  const out = [];
  if (!sc || !Array.isArray(sc.rows) || sc.rows.length === 0) return ["NAMED STOP [SCORECARD_EMPTY] the scorecard has no rows: the guard cannot see anything"];
  const businesses = new Set((sc.businesses ?? []).map((b) => b.key));
  const ids = new Set();
  for (const r of sc.rows) {
    const id = r?.id ?? "(no id)";
    if (ids.has(id)) out.push(`${id}: duplicate id`);
    ids.add(id);
    for (const f of ["initiative", "result", "owner"]) if (typeof r[f] !== "string" || !r[f].trim()) out.push(`${id}: ${f} is empty`);
    if (!businesses.has(r.business)) out.push(`${id}: business ${r.business} is not one of the scorecard's businesses`);
    if (!Array.isArray(r.jobs)) out.push(`${id}: jobs must be a list (may be empty)`);
    if (r.start == null && !r.startWhen) out.push(`${id}: no start date and no start condition`);
    if (r.start != null && !/^\d{4}-\d\d-\d\d$/.test(r.start)) out.push(`${id}: start is not a date`);
    if (r.startWhen) out.push(...metricProblems(id, "startWhen", { ...r.startWhen, by: 1, floor: { op: ">=", value: 0 } }));
    out.push(...metricProblems(id, "first", r.first), ...metricProblems(id, "real", r.real));
    if (r.postingSenders !== undefined && !(Array.isArray(r.postingSenders) && r.postingSenders.length && r.postingSenders.every((n) => Object.hasOwn(POSTERS, n)))) out.push(`${id}: postingSenders must name senders the posting switch answers for`);
    if (typeof r.versionB?.text !== "string" || r.versionB.text.trim().length < 8) out.push(`${id}: version B is not written (it is decided at build time)`);
    if (/\b(sent|posted|published|emails? sent|pins? made)\b/i.test(r.result) && !/\bthen\b/i.test(r.result)) out.push(`${id}: the result counts activity, not an outcome`);
  }
  return out;
}

/**
 * WHO MAKES VERSION B (expert panel, 16 Dec 2026, must-fix 8 and 9): every row names one channel from the
 * channel checklist and the seat (`agent`, an employees id) that makes its version B; a record-only row (West
 * Peek OS runs it) names none. `versionB.hers` marks a B that changes a price, a free limit, a paid service or
 * who is contacted: that B goes to her, never straight to an agent. `channels` = channels.json's channels,
 * `seats` = the live seats' ids. Pure.
 */
export function routingProblems(sc, channels, seats) {
  const out = [];
  const known = new Set(seats ?? []);
  for (const r of sc?.rows ?? []) {
    if (!channels?.[r.channel]) out.push(`${r.id}: channel "${r.channel}" is not in the channel checklist`);
    if (r.recordOnly) { if (r.agent != null) out.push(`${r.id}: a record-only row has no agent`); }
    else if (!known.has(r.agent)) out.push(`${r.id}: agent "${r.agent}" is not a live seat`);
    if (r.versionB?.liveOn != null && !/^\d{4}-\d\d-\d\d$/.test(String(r.versionB.liveOn))) out.push(`${r.id}: versionB.liveOn is not a date`);
    if (r.recordOnly && r.versionB?.liveOn != null) out.push(`${r.id}: a record-only row makes no version B here`);
    if (r.versionB?.hers && r.versionB?.liveOn != null && !(typeof r.versionB.herYes === "string" && r.versionB.herYes.trim().length >= 8)) out.push(`${r.id}: this version B is hers, so liveOn needs herYes (where and when she said yes)`);
    if (r.versionB?.hers != null && !HERS_WORDS[r.versionB.hers]) out.push(`${r.id}: versionB.hers "${r.versionB.hers}" is not one of ${Object.keys(HERS_WORDS).join(", ")}`);
  }
  return out;
}

/**
 * THE BUILD CHECK: every Schedule job is in exactly one row's jobs or exempt with a reason; nothing
 * stale. `schedule` is src/shared/boss/schedule/manifest.json. Zero schedule rows is a problem.
 */
export function coverageProblems(sc, schedule) {
  const out = [];
  const jobs = (schedule?.rows ?? []).map((r) => r.id);
  if (jobs.length === 0) return ["NAMED STOP [SCHEDULE_EMPTY] the Schedule has no jobs: the build check cannot see anything"];
  const known = new Set(jobs);
  const owner = new Map();
  for (const r of sc.rows ?? []) for (const j of r.jobs ?? []) {
    if (!known.has(j)) out.push(`${r.id}: names job ${j}, which is not in the Schedule (stale)`);
    if (owner.has(j)) out.push(`${j}: is in two rows (${owner.get(j)} and ${r.id})`);
    owner.set(j, r.id);
  }
  const exempt = sc.exempt ?? {};
  for (const [j, e] of Object.entries(exempt)) {
    if (!known.has(j)) out.push(`exempt ${j}: not in the Schedule any more (stale exemption)`);
    if (owner.has(j)) out.push(`exempt ${j}: is also in row ${owner.get(j)}`);
    if (!EXEMPT_KINDS.includes(e?.kind)) out.push(`exempt ${j}: kind "${e?.kind}" is not one of ${EXEMPT_KINDS.join(", ")}`);
    if (typeof e?.why !== "string" || e.why.trim().length < 20) out.push(`exempt ${j}: no reason written`);
  }
  for (const j of jobs) if (!owner.has(j) && !exempt[j]) out.push(`${j}: runs with no scorecard row and no exemption — add a row (result, source, floors, version B) or an exempt reason to src/shared/boss/scorecard/manifest.json`);
  for (const r of sc.rows ?? []) for (const p of r.pause ?? []) if (typeof p === "string" && !known.has(p)) out.push(`${r.id}: pauses ${p}, which is not in the Schedule`);
  return out;
}

// ─── Pause switches (derived from the Schedule, never a second list) ──────────────────────────────

/**
 * The switches that pause a row: its `pause` list when it has one (job ids, or { outreach: key }),
 * else every job in `jobs`. A job pauses through its OWN switch: a Boss OS duty → the duty's pause; a
 * GitHub workflow → disable the workflow (enable restarts it); anything else → recorded, by hand.
 * Never a deletion.
 */
export function pauseTargets(row, schedule) {
  const byId = new Map((schedule?.rows ?? []).map((r) => [r.id, r]));
  const out = [];
  for (const p of row.pause ?? row.jobs ?? []) {
    if (p && typeof p === "object" && p.outreach) { out.push({ kind: "outreach", key: p.outreach, name: `outreach for ${p.outreach}` }); continue; }
    const j = byId.get(p);
    if (!j) continue;
    const t = j.trigger ?? {};
    if (t.duty && !(t.repo && t.file)) out.push({ kind: "duty", duty: t.duty, job: j.id, name: j.name });
    else if (t.repo && /^\.github\/workflows\//.test(t.file ?? "")) out.push({ kind: "workflow", repo: t.repo, file: t.file.replace(/^\.github\/workflows\//, ""), job: j.id, name: j.name });
    else out.push({ kind: "record", job: j.id, name: j.name });
  }
  return out;
}

// ─── Judging ──────────────────────────────────────────────────────────────────────────────────────

/** A stop's sentence without its code (the code stays in the run's log and on the record). */
export const plainStop = (e) => String(e ?? "").replace(/^NAMED STOP \[[A-Z_]+\]\s*/, "");

/** Why a row has no number, in words for her email: never a code, a key name or a path. */
export function noNumberWords(result) {
  const v = result.values ?? {};
  if (["first", "real"].some((k) => v[k]?.stuck)) return "its number has not moved in three weeks, so the measuring is probably broken";
  if (["first", "real"].some((k) => /\[KEY_MISSING\]|\[KEY_REFUSED\]/.test(v[k]?.error ?? ""))) return "a key it needs is missing or refused";
  return "the number could not be read this week";
}

export function emptyRecord() {
  return { v: 2, start: null, bAskedOn: null, bLiveOn: null, bLateOn: null, waitUntil: null, bOn: null, missed: null, pauseProposedOn: null, pauseApprovedOn: null, pausedOn: null, keptOn: null, decisionToken: null, decisionTokenOn: null, restartToken: null, restartTokenOn: null, restartedOn: null, review: null, decisions: [], lessons: [], history: [] };
}

/** A metric's judged value: the reading, or its change over `delta` days from the recorded history. */
export function metricValue(metric, key, raw, history, today) {
  if (raw == null || !Number.isFinite(raw)) return { value: null };
  if (!metric.delta) return { value: raw };
  const cutoff = addDays(today, -metric.delta);
  const past = [...(history ?? [])].reverse().find((h) => h.week <= cutoff && Number.isFinite(h[`${key}Raw`]));
  if (!past) return { value: null, note: `needs ${Math.round(metric.delta / 7)} weeks of readings` };
  return { value: Math.round((raw - past[`${key}Raw`]) * 10) / 10 };
}

/** Is `value` at or above the floor? `rising` compares with the value four weeks earlier. null = cannot tell. */
export function meets(metric, key, value, history, today) {
  if (value == null) return null;
  if (metric.floor.op === ">=") return value >= metric.floor.value;
  const cutoff = addDays(today, -28);
  const past = [...(history ?? [])].reverse().find((h) => h.week <= cutoff && Number.isFinite(h[key]));
  if (!past) return null;
  return value > past[key];
}

/**
 * A reading that has not moved for `weeks` weekly readings in a row means the measuring broke.
 * A rolling-window count sitting at 0 is "nothing happened" — the floor judges that, so it is not
 * "stuck". Nor is a count of a handful: one sponsor signed in 60 days is one sponsor three weeks later too (21 Dec
 * 2026: three such rows read "no number" and were hidden from judging). The floor judges both. A larger number, or a
 * running total (`delta`), that never moves is.
 */
const HANDFUL = 3;
export function isStuck(metric, key, raw, history, weeks = 3) {
  if (raw == null || (!metric.delta && raw === 0)) return false;
  // Counted live each time, so an unmoved handful is a true count. A saved report (repo-json) can freeze, so it is not.
  if (!metric.delta && !metric.unit && metric.reader !== "repo-json" && Number.isInteger(raw) && raw > 0 && raw <= HANDFUL) return false;
  const last = (history ?? []).slice(-weeks);
  return last.length >= weeks && last.every((h) => h[`${key}Raw`] === raw);
}

export function floorWords(metric) {
  if (metric.floor.op === "rising") return "rising";
  return `${metric.floor.value}${metric.unit ?? ""}`;
}
export function valueWords(metric, v) {
  if (v == null) return "—";
  return `${v}${metric.unit ?? ""}`;
}

/**
 * Judge one row on `today`. `reading` = { first: { raw, error? }, real: { raw, error? }, started?: { raw, error? } }.
 * Returns { state, note, next, actions[], record } — `record` is what Boss OS keeps for next week
 * (history gains this week's line). Pure.
 */
/**
 * MONEY IS NOT JUDGED BEFORE 1 JUL 2027 (owner, 4 Dec 2026: "do not judge money until after 1H of 2027").
 * A floor that reads money (sales, paid placements, royalties, KU pages that pay) is still READ and shown
 * every week, but before this day it never turns a row to version B, a pause or an alarm: the row is
 * judged on its activity floor instead, or is "Too early" when every floor is money. Which floors read
 * money is decided from the reader and its params (structure), never from the label's words.
 */
export const MONEY_JUDGED_FROM = "2027-07-01";
const MONEY_READERS = Object.freeze(["stripe", "revenuecat"]);
/**
 * Does this floor read money? A sum reads money when any part does. A floor whose reader is generic
 * (d1, repo-json) says so itself with `money: true` in the manifest: the reader alone cannot tell a
 * paid-orders count from a signups count (independent review, 16 Dec 2026). Pure.
 */
export function judgesMoney(stage) {
  if (!stage || typeof stage !== "object") return false;
  if (stage.money === true) return true;
  const p = stage.params ?? {};
  if (stage.reader === "sum") return (p.of ?? []).some((part) => judgesMoney(part));
  if (MONEY_READERS.includes(stage.reader)) return true;
  if (stage.reader === "gumroad") return p.kind !== "free";
  if (stage.reader === "kdp-units") return p.metric !== "free_units";
  return false;
}
/** True when `key`'s floor on `row` reads money and `today` is before MONEY_JUDGED_FROM. Pure. */
export const moneyHeld = (row, key, today) => !!key && today < MONEY_JUDGED_FROM && judgesMoney(row?.[key]);

/** Which floor is judged today ("first", "real" or null before the first check), and by when. Pure. */
export function floorDue(row, rec, today, bDays = 30) {
  const firstBy = floorDate(row.first.by, rec?.start), realBy = floorDate(row.real.by, rec?.start);
  if (rec?.bOn) return { key: rec.missed ?? "first", due: addDays(rec.bOn, bDays) };
  let due = { key: null, due: null };
  if (realBy && today >= realBy) due = { key: "real", due: realBy };
  else if (firstBy && today >= firstBy) due = { key: "first", due: firstBy };
  // A money floor before 1 Jul 2027 hands the judgement to the activity floor, or to nobody.
  if (moneyHeld(row, due.key, today)) {
    if (due.key === "real" && !moneyHeld(row, "first", today)) return { key: "first", due: firstBy, moneyHeld: true };
    return { key: null, due: null, moneyHeld: true };
  }
  return due;
}

/**
 * OUTCOME ALARMS (owner, 19 Nov 2026, phase 1 of the veteran quality bar: an alarm when a live
 * result drops past its floor, not just a red CI). Monday judges every row; between Mondays a row last
 * judged "On track" is read again each morning on the floor it is judged on, and a number now past its
 * floor is an alarm the same day. Rows in any other state are already in hand (version B, paused, no
 * number), so they are left to Monday. Returns the rows to read with the floor key for each. Pure.
 */
export function alarmTargets(rows, state, today) {
  const out = [];
  for (const row of rows) {
    const entry = state?.rows?.[row.id];
    if (entry?.state !== "On track" || !entry.record) continue;
    const { key } = floorDue(row, entry.record, today);
    if (key) out.push({ row, key, record: entry.record });
  }
  return out;
}

/**
 * One alarm reading (`{ key, state, line }`, the duty-kit reading shape) for a target and what its
 * reader returned now: "alert" past the floor, "ok" at or above it, "stop" when it cannot be told. Pure.
 */
export function alarmReading({ row, key, record }, read, today, businessLabel = row.business) {
  const k = `floor:${row.id}`;
  const m = row[key];
  if (read?.error) return { key: k, state: "stop", line: `${row.initiative}: ${plainStop(read.error)}` };
  const mv = metricValue(m, key, read?.raw ?? null, record.history, today);
  const ok = meets(m, key, mv.value, record.history, today);
  if (ok === null) return { key: k, state: "stop", line: `${row.initiative}: ${mv.note ?? "nothing to measure yet"}` };
  return ok
    ? { key: k, state: "ok", line: `${row.initiative} (${businessLabel}) is back at its floor: ${valueWords(m, mv.value)} ${m.label} (floor ${floorWords(m)}).` }
    : { key: k, state: "alert", line: `${row.initiative} (${businessLabel}) dropped below its floor: ${valueWords(m, mv.value)} ${m.label} (floor ${floorWords(m)}). It was on track at the last Monday check; if it is still down next Monday, version B starts.` };
}

/** A channel's checklist entry (src/shared/boss/scorecard/channels.json), or a safe default. */
export function channelOf(row, channels) {
  const c = channels?.[row?.channel];
  return c ?? { label: row?.channel ?? "other", minWeeks: 4, experts: [], checks: [] };
}

/**
 * The top of the range a count of `k` events could have reached by chance alone (Poisson, about 90% one-sided;
 * a normal approximation that runs a little high, so it errs toward waiting). Pure.
 */
export const countRangeTop = (k) => Math.round((k + 1.2816 * Math.sqrt(k + 1) + 1) * 10) / 10;

/**
 * Is a miss after version B clear enough to propose a pause? Not when B has fewer weekly readings since it went
 * live than its channel's minWeeks, or when the floor is a plain count inside the range chance alone could give.
 * Waiting is dated: four weeks at most each time, and never past the later of the real floor's date and twice
 * B's window from the day it went live; past that cap the miss stands and the review states the doubt. Pure.
 */
export function evidence(row, key, value, rec, today, bDays = 30, channels = null) {
  const minWeeks = channelOf(row, channels).minWeeks ?? 4;
  const weeks = (rec.history ?? []).filter((h) => h.week > rec.bOn && h.week < today).length + 1;
  const m = row[key];
  const count = m.floor.op === ">=" && !m.unit && !m.delta && Number.isInteger(value) && value >= 0;
  const top = count ? countRangeTop(value) : null;
  const cap = [floorDate(row.real.by, rec.start), addDays(rec.bOn, 2 * bDays)].filter(Boolean).sort().at(-1);
  const why = weeks < minWeeks
    ? `Only ${weeks} weekly reading${weeks === 1 ? "" : "s"} since it went live; this channel needs ${minWeeks} before a miss counts.`
    : count && top >= m.floor.value
      ? `A count of ${value} could have been as high as ${top} by chance alone, which reaches the floor, so this is too close to call.`
      : null;
  if (!why || today >= cap) return { wait: false, weeks, minWeeks, top, cap, doubt: why };
  const until = [addDays(today, 28), cap].sort()[0];
  return { wait: true, until, why, weeks, minWeeks, top, cap };
}

/**
 * One lesson on the record when version B resolves: numbers only, never a name or an address, and marked
 * "cause not attributable" when B bundled more than one change. The record keeps its last five. Mutates `rec`.
 */
export function addLesson(rec, row, key, value, today, worked, channels = null) {
  const m = row[key];
  const days = rec.bOn ? daysBetween(rec.bOn, today) : null;
  const text = worked
    ? `Version B (${row.versionB.text.slice(0, 140)}) brought ${m.label} to ${valueWords(m, value)} (floor ${floorWords(m)}) after ${days} days live.`
    : `Version B (${row.versionB.text.slice(0, 140)}) did not lift ${m.label}: ${valueWords(m, value)} after ${days} days live (floor ${floorWords(m)}).`;
  const lesson = { on: today, channel: row.channel ?? null, channelLabel: channelOf(row, channels).label, worked, attributable: !row.versionB.bundled, text: row.versionB.bundled ? `${text} Cause not attributable: version B made more than one change.` : text };
  rec.lessons = [...(rec.lessons ?? []).filter((l) => l.on !== today), lesson].slice(-5);
  return lesson;
}

export function judge({ row, record, reading, today, defaults = {}, channels = null, posting = null }) {
  const bDays = defaults.versionBDays ?? 30;
  const stuckWeeks = defaults.stuckWeeks ?? 3;
  const rec = { ...emptyRecord(), ...(record ?? {}), history: [...(record?.history ?? [])] };
  // A record from before 17 Dec 2026 started version B's clock the day B was asked, though no B was ever
  // made (every row's switch is "record"). Its B is asked again, not judged, and a pause proposed on it is
  // withdrawn; a pause she already approved or that already happened stays as it is.
  if ((record?.v ?? 1) < 2) {
    // Nobody was ever asked, so the ask starts now: the next miss asks the row's owner (or her) for version B.
    if (rec.bOn && !rec.pauseApprovedOn && !rec.pausedOn) Object.assign(rec, { bAskedOn: null, bOn: null, bLateOn: null, pauseProposedOn: null });
    rec.v = 2;
  }
  if (!rec.start) {
    if (row.startWhen) {
      const s = reading.started;
      if (s?.raw && /^\d{4}-\d\d-\d\d/.test(String(s.raw))) rec.start = String(s.raw).slice(0, 10);
    } else rec.start = row.start;
  }
  const actions = [];
  const vals = {};
  for (const key of ["first", "real"]) {
    const m = row[key];
    const r = reading[key] ?? {};
    const mv = r.error ? { value: null } : metricValue(m, key, r.raw, rec.history, today);
    vals[key] = { raw: r.raw ?? null, value: mv.value, error: r.error ?? null, note: mv.note ?? null, stuck: !r.error && isStuck(m, key, r.raw ?? null, rec.history, stuckWeeks) };
  }
  let state; let note = ""; let next = null;
  const firstBy = floorDate(row.first.by, rec.start);

  if (!rec.start) {
    if (reading.started?.error) { state = "No number"; note = `Could not tell whether it has started: ${plainStop(reading.started.error)}`; }
    else { state = "Too early"; note = `Too early until ${row.startWhen?.label ?? "it starts"}.`; }
  } else if (rec.pausedOn) {
    state = "Paused"; note = `Paused on ${shortDate(rec.pausedOn)}; nothing deleted.`;
  } else if (rec.pauseApprovedOn) {
    // She tapped "Pause it": the Mac's next morning run switches it off and reads it back.
    state = "Pause proposed";
    note = rec.pauseError
      ? `You said pause it on ${shortDate(rec.pauseApprovedOn)}, but the pause did not finish: ${rec.pauseError} Sent to repairs; it is still running.`
      : `You said pause it on ${shortDate(rec.pauseApprovedOn)}; it is switched off on the next morning run. Nothing deleted.`;
  } else {
    // Version B asked or started on a money floor (before the ruling): the B clock is dropped, nothing else changes.
    if ((rec.bOn || rec.bAskedOn) && moneyHeld(row, rec.missed ?? "first", today)) Object.assign(rec, { bOn: null, bAskedOn: null, bLateOn: null, waitUntil: null, missed: null, pauseProposedOn: null });
    // B confirmed live: by the pull request that shipped it (versionB.liveOn in the manifest), or by Boss OS's own
    // field (POST /scorecard/b-live, for a change made outside a repo). Its clock starts that day.
    if (rec.bAskedOn && !rec.bOn) {
      const shipped = row.versionB?.hers && !row.versionB?.herYes ? null : row.versionB?.liveOn;
      const live = [rec.bLiveOn, shipped].filter((d) => typeof d === "string" && d >= rec.bAskedOn && d <= today).sort()[0];
      if (live) rec.bOn = live;
    }
    const broken = ["first", "real"].filter((k) => vals[k].error || vals[k].stuck);
    if (broken.length) {
      state = "No number";
      note = broken.map((k) => (vals[k].error ? `${row[k].label}: ${plainStop(vals[k].error)}` : `${row[k].label} has not changed in ${stuckWeeks} weeks`)).join("; ");
    } else {
      const { key, due, moneyHeld: held } = floorDue(row, rec, today, bDays);
      if (!key && held) { state = "Too early"; next = MONEY_JUDGED_FROM; note = `Money is not judged until ${shortDate(MONEY_JUDGED_FROM)}; read this week: ${["first", "real"].map((k) => `${valueWords(row[k], vals[k].value)} ${row[k].label}`).join("; ")}.`; }
      else if (!key) { state = "Too early"; next = firstBy; note = `First judged ${shortDate(firstBy)}.`; }

      else if (rec.bOn && today < due) { state = "Trying version B"; next = due; note = `Version B live since ${shortDate(rec.bOn)}; judged again ${shortDate(due)}.`; }
      else if (rec.bOn && rec.waitUntil && today < rec.waitUntil) { state = "Trying version B"; next = rec.waitUntil; note = `Version B live since ${shortDate(rec.bOn)}; too soon to tell, so it runs until ${shortDate(rec.waitUntil)}.`; }
      else {
        const v = vals[key].value;
        const ok = meets(row[key], key, v, rec.history, today);
        const vs = `${valueWords(row[key], v)} ${row[key].label} (floor ${floorWords(row[key])})`;
        if (ok === null) {
          state = "No number";
          note = `${row[key].label}: ${vals[key].note ?? "nothing to measure in the window"}`;
        } else if (row.recordOnly) {
          // Her separation ruling: West Peek OS runs it; Boss OS keeps the number and acts on nothing.
          state = "Recorded"; next = mondayOnOrAfter(addDays(today, 1));
          note = `${ok ? "At its floor" : "Below its floor"}: ${vs}. West Peek OS runs this, so Boss OS only records it.`;
        } else if (ok) {
          state = "On track"; next = mondayOnOrAfter(addDays(today, 1));
          if (rec.bOn) {
            note = `Version B worked (${valueWords(row[key], v)} ${row[key].label}).`;
            addLesson(rec, row, key, v, today, true, channels);
          } else if (rec.bAskedOn) note = `Back at its floor (${valueWords(row[key], v)} ${row[key].label}) before version B was live, so version B is no longer needed.`;
          Object.assign(rec, { missed: null, bOn: null, bAskedOn: null, bLateOn: null, waitUntil: null });
          // Back at its floor while she was deciding: the proposal is withdrawn, nothing was switched off.
          if (rec.pauseProposedOn) { note = `Back at its floor (${valueWords(row[key], v)} ${row[key].label}), so the pause is no longer proposed.`; rec.pauseProposedOn = null; }
        } else if (rec.pauseProposedOn) {
          state = "Pause proposed";
          note = `${vs}. Pausing was proposed on ${shortDate(rec.pauseProposedOn)}; it keeps running until you choose.`;
        } else if (!rec.bOn && row.postingSenders?.length && posting !== "on") {
          // Posting is not known to be on, so a version B could not go live: no ask and no "late" repair.
          state = "Making version B"; next = mondayOnOrAfter(addDays(today, 1));
          if (posting === "held") {
            Object.assign(rec, { bAskedOn: null, bLateOn: null, missed: null });
            note = `${vs}. Version B is not asked for: social posting is held on your word. It is asked once posting is switched back on.`;
          } else note = `${vs}. Version B is not ${rec.bAskedOn ? "followed up" : "asked for"}: the posting switch could not be read, so posting does not count as on. It is read again next Monday.`;
        } else if (rec.bAskedOn && !rec.bOn) {
          // Version B is asked but not live: nothing is judged against a B that never ran.
          state = "Making version B"; next = mondayOnOrAfter(addDays(today, 1));
          const late = daysBetween(rec.bAskedOn, today) >= B_LATE_DAYS;
          // Her version B is never sent to repairs: it waits on her yes, and her email names it every week.
          if (late && !rec.bLateOn && !row.versionB.hers) { rec.bLateOn = today; actions.push({ kind: "bLate" }); }
          note = row.versionB.hers
            ? `${vs}. Version B would change ${HERS_WORDS[row.versionB.hers]}, so it waits on your yes; it was put to you on ${shortDate(rec.bAskedOn)}.`
            : `${vs}. Version B was asked of its owner on ${shortDate(rec.bAskedOn)}${late ? ` and is not live after ${B_LATE_DAYS} days, so it went to repairs` : ""}; its ${bDays} days start the day it is live.`;
        } else if (!rec.bOn) {
          state = "Making version B"; rec.bAskedOn = today; rec.missed = key; rec.bLateOn = null; next = mondayOnOrAfter(addDays(today, 1));
          note = row.versionB.hers
            ? `${vs}. Version B would change ${HERS_WORDS[row.versionB.hers]}, so it waits on your yes: ${row.versionB.text}`
            : `${vs}. Version B asked of its owner today: ${row.versionB.text} Its ${bDays} days start the day it is live.`;
          actions.push({ kind: "makeVersionB", text: row.versionB.text, hers: row.versionB.hers ?? null, bundled: Boolean(row.versionB.bundled), channel: row.channel ?? null });
        } else {
          // Version B ran and missed. Too few readings, or a count whose floor chance alone could reach,
          // runs longer to a date (never longer than twice B's window); otherwise a pause is proposed.
          const ev = evidence(row, key, v, rec, today, bDays, channels);
          if (ev.wait) {
            state = "Trying version B"; rec.waitUntil = ev.until; next = ev.until;
            note = `${vs}, with version B live since ${shortDate(rec.bOn)}. ${ev.why} It runs until ${shortDate(ev.until)}.`;
          } else {
            // Never switched off here: the pause waits on her tap (owner, 16 Dec 2026).
            state = "Pause proposed"; rec.pauseProposedOn = today; rec.waitUntil = null;
            addLesson(rec, row, key, v, today, false, channels);
            note = `${vs}, after version B. Pausing is proposed; it keeps running until you choose.`;
            actions.push({ kind: "proposePause" });
          }
        }
      }
    }
  }
  const line = { week: today, state, first: vals.first.value, real: vals.real.value, firstRaw: vals.first.raw, realRaw: vals.real.raw, note };
  rec.history = [...rec.history.filter((h) => h.week !== today), line].slice(-26);
  return { id: row.id, state, note, next, actions, values: vals, record: rec };
}

// ─── The Monday email section (owner-email: one section in Simone's morning email) ───────────────

/**
 * Her one line for a pause decision (expert panel: one line, the recommendation, what keeping costs and what
 * pausing loses; no essay). Without a finished review it says so, and she can still decide. Pure.
 */
export function decisionWords(r) {
  const rv = r.record?.review;
  if (!rv || rv.forProposal !== r.record?.pauseProposedOn) return `${r.note} The expert review did not finish this week (sent to repairs); you can still decide.`;
  const rec = rv.recommendation === "pause" ? "The review suggests pausing it" : "The review suggests keeping it";
  return `${rec}. Keeping it: ${rv.keepCost} Pausing: ${rv.pauseLoss}`;
}

/** Rows that need a look this week: a switch made today, a pause waiting on her or paused this past week, or no number. */
export function needsLook(results, today) {
  const newlyPaused = (r) => r.state === "Paused" && r.record?.pausedOn && addDays(r.record.pausedOn, 7) > today;
  return results.filter((r) => r.state === "No number" || r.state === "Pause proposed" || newlyPaused(r) || (r.actions?.length && r.record?.history?.at(-1)?.week === today));
}

/**
 * `{ title, lines }` for the morning section. Quiet weeks are one line. `links(row)` gives
 * { open, restart? } absolute URLs. Lines name the initiative, the number against its floor and
 * what the system did; never a code, a path or an id.
 */
export function emailSection(results, rows, { today, links }) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  // Her own version B waits on her yes, so it is named every week until she answers, not only the week it was asked.
  const look = [...needsLook(results, today), ...results.filter((r) => r.state === "Making version B" && byId.get(r.id)?.versionB?.hers && !needsLook([r], today).length)];
  const onTrack = results.filter((r) => r.state === "On track").length;
  const early = results.filter((r) => r.state === "Too early").length;
  const trying = results.filter((r) => r.state === "Trying version B" && !look.includes(r)).length;
  const makingRows = results.filter((r) => r.state === "Making version B" && !look.includes(r));
  const making = makingRows.length;
  const late = makingRows.filter((r) => r.record?.bLateOn).length;
  const recorded = results.filter((r) => r.state === "Recorded").length;
  const paused = results.filter((r) => r.state === "Paused" && !look.includes(r)).length;
  const counts = [`${onTrack} on track`];
  if (look.length) counts.push(`${look.length} need${look.length === 1 ? "s" : ""} a look`);
  const title = `📊 Scorecard: ${counts.join(", ")}`;
  const makingWords = `making version B${late ? ` (${late} late, with repairs)` : ""}`;
  const rest = [early ? `${early} too early to judge` : null, making ? `${making} ${makingWords}` : null, trying ? `${trying} trying version B` : null, paused ? `${paused} paused` : null, recorded ? `${recorded} recorded only` : null].filter(Boolean);
  if (!look.length) return { title, lines: [`Nothing needs a look this week${rest.length ? ` (${rest.join(", ")})` : ""}. Full list on the Scorecard page.`] };
  // Rows with no number are the team's repair, not her move (23 Nov 2026 live read: eight "No number
  // · … Sent to repairs." rows filled a phone screen): up to two are said one by one, more are ONE line.
  const blind = look.filter((r) => r.state === "No number");
  const each = blind.length > 2 ? look.filter((r) => r.state !== "No number") : look;
  const lines = each.map((r) => {
    const row = byId.get(r.id);
    const l = links(row);
    if (r.state === "Paused") return { text: `Paused · ${row.initiative}: ${r.note}`, links: [...(l.restart ? [{ label: "Restart it", url: l.restart }] : []), { label: "Open", url: l.open }] };
    if (r.state === "Pause proposed") return { text: `${r.record?.pauseApprovedOn ? "Pausing" : "Your call"} · ${row.initiative}: ${r.record?.pauseApprovedOn ? r.note : decisionWords(r)}`, links: [...(l.decide ? [{ label: "Pause it or keep it", url: l.decide }] : []), ...(l.restart ? [{ label: "Restart it", url: l.restart }] : []), { label: "Open", url: l.open }] };
    if (r.state === "No number") return { text: `No number · ${row.initiative}: ${noNumberWords(r)}. Sent to repairs.`, links: [{ label: "Open", url: l.open }] };
    if (r.state === "Making version B") return { text: `${row.versionB?.hers ? "Your call" : "Making version B"} · ${row.initiative}: ${r.note}`, links: [{ label: "Open on Scorecard", url: l.open }] };
    return { text: `Trying version B · ${row.initiative}: ${r.note}`, links: [{ label: "Open on Scorecard", url: l.open }] };
  });
  if (blind.length > 2) {
    const names = blind.map((r) => byId.get(r.id)?.initiative).filter(Boolean);
    lines.push({ text: `No number this week for ${blind.length} rows (${names.slice(0, 3).join("; ")}${names.length > 3 ? `; and ${names.length - 3} more` : ""}). All sent to repairs; nothing to do.`, links: [{ label: "See them on Scorecard", url: links(byId.get(blind[0].id)).open.replace(/&row=[^&]*/, "") }] });
  }
  // The rest, counted as they are: never "on track or too early" when none is on track, and said
  // the way a person would ("The other 36 are too early to judge."), not as a label and a list.
  const groups = [[onTrack, "on track"], [early, "too early to judge"], [making, makingWords], [trying, "trying version B"], [paused, "paused"], [recorded, "recorded only"]].filter(([n]) => n > 0);
  const total = groups.reduce((a, [n]) => a + n, 0);
  const are = ([n, w]) => `${n} ${n === 1 ? "is" : "are"} ${w}`;
  if (groups.length === 1) lines.push(`${total === 1 ? "The other row is" : `The other ${total} are`} ${groups[0][1]}. The full list is on the Scorecard page.`);
  if (groups.length > 1) lines.push(`Of the other ${total}, ${groups.slice(0, -1).map(are).join(", ")} and ${are(groups.at(-1))}. The full list is on the Scorecard page.`);
  return { title, lines };
}

// ─── The page ─────────────────────────────────────────────────────────────────────────────────────

/** Rows grouped by business in the scorecard's order (brokerage first, West Peek Ventures second…). */
export function groupByBusiness(sc) {
  return (sc.businesses ?? []).map((b) => ({ ...b, rows: sc.rows.filter((r) => r.business === b.key) })).filter((g) => g.rows.length);
}

/** The last eight weekly values of a metric, oldest first (null where nothing was read). */
export function trend(record, key = "first", weeks = 8) {
  return (record?.history ?? []).slice(-weeks).map((h) => (Number.isFinite(h[key]) ? h[key] : null));
}

/** The page's one summary line. */
export function summaryLine(states) {
  const n = (s) => states.filter((x) => x === s).length;
  const parts = STATES.map((s) => [s, n(s)]).filter(([, c]) => c > 0).map(([s, c]) => `${c} ${s.toLowerCase()}`);
  return parts.length ? `${states.length} initiatives: ${parts.join(", ")}.` : `${states.length} initiatives, not read yet.`;
}

// ─── Kendra's monthly stray sweep ─────────────────────────────────────────────────────────────────

/**
 * Everything running that the Scorecard does not cover. `labels` = launchd labels on her Mac;
 * `repoFiles` = [{ repo, files: [{ file }] }] scheduled workflows and Worker crons per repo. A thing
 * is a stray when no Schedule row cites it, or its Schedule row is in no scorecard row and not
 * exempt. Returns [{ key, name, where }] — each becomes a default row (No number until wired). Pure.
 */
export function findStrays({ schedule, scorecard, labels = [], repoFiles = [] }) {
  const covered = new Set([...(scorecard.rows ?? []).flatMap((r) => r.jobs ?? []), ...Object.keys(scorecard.exempt ?? {})]);
  const out = [];
  const seen = new Set();
  const add = (key, name, where) => { if (!seen.has(key)) { seen.add(key); out.push({ key, name, where }); } };
  for (const r of schedule.rows ?? []) if (!covered.has(r.id)) add(`schedule:${r.id}`, r.name, "the Schedule");
  for (const l of labels) {
    const row = (schedule.rows ?? []).find((r) => (r.trigger?.launchd ?? []).includes(l));
    if (!row) add(`launchd:${l}`, l, "a job on her Mac");
  }
  for (const { repo, files } of repoFiles) for (const f of files ?? []) {
    const row = (schedule.rows ?? []).find((r) => r.trigger?.repo === repo && r.trigger?.file === f.file);
    if (!row) add(`cron:${repo}:${f.file}`, `${repo} ${f.file.replace(/^\.github\/workflows\//, "")}`, "a scheduled run in a repo");
  }
  return out;
}
