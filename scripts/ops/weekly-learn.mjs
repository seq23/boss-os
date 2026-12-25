#!/usr/bin/env node
/**
 * SIMONE'S WEEKLY LEARN, IN THE CLOUD (the owner's yes to the 16 Dec 2026 operating map, build step 3: "Simone and Wren
 * each run a Monday look at what worked, move kept ideas to built, and check a week later whether they helped").
 *
 * Every Monday at 05:25 Central (GitHub job `.github/workflows/job-weekly-learn.yml`, Schedule row `weekly-learn`, fired
 * by the Worker clock), one short block in Monday's morning email:
 *
 *   1. What worked: last week's duties that ran and made something (outcome ok with outputs), most outputs first.
 *   2. What did not: duties that failed, or ran and made nothing, last week.
 *   3. Bets judged: Noelle's growth bets judged in the last 7 days, with the verdict and the lesson she wrote.
 *   4. Ideas on trial: tools marked "trying" and unchanged for a week or more: keep (move to adopted) or drop.
 *   5. A week later: tools whose status moved to "adopted" 7 to 14 days ago (status_changed_at, migration 0418; the
 *      row's updated_at moves on every re-research): did each one help?
 *   6. Agent test sets (build step 6, 16 Dec 2026: "scored test sets per agent"): every seat that owes work has a test set
 *      (scripts/ops/agent-tests/<agent>.json, enforced by tests/agentsMeasured.test.ts), scored by hand on the Mac. This
 *      names each seat whose latest score is missing, older than SCORE_STALE_DAYS or not all passing, with the command
 *      that re-scores them. It is a self-test of the brief gate, never a grade of the seat: the seat itself is judged by
 *      what it made (parts 1 and 2, and the Agents page).
 *   7. Your corrections: how many times she corrected each agent last week (owner_rewrite_reasons, migration 0412),
 *      and each agent and kind that came twice or more, so a correction she keeps making becomes a rule, a check or a
 *      test instead of a third correction. Counts only: a note's words never go in the email, because some are private
 *      (reasons.mjs PRIVATE_BUSINESSES) and every note already reaches that agent's own prompt.
 *   8. Scorecard lessons (the 16 Dec 2026 expert panel): each version B the Scorecard judged in the last 7 days, worked
 *      or not, with its channel (setting `scorecard_state`, written by scorecard.mjs addLesson), and, once there are 10
 *      pause decisions, how the pause review has done (review.mjs reviewerScore): how often she agreed with it and, for
 *      the rows she kept running, whether it was right 60 days on. A review she keeps overruling is a review to change.
 *
 * It reads only. It never moves a tool's status, because that status is the owner's to move (tool_suggestions, 0194:
 * "Hers to move, always"); the block asks the question and the owner answers it on the Tools page. Whether an adopted
 * tool saved time is the owner's to say: the run and cost log (run-log.mjs) counts duty runs, not a tool's time saved, so the line says so plainly.
 *
 * Every part is read or says "not read: <why>", never a quiet zero. RULE 0: prints `OUTPUT <n> parts read (<m> not read)`.
 * Nothing read at all is NAMED STOP [WEEKLY_LEARN_NOTHING_READ].
 *
 *   node scripts/ops/weekly-learn.mjs [--dry]
 */
import { fileURLToPath } from "node:url";
import { SCORE_STALE_DAYS } from "../../src/shared/boss/agents/measured.mjs";
import { reviewerScore } from "../../src/shared/boss/scorecard/review.mjs";
import { addDays as addDay, centralDay } from "../../src/shared/boss/scorecard/scorecard.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

export const SECTION = "weekly_learn";
export const TITLE = "🔁 Simone's weekly learn";
const DAY = 86_400_000;
const MAX_EACH = 3;
export const SCORE_COMMAND = "npm run vault:run -- node scripts/ops/agent-tests/score.mjs";

export class Stop extends Error { constructor(code, s, exit = 2) { super(`NAMED STOP [${code}] ${s}`); this.exit = exit; } }

/**
 * Per duty, last week's runs: `{ worked: [{name, owner, outputs, metric}], missed: [{name, owner, why}] }`. Pure.
 * A duty "worked" when at least one run was ok and made something; it "missed" when every run failed or made nothing,
 * except a check-only duty (output floor 0) that ran clean, which is `clean`: nothing found is its right answer.
 */
export function sortDuties(rows = []) {
  const by = new Map();
  for (const r of rows) {
    if (!r?.duty_id) continue;
    const d = by.get(r.duty_id) ?? { name: r.name || r.duty_id, owner: r.owner || null, metric: r.output_metric || null, checkOnly: r.output_floor === 0, ok: 0, failed: 0, outputs: 0, reason: null };
    if (r.outcome === "ok") { d.ok++; d.outputs += Number(r.output_count) || 0; }
    else { d.failed++; d.reason = d.reason ?? (r.reason ? String(r.reason).slice(0, 80) : null); }
    by.set(r.duty_id, d);
  }
  const all = [...by.values()];
  // A check-only duty (output floor 0, migration 0350: finding nothing is normal) that ran without failing is clean.
  const clean = all.filter((d) => d.checkOnly && d.ok && !d.failed && d.outputs === 0);
  const worked = all.filter((d) => d.ok && d.outputs > 0).sort((a, b) => b.outputs - a.outputs || a.name.localeCompare(b.name));
  const missed = all.filter((d) => !(d.ok && d.outputs > 0) && !clean.includes(d)).sort((a, b) => b.failed - a.failed || a.name.localeCompare(b.name))
    .map((d) => ({ ...d, why: d.failed && !d.ok ? `failed ${d.failed} of ${d.failed} runs${d.reason ? ` (${d.reason})` : ""}` : d.failed ? `failed ${d.failed} of ${d.ok + d.failed} runs, and the ok runs made nothing` : "ran but made nothing" }));
  return { worked, missed, clean };
}

const who = (d) => (d.owner ? `${d.owner}: ` : "");

/**
 * Part 6 from each owing seat's latest score row `{ name, ok, total, scored_at }` (no score: ok/total/scored_at null).
 * Returns the one line, or null when there is no owing seat to report on. Pure.
 */
export function testSetLine(seats = [], now = Date.now()) {
  if (!seats.length) return null;
  const trouble = [];
  let oldest = 0;
  for (const s of seats) {
    const name = s.name || s.id || "a seat";
    if (!Number.isFinite(Number(s.scored_at)) || s.scored_at === null || !Number(s.total)) { trouble.push(`${name}, never scored`); continue; }
    const days = Math.floor((now - Number(s.scored_at)) / DAY);
    oldest = Math.max(oldest, days);
    if (Number(s.ok) < Number(s.total)) trouble.push(`${name}, ${s.ok} of ${s.total} passed`);
    else if (days > SCORE_STALE_DAYS) trouble.push(`${name}, last scored ${days} days ago`);
  }
  if (!trouble.length) return `Agent test sets: ${seats.length === 1 ? "the 1 seat passes its" : `all ${seats.length} seats pass their`} brief-gate self-test (oldest score ${oldest} days).`;
  return `Agent test sets to re-score or fix: ${trouble.slice(0, MAX_EACH).join("; ")}${trouble.length > MAX_EACH ? `, and ${trouble.length - MAX_EACH} more` : ""}. On the Mac: ${SCORE_COMMAND}`;
}

/**
 * Part 7 from last week's corrections, one row per agent and kind: `{ agent, kind, n }`. Returns the one line. Pure.
 * Counts only, never a note's words.
 */
export function correctionsLine(rows = []) {
  const byAgent = new Map();
  const repeats = [];
  let total = 0;
  for (const r of rows) {
    const n = Number(r?.n) || 0;
    if (!n) continue;
    const agent = r.agent || "an agent";
    total += n;
    byAgent.set(agent, (byAgent.get(agent) ?? 0) + n);
    if (n >= 2) repeats.push({ agent, kind: r.kind || "note", n });
  }
  if (!total) return "Your corrections last week: none.";
  const agents = [...byAgent].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shown = agents.slice(0, MAX_EACH).map(([a, n]) => `${a} ${n}`).join(", ") + (agents.length > MAX_EACH ? `, and ${agents.length - MAX_EACH} more` : "");
  let line = `Your corrections last week: ${total} (${shown}).`;
  if (repeats.length) {
    repeats.sort((a, b) => b.n - a.n || a.agent.localeCompare(b.agent) || a.kind.localeCompare(b.kind));
    line += ` Same kind twice or more: ${repeats.slice(0, MAX_EACH).map((r) => `${r.agent} ${r.kind} (${r.n})`).join("; ")}${repeats.length > MAX_EACH ? `, and ${repeats.length - MAX_EACH} more` : ""}; make each a rule, a check or a test so it is not corrected again.`;
  }
  return line;
}

/**
 * The block's lines from what was read. Each input is an array, or null with its `<part>Error`. Pure.
 * Returns `{ lines, read, unread }`.
 */
export function learnLines({ duties = null, dutiesError = null, bets = null, betsError = null, trying = null, tryingError = null, adopted = null, adoptedError = null, scores = null, scoresError = null, corrections = null, correctionsError = null, scorecard = null, scorecardError = null, now = Date.now() } = {}) {
  const lines = [];
  let read = 0, unread = 0;
  if (duties) {
    read++;
    const { worked, missed, clean } = sortDuties(duties);
    if (!worked.length && !missed.length && !clean.length) lines.push("What worked: no duty ran last week.");
    else {
      lines.push(worked.length
        ? `What worked: ${worked.slice(0, MAX_EACH).map((d) => `${who(d)}${d.name} (${d.outputs}${d.metric ? ` ${d.metric}` : " made"})`).join("; ")}${worked.length > MAX_EACH ? `, and ${worked.length - MAX_EACH} more` : ""}.`
        : "What worked: no duty made anything last week.");
      if (clean.length) lines.push(`Checks that ran clean and found nothing to do: ${clean.length}.`);
      if (missed.length) lines.push(`What did not: ${missed.slice(0, MAX_EACH).map((d) => `${who(d)}${d.name}, ${d.why}`).join("; ")}${missed.length > MAX_EACH ? `, and ${missed.length - MAX_EACH} more` : ""}.`);
    }
  } else { unread++; lines.push(`What worked: not read (${dutiesError ?? "no answer"}).`); }

  if (bets) {
    read++;
    lines.push(bets.length
      ? `Bets judged: ${bets.slice(0, MAX_EACH).map((b) => `${b.business} ${b.channel}, ${b.verdict}${b.lesson ? ` (${String(b.lesson).slice(0, 90)})` : ""}`).join("; ")}.`
      : "Bets judged: none this week.");
  } else { unread++; lines.push(`Bets judged: not read (${betsError ?? "no answer"}).`); }

  if (trying) {
    read++;
    if (trying.length) lines.push(`On trial a week or more, keep or drop on the Tools page: ${trying.slice(0, MAX_EACH).map((t) => t.name).join(", ")}${trying.length > MAX_EACH ? `, and ${trying.length - MAX_EACH} more` : ""}.`);
  } else { unread++; lines.push(`Ideas on trial: not read (${tryingError ?? "no answer"}).`); }

  if (adopted) {
    read++;
    if (adopted.length) lines.push(`Adopted a week ago, did it help? ${adopted.slice(0, MAX_EACH).map((t) => t.name).join(", ")}. Whether it saved time is yours to say: the run log counts duty runs, not time saved.`);
  } else { unread++; lines.push(`A week later: not read (${adoptedError ?? "no answer"}).`); }

  if (scores) {
    read++;
    const line = testSetLine(scores, now);
    if (line) lines.push(line);
  } else { unread++; lines.push(`Agent test sets: not read (${scoresError ?? "no answer"}).`); }

  if (corrections) { read++; lines.push(correctionsLine(corrections)); }
  else { unread++; lines.push(`Your corrections: not read (${correctionsError ?? "no answer"}).`); }

  if (scorecard) { read++; lines.push(...scorecardLines(scorecard, now)); }
  else { unread++; lines.push(`Scorecard lessons: not read (${scorecardError ?? "no answer"}).`); }

  return { lines, read, unread };
}

/**
 * Part 8 from the Scorecard's stored state (`{ rows: { id: { record } } }`): the lessons written in the last 7 days, and
 * the pause review's record once it has 10 decisions. Pure.
 */
export function scorecardLines(state, now = Date.now()) {
  const today = centralDay(now);
  const since = addDay(today, -7);
  const lessons = Object.values(state?.rows ?? {}).flatMap((r) => r?.record?.lessons ?? []).filter((l) => l?.on && l.on >= since);
  const lines = [lessons.length
    ? `Scorecard lessons: ${lessons.slice(0, MAX_EACH).map((l) => `${l.channelLabel ?? l.channel}, version B ${l.worked ? "worked" : "did not lift it"}${l.attributable === false ? " (more than one change, so the cause is not known)" : ""}`).join("; ")}${lessons.length > MAX_EACH ? `, and ${lessons.length - MAX_EACH} more` : ""}.`
    : "Scorecard lessons: no version B was judged this week."];
  const score = reviewerScore(state?.rows ?? {}, today);
  if (score.line) lines.push(score.line);
  return lines;
}

/** Reads the seven parts from the production database `boss-os` with the cloud runner's Cloudflare token (as noelle-daily.mjs does). */
export async function readAll({ env = process.env, now = Date.now(), fetchImpl = fetch } = {}) {
  const { d1Query, macContext } = await import("./lib/scorecard-readers.mjs");
  const mctx = { ...macContext({ env, now }), fetch: fetchImpl };
  const weekAgo = now - 7 * DAY, twoWeeksAgo = now - 14 * DAY;
  const part = async (sql) => {
    try { return { rows: await d1Query(mctx, "boss-os", sql) }; } catch (e) { return { error: String(e?.message ?? e).slice(0, 160) }; }
  };
  const [d, b, t, a, sc, c, card] = await Promise.all([
    part(`SELECT r.duty_id, r.outcome, r.output_count, r.output_metric, r.reason, s.name, s.output_floor, e.name AS owner
            FROM duty_runs r JOIN standing_duties s ON s.id = r.duty_id LEFT JOIN employees e ON e.id = s.employee_id
           WHERE r.finished_at >= ${weekAgo} AND s.removed_at IS NULL`),
    part(`SELECT business, channel, verdict, lesson FROM growth_bets WHERE judged_at >= ${weekAgo} ORDER BY judged_at DESC LIMIT 10`),
    part(`SELECT name FROM tool_suggestions WHERE status = 'trying' AND COALESCE(status_changed_at, updated_at) <= ${weekAgo} ORDER BY COALESCE(status_changed_at, updated_at) LIMIT 10`),
    part(`SELECT name FROM tool_suggestions WHERE status = 'adopted' AND status_changed_at > ${twoWeeksAgo} AND status_changed_at <= ${weekAgo} ORDER BY status_changed_at LIMIT 10`),
    part(`SELECT e.id, e.name, s.ok, s.total, s.scored_at FROM employees e
            LEFT JOIN agent_test_scores s ON s.id = (SELECT x.id FROM agent_test_scores x WHERE x.employee_id = e.id ORDER BY x.scored_at DESC LIMIT 1)
           WHERE e.owes IS NOT NULL AND COALESCE(e.status, '') <> 'retired' ORDER BY e.name`),
    part(`SELECT COALESCE(e.name, r.agent) AS agent, r.kind, COUNT(*) AS n FROM owner_rewrite_reasons r
            LEFT JOIN employees e ON e.id = r.agent
           WHERE r.created_at >= ${weekAgo} GROUP BY COALESCE(e.name, r.agent), r.kind`),
    part(`SELECT value FROM settings WHERE key = 'scorecard_state'`),
  ]);
  let scorecard = null, scorecardError = card.error ?? null;
  if (card.rows) {
    try { scorecard = card.rows[0]?.value ? JSON.parse(card.rows[0].value) : { rows: {} }; }
    catch (e) { scorecardError = `the stored Scorecard is not JSON (${String(e?.message ?? e).slice(0, 80)})`; }
  }
  return {
    duties: d.rows ?? null, dutiesError: d.error ?? null,
    bets: b.rows ?? null, betsError: b.error ?? null,
    trying: t.rows ?? null, tryingError: t.error ?? null,
    adopted: a.rows ?? null, adoptedError: a.error ?? null,
    scores: sc.rows ?? null, scoresError: sc.error ?? null,
    corrections: c.rows ?? null, correctionsError: c.error ?? null,
    scorecard, scorecardError,
  };
}

export async function run({ env = process.env, now = Date.now(), fetchImpl = fetch, dry = false, reads = readAll, write } = {}) {
  const got = await reads({ env, now, fetchImpl });
  const out = learnLines({ ...got, now });
  if (!out.read) throw new Stop("WEEKLY_LEARN_NOTHING_READ", `not one of the ${out.unread} parts could be read`);
  if (!dry) {
    const writer = write ?? (await import("../../src/shared/boss/mail/morning.mjs")).writeMorningSection;
    writer(SECTION, { title: TITLE, lines: out.lines }, { now });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run({ dry: process.argv.includes("--dry") }).then((r) => {
    for (const l of r.lines) console.log(l);
    console.log(owedLines(r.read + r.unread, "parts read"));
    console.log(`OUTPUT ${r.read} parts read (${r.unread} not read)`);
  }, (e) => { console.error(String(e?.message ?? e)); process.exit(e?.exit ?? 1); });
}
