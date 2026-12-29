#!/usr/bin/env node
/**
 * THE SCORECARD'S MONDAY RUN (owner ruling, 1 Nov 2026: "nothing runs unmeasured"; plan
 * https://claude.ai/artifact/NA78ECyBGeB5aHfWkeGqZe).
 *
 * Reads every scorecard row's real number through its reader (scripts/ops/lib/scorecard-readers.mjs),
 * judges it (src/shared/boss/scorecard/scorecard.mjs `judge`), acts, records, and writes one section
 * into Simone's Monday morning email:
 *   - a first miss ASKS for version B (expert panel, 16 Dec 2026): a build task names the row's owner seat and
 *     the B; a B that changes a price, a free limit, a paid service or who is contacted is hers and gets no
 *     task. B's clock starts only when B is confirmed live (versionB.liveOn in the pull request that ships it,
 *     or `--b-live`); not live after 14 days is a repair. A miss after B with too few readings runs longer;
 *     a row that posts gets no ask while the posting switch holds it or cannot be read, and says so;
 *   - before her email, each proposed pause gets ONE checked review (src/shared/boss/scorecard/review.mjs):
 *     code writes the facts, the model (kind 2 of the model plan) writes the skeptic's case first, the cause
 *     and a recommendation as the channel's fixed experts, and every number it writes must be in the facts;
 *   - a second miss PROPOSES a pause and switches nothing off (owner, 16 Dec 2026: "we def need some
 *     intelligence and POVs by experts behind any changes that could turn something off"). Her email
 *     carries "Pause it or keep it"; only her "Pause it" tap lets the next daily run switch the owning
 *     job's own switches off — a Boss OS duty's pause, the Scorecard's own outreach hold, or disabling a
 *     GitHub workflow — read each back, and record Paused only when every one held. Never a deletion;
 *     the email then carries a one-tap restart;
 *   - no number (unreadable, or stuck 3 weeks) opens ONE repair job for the team (fix-first).
 *
 * Runs daily at 05:50 Central on the private container runner (workers/jobs-runner, event
 * container-scorecard, its keys passed as runner secrets; launchd com.seq.boss-scorecard retired 14 Dec 2026). Mondays it judges (or the first later day when that Monday was missed:
 * judgeReason); other days it switches back on the workflows of a row she restarted with the one-tap
 * link, and sounds the OUTCOME ALARMS (owner, 19 Nov 2026; every row from 5 Dec 2026): every judged row is
 * read again; an "On track" row now past its floor, or a row newly not read, is a line in that morning's
 * email (said once per change; state in ~/.boss-os/duties/scorecard-alarms.json).
 *
 *   npm run scorecard:monday                 the real run (Mondays judge; other days restarts only)
 *   npm run scorecard:monday -- --dry        read and judge now, print the states; no email, no switch, no record
 *   npm run scorecard:monday -- --alarms --dry   run the between-Mondays alarm check now; print, write nothing
 *   npm run scorecard:monday -- --b-live <row> "<what changed>" [--her-yes "<where and when she said yes>"]
 *                                            confirm a version B made outside a repo is live; its clock starts today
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
import { STATES, B_LATE_DAYS, addDays, alarmReading, alarmTargets, centralDay, emailSection, floorWords, judge, judgeReason, mondayOnOrBefore, pauseTargets, plainStop, shapeProblems, valueWords } from "../../src/shared/boss/scorecard/scorecard.mjs";
import { macContext, readMetric } from "./lib/scorecard-readers.mjs";
import { ORIGIN, bossApi, fixJob, loadState, movedReadings, saveState, stateMap } from "./lib/duty-kit.mjs";
import { writeMorningSection } from "../../src/shared/boss/mail/morning.mjs";
import { REVIEW_SCHEMA, checkReview, reviewFacts, reviewInstruction } from "../../src/shared/boss/scorecard/review.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

/** Read every metric a row needs this week. Never throws. */
export async function readRow(row, record, ctx) {
  const reading = { first: await readMetric(row.first, ctx), real: await readMetric(row.real, ctx) };
  if (row.startWhen && !record?.start) reading.started = await readMetric(row.startWhen, ctx);
  return reading;
}

/**
 * The rows that post, each with the senders whose hold covers it (names the posting switch answers for,
 * switches/posting.mjs POSTERS). Peace Be Still has no sender of its own, so it names a marketing one: the
 * same stop covers it.
 */
export const POSTING_SENDERS = Object.freeze({
  "pnp-studio-clips": ["pnp-studio"],
  "spry-pinterest": ["approvalprep-pins", "dream-wedding-pins"],
  "pbs-social": ["approvalprep-pins"],
  "dw-brand-social": ["dream-wedding-pins"],
  "ap-brand-social": ["approvalprep-pins"],
  "ap-threads": ["approvalprep-pins"],
});

/**
 * Is this row's posting on? Asks the public switch answer each of the row's senders obeys
 * (GET /api/public/posting/<name>). null = the row does not post. Any sender held = "held"; otherwise any answer
 * that cannot be read = "unreadable"; only every sender answering yes is "on". Never throws.
 */
export async function readPosting(row, get = fetch, origin = ORIGIN) {
  const senders = POSTING_SENDERS[row.id];
  if (!senders) return null;
  const said = await Promise.all(senders.map(async (name) => {
    try {
      const res = await get(`${origin}/api/public/posting/${name}`, { signal: AbortSignal.timeout(15_000) });
      const body = res.ok ? await res.json() : null;
      if (body?.v === 1 && typeof body.post === "boolean") return body.post ? "on" : "held";
      console.log(`posting switch ${name}: no usable answer (HTTP ${res.status})`);
    } catch (e) { console.log(`posting switch ${name}: not read (${String(e?.message ?? e).slice(0, 80)})`); }
    return "unreadable";
  }));
  return ["held", "unreadable"].find((s) => said.includes(s)) ?? "on";
}

/**
 * A judged row whose posting is not known to be on gets no version B ask and no "late" repair, since a B could not
 * go live; the row says why. Held: the ask is dropped, so it is made afresh once posting is back on. Unreadable:
 * an ask already open is kept. A B already live, and one that is hers (no card), are left as judged. Pure.
 */
export function holdVersionB(result, row, posting) {
  if (!posting || posting === "on" || result.state !== "Making version B" || row.versionB.hers) return result;
  const fresh = result.actions.some((a) => a.kind === "makeVersionB");
  const late = result.actions.some((a) => a.kind === "bLate");
  const key = result.record.missed ?? "first";
  const vs = `${valueWords(row[key], result.values[key].value)} ${row[key].label} (floor ${floorWords(row[key])})`;
  const drop = posting === "held" || fresh;
  const record = { ...result.record, ...(drop ? { bAskedOn: null, bLateOn: null, missed: null } : late ? { bLateOn: null } : {}) };
  const note = posting === "held"
    ? `${vs}. Version B is not asked for: social posting is held on your word. It is asked once posting is switched back on.`
    : `${vs}. Version B is not ${drop ? "asked for" : "followed up"}: the posting switch could not be read, so posting does not count as on. It is read again next Monday.`;
  record.history = record.history.map((h, i) => (i === record.history.length - 1 ? { ...h, note } : h));
  return { ...result, postingWait: posting, note, record, actions: result.actions.filter((a) => a.kind !== "makeVersionB" && a.kind !== "bLate") };
}

/** Rule 0 for a run: the stop line, or null. */
export function runStop(results) {
  if (!results.length) return "NAMED STOP [SCORECARD_NOTHING_READ] the scorecard has no rows to read.";
  const unreadable = results.filter((r) => r.state === "No number" && ["first", "real"].every((k) => r.values?.[k]?.error));
  if (unreadable.length === results.length) return `NAMED STOP [SCORECARD_ALL_UNREADABLE] not one of the ${results.length} rows could be read; the keys or the network are down on this Mac.`;
  return null;
}

const gh = (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/**
 * Pause one switch and READ IT BACK. Returns { line, ours }: `ours` is false when the switch was
 * already off before the Scorecard touched it (someone else's pause), so a restart leaves it alone.
 * Throws when the switch cannot be turned off or does not read back as off. Never deletes.
 */
export async function pauseOne(api, t, why, run = gh) {
  if (t.kind === "duty") {
    const r = await api.post(`/duties/${t.duty}/pause`, { paused: true });
    if (r?.paused !== true) throw new Error(`duty ${t.duty} did not read back as paused`);
    return { line: `paused duty ${t.duty}`, ours: r.version !== null && r.version !== undefined };
  }
  if (t.kind === "outreach") {
    // The Scorecard's own hold (0420): never the slot the complaint and bounce brakes and Toni use.
    const r = await api.put(`/outreach/business/${t.key}`, { pause: true, pause_reason: why, hold: "scorecard", by: "owner" });
    if (!r?.scorecard_paused_at) throw new Error(`outreach ${t.key} did not read back as held`);
    return { line: `held outreach ${t.key}`, ours: true };
  }
  if (t.kind === "workflow") {
    const path = `repos/seq23/${t.repo}/actions/workflows/${t.file}`;
    const before = JSON.parse(run(["api", path])).state;
    if (before !== "disabled_manually") run(["workflow", "disable", t.file, "-R", `seq23/${t.repo}`]);
    const after = JSON.parse(run(["api", path])).state;
    if (after !== "disabled_manually") throw new Error(`${t.repo} ${t.file} reads back as ${after}`);
    return { line: `disabled ${t.repo} ${t.file}`, ours: before !== "disabled_manually" };
  }
  throw new Error(`${t.name ?? "a switch"} has no switch the Scorecard can turn off; it is paused by hand`);
}

/**
 * HER "PAUSE IT" TAP, CARRIED OUT (owner, 16 Dec 2026). Every day, each row she approved a pause on and
 * that is not yet paused has every switch turned off and read back. Boss OS records Paused only when
 * every switch held; otherwise the row says what failed, keeps running where it could not be stopped,
 * and one repair job opens the first time. Returns log lines; updates `state` in place.
 */
export async function applyApprovedPauses(api, state, rows, schedule, dry, { pause = pauseOne, fix = fixJob } = {}) {
  const out = [];
  for (const [id, entry] of Object.entries(state?.rows ?? {})) {
    const rec = entry.record ?? {};
    if (!rec.pauseApprovedOn || rec.pausedOn) continue;
    const row = rows.find((r) => r.id === id);
    if (!row) continue;
    const targets = pauseTargets(row, schedule);
    if (dry) { out.push(`would pause ${id} (${targets.length} switch(es)), as she approved on ${rec.pauseApprovedOn}`); continue; }
    const done = []; const failed = [];
    for (const t of targets) {
      try { const r = await pause(api, t, `Scorecard: ${row.initiative} missed its floor after version B; paused at the owner's word on ${rec.pauseApprovedOn}.`); done.push({ ...t, ours: r.ours }); out.push(r.line); }
      catch (e) { failed.push(`${t.name ?? t.duty ?? t.key ?? t.file}: ${String(e?.message ?? e).replace(/@/g, " at ").slice(0, 160)}`); }
    }
    if (!targets.length) failed.push("it lists no switch to turn off");
    if (failed.length) console.error(`NAMED STOP [PAUSE_FAILED] ${id}: ${failed.join(" | ")}`);
    let r = null;
    try { r = await api.post("/scorecard/paused", { id, done, failed }); }
    catch (e) { console.error(`NAMED STOP [PAUSE_NOT_RECORDED] ${id}: ${String(e?.message ?? e).slice(0, 160)}; tried again tomorrow.`); continue; }
    if (failed.length && !rec.pauseError) {
      const why = await fix(api, { title: `Scorecard: the pause she approved on ${row.initiative} did not finish`, prompt: `she tapped "Pause it" on scorecard row ${id}; these switches did not turn off or read back: ${failed.join(" | ")}. Fix the switch; the daily run tries again.` });
      if (why) console.error(`NAMED STOP [REPAIR_NOT_OPENED] ${why}`);
    }
    if (r?.row) state.rows[id] = r.row;
  }
  return out;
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

/** The seat answerable for a row's version B: its agent while that seat is live, else Simone (emp_chief). Pure. */
export function bOwner(row, liveSeats) {
  return row.agent && liveSeats?.has(row.agent) ? row.agent : "emp_chief";
}

/**
 * The build task for a version B: the repository seat builds it (as every repair is built), the row's owner
 * seat is named on it. A B that is hers gets no task: it waits on her yes. Pure.
 */
export function versionBTask(row, owner, bDays = 30) {
  const email = row.channel === "email-outreach" || row.channel === "lp-outreach";
  const prompt = [
    `seq23/boss-os — Scorecard row ${row.id} (${row.initiative}) missed its floor, so its version B is due: ${row.versionB.text}`,
    `The row's owner seat is ${owner}; make version B live where the work actually runs.`,
    email ? "Run it as a split by recipient, half on the current version and half on version B, with one change only, so the cause can be named; if a split cannot be done, say why in the pull request." : null,
    row.versionB.bundled ? "This version B makes more than one change: make one change if you can, and say which." : null,
    `When it is live, confirm it in the pull request that ships it: set "liveOn": "<the day it went live>" on this row's versionB in src/shared/boss/scorecard/manifest.json. A change made outside a repo is confirmed on her Mac with npm run scorecard:monday -- --b-live ${row.id} "<what changed>". Its ${bDays} days start that day; nothing is judged against it before.`,
    "Never change a price, a free limit, a paid service or who is contacted: those are hers.",
  ].filter(Boolean).join(" ");
  return { title: `Scorecard: make version B live for ${row.initiative}`.slice(0, 160), lane: "ops", employee_id: "emp_repo", input: { origin: "repair", repair_kind: "scorecard_version_b", owner_seat: owner, scorecard_row: row.id, prompt } };
}

/** The model call for a review (kind 2 of the model plan, a plan seat first). Injected in tests. */
export async function askReview({ instruction, source }, env = process.env) {
  const { readAnyModel } = await import("./lib/any-model.mjs");
  const r = await readAnyModel({ worker: "simone", kind: "2", instruction, source, maxOutputTokens: 1500, json: { schema: REVIEW_SCHEMA } }, env);
  return r?.status === "ok" && typeof r.text === "string" ? { text: r.text } : { text: null, why: `${r?.status ?? "no result"}${r?.why ? `: ${r.why}` : ""}` };
}

/**
 * One checked review for each pause proposed and not yet reviewed (a review already stored for this proposal is
 * kept). Two tries; an answer that fails the check is never used. Each result's record carries its review so her
 * email line shows it. Returns log lines. Never throws.
 */
export async function reviewProposals(api, results, rows, { today, channels, bDays = 30, ask = askReview, fix = fixJob } = {}) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const lessons = results.flatMap((r) => (r.record?.lessons ?? []).map((l) => ({ ...l, rowId: r.id })));
  const out = [];
  for (const r of results) {
    const rec = r.record ?? {};
    if (r.state !== "Pause proposed" || rec.pauseApprovedOn) continue;
    if (rec.review && rec.review.forProposal === rec.pauseProposedOn) continue;
    const row = byId.get(r.id);
    const facts = reviewFacts({ row, rec, today, channels, lessons, bDays });
    let review = null; const why = [];
    for (let i = 0; i < 2 && !review; i++) {
      try {
        const a = await ask({ instruction: reviewInstruction(row, channels), source: `FACTS:\n${JSON.stringify(facts, null, 1)}` });
        if (!a?.text) { why.push(a?.why ?? "no answer"); continue; }
        const c = checkReview(a.text, facts);
        if (c.ok) review = c.review; else why.push(c.problems.join("; "));
      } catch (e) { why.push(String(e?.message ?? e).slice(0, 160)); }
    }
    try {
      if (review) {
        await api.post("/scorecard/review", { id: r.id, review });
        rec.review = { ...review, forProposal: rec.pauseProposedOn, on: today };
        out.push(`reviewed ${r.id}: suggests ${review.recommendation}`);
      } else {
        await api.post("/scorecard/review", { id: r.id, failed: "the review did not pass its check" });
        const e = await fix(api, { title: `Scorecard: the pause review for ${row.initiative} did not finish`, prompt: `the Monday run could not get a checked review for scorecard row ${r.id} (scripts/ops/scorecard-monday.mjs reviewProposals, src/shared/boss/scorecard/review.mjs): ${why.join(" | ").slice(0, 400)}. Fix it so next Monday's review passes.` });
        out.push(`NAMED STOP [REVIEW_NOT_DONE] ${r.id}: ${why.join(" | ").slice(0, 200)}${e ? `; repair not opened: ${e}` : ""}`);
      }
    } catch (e) { out.push(`NAMED STOP [REVIEW_NOT_RECORDED] ${r.id}: ${String(e?.message ?? e).slice(0, 160)}`); }
  }
  return out;
}

/** Version B tasks for this week's first misses, and a repair for each B not live after 14 days. Never throws. */
export async function versionBWork(api, results, rows, { liveSeats, bDays = 30, fix = fixJob } = {}) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = [];
  for (const r of results) {
    const row = byId.get(r.id);
    for (const a of r.actions ?? []) {
      try {
        if (a.kind === "makeVersionB" && !row.versionB.hers) {
          await api.post("/tasks", versionBTask(row, bOwner(row, liveSeats), bDays));
          out.push(`version B asked for ${r.id}`);
        } else if (a.kind === "makeVersionB") out.push(`version B for ${r.id} is hers: no task`);
        if (a.kind === "bLate" && !row.versionB.hers) {
          const e = await fix(api, { title: `Scorecard: version B for ${row.initiative} is not live after ${B_LATE_DAYS} days`, prompt: `scorecard row ${r.id} asked for version B on ${r.record?.bAskedOn} and nothing confirmed it live. Make it live and confirm it (versionB.liveOn in the manifest, or scorecard:monday --b-live), or say why it cannot be made. Version B: ${row.versionB.text}` });
          out.push(e ? `NAMED STOP [REPAIR_NOT_OPENED] ${e}` : `version B late for ${r.id}: repair opened`);
        }
      } catch (e) { out.push(`NAMED STOP [VERSION_B_TASK_NOT_OPENED] ${r.id}: ${String(e?.message ?? e).slice(0, 160)}`); }
    }
  }
  return out;
}

/** The live seats' ids (GET /employees); an empty set when unread, so every row falls back to Simone. */
export async function liveSeatsOf(api) {
  try { return new Set((await api.get("/employees")).filter((e) => String(e.status ?? "active") === "active" && !["retired", "merged"].includes(String(e.lifecycle ?? "active"))).map((e) => e.id)); }
  catch (e) { console.log(`seats not read (${String(e?.message ?? e).slice(0, 80)}): version B tasks name Simone`); return new Set(); }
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
  console.log(owedLines(sc.rows.length, "scorecard rows read"));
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
  if (argv.includes("--b-live")) {
    const i = argv.indexOf("--b-live");
    const [id, how] = [argv[i + 1], argv[i + 2]];
    const yes = argv.includes("--her-yes") ? argv[argv.indexOf("--her-yes") + 1] : null;
    if (!id || !how) throw Object.assign(new Error(`Say the row and what changed: --b-live <row> "<what changed>"`), { code: 1 });
    const api = await bossApi();
    await api.post("/scorecard/b-live", { id, how, ...(yes ? { approvedBy: "owner", approval: yes } : {}) });
    console.log(`version B for ${id} is live from today; it is judged after its window.`);
    return 0;
  }
  const now = Date.now();
  const today = centralDay(now);
  const whole = readJson("src/shared/boss/scorecard/manifest.json");
  const schedule = readJson("src/shared/boss/schedule/manifest.json");
  const sites = readJson("src/shared/boss/searchReadiness/sites.json");
  const channels = readJson("src/shared/boss/scorecard/channels.json").channels;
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
  restarts.push(...await applyApprovedPauses(api, state, whole.rows, schedule, dry));
  const reason = judgeReason(today, state?.week);
  if ((!dry && !reason) || argv.includes("--alarms")) {
    console.log(`scorecard: not Monday, nothing judged; ${restarts.length ? restarts.join("; ") : "no restarts waiting"}.`);
    return outcomeAlarms({ sc, state, ctx: macContext({ now, sites }), today, dry });
  }
  if (!dry && reason === "missed") console.log(`scorecard: Monday ${mondayOnOrBefore(today)} was missed (the Mac was off); judged now.`);

  const ctx = macContext({ now, sites });
  const results = [];
  let unread = 0; // rows with a number that could not be read; "nothing to measure yet" is a verdict, not unread
  for (const row of sc.rows) {
    const record = state?.rows?.[row.id]?.record ?? null;
    const reading = await readRow(row, record, ctx);
    if (Object.values(reading).some((r) => r?.error)) unread += 1;
    results.push(holdVersionB(judge({ row, record, reading, today, defaults: sc.defaults, channels }), row, await readPosting(row)));
  }
  const stop = runStop(results);

  if (dry) {
    for (const r of results) {
      const v = (k) => (r.values[k].error ? r.values[k].error.match(/\[([A-Z_]+)\]/)?.[1] ?? "error" : r.values[k].value ?? "—");
      console.log(`${r.state.padEnd(17)} ${r.id.padEnd(26)} first=${v("first")} real=${v("real")}${r.next ? ` next=${r.next}` : ""}${r.actions.length ? ` WOULD: ${r.actions.map((a) => a.kind).join(",")}` : ""}${r.state === "No number" ? ` WHY: ${r.note}` : ""}`);
    }
    const n = (s) => results.filter((r) => r.state === s).length;
    console.log(`dry run ${today}: ${results.length} rows — ${STATES.map((s) => `${n(s)} ${s.toLowerCase()}`).join(", ")}; nothing recorded, no email, no switch.`);
    if (stop) { console.error(stop); return 2; }
    return 0;
  }

  // Version B is recorded with the run. Nothing is switched off here: a pause is only proposed, and
  // only her tap lets applyApprovedPauses act (owner, 16 Dec 2026).
  const proposed = results.filter((r) => r.actions.some((a) => a.kind === "proposePause")).map((r) => r.id);
  const posted = await api.post("/scorecard/run", { week: today, results: results.map(({ id, state, note, next, actions, record }) => ({ id, state, note, next, actions, record })) });
  const tokens = posted?.tokens ?? {};
  const bDays = sc.defaults?.versionBDays ?? 30;
  const work = await versionBWork(api, results, sc.rows, { liveSeats: await liveSeatsOf(api), bDays });
  work.push(...await reviewProposals(api, results, sc.rows, { today, channels, bDays }));
  for (const w of work) (w.startsWith("NAMED STOP") ? console.error : console.log)(w);

  const broken = results.filter((r) => r.state === "No number");
  if (broken.length) {
    const why = await fixJob(api, { title: `Scorecard: ${broken.length} row(s) have no number this week`, prompt: `the Monday scorecard run could not read these rows; root-cause each source and fix it (a missing key is a NAMED STOP she fills, nothing else waits): ${broken.map((r) => `${r.id} — ${r.note}`).join(" | ")}` });
    if (why) console.error(`NAMED STOP [REPAIR_NOT_OPENED] ${why}`);
  }

  const tap = (t) => (t ? `${ORIGIN}/tap/${t}` : null);
  const section = emailSection(results, sc.rows, { today, links: (row) => ({ open: `${ORIGIN}/?tab=scorecard&row=${row.id}`, restart: tap(tokens[row.id]?.restart), decide: tap(tokens[row.id]?.decide) }) });
  try { writeMorningSection("scorecard", { title: section.title, lines: section.lines }); }
  catch (e) { console.error(`NAMED STOP [MORNING_SECTION_REFUSED] ${e?.message ?? e}`); return 9; }

  const n = (s) => results.filter((r) => r.state === s).length;
  console.log(`scorecard ${today}: ${results.length} rows — ${n("On track")} on track, ${n("Too early")} too early, ${n("Making version B")} making B, ${n("Trying version B")} trying B, ${n("Pause proposed")} waiting on her pause decision, ${n("Paused")} paused, ${n("No number")} no number; ${proposed.length ? `pause proposed today for ${proposed.join(", ")}` : "no new pause proposals"}${restarts.length ? `; ${restarts.join("; ")}` : ""}. Next check ${addDays(mondayOnOrBefore(today), 7)}.`);
  // The judging run's census line: without it container-job.sh stops the slot NO_OUTPUT_LINE.
  console.log(owedLines(results.length, "scorecard rows read"));
  console.log(`OUTPUT ${results.length - unread} scorecard rows read`);
  if (stop) { console.error(stop); return 2; }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((code) => process.exit(code)).catch((e) => { console.error(String(e?.message ?? e)); process.exit(e?.code ?? 1); });
}
