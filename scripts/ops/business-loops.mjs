#!/usr/bin/env node
/**
 * THE DAILY BUSINESS LOOP, the shared reader. Each business's own duty (roster.mjs loopDutyOf, owned by its
 * seat) runs it for that business alone through scripts/ops/business-loop-<key>.mjs; launchd
 * com.seq.boss-business-loops runs all five at 05:20 Central. With no --business it reads every business.
 *
 * For each business on the kit roster (src/shared/boss/businesses/roster.mjs) it reads that business's
 * own signals, read-only: each grid site up, each own site's leads count, each scorecard row's number
 * (through the Scorecard's own readers, counts only). Then:
 *   - every reading goes to the morning section `business_status` (one line per business: the feed a
 *     screen can read, never emailed on its own);
 *   - a reading whose state MOVED since yesterday (a site went down or came back, a source stopped being
 *     readable) is one line in the morning section `businesses`, told once in Simone's email.
 *
 * Never sends, posts, buys or writes to any business system. A source it cannot read is "not read",
 * never fine (R16). RULE 0: `OUTPUT <n> readings`; nothing read at all is NAMED STOP
 * [BUSINESS_LOOPS_READ_NOTHING], exit 2; a business whose every source was unreadable is a NAMED STOP
 * line of its own in the morning section.
 *
 * A business the business map holds paused, parked or off (KDP from 5 Dec 2026, her ruling: "no KDP line in her
 * morning email") is still read (read-only, so the status feed and Noelle keep its numbers and a restart tells
 * only what moved), but none of its lines reach the morning email: SKIPPED [PAUSED_BY_OWNER] in the log.
 *
 * Usage: npm run business-loops -- [--auto] [--dry] [--business <key>]
 *   --dry  reads and prints, writes no morning section and keeps no state.
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ROSTER, kitFor } from "../../src/shared/boss/businesses/roster.mjs";
import { readMetric, macContext } from "./lib/scorecard-readers.mjs";
import { readLeads } from "./lib/site-leads-read.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { loadState, saveState, movedReadings, stateMap, readNothingStop, toMorning } from "./lib/duty-kit.mjs";
import { BUSINESS_MAP, findEntry, reasonOf } from "../../src/shared/boss/businessMap.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const STATE = "business-loops";

/** One site, up or not. A request that never answers is "not read", not down. */
export async function siteUp(domain, fetchImpl = fetch, timeoutMs = 15_000) {
  try {
    const r = await fetchImpl(`https://${domain}/`, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "boss-os-business-loop" } });
    return r.status < 400 ? { state: "ok", line: `${domain} up` } : { state: "alert", line: `${domain} answers ${r.status}` };
  } catch (e) {
    return { state: "stop", line: `${domain} not read (${String(e?.name === "TimeoutError" ? "no answer in 15s" : e?.message ?? e).slice(0, 80)})` };
  }
}

/** Every reading for one business. `deps` = { fetch, readMetric, readLeads, ctx, sites, rows }. */
export async function readBusiness(entry, deps) {
  const kit = kitFor(entry, deps.sites);
  const rowsById = new Map(deps.rows.map((r) => [r.id, r]));
  const out = [];
  for (const s of kit.loop.signals) {
    if (s.kind === "site_up") {
      const r = await siteUp(s.domain, deps.fetch);
      out.push({ key: `${entry.key}:up:${s.domain}`, ...r });
    } else if (s.kind === "leads") {
      const site = deps.sites.find((x) => x.domain === s.domain);
      let r;
      try { r = await deps.readLeads(site, deps.ctx); } catch (e) { r = { ok: false, why: String(e?.message ?? e) }; }
      if (r?.ok) out.push({ key: `${entry.key}:leads:${s.domain}`, state: "ok", line: `${s.domain}: ${r.current} requests in 28 days (was ${r.previous})` });
      else out.push({ key: `${entry.key}:leads:${s.domain}`, state: "stop", line: `${s.domain} requests not read (${String(r?.why ?? "no source").slice(0, 80)})` });
    } else if (s.kind === "scorecard") {
      const row = rowsById.get(s.row);
      const m = row ? await deps.readMetric(row.first, deps.ctx) : { raw: null, error: "row missing from the scorecard" };
      if (m.raw != null && Number.isFinite(Number(m.raw))) out.push({ key: `${entry.key}:score:${s.row}`, state: "ok", line: `${row.initiative}, ${row.first.label}: ${Number(m.raw)}` });
      else out.push({ key: `${entry.key}:score:${s.row}`, state: "stop", line: `${row ? `${row.initiative}, ${row.first.label}` : s.row} not read (${String(m.error ?? "no number").replace(/^NAMED STOP \[[A-Z_]+\]\s*/, "").slice(0, 80)})` });
    }
  }
  return out;
}

/** The feed line and the morning lines for one business. Pure. */
export function businessLines(entry, readings, prev) {
  const who = `${entry.owner.name} · ${entry.name}`;
  const status = `${who}: ${readings.map((r) => r.line).join(" · ")}`;
  const moved = movedReadings(readings, prev).map((r) => ({ key: r.key, text: `${who}: ${r.line}${r.was ? ` (was ${r.was === "ok" ? "fine" : r.was})` : ""}.` }));
  const stop = readings.length && readings.every((r) => r.state === "stop")
    ? [{ key: `${entry.key}:unread`, text: `${who}: NAMED STOP [BUSINESS_UNREAD] none of its sources could be read today; the team is on it.` }]
    : [];
  return { status, moved, stop };
}

/** Why the map holds a roster business out of the morning email, or null when it is live or not on the map. Pure. */
export function mapHeld(key, map = BUSINESS_MAP) {
  const m = findEntry(key, map);
  return m && m.status !== "live" ? `${m.label} is ${m.status} ${reasonOf(m)} (business map).` : null;
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const dry = argv.includes("--dry");
  const only = argv.includes("--business") ? argv[argv.indexOf("--business") + 1] : null;
  const roster = deps.roster ?? ROSTER;
  const entries = only ? roster.filter((e) => e.key === only) : roster;
  if (!entries.length) { console.error(`NAMED STOP [BUSINESS_UNKNOWN] no business "${only}" on the roster.`); return 2; }
  const sites = deps.sites ?? JSON.parse(readFileSync(join(repo, "src/shared/boss/searchReadiness/sites.json"), "utf8")).grid_repos;
  const rows = deps.rows ?? JSON.parse(readFileSync(join(repo, "src/shared/boss/scorecard/manifest.json"), "utf8")).rows;
  const d = { fetch: deps.fetch ?? fetch, readMetric: deps.readMetric ?? readMetric, readLeads: deps.readLeads ?? readLeads, ctx: deps.ctx ?? macContext({ sites: { grid_repos: sites } }), sites, rows };
  const prev = dry ? {} : (deps.loadState ?? loadState)(STATE);
  const all = [], status = [], morning = [];
  let held_count = 0;
  for (const e of entries) {
    const readings = await readBusiness(e, d);
    all.push(...readings);
    const l = businessLines(e, readings, prev);
    status.push({ key: e.key, text: l.status });
    const held = mapHeld(e.key, deps.map ?? BUSINESS_MAP);
    if (held) held_count += 1;
    if (held) console.log(`SKIPPED [PAUSED_BY_OWNER] ${e.key}: ${l.stop.length + l.moved.length} line(s) kept out of the morning email; ${held}`);
    else morning.push(...l.stop, ...l.moved);
    console.log(l.status);
  }
  const read = all.filter((r) => r.state !== "stop").length;
  // Owed: every signal on the kit (kitFor leaves out a site with no request source), so a reading that fails is work left.
  const paused = held_count === entries.length;
  console.log(owedLines(paused ? 0 : all.length, "readings", paused ? "every business in this run is paused on the business map" : "no signal in this run has anything to read it"));
  console.log(`OUTPUT ${read} readings (${all.length - read} not read) across ${entries.length} businesses`);
  // Every business in this run is paused on the map: reading nothing is expected, not a failure.
  const nothing = held_count === entries.length ? null : readNothingStop(all, "BUSINESS_LOOPS_READ_NOTHING");
  if (dry) { if (nothing) console.error(nothing); return nothing ? 2 : 0; }
  const push = deps.toMorning ?? toMorning;
  if (!push("business_status", { lines: status })) return 8;
  if (!push("businesses", { lines: morning })) return 8;
  (deps.saveState ?? saveState)(STATE, { ...prev, ...stateMap(all) });
  if (nothing) { console.error(nothing); return 2; }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());
