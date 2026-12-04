#!/usr/bin/env node
/**
 * AN UNCLAIMED BRIEFING IS JUDGED WHILE THE MORNING IS STILL OPEN.
 *
 * ─── What happened, 2 December 2026 ────────────────────────────────────────
 *
 * Camille's briefing had not landed by 07:45 Central, so Simone's morning email went without it. The
 * duty is due at 04:00 and her Mac has polled every five minutes since 27 Nov (#586), yet a run parked
 * for her Mac that nobody claimed was judged against one constant, 24 hours, justified by a claimer
 * that "fires five times a day". The cadence changed in clock.mjs; the deadline in reap.ts never heard.
 * So for the whole morning the run read `running`, the email waited on it, no retry could be queued,
 * and nothing said so.
 *
 * ─── What this holds ───────────────────────────────────────────────────────
 *
 * The arithmetic between the files that must agree, so the next cadence change fails the build
 * instead of a morning:
 *   1. The morning deadline is a whole number of the claimer's polls (clock.mjs MAC_POLL_EVERY_MS),
 *      at least two, and no longer than the worst briefing run (Schedule row `agent`, worstMin).
 *   2. From the briefing's due minute (the migrations, through briefingDueMinute — one reader), a run
 *      passed over → reaped on the reaper's next tick (read from the Worker and wrangler.toml, never
 *      assumed) → retried → claimed within one poll → worst run still lands before BRIEFING_CAP
 *      (your-day.mjs), and the retry is claimed inside the claimer's hours.
 *   3. The reaper's first tick at or after the claimer's hours close (MAC_REST[0]), plus one poll of
 *      margin, comes before the first morning-email run after them, so the email reads a judged run.
 *   4. BEHAVIOUR: the shipped judgement (backends/claimDeadline.ts unclaimedReason) is run over a real
 *      morning: passed over with her Mac polling, held claimable with her Mac away until 07:00 and
 *      failed there, other work untouched for a day, a usage-reset wait never failed.
 *   5. SOURCE: reap.ts judges through unclaimedReason with no bare 24-hour constant, still retries a
 *      reaped briefing, claimDeadline.ts derives its deadline and cutoff from clock.mjs, and the Worker
 *      runs the reaper on a tick wrangler.toml really fires (today the five-minute one, since #653);
 *      the arithmetic is done on the tick read from src/worker/index.ts, never an assumed one.
 *
 * ─── And a wait that cannot end in time, 4 December 2026 ───────────────────
 *
 * The same symptom a third time: a briefing parked on a seat out of usage until 06:59 Central was held
 * as a "wait" (the 30 Nov heldForReset rule, written for work with no morning to miss), so it read
 * `running` all morning and the email went at its cap without it. This file used to PIN that hole as
 * correct ("a briefing held for its seat's usage reset" → null). Now:
 *   6. ARITHMETIC: clock.mjs MORNING_LAST_START (the claimer's closing hour less one poll) plus the
 *      worst briefing run lands before BRIEFING_CAP; MORNING_DONE is not after it; it leaves at least
 *      one poll inside the claimer's hours.
 *   7. BEHAVIOUR: a morning run whose reset lands at or after MORNING_LAST_START is judged
 *      `reset_too_late`; one whose reset lands before it is still held; other work is still held.
 *      heldForReset (alarms/rules.mjs, read by Kendra and Today) answers the same.
 *   8. SOURCE: the morning cutoff exists once. rules.mjs, claimDeadline.ts and freeRung.ts read it
 *      from clock.mjs (morningStillPossible / morningLastStartAfter) and none writes its own; the
 *      briefing retry declines while every seat on its ladder is out (deliverReport.ts ladderOutUntil).
 *
 * `--self-test` proves each check fails on the shape it guards.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MAC_POLL_CLASS, MAC_POLL_EVERY_MS, MAC_REST, MORNING_DONE, MORNING_LAST_START, macLooksAt } from "../../src/shared/boss/schedule/clock.mjs";
import * as rules from "../../src/shared/boss/alarms/rules.mjs";
import { briefingDueMinute } from "./the-agent-polls-without-overlap.mjs";
import { BRIEFING_CAP } from "../ops/your-day.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FILES = {
  reap: "src/worker/boss/backends/reap.ts",
  deadline: "src/worker/boss/backends/claimDeadline.ts",
  worker: "src/worker/index.ts",
  wrangler: "wrangler.toml",
  rules: "src/shared/boss/alarms/rules.mjs",
  freeRung: "src/worker/boss/queue/freeRung.ts",
  deliver: "src/worker/boss/duties/deliverReport.ts",
  backends: "src/worker/boss/routes/backends.ts",
};
const MANIFEST = "src/shared/boss/schedule/manifest.json";
const MIN = 60_000;
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The morning email's run minutes (Central), from its Schedule row's crons. Pure. */
export function yourDayMinutes(manifest) {
  const row = (manifest?.rows ?? []).find((r) => r.id === "your-day");
  return (row?.trigger?.crons ?? [])
    .map((c) => /(\d+)\s+(\d+)\s+\*\s+\*\s+\*\s*$/.exec(c))
    .filter(Boolean)
    .map((m) => Number(m[2]) * 60 + Number(m[1]))
    .sort((a, b) => a - b);
}

/** The worst measured briefing run, minutes (Schedule row `agent`). Pure. */
export function worstBriefingMinutes(manifest) {
  const row = (manifest?.rows ?? []).find((r) => r.id === "agent");
  const n = Number(row?.worstMin?.minutes);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * The minutes between the reaper's runs, read from where the Worker calls it and the crons wrangler.toml
 * fires: inside the five-minute block → 5; elsewhere in scheduled() with "0 * * * *" fired → 60; else null.
 * Pure.
 */
export function reaperTickMinutes(worker, wrangler) {
  const handler = worker.slice(Math.max(0, worker.indexOf("async scheduled(")));
  const fiveStart = handler.indexOf("if (event?.cron === MAIL_ALARM_CRON)");
  const fiveEnd = fiveStart < 0 ? -1 : handler.indexOf("return;", fiveStart);
  const five = fiveStart < 0 ? "" : handler.slice(fiveStart, fiveEnd);
  const rest = fiveStart < 0 ? handler : handler.slice(0, fiveStart) + handler.slice(fiveEnd);
  const crons = (/^\s*crons\s*=\s*\[([^\]]*)\]/m.exec(wrangler)?.[1] ?? "").split(",").map((c) => c.trim().replace(/^["']|["']$/g, ""));
  if (/runBossReaper\(/.test(five) && crons.includes("*/5 * * * *")) return 5;
  if (/runBossReaper\(/.test(rest) && crons.includes("0 * * * *")) return 60;
  return null;
}

/** 1–3: the arithmetic. Pure. */
export function arithmeticProblems({ claimPolls, pollMs, worstMin, dueMinute, capMinute, rest, pollClass, emailMinutes, tickMin, lastStart, morningDone }) {
  const out = [];
  if (!Number.isInteger(claimPolls) || claimPolls < 2) out.push(`CLAIM_POLLS is ${claimPolls}: the morning deadline must be a whole number of the claimer's polls, at least two, or one missed poll fails a morning.`);
  if (!Number.isFinite(pollMs) || pollMs <= 0) out.push("clock.mjs MAC_POLL_EVERY_MS is not a positive number.");
  if (worstMin == null) out.push("The Schedule row `agent` has no worstMin, so the briefing's worst run cannot be checked against the cap.");
  if (dueMinute == null) out.push("No migration sets the minute duty_exec_intel is due.");
  if (!Number.isFinite(tickMin) || tickMin <= 0) out.push("The Worker runs the reaper on no tick wrangler.toml fires: an unclaimed briefing would never be judged.");
  if (out.length) return out;
  const deadlineMin = (claimPolls * pollMs) / MIN;
  const pollMin = pollMs / MIN;
  if (deadlineMin > worstMin) out.push(`The morning deadline (${deadlineMin} min) is longer than the worst briefing run (${worstMin} min): the reaper would wait longer than the work takes.`);
  // Passed over at due + deadline, reaped by the reaper's next tick after it, retry claimed within one poll, then the worst run.
  const reaped = Math.floor((dueMinute + deadlineMin) / tickMin) * tickMin + tickMin;
  const retryClaimed = reaped + pollMin;
  const lands = retryClaimed + worstMin;
  if (lands > capMinute) out.push(`A briefing passed over at ${hm(dueMinute)} is retried and claimed by ${hm(retryClaimed)} and lands by ${hm(lands)}, after the email's cap ${hm(capMinute)}.`);
  if (!macLooksAt(pollClass, retryClaimed)) out.push(`The retry of a briefing due at ${hm(dueMinute)} would be claimed at ${hm(retryClaimed)}, outside the claimer's hours: it would sit unclaimed.`);
  const after = emailMinutes.find((m) => m >= rest[0]);
  if (after == null) out.push(`No morning-email run falls after the claimer's hours close (${hm(rest[0])}).`);
  else {
    const judged = Math.ceil(rest[0] / tickMin) * tickMin;
    if (judged + pollMin > after) out.push(`The claimer's hours close at ${hm(rest[0])}, the reaper next runs at ${hm(judged)} and the email runs at ${hm(after)}: the run is not judged before the email reads it.`);
  }
  // 6. The morning's last start: one derived moment, and it must still make the email.
  if (!Number.isFinite(lastStart)) out.push("clock.mjs MORNING_LAST_START is not a number.");
  else {
    if (lastStart + worstMin > capMinute) out.push(`A run claimed at the morning's last start (${hm(lastStart)}) lands by ${hm(lastStart + worstMin)}, after the email's cap ${hm(capMinute)}: the cutoff is too late.`);
    if (lastStart + pollMin > rest[0]) out.push(`The morning's last start (${hm(lastStart)}) leaves no poll before the claimer stops at ${hm(rest[0])}.`);
    if (!macLooksAt(pollClass, lastStart)) out.push(`The morning's last start (${hm(lastStart)}) is outside the claimer's hours.`);
    if (Number.isFinite(morningDone) && morningDone > lastStart) out.push(`MORNING_DONE (${hm(morningDone)}) is after the morning's last start (${hm(lastStart)}).`);
  }
  return out;
}

/** 4: the shipped judgement over a real morning (2 Dec 2026, CST, 04:00 Central = 10:00Z). */
export function behaviourProblems(mod) {
  const out = [];
  const at = (h, m = 0) => Date.UTC(2026, 11, 2, h + 6, m);
  const briefing = JSON.stringify({ delivers: "executive_reports" });
  const other = JSON.stringify({ delivers: "practice_week" });
  const run = (input, extra = {}) => ({ claimed_at: null, started_at: at(4), input, seat_exhausted_until: null, ...extra });
  const expect = (name, got, want) => { if (got !== want) out.push(`${name}: got ${got ?? "null"}, expected ${want ?? "null"}.`); };
  const fast = mod.MORNING_CLAIM_ALLOWED_MS / MIN;
  expect(`a briefing parked 04:00, her Mac polling, judged at 04:${fast}`, mod.unclaimedReason(run(briefing), at(4, fast), at(4, fast)), "passed_over");
  expect(`the same judged one poll before the deadline`, mod.unclaimedReason(run(briefing), at(4, fast - 5), at(4, fast - 5)), null);
  expect("the same with her Mac last seen before the deadline, at 06:55", mod.unclaimedReason(run(briefing), at(4, 1), at(6, 55)), null);
  expect("the same with her Mac never seen, at 06:55", mod.unclaimedReason(run(briefing), null, at(6, 55)), null);
  expect("the same with her Mac never seen, at 07:00", mod.unclaimedReason(run(briefing), null, at(7, 0)), "hours_closed");
  expect("other work with her Mac polling, at 07:30", mod.unclaimedReason(run(other), at(7, 25), at(7, 30)), null);
  expect("other work after a full day", mod.unclaimedReason(run(other), null, at(4) + 25 * 60 * MIN), "a_day");
  // 7. The 30 Nov pin, made the rule: a reset that lands in time is a wait; one that cannot is judged now.
  expect("a briefing on a seat out until 06:30 is still a wait at 05:00", mod.unclaimedReason(run(briefing, { seat_exhausted_until: at(6, 30) }), at(5), at(5)), null);
  expect("a briefing on a seat out until noon is judged at 05:00, not held all morning", mod.unclaimedReason(run(briefing, { seat_exhausted_until: at(12) }), at(5), at(5)), "reset_too_late");
  expect("a briefing on a seat out until 06:59 (the 4 Dec reset) is judged at 04:20", mod.unclaimedReason(run(briefing, { seat_exhausted_until: at(6, 59) }), at(4, 20), at(4, 20)), "reset_too_late");
  expect("a briefing on a seat out until the morning's last start is judged", mod.unclaimedReason(run(briefing, { seat_exhausted_until: at(6, 55) }), at(5), at(5)), "reset_too_late");
  expect("other work on a seat out until noon is still a wait", mod.unclaimedReason(run(other, { seat_exhausted_until: at(12) }), at(5), at(5)), null);
  const hold = (m, until) => rules.heldForReset({ parked: true, seat_exhausted_until: until, morning: m, parked_at: at(4) }, at(5));
  if (hold(true, at(12)).held !== false || hold(true, at(12)).tooLate !== true) out.push("heldForReset (Kendra's and Today's reading) still holds a briefing whose reset lands after the morning.");
  if (hold(true, at(6, 30)).held !== true) out.push("heldForReset no longer holds a briefing whose reset lands in time.");
  if (hold(false, at(12)).held !== true) out.push("heldForReset no longer holds other work for its reset (her 30 Nov rule).");
  expect("a claimed briefing is not unclaimed", mod.unclaimedReason(run(briefing, { claimed_at: at(4, 5) }), at(5), at(5)), null);
  if (mod.claimerTakesWorkAt(at(7, 30)) !== false) out.push("The claimer is said to take work at 07:30 Central, inside her Mac's rest.");
  if (mod.claimerTakesWorkAt(at(4, 30)) !== true) out.push("The claimer is said not to take work at 04:30 Central.");
  return out;
}

/** 5: the wiring, read from source. Pure. */
export function sourceProblems(files) {
  const out = [];
  const code = (t) => t.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
  const reap = code(files.reap);
  const deadline = code(files.deadline);
  if (/24\s*\*\s*60\s*\*\s*60/.test(reap)) out.push("reap.ts carries a bare 24-hour constant again; the deadline lives in claimDeadline.ts, judged by unclaimedReason.");
  if (!/unclaimedReason\(/.test(reap)) out.push("reap.ts no longer judges a never-claimed run through unclaimedReason.");
  if (!/retryFailedBriefing\(/.test(reap)) out.push("reap.ts no longer retries a reaped briefing.");
  if (!/MORNING_CLAIM_ALLOWED_MS\s*=\s*CLAIM_POLLS\s*\*\s*MAC_POLL_EVERY_MS/.test(deadline)) out.push("claimDeadline.ts no longer derives the morning deadline from the claimer's own cadence (CLAIM_POLLS * MAC_POLL_EVERY_MS).");
  if (!/MAC_REST\[0\]/.test(deadline) || /\b7\s*\*\s*60\b|["']07:00["']/.test(deadline)) out.push("claimDeadline.ts writes the claimer's closing hour as a literal instead of reading MAC_REST[0].");
  if (reaperTickMinutes(files.worker, files.wrangler) == null) out.push("The Worker no longer runs the reaper on a tick wrangler.toml fires: an unclaimed briefing would never be judged.");
  // 8. One cutoff, read everywhere it is needed; never a fourth copy.
  const rulesSrc = code(files.rules);
  const freeRung = code(files.freeRung);
  const deliver = code(files.deliver);
  const backends = code(files.backends);
  const literal = /\b6\s*\*\s*60\s*\+\s*55\b|\b415\b|["']06:5[59]["']/;
  if (!/morningStillPossible\(/.test(rulesSrc)) out.push("rules.mjs heldForReset no longer reads the morning's last start (clock.mjs morningStillPossible): a briefing on a spent seat is held all morning again.");
  if (!/heldForReset\(\{[^}]*\bmorning\b/.test(deadline) || !/reset_too_late/.test(deadline)) out.push("claimDeadline.ts unclaimedReason no longer passes `morning` to heldForReset or answers reset_too_late.");
  if (!/morningLastStartAfter\(/.test(deadline)) out.push("claimDeadline.ts no longer caps a claimed morning run's silence at the morning's last start.");
  if (!/morningStillPossible\(/.test(freeRung) || !/morningCannotWait\(/.test(freeRung)) out.push("freeRung.ts usageWait no longer reads the morning's last start: morning work would be re-queued for a reset that cannot make it.");
  if (!/morningCannotWait\(/.test(backends)) out.push("routes/backends.ts no longer checks the morning before a mid-run usage wait.");
  if (!/ladderOutUntil\(/.test(deliver)) out.push("deliverReport.ts retryFailedBriefing no longer declines while every ladder seat is out of usage.");
  for (const [name, text] of [["rules.mjs", rulesSrc], ["claimDeadline.ts", deadline], ["freeRung.ts", freeRung], ["deliverReport.ts", deliver]]) {
    if (literal.test(text)) out.push(`${name} writes the morning's cutoff as a literal; it lives once, in clock.mjs MORNING_LAST_START.`);
  }
  return out;
}

function migrationFiles() {
  const dir = join(ROOT, "migrations");
  return readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => [f, readFileSync(join(dir, f), "utf8")]);
}

function realInputs(mod, src = files) {
  const manifest = JSON.parse(readFileSync(join(ROOT, MANIFEST), "utf8"));
  return {
    claimPolls: mod.CLAIM_POLLS,
    pollMs: MAC_POLL_EVERY_MS,
    worstMin: worstBriefingMinutes(manifest),
    dueMinute: briefingDueMinute(migrationFiles()),
    capMinute: BRIEFING_CAP.hour * 60 + BRIEFING_CAP.minute,
    rest: MAC_REST,
    pollClass: MAC_POLL_CLASS,
    emailMinutes: yourDayMinutes(manifest),
    tickMin: reaperTickMinutes(src.worker, src.wrangler),
    lastStart: MORNING_LAST_START,
    morningDone: MORNING_DONE,
  };
}

const mod = await import(pathToFileURL(join(ROOT, FILES.deadline)).href);
const files = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, readFileSync(join(ROOT, f), "utf8")]));

if (process.argv.includes("--self-test")) {
  const results = [];
  const check = (name, ok) => results.push([name, ok]);
  const real = realInputs(mod);
  check("the real arithmetic is clean", arithmeticProblems(real).length === 0);
  check("the real judgement behaves", behaviourProblems(mod).length === 0);
  check("the real source is clean", sourceProblems(files).length === 0);
  check("one missed poll as the deadline is caught", arithmeticProblems({ ...real, claimPolls: 1 }).length > 0);
  check("a deadline longer than the worst run (the 24-hour shape, 288 polls) is caught", arithmeticProblems({ ...real, claimPolls: 288 }).length > 0);
  check("a briefing moved to 07:00, whose retry cannot land by 07:45, is caught", arithmeticProblems({ ...real, dueMinute: 7 * 60 }).length > 0);
  check("a briefing due 06:40, whose retry would be claimed inside her Mac's rest, is caught", arithmeticProblems({ ...real, dueMinute: 6 * 60 + 40, capMinute: 9 * 60 }).length > 0);
  check("an email run at 07:02, before the 07:00 cutoff is judged, is caught", arithmeticProblems({ ...real, emailMinutes: [6 * 60 + 40, 7 * 60 + 2] }).length > 0);
  check("a reaper every three hours, which would judge the 07:00 cutoff at 09:00, is caught", arithmeticProblems({ ...real, tickMin: 180 }).length > 0);
  check("a reaper on no tick is caught", arithmeticProblems({ ...real, tickMin: null }).length > 0);
  // Only the tick is under test here: the morning's last start is moved with the cap so check 6 stays out of it.
  const tightCap = { ...real, capMinute: real.dueMinute + 60, lastStart: real.dueMinute, morningDone: null };
  check("the reaper's own tick decides when a passed-over briefing lands: hourly misses a cap an hour after it is due, five-minute makes it", arithmeticProblems({ ...tightCap, tickMin: 60 }).length > 0 && arithmeticProblems({ ...tightCap, tickMin: 5 }).length === 0);
  check("the real reaper tick is read as the five-minute one", real.tickMin === 5);
  check("a poll slowed to an hour (the cadence moving without the deadline) is caught", arithmeticProblems({ ...real, pollMs: 60 * MIN }).length > 0);
  check("no worstMin is caught", arithmeticProblems({ ...real, worstMin: null }).length > 0);
  check("no due minute is caught", arithmeticProblems({ ...real, dueMinute: null }).length > 0);
  // Behaviour mutants: the judgement as it was (24 hours for everything), and one that ignores her Mac.
  const oldRule = { ...mod, unclaimedReason: (r, _seen, now) => (r.claimed_at === null && now - r.started_at > 24 * 60 * 60 * 1000 ? "a_day" : null) };
  check("the old 24-hour judgement (the 2 Dec shape) is caught by behaviour", behaviourProblems(oldRule).length > 0);
  const blind = { ...mod, unclaimedReason: (r, _seen, now) => mod.unclaimedReason(r, now, now) };
  check("a judgement that assumes her Mac is always there is caught", behaviourProblems(blind).length > 0);
  const everything = { ...mod, unclaimedReason: (r, seen, now) => mod.unclaimedReason({ ...r, input: JSON.stringify({ delivers: "executive_reports" }) }, seen, now) };
  check("a judgement that fails every run in twenty minutes is caught", behaviourProblems(everything).length > 0);
  const restless = { ...mod, claimerTakesWorkAt: () => true };
  check("a claimer said to work through her Mac's rest is caught", behaviourProblems(restless).length > 0);
  check("a bare 24-hour constant back in reap.ts is caught", sourceProblems({ ...files, reap: files.reap + "\nexport const UNCLAIMED_ALLOWED_MS = 24 * 60 * 60 * 1000;\n" }).length > 0);
  check("reap.ts judging without unclaimedReason is caught", sourceProblems({ ...files, reap: files.reap.replaceAll("unclaimedReason(", "isOld(") }).length > 0);
  check("reap.ts no longer retrying a reaped briefing is caught", sourceProblems({ ...files, reap: files.reap.replaceAll("retryFailedBriefing(", "noRetry(") }).length > 0);
  check("a literal deadline in claimDeadline.ts is caught", sourceProblems({ ...files, deadline: files.deadline.replace(/MORNING_CLAIM_ALLOWED_MS\s*=\s*CLAIM_POLLS\s*\*\s*MAC_POLL_EVERY_MS/, "MORNING_CLAIM_ALLOWED_MS = 20 * 60_000") }).length > 0);
  check("a literal 07:00 cutoff is caught", sourceProblems({ ...files, deadline: files.deadline.replace("const h = Math.floor(MAC_REST[0] / 60);", "const h = 7 * 60 / 60;") }).length > 0);
  const unwired = files.worker.replaceAll("runBossReaper(", "runBossNothing(");
  check("the reaper gone from the Worker's ticks is caught", unwired !== files.worker && sourceProblems({ ...files, worker: unwired }).length > 0);
  const unfired = files.wrangler.replace(', "*/5 * * * *"', "");
  check("the five-minute cron gone from wrangler.toml is caught", unfired !== files.wrangler && sourceProblems({ ...files, wrangler: unfired }).length > 0);
  const handler = files.worker.indexOf("async scheduled(");
  const moved = files.worker.slice(0, handler) + files.worker.slice(handler).replace("runBossReaper(", "runBossNothing(")
    .replace("// THE HOURLY TICK", "runBossReaper(env);\n    // THE HOURLY TICK");
  check("the reaper moved to the hourly tick is read as sixty minutes", moved !== files.worker && reaperTickMinutes(moved, files.wrangler) === 60);
  // 4 Dec 2026: the 30 Nov shape, the cutoff written twice, and a retry queued with every seat out.
  const alwaysHeld = { ...mod, unclaimedReason: (r, seen, now) => (r.seat_exhausted_until > now ? null : mod.unclaimedReason(r, seen, now)) };
  check("the 30 Nov shape (a usage reset always held, whatever the morning) is caught by behaviour", behaviourProblems(alwaysHeld).length > 0);
  check("a cutoff past the email's cap (claimed at 07:30) is caught", arithmeticProblems({ ...real, lastStart: 7 * 60 + 30 }).length > 0);
  check("a cutoff with no poll left before the claimer stops is caught", arithmeticProblems({ ...real, lastStart: MAC_REST[0] }).length > 0);
  check("a cutoff literal in rules.mjs is caught", sourceProblems({ ...files, rules: files.rules.replace("morningStillPossible(from, until)", "until < from + (6 * 60 + 55) * 60_000") }).length > 0);
  check("a cutoff literal in freeRung.ts is caught", sourceProblems({ ...files, freeRung: files.freeRung + "\nconst CUTOFF = \"06:55\";\n" }).length > 0);
  check("usageWait blind to the morning is caught", sourceProblems({ ...files, freeRung: files.freeRung.replaceAll("morningCannotWait(", "neverLate(") }).length > 0);
  check("a retry queued with every ladder seat out is caught", sourceProblems({ ...files, deliver: files.deliver.replaceAll("ladderOutUntil(", "nothingOut(") }).length > 0);
  check("a claimed morning run judged only by its own silence is caught", sourceProblems({ ...files, deadline: files.deadline.replaceAll("morningLastStartAfter(", "noCap(") }).length > 0);
  const failed = results.filter(([, ok]) => !ok);
  for (const [name, ok] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (failed.length) {
    for (const p of [...arithmeticProblems(real), ...behaviourProblems(mod), ...sourceProblems(files)]) console.error(`  real: ${p}`);
    process.exit(1);
  }
  console.log(`SELF-TEST PASSED: ${results.length}/${results.length} cases.`);
} else {
  const real = realInputs(mod);
  const problems = [...arithmeticProblems(real), ...behaviourProblems(mod), ...sourceProblems(files)];
  if (problems.length) {
    console.error("AN UNCLAIMED BRIEFING WOULD NOT BE JUDGED WHILE THE MORNING IS OPEN:");
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  const deadlineMin = (mod.CLAIM_POLLS * MAC_POLL_EVERY_MS) / MIN;
  const reapedAt = Math.floor((real.dueMinute + deadlineMin) / real.tickMin) * real.tickMin + real.tickMin;
  const retryClaimed = reapedAt + MAC_POLL_EVERY_MS / MIN;
  console.log(`an-unclaimed-briefing-is-judged-while-the-morning-is-open: due ${hm(real.dueMinute)}, passed over after ${mod.CLAIM_POLLS} polls (${deadlineMin} min), reaped on the ${real.tickMin}-minute tick by ${hm(reapedAt)}, retry claimed by ${hm(retryClaimed)}, worst run lands by ${hm(retryClaimed + real.worstMin)} before the ${hm(real.capMinute)} cap; with her Mac away the run is held until ${hm(MAC_REST[0])} and judged by ${hm(Math.ceil(MAC_REST[0] / real.tickMin) * real.tickMin)}, before the ${hm(real.emailMinutes.find((m) => m >= MAC_REST[0]))} email run. OK.`);
}
