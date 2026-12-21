import type { Env } from "../env";
import { dayIdInZone, wallClock } from "../../../shared/boss/timezone";
import { DIVINE_9_GOALS, DIVINE_9_GOAL_DEADLINE, DIVINE_9_GOAL_MONTHLY_USD } from "../../../shared/boss/scorecard/businessGoals.mjs";
import { LAWS, COMMITMENTS, coachingFocus } from "../today/faculty";
import { LINES, type LapseTier } from "./lines";
import { stillGroups } from "../../../shared/boss/mail/morningVerdict.mjs";

/**
 * THE TOUGH-LOVE EMAIL (owner, 31 Oct 2026, and 21 Dec 2026: "when i miss the morning gates and stuff i feel like that
 * neds to be in the morning email in ablock like it is but also it warrants a separte email motivating me with tough love").
 * The later words win over 13 Nov's "no separate nag email", for missed morning gates only.
 *
 * THE LADDER counts mornings since the last MORNING GATE she closed; opening the app or a coach talk does not stop it.
 *   day 1       the first missed morning: a reset
 *   day 2       firm      ·  day 4  tough love  ·  day 7 and every 3 days (7, 10, 13 …) a hard truth
 * Mid-morning Central, once a day at most, never at night, and never once today's gate is closed. The same count is the
 * block in Simone's morning email (GET /practice/lapse-line), so the two can never disagree.
 *
 * NOTHING SAID IS STORED. `practice_engagement` holds a day, a kind and two times. Coaching is LOCAL_ONLY (migration 0177).
 * Pinned by `tests/boss/practiceLapse.test.ts`.
 */

/**
 * Where the count starts when no morning gate has been closed since: the last day she was in Boss OS before this email
 * existed, so it carries on the number her morning email was already showing instead of reaching back months.
 */
export const GATE_COUNT_FROM = "2026-12-12";
export const LAPSE_FROM_HOUR = 10; // mid-morning, Central
export const LAPSE_UNTIL_HOUR = 21; // a Mac that slept through 10:00 still sends the same day, never at night
export const MIDDAY_FROM_HOUR = 12;
export const MIDDAY_UNTIL_HOUR = 15;
export const HARD_REPEAT_DAYS = 3;

export function lapseTier(streakDays: number): LapseTier | null {
  if (streakDays === 1) return "first";
  if (streakDays === 2) return "firm";
  if (streakDays === 4) return "tough";
  if (streakDays >= 7 && (streakDays - 7) % HARD_REPEAT_DAYS === 0) return "hard";
  return null;
}

/** Whole Central calendar days between two day ids (YYYY-MM-DD). */
export function daysBetween(fromDay: string, toDay: string): number {
  const a = Date.UTC(+fromDay.slice(0, 4), +fromDay.slice(5, 7) - 1, +fromDay.slice(8, 10));
  const b = Date.UTC(+toDay.slice(0, 4), +toDay.slice(5, 7) - 1, +toDay.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/** A stable small number for a day, so the bank rotates by day rather than at random. */
function dayIndex(day: string): number {
  return Math.round(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86_400_000);
}

/** Her own words for each rung: the laws about missing and restarting first, then her standards. */
const QUOTE_POOL: Record<LapseTier, { label: string; text: string }[]> = (() => {
  const law = (n: number) => {
    const l = LAWS.find((x) => x.n === n)!;
    return { label: `Law ${l.n}, ${l.title}`, text: l.text };
  };
  const commit = (title: string) => {
    const c = COMMITMENTS.find((x) => x.title === title)!;
    return { label: `Your contract, ${c.title}`, text: c.text[0]!.toUpperCase() + c.text.slice(1) };
  };
  return {
    first: [law(2), commit("Self-command"), law(1), commit("Consistency")],
    firm: [law(1), commit("Consistency"), law(2), commit("Self-command")],
    tough: [law(10), commit("Discipline"), law(3), commit("Follow-through")],
    hard: [commit("A-player behavior"), law(6), law(1)],
  };
})();

export interface PracticeNotice {
  subject: string;
  happened: string;
  details: string[];
  /** Read as a letter: the lines first, then the one thing to do. */
  letter?: boolean;
  decide: { title: string; body: string; buttons: { label: string; url: string }[] }[];
}

/** What is waiting on her, from the morning email as kept today. Null = not read, and then nothing is claimed. */
export interface Waiting { decide: number; owed: number; other?: number }

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const dayWords = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** Her own target, from the one goals file: never typed here. */
export const goalLine = () => `Your target: $${DIVINE_9_GOAL_MONTHLY_USD.toLocaleString("en-US")} a month from each of ${DIVINE_9_GOALS.filter((g) => g.group === "divine_9").length} businesses by ${dayWords(DIVINE_9_GOAL_DEADLINE)}. That date does not move when a morning is skipped.`;

/** The email for one rung of the ladder. Pure: the test reads it directly. */
export function lapseNotice(tier: LapseTier, streakDays: number, day: string, origin: string, waiting: Waiting | null = null): PracticeNotice {
  const i = dayIndex(day);
  const quotes = QUOTE_POOL[tier];
  const quote = quotes[i % quotes.length]!;
  const lines = LINES[tier];
  const line = lines[i % lines.length]!;
  const subject = {
    first: "You missed this morning's gate. It is still open.",
    firm: "Two mornings in a row. Today is the reset.",
    tough: `${streakDays} mornings. Some tough love.`,
    hard: `${streakDays} mornings without the gate. Plain truth, then a fresh start.`,
  }[tier];
  const owed = waiting && waiting.decide + waiting.owed + (waiting.other ?? 0) > 0
    ? `Waiting on you and nobody else: ${[waiting.decide ? count(waiting.decide, "decision", "decisions") : "", waiting.owed ? count(waiting.owed, "reply", "replies") : "", waiting.other ? count(waiting.other, "other thing", "other things") : ""].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1")}, in this morning's email.`
    : null;
  return {
    subject,
    happened: tier === "first" ? "This morning's gate is still open." : `${streakDays} mornings without closing the morning gate, counting today.`,
    letter: true,
    details: [line, goalLine(), ...(owed ? [owed] : []), `You wrote this (${quote.label}): "${quote.text}"`],
    decide: [{
      title: tier === "hard" ? "Today is day one again" : "One small thing, now",
      body: "Three slow breaths, then close the gate. No login needed: reply \"gate done\" to this email and it is ticked. I stop the moment it is.",
      buttons: [{ label: tier === "hard" ? "Start day one ›" : "Open the morning gate ›", url: `${origin}/?view=gate&gate=morning` }],
    }],
  };
}

/** The midday push: the morning's law, back at noon, with the Midday gate one tap away. */
export function middayNotice(law: { n: number; title: string; text: string }, origin: string): PracticeNotice {
  return {
    subject: `Midday: did you hold Law ${law.n}?`,
    happened: `Law ${law.n}, ${law.title}: "${law.text}"`,
    details: ["Water, one meal from your safe lane, two minutes standing, and one honest answer about the law."],
    decide: [{ title: "Your Midday gate", body: "Did you hold it today?", buttons: [{ label: "Open the Midday gate ›", url: `${origin}/?view=gate&gate=midday` }] }],
  };
}

// ─── Reading engagement ──────────────────────────────────────────────────────

/**
 * The last Central day she engaged, or null when nothing has ever been recorded. Engaging is one of
 * three things: an app open, a coach talk (that it happened, nothing more), a gate closed.
 */
export async function lastEngagedDay(env: Env): Promise<{ day: string | null; tracking: boolean }> {
  const [eng, gate] = await env.DB.batch([
    env.DB.prepare(`SELECT MAX(day_id) AS d, COUNT(*) AS n FROM practice_engagement`),
    env.DB.prepare(
      `SELECT MAX(id) AS d FROM days
        WHERE morning_completed_at IS NOT NULL OR midday_completed_at IS NOT NULL OR night_completed_at IS NOT NULL`,
    ),
  ]);
  const e = (eng?.results?.[0] ?? {}) as { d: string | null; n: number };
  const g = (gate?.results?.[0] ?? {}) as { d: string | null };
  const days = [e.d, g.d].filter((d): d is string => Boolean(d)).sort();
  return { day: days.length ? days[days.length - 1]! : null, tracking: (e.n ?? 0) > 0 };
}

/** The day her count runs from: the last morning gate she closed, never earlier than GATE_COUNT_FROM. */
export async function lastMorningGate(env: Env): Promise<string> {
  const r = await env.DB.prepare(`SELECT MAX(id) AS d FROM days WHERE morning_completed_at IS NOT NULL`).first<{ d: string | null }>();
  return r?.d && r.d > GATE_COUNT_FROM ? r.d : GATE_COUNT_FROM;
}

/** Whole mornings missed before today: today's own gate is not missed until the morning is over. */
export const missedMornings = (lastGate: string, today: string) => Math.max(0, daysBetween(lastGate, today) - 1);

/** How many cards and replies this morning's email left with her. Null when there is no kept morning for today. */
async function waitingToday(env: Env, today: string): Promise<Waiting | null> {
  const row = await env.DB.prepare(`SELECT json_array_length(payload, '$.decide') AS d, json_extract(payload, '$.still_yours') AS s FROM morning_digests WHERE day = ?`)
    .bind(today).first<{ d: number | null; s: string | null }>().catch(() => null);
  if (!row) return null;
  // Sorted by the morning email's own rule, so a failed payment or an invitation is never called a reply (21 Dec 2026).
  let rows: unknown[] = [];
  try { rows = JSON.parse(row.s ?? "[]") as unknown[]; } catch { return null; }
  const g = stillGroups(Array.isArray(rows) ? rows : []);
  return { decide: row.d ?? 0, owed: g.replies, other: g.other + g.paymentCount };
}

export async function recordEngagement(env: Env, kind: "app_open" | "coach_morning" | "coach_evening", now = Date.now()): Promise<void> {
  await env.DB
    .prepare(
      `INSERT INTO practice_engagement (day_id, kind, first_at, last_at) VALUES (?,?,?,?)
       ON CONFLICT(day_id, kind) DO UPDATE SET last_at = excluded.last_at`,
    )
    .bind(dayIdInZone(now), kind, now, now)
    .run();
}

// ─── What is due now ─────────────────────────────────────────────────────────

export interface DueNudge { day: string; kind: "lapse" | "midday" | "ancestral_urgent"; tier?: LapseTier; streak_days?: number; notice: PracticeNotice }

/** Claims a (day, kind) unless it was already SENT. A claim whose send failed is retried. */
async function claim(env: Env, day: string, kind: string, tier: string | null, streak: number | null, now: number): Promise<boolean> {
  await env.DB
    .prepare(`INSERT INTO practice_nudges (day, kind, tier, streak_days, claimed_at) VALUES (?,?,?,?,?) ON CONFLICT(day, kind) DO NOTHING`)
    .bind(day, kind, tier, streak, now)
    .run();
  const row = await env.DB.prepare(`SELECT sent_at FROM practice_nudges WHERE day = ? AND kind = ?`).bind(day, kind).first<{ sent_at: number | null }>();
  return !row?.sent_at;
}

export interface LapseVerdict { due: boolean; reason: string; tier?: LapseTier; streak_days?: number }

/** Pure: whether the ladder sends today, given the clock and the last morning gate she closed. */
export function lapseVerdict(now: number, lastGate: string): LapseVerdict {
  const today = dayIdInZone(now);
  const hour = wallClock(now).h;
  const streak = daysBetween(lastGate, today);
  if (streak <= 0) return { due: false, reason: "today's morning gate is closed", streak_days: 0 };
  const tier = lapseTier(streak);
  if (!tier) return { due: false, reason: `day ${streak} is not a rung of the ladder`, streak_days: streak };
  if (hour < LAPSE_FROM_HOUR || hour >= LAPSE_UNTIL_HOUR) return { due: false, reason: `outside ${LAPSE_FROM_HOUR}:00–${LAPSE_UNTIL_HOUR}:00 Central`, tier, streak_days: streak };
  return { due: true, reason: `day ${streak}: ${tier}`, tier, streak_days: streak };
}

export async function dueNudges(env: Env, origin: string, now = Date.now(), extra: (env: Env, now: number) => Promise<DueNudge[]> = async () => []): Promise<{ due: DueNudge[]; lines: string[] }> {
  const today = dayIdInZone(now);
  const due: DueNudge[] = [];
  const lines: string[] = [];

  const v = lapseVerdict(now, await lastMorningGate(env));
  // A rung day belongs to the tough-love email: the midday push stays quiet, sent already or not.
  const lapsing = Boolean(v.tier);
  if (v.due && v.tier && v.streak_days) {
    if (await claim(env, today, "lapse", v.tier, v.streak_days, now)) due.push({ day: today, kind: "lapse", tier: v.tier, streak_days: v.streak_days, notice: lapseNotice(v.tier, v.streak_days, today, origin, await waitingToday(env, today)) });
    else lines.push("lapse: already sent today");
  } else lines.push(`lapse: ${v.reason}`);
  const last = await lastEngagedDay(env);

  // THE MIDDAY PUSH: only on a day she is in the system (a lapse email already speaks for the day),
  // only while the Midday gate is open, once.
  const hour = wallClock(now).h;
  const streak = last.day ? daysBetween(last.day, today) : null;
  if (hour < MIDDAY_FROM_HOUR || hour >= MIDDAY_UNTIL_HOUR) lines.push("midday: not midday");
  else if (lapsing || streak === null || streak >= 2) lines.push("midday: she is lapsing; the ladder speaks instead");
  else {
    const day = await env.DB.prepare(`SELECT midday_completed_at, day_mode FROM days WHERE id = ?`).bind(today).first<{ midday_completed_at: number | null; day_mode: string | null }>();
    if (day?.midday_completed_at) lines.push("midday: the gate is closed");
    else {
      const focus = await coachingFocus(env, today, day?.day_mode ?? null);
      if (await claim(env, today, "midday", null, null, now)) due.push({ day: today, kind: "midday", notice: middayNotice(focus.law, origin) });
      else lines.push("midday: already sent today");
    }
  }

  for (const n of await extra(env, now)) {
    if (await claim(env, n.day, n.kind, null, null, now)) due.push(n);
    else lines.push(`${n.kind}: already sent today`);
  }
  return { due, lines };
}

export async function markNudgeSent(env: Env, day: string, kind: string, now = Date.now()): Promise<boolean> {
  const r = await env.DB.prepare(`UPDATE practice_nudges SET sent_at = ? WHERE day = ? AND kind = ? AND sent_at IS NULL`).bind(now, day, kind).run();
  return (r.meta?.changes ?? 0) > 0;
}
