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
 *      not claimed → reaped on the reaper's next tick (read from the Worker and wrangler.toml, never
 *      assumed) → written on the free Google lane in that tick (at most a cron's 15 minutes) → lands
 *      before BRIEFING_CAP (your-day.mjs). No step waits on her Mac or a seat (4 Dec 2026 rebuild).
 *   3. (Retired 4 Dec 2026: the 07:00 "hours closed" cutoff. Nothing waits for it now.)
 *   4. BEHAVIOUR: the shipped judgement (backends/claimDeadline.ts unclaimedReason) is run over a real
 *      morning: passed over with her Mac polling, judged at the deadline with her Mac silent or every
 *      seat out, other work untouched for a day, other work's usage-reset wait never failed.
 *   5. SOURCE: reap.ts judges through unclaimedReason with no bare 24-hour constant, hands a reaped
 *      briefing to the free lane, claimDeadline.ts derives its deadline from clock.mjs, and the Worker
 *      runs the reaper on a tick wrangler.toml really fires (today the five-minute one, since #653);
 *      the arithmetic is done on the tick read from src/worker/index.ts, never an assumed one.
 *   6. ONE CLOCK FOR A PARKED RUN (4 Dec 2026, alarm task:tsk_m8y1jj4kpg6265y7): other work's day counts
 *      from when the run could first be claimed (`claimable_from`), so a run held 23.5 hours for a usage
 *      reset is not failed half an hour after it; Kendra's rules, the deadline and Today all read the one
 *      judgement (shared/boss/backends/parkedWait.mjs) and none keeps its own copy.
 *
 * `--self-test` proves each check fails on the shape it guards.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MAC_POLL_CLASS, MAC_POLL_EVERY_MS, MAC_REST } from "../../src/shared/boss/schedule/clock.mjs";
import { briefingDueMinute } from "./the-agent-polls-without-overlap.mjs";
import { BRIEFING_CAP } from "../ops/your-day.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FILES = {
  reap: "src/worker/boss/backends/reap.ts",
  deadline: "src/worker/boss/backends/claimDeadline.ts",
  worker: "src/worker/index.ts",
  wrangler: "wrangler.toml",
  rules: "src/shared/boss/alarms/rules.mjs",
  today: "src/worker/boss/routes/today.ts",
};
const MANIFEST = "src/shared/boss/schedule/manifest.json";
const MIN = 60_000;
/** The free lane runs inside one cron invocation, which Cloudflare stops at 15 minutes. */
const FREE_LANE_WORST_MIN = 15;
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
export function arithmeticProblems({ claimPolls, pollMs, worstMin, dueMinute, capMinute, rest, pollClass, emailMinutes, tickMin }) {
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
  // Not claimed by due + deadline, reaped by the reaper's next tick after it, written on the free lane in that tick.
  const reaped = Math.floor((dueMinute + deadlineMin) / tickMin) * tickMin + tickMin;
  const lands = reaped + FREE_LANE_WORST_MIN;
  if (lands > capMinute) out.push(`A briefing not claimed by ${hm(dueMinute + deadlineMin)} is reaped at ${hm(reaped)} and the free lane lands it by ${hm(lands)}, after the email's cap ${hm(capMinute)}.`);
  void pollMin; void rest; void pollClass; void emailMinutes;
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
  expect(`the same with her Mac last seen before the deadline, at 04:${fast}`, mod.unclaimedReason(run(briefing), at(4, 1), at(4, fast)), "mac_silent");
  expect(`the same with her Mac never seen, at 04:${fast}`, mod.unclaimedReason(run(briefing), null, at(4, fast)), "mac_silent");
  expect(`a briefing whose seats are out until 06:59, at 04:${fast}`, mod.unclaimedReason(run(briefing, { seat_exhausted_until: at(6, 59) }), at(4, fast), at(4, fast)), "seat_out");
  expect("other work with her Mac polling, at 07:30", mod.unclaimedReason(run(other), at(7, 25), at(7, 30)), null);
  expect("other work after a full day", mod.unclaimedReason(run(other), null, at(4) + 25 * 60 * MIN), "a_day");
  expect("other work held for its seat's usage reset, after a full day", mod.unclaimedReason(run(other, { seat_exhausted_until: at(4) + 30 * 60 * MIN }), null, at(4) + 25 * 60 * MIN), null);
  // 6: the recorded instants of 4 Dec 2026 — parked Thursday 07:29 Central, her Codex seat out until 06:59 Friday.
  const parked = Date.UTC(2026, 11, 3, 13, 29);
  const reset = Date.UTC(2026, 11, 4, 12, 59);
  const heldRun = run(other, { started_at: parked, claimable_from: reset, seat_exhausted_until: reset });
  expect("other work whose 23.5-hour hold ended 30 minutes ago, a day from its parking", mod.unclaimedReason(heldRun, null, parked + 24 * 60 * MIN + MIN), null);
  expect("the same a day after its seat's reset", mod.unclaimedReason(heldRun, null, reset + 24 * 60 * MIN + MIN), "a_day");
  // 7: the day-long sentence reads the record (5 Dec 2026, tsk_m8y39gk3nx0kc2j7): never a guessed cause.
  const dayNow = reset + 24 * 60 * MIN + MIN;
  for (const [name, seen, want] of [["never seen", null, /Nothing on record shows a device/], ["seen after it was claimable", reset + 60 * MIN, /did not take it/], ["not seen while it was claimable", reset - 60 * MIN, /did not ask for work at any time/]]) {
    const said = mod.unclaimedSentence("a_day", reset, seen, dayNow, true);
    if (!want.test(said) || /is not picking work up/.test(said)) out.push(`The day-long sentence with her Mac ${name} does not say what the record knows: "${said}".`);
  }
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
  if (!/writeBriefingOnFreeLane\(/.test(reap)) out.push("reap.ts no longer hands a reaped briefing to the free lane.");
  if (/retryFailedBriefing\(/.test(reap)) out.push("reap.ts re-queues a reaped briefing for a seat again (the old path kept beside the new one).");
  if (!/MORNING_CLAIM_ALLOWED_MS\s*=\s*CLAIM_POLLS\s*\*\s*MAC_POLL_EVERY_MS/.test(deadline)) out.push("claimDeadline.ts no longer derives the morning deadline from the claimer's own cadence (CLAIM_POLLS * MAC_POLL_EVERY_MS).");
  if (/hours_closed/.test(deadline)) out.push("claimDeadline.ts holds a briefing to the 07:00 cutoff again.");
  if (reaperTickMinutes(files.worker, files.wrangler) == null) out.push("The Worker no longer runs the reaper on a tick wrangler.toml fires: an unclaimed briefing would never be judged.");
  for (const [name, text] of [["alarms/rules.mjs", files.rules], ["claimDeadline.ts", files.deadline], ["routes/today.ts", files.today]]) {
    if (!/parkedWait/.test(code(text))) out.push(`${name} no longer reads the one parked-run judgement (backends/parkedWait.mjs).`);
    if (/(function|const)\s+(heldForReset|pollingHoursMs|NEVER_CLAIMED_POLLING_MS)\b/.test(code(text))) out.push(`${name} keeps its own copy of the parked-run clock again (heldForReset, pollingHoursMs or NEVER_CLAIMED_POLLING_MS).`);
  }
  if (!/claimable_from/.test(reap)) out.push("reap.ts no longer reads when a run became claimable (claimable_from).");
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
  check("a briefing moved to 07:15, which the free lane cannot land by 07:45, is caught", arithmeticProblems({ ...real, dueMinute: 7 * 60 + 15 }).length > 0);
  check("a reaper every four hours, landing the briefing after 07:45, is caught", arithmeticProblems({ ...real, tickMin: 240 }).length > 0);
  check("a reaper on no tick is caught", arithmeticProblems({ ...real, tickMin: null }).length > 0);
  const tightCap = { ...real, capMinute: real.dueMinute + 60 };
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
  const heldAgain = { ...mod, unclaimedReason: (r, seen, now) => (r.seat_exhausted_until > now ? null : mod.unclaimedReason(r, seen, now)) };
  check("the 30 Nov shape (a briefing held for its seat's reset) is caught", behaviourProblems(heldAgain).length > 0);
  const fromParking = { ...mod, unclaimedReason: (r, seen, now) => mod.unclaimedReason({ ...r, claimable_from: null }, seen, now) };
  check("the 4 Dec shape (other work's day counted from its parking, through a usage hold) is caught", behaviourProblems(fromParking).length > 0);
  check("claimDeadline.ts judging without parkedWait is caught", sourceProblems({ ...files, deadline: files.deadline.replaceAll("parkedWait", "ownClock") }).length > 0);
  check("a copy of heldForReset back in alarms/rules.mjs is caught", sourceProblems({ ...files, rules: files.rules + "\nexport function heldForReset(run, now) { return { held: false, until: null }; }\n" }).length > 0);
  check("today.ts with its own pollingHoursMs is caught", sourceProblems({ ...files, today: files.today + "\nconst pollingHoursMs = () => 0;\n" }).length > 0);
  check("reap.ts no longer reading claimable_from is caught", sourceProblems({ ...files, reap: files.reap.replaceAll("claimable_from", "parked_from") }).length > 0);
  const guessed = { ...mod, unclaimedSentence: (reason, from, seen, now, after) => (reason === "a_day" ? `No device claimed this run. The claimer on her Mac (com.seq.boss-agent-poll) is not picking work up; the work did not happen.` : mod.unclaimedSentence(reason, from, seen, now, after)) };
  check("the guessed day-long sentence (the claimer named broken without reading her Mac's record) is caught", behaviourProblems(guessed).length > 0);
  const restless = { ...mod, claimerTakesWorkAt: () => true };
  check("a claimer said to work through her Mac's rest is caught", behaviourProblems(restless).length > 0);
  check("a bare 24-hour constant back in reap.ts is caught", sourceProblems({ ...files, reap: files.reap + "\nexport const UNCLAIMED_ALLOWED_MS = 24 * 60 * 60 * 1000;\n" }).length > 0);
  check("reap.ts judging without unclaimedReason is caught", sourceProblems({ ...files, reap: files.reap.replaceAll("unclaimedReason(", "isOld(") }).length > 0);
  check("reap.ts no longer handing a reaped briefing to the free lane is caught", sourceProblems({ ...files, reap: files.reap.replaceAll("writeBriefingOnFreeLane(", "noLane(") }).length > 0);
  check("the old seat re-queue kept beside the free lane is caught", sourceProblems({ ...files, reap: files.reap + "\nawait retryFailedBriefing(env, day, now);\n" }).length > 0);
  check("a literal deadline in claimDeadline.ts is caught", sourceProblems({ ...files, deadline: files.deadline.replace(/MORNING_CLAIM_ALLOWED_MS\s*=\s*CLAIM_POLLS\s*\*\s*MAC_POLL_EVERY_MS/, "MORNING_CLAIM_ALLOWED_MS = 20 * 60_000") }).length > 0);
  check("the 07:00 cutoff back in claimDeadline.ts is caught", sourceProblems({ ...files, deadline: files.deadline + "\nconst r: string = \"hours_closed\";\n" }).length > 0);
  const unwired = files.worker.replaceAll("runBossReaper(", "runBossNothing(");
  check("the reaper gone from the Worker's ticks is caught", unwired !== files.worker && sourceProblems({ ...files, worker: unwired }).length > 0);
  const unfired = files.wrangler.replace(', "*/5 * * * *"', "");
  check("the five-minute cron gone from wrangler.toml is caught", unfired !== files.wrangler && sourceProblems({ ...files, wrangler: unfired }).length > 0);
  const handler = files.worker.indexOf("async scheduled(");
  const moved = files.worker.slice(0, handler) + files.worker.slice(handler).replace("runBossReaper(", "runBossNothing(")
    .replace("// THE HOURLY TICK", "runBossReaper(env);\n    // THE HOURLY TICK");
  check("the reaper moved to the hourly tick is read as sixty minutes", moved !== files.worker && reaperTickMinutes(moved, files.wrangler) === 60);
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
  console.log(`an-unclaimed-briefing-is-judged-while-the-morning-is-open: due ${hm(real.dueMinute)}, judged after ${mod.CLAIM_POLLS} polls (${deadlineMin} min) whatever kept it, reaped on the ${real.tickMin}-minute tick by ${hm(reapedAt)}, written on the free Google lane by ${hm(reapedAt + FREE_LANE_WORST_MIN)} before the ${hm(real.capMinute)} cap. OK.`);
}
