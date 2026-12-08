#!/usr/bin/env node
/**
 * THE SCORECARD'S MONDAY RUN (owner ruling, 1 Nov 2026: "nothing runs unmeasured"; plan
 * https://claude.ai/artifact/NA78ECyBGeB5aHfWkeGqZe).
 *
 * Reads every scorecard row's real number through its reader (scripts/ops/lib/scorecard-readers.mjs),
 * judges it (src/shared/boss/scorecard/scorecard.mjs `judge`), acts, records, and writes one section
 * into Simone's Monday morning email:
 *   - a first miss tries version B (recorded; no owning repo exposes an automatic switch yet);
 *   - a second miss pauses through the owning job's own switch — a Boss OS duty's pause, Monique's
 *     outreach pause, or disabling a GitHub workflow — never a deletion; the email carries a one-tap
 *     restart;
 *   - no number (unreadable, or stuck 3 weeks) opens ONE repair job for the team (fix-first).
 *
 * Runs on her Mac, daily 06:10 Central (launchd com.seq.boss-scorecard, through the vault, because
 * every key lives there). Mondays it judges (or the first later day when that Monday was missed:
 * judgeReason); other days it switches back on the workflows of a row she restarted with the one-tap
 * link, and sounds the OUTCOME ALARMS (owner, 19 Nov 2026; every row from 5 Dec 2026): every judged row is
 * read again; an "On track" row now past its floor, or a row newly not read, is a line in that morning's
 * email (said once per change; state in ~/.boss-os/duties/scorecard-alarms.json).
 *
 *   npm run scorecard:monday                 the real run (Mondays judge; other days restarts only)
 *   npm run scorecard:monday -- --dry        read and judge now, print the states; no email, no switch, no record
 *   npm run scorecard:monday -- --alarms --dry   run the between-Mondays alarm check now; print, write nothing
 *
 * RULE 0: zero rows, or every row unreadable, is a NAMED STOP (exit 2) — never a quiet green. The alarms too:
 * they read every judged row daily, name each unread row's reason, and fewer than ALARM_MIN_ROWS rows read is
 * NAMED STOP [ALARMS_READ_NOTHING] (exit 2).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUSINESS_MAP, pausedBy } from "../../src/shared/boss/businessMap.mjs";
import { addDays, alarmReading, alarmTargets, centralDay, emailSection, judge, judgeReason, mondayOnOrBefore, pauseTargets, plainStop, shapeProblems } from "../../src/shared/boss/scorecard/scorecard.mjs";
import { macContext, readMetric } from "./lib/scorecard-readers.mjs";
import { ORIGIN, bossApi, fixJob, loadState, movedReadings, saveState, stateMap } from "./lib/duty-kit.mjs";
import { writeMorningSection } from "../../src/shared/boss/mail/morning.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

/** Read every metric a row needs this week. Never throws. */
export async function readRow(row, record, ctx) {
  const reading = { first: await readMetric(row.first, ctx), real: await readMetric(row.real, ctx) };
  if (row.startWhen && !record?.start) reading.started = await readMetric(row.startWhen, ctx);
  return reading;
}

/** Rule 0 for a run: the stop line, or null. */
export function runStop(results) {
  if (!results.length) return "NAMED STOP [SCORECARD_NOTHING_READ] the scorecard has no rows to read.";
  const unreadable = results.filter((r) => r.state === "No number" && ["first", "real"].every((k) => r.values?.[k]?.error));
  if (unreadable.length === results.length) return `NAMED STOP [SCORECARD_ALL_UNREADABLE] not one of the ${results.length} rows could be read; the keys or the network are down on this Mac.`;
  return null;
}

const gh = (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Pause one switch. Returns a short line for the log. Never deletes. */
export async function pauseOne(api, t, why, run = gh) {
  if (t.kind === "duty") { await api.post(`/duties/${t.duty}/pause`, { paused: true }); return `paused duty ${t.duty}`; }
  if (t.kind === "outreach") { await api.put(`/outreach/business/${t.key}`, { pause: true, pause_reason: why, by: "toni" }); return `paused outreach ${t.key}`; }
  if (t.kind === "workflow") { run(["workflow", "disable", t.file, "-R", `seq23/${t.repo}`]); return `disabled ${t.repo} ${t.file}`; }
  return `to pause by hand: ${t.name}`;
}

async function applyRestarts(api, state, dry) {
  const out = [];
  for (const [id, row] of Object.entries(state?.rows ?? {})) {
    const pending = row.record?.pendingEnable ?? [];
    if (!pending.length) continue;
    if (dry) { out.push(`would switch back on ${pending.length} workflow(s) for ${id}`); continue; }
    let okAll = true;
    for (const t of pending) { try { gh(["workflow", "enable", t.file, "-R", `seq23/${t.repo}`]); } catch (e) { okAll = false; console.error(`NAMED STOP [RESTART_FAILED] ${t.repo} ${t.file}: ${String(e?.message ?? e).slice(0, 120)}`); } }
    if (okAll) { await api.post("/scorecard/restarted", { id }); out.push(`switched back on ${pending.length} workflow(s) for ${id}`); }
  }
  return out;
}

/** The fewest rows the outcome alarms must read a number from before the run is a named stop. */
export const ALARM_MIN_ROWS = 1;

/**
 * The rows a run judges: every row but those a paused, parked or off business-map entry lists under
 * `jobs.scorecard` (KDP from 5 Dec 2026, her ruling: no KDP line in her morning email). A held row is not read,
 * judged, paused, alarmed or emailed; its record stays as it is (POST /scorecard/run merges), so a restart picks
 * up where it stopped. Pure.
 */
export function judgedRows(rows, map = BUSINESS_MAP, log = console.log) {
  return rows.filter((r) => {
    const p = pausedBy("scorecard", r.id, map);
    if (p) log(p.line);
    return !p;
  });
}

/**
 * THE BETWEEN-MONDAYS OUTCOME ALARMS read EVERY judged row each morning (5 Dec 2026 audit: they watched 0 of 48
 * rows, because only rows judged "On track" were read and none was). Each row ends in one of three ways, never
 * skipped and never silent:
 *   - On track with a floor due: read on that floor; a drop past it (and a recovery) is said once, as before;
 *   - read: its reader returned a number; nothing to alarm on until Monday judges it On track;
 *   - not read: <reason>: either of its readers failed today (each failed floor is named), or Monday's run had
 *     no number for it (its note says why).
 * A row newly not read, or read again, is one line in that morning's email, said once per change (state in
 * ~/.boss-os/duties/scorecard-alarms.json); the log lists every row every day. Returns the exit code.
 * Rule 0: fewer than ALARM_MIN_ROWS rows read is a named stop that names each unread row's reason.
 */
export async function outcomeAlarms({ sc, state, ctx, today, dry, read = readMetric, write = writeMorningSection }) {
  const targets = new Map(alarmTargets(sc.rows, state, today).map((t) => [t.row.id, t]));
  const label = (key) => sc.businesses?.find((b) => b.key === key)?.label ?? key;
  const floors = [];
  const rows = [];
  for (const row of sc.rows) {
    const t = targets.get(row.id);
    const entry = state?.rows?.[row.id];
    const key = `read:${row.id}`;
    if (t) {
      const r = alarmReading(t, await read(row[t.key], ctx), today, label(row.business));
      floors.push(r);
      rows.push(r.state === "stop"
        ? { key, state: "unread", line: `${row.initiative} (${label(row.business)}): not read: ${r.line.slice(row.initiative.length + 2)}` }
        : { key, state: "ok", line: `${row.initiative} (${label(row.business)}): read again.` });
      continue;
    }
    const got = { first: await read(row.first, ctx), real: await read(row.real, ctx) };
    const failed = ["first", "real"].filter((k) => !got[k] || got[k].error);
    let why = null;
    if (failed.length) why = failed.map((k) => `${row[k].label}: ${plainStop(got[k]?.error ?? "the reader returned nothing")}`).join("; ");
    else if (entry?.state === "No number") why = `${entry.note || "Monday's run had no number for it"} (Monday's check)`;
    rows.push(why
      ? { key, state: "unread", line: `${row.initiative} (${label(row.business)}): not read: ${why}` }
      : { key, state: "ok", line: `${row.initiative} (${label(row.business)}): read again.` });
  }
  const readCount = rows.filter((r) => r.state === "ok").length;
  const unread = rows.filter((r) => r.state === "unread");
  console.log(`OUTPUT ${readCount} scorecard rows read by the outcome alarms (of ${sc.rows.length}; ${targets.size} on track; ${unread.length} not read)`);
  for (const r of floors) console.log(`  [${r.state}] ${r.line}`);
  for (const r of unread) console.log(`  [not read] ${r.line}`);
  if (readCount < ALARM_MIN_ROWS) {
    console.error(`NAMED STOP [ALARMS_READ_NOTHING] the outcome alarms read ${readCount} of ${sc.rows.length} scorecard rows (fewer than ${ALARM_MIN_ROWS}); the keys or the network may be down on this Mac. ${unread.slice(0, 5).map((r) => r.line).join(" | ")}`);
    return 2;
  }
  const prev = loadState("scorecard-alarms");
  const moved = movedReadings([...floors, ...rows], prev.states ?? {});
  const lines = moved.filter((r) => r.state === "alert" || r.state === "unread" || (r.state === "ok" && (r.was === "alert" || r.was === "unread"))).map((r) => r.line);
  console.log(`outcome alarms ${today}: ${floors.filter((r) => r.state === "alert").length} below floor, ${unread.length} not read, ${lines.length} new to say.`);
  if (dry) return 0;
  if (lines.length) {
    const n = (st) => moved.filter((r) => lines.includes(r.line) && r.state === st).length;
    const parts = [n("alert") && `${n("alert")} past ${n("alert") === 1 ? "its" : "their"} floor`, n("unread") && `${n("unread")} not read`, n("ok") && `${n("ok")} back`].filter(Boolean);
    try { write("scorecard", { title: `🚨 Scorecard alarm: ${parts.join(", ")}`, lines }); }
    catch (e) { console.error(`NAMED STOP [MORNING_SECTION_REFUSED] ${e?.message ?? e}; state not saved so the next run says it again.`); return 9; }
  }
  saveState("scorecard-alarms", { at: new Date().toISOString(), states: stateMap([...floors, ...rows]) });
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  const dry = argv.includes("--dry");
  const now = Date.now();
  const today = centralDay(now);
  const whole = readJson("src/shared/boss/scorecard/manifest.json");
  const schedule = readJson("src/shared/boss/schedule/manifest.json");
  const sites = readJson("src/shared/boss/searchReadiness/sites.json");
  const shape = shapeProblems(whole);
  if (shape.length) throw Object.assign(new Error(`NAMED STOP [SCORECARD_SHAPE] ${shape.slice(0, 3).join("; ")}`), { code: 1 });
  // The shape is checked on the whole list; what is judged, alarmed and emailed leaves out what the map pauses.
  const sc = { ...whole, rows: judgedRows(whole.rows) };

  const api = await bossApi();
  let state;
  try { state = (await api.get("/scorecard")).state; }
  catch (e) {
    if (!dry) throw Object.assign(new Error(`NAMED STOP [SCORECARD_RECORD_UNREADABLE] Boss OS did not return the scorecard record: ${String(e?.message ?? e).slice(0, 120)}`), { code: 2 });
    console.log(`(dry) no scorecard record yet: ${String(e?.message ?? e).slice(0, 80)}`);
    state = null;
  }
  const restarts = await applyRestarts(api, state, dry);
  const reason = judgeReason(today, state?.week);
  if ((!dry && !reason) || argv.includes("--alarms")) {
    console.log(`scorecard: not Monday, nothing judged; ${restarts.length ? restarts.join("; ") : "no restarts waiting"}.`);
    return outcomeAlarms({ sc, state, ctx: macContext({ now, sites }), today, dry });
  }
  if (!dry && reason === "missed") console.log(`scorecard: Monday ${mondayOnOrBefore(today)} was missed (the Mac was off); judged now.`);

  const ctx = macContext({ now, sites });
  const results = [];
  for (const row of sc.rows) {
    const record = state?.rows?.[row.id]?.record ?? null;
    const reading = await readRow(row, record, ctx);
    results.push(judge({ row, record, reading, today, defaults: sc.defaults }));
  }
  const stop = runStop(results);

  if (dry) {
    for (const r of results) {
      const v = (k) => (r.values[k].error ? r.values[k].error.match(/\[([A-Z_]+)\]/)?.[1] ?? "error" : r.values[k].value ?? "—");
      console.log(`${r.state.padEnd(17)} ${r.id.padEnd(26)} first=${v("first")} real=${v("real")}${r.next ? ` next=${r.next}` : ""}${r.actions.length ? ` WOULD: ${r.actions.map((a) => a.kind).join(",")}` : ""}${r.state === "No number" ? ` WHY: ${r.note}` : ""}`);
    }
    const n = (s) => results.filter((r) => r.state === s).length;
    console.log(`dry run ${today}: ${results.length} rows — ${["On track", "Too early", "Trying version B", "Paused", "No number"].map((s) => `${n(s)} ${s.toLowerCase()}`).join(", ")}; nothing recorded, no email, no switch.`);
    if (stop) { console.error(stop); return 2; }
    return 0;
  }

  // Act: version B is recorded with the run; a pause goes through each job's own switch.
  const acted = [];
  for (const r of results) for (const a of r.actions) {
    if (a.kind !== "pause") continue;
    const row = sc.rows.find((x) => x.id === r.id);
    for (const t of pauseTargets(row, schedule)) {
      try { acted.push(await pauseOne(api, t, `Scorecard: ${row.initiative} missed its floor after version B (owner ruling, 1 Nov 2026).`)); }
      catch (e) { console.error(`NAMED STOP [PAUSE_FAILED] ${row.id}: ${String(e?.message ?? e).slice(0, 160)}`); }
    }
  }
  const posted = await api.post("/scorecard/run", { week: today, results: results.map(({ id, state, note, next, actions, record }) => ({ id, state, note, next, actions, record })) });
  const tokens = posted?.tokens ?? {};

  const broken = results.filter((r) => r.state === "No number");
  if (broken.length) {
    const why = await fixJob(api, { title: `Scorecard: ${broken.length} row(s) have no number this week`, prompt: `the Monday scorecard run could not read these rows; root-cause each source and fix it (a missing key is a NAMED STOP she fills, nothing else waits): ${broken.map((r) => `${r.id} — ${r.note}`).join(" | ")}` });
    if (why) console.error(`NAMED STOP [REPAIR_NOT_OPENED] ${why}`);
  }

  const section = emailSection(results, sc.rows, { today, links: (row) => ({ open: `${ORIGIN}/?tab=scorecard&row=${row.id}`, restart: tokens[row.id] ? `${ORIGIN}/tap/${tokens[row.id]}` : null }) });
  try { writeMorningSection("scorecard", { title: section.title, lines: section.lines }); }
  catch (e) { console.error(`NAMED STOP [MORNING_SECTION_REFUSED] ${e?.message ?? e}`); return 9; }

  const n = (s) => results.filter((r) => r.state === s).length;
  console.log(`scorecard ${today}: ${results.length} rows — ${n("On track")} on track, ${n("Too early")} too early, ${n("Trying version B")} trying B, ${n("Paused")} paused, ${n("No number")} no number; ${acted.length ? acted.join("; ") : "no switches"}${restarts.length ? `; ${restarts.join("; ")}` : ""}. Next check ${addDays(mondayOnOrBefore(today), 7)}.`);
  if (stop) { console.error(stop); return 2; }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((code) => process.exit(code)).catch((e) => { console.error(String(e?.message ?? e)); process.exit(e?.code ?? 1); });
}
