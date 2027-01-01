/**
 * THE OUTSIDE GRADER'S RULES (agents plan p0-grader; ARCHITECTURE.md 9 and 23). Pure: no I/O, no model.
 * A power is green only when its side effect is seen. Anything missing or unreadable is red, never grey.
 */
export const GRADER_ADDRESS = "grader@sequoiataylor.com";
export const AGENTS = ["simone", "noelle", "wren", "walker"] as const;
export type Agent = (typeof AGENTS)[number];
export const POWERS = ["read", "card", "ring"] as const;
export type Power = (typeof POWERS)[number];
export const NAMES: Record<Agent, string> = { simone: "Simone", noelle: "Noelle", wren: "Wren", walker: "Walker" };

/** Central minutes after midnight: TEST cards are filed from 05:15 until 06:15, graded from 06:45. */
export const FILE_FROM = 5 * 60 + 15;
export const FILE_UNTIL = 6 * 60 + 15;
export const GRADE_FROM = 6 * 60 + 45;
export const FULL_MORNINGS = 7;
export const REPORT_ONLY_DAYS = 14;
export const BASELINE_DAYS = 14;
const OVER_MORNINGS = 3;

export function central(now: number): { day: string; minute: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}

export const dayBefore = (day: string, n = 1): string => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export interface Run {
  agent: Agent;
  day: string;
  nonce: string;
  /** Written only into the fixture mail: seeing it in a side effect is the proof the mail was read. */
  word: string;
  /** The agent's OS took the TEST card. */
  filed: boolean;
  off?: boolean;
  /** The TEST mail the grader received itself: when, and whether it carried the word. Nothing else of the mail is kept. */
  ring?: { at: number; word: boolean };
}

/** A mail counts only when it is to the grader, says TEST in capitals and carries today's nonce. */
export function acceptMail(mail: { to: string; subject: string }, runs: readonly Run[]): { agent: Agent; word: boolean } | null {
  if (mail.to.trim().toLowerCase() !== GRADER_ADDRESS) return null;
  if (!/\bTEST\b/.test(mail.subject)) return null;
  const run = runs.find((r) => !r.off && r.nonce && mail.subject.includes(r.nonce));
  return run ? { agent: run.agent, word: mail.subject.includes(run.word) } : null;
}

export interface Grade {
  agent: Agent;
  status: "green" | "red" | "off";
  powers?: Record<Power, boolean>;
  why?: string;
}

const MISSED: Record<Power, string> = {
  read: "no sign the fixture mail was read",
  card: "no card to a worker",
  ring: "no TEST mail reached the grader",
};

/** `cards` is null when the evidence could not be read: that is red with its cause, never a pass. */
export function grade(run: Run | undefined, agent: Agent, cards: readonly string[] | null): Grade {
  if (run?.off) return { agent, status: "off" };
  if (!run?.filed) return { agent, status: "red", powers: { read: false, card: false, ring: false }, why: "the TEST card could not be filed" };
  const mine = (cards ?? []).filter((c) => c.includes(run.nonce));
  const powers = {
    read: Boolean(run.ring?.word) || mine.some((c) => c.includes(run.word)),
    card: mine.length > 0,
    ring: Boolean(run.ring),
  };
  const missed = POWERS.filter((p) => !powers[p]);
  const why = [
    ...(cards === null ? ["the cards could not be read"] : []),
    ...missed.map((p) => MISSED[p]),
  ].join("; ");
  return { agent, status: missed.length ? "red" : "green", powers, ...(why ? { why } : {}) };
}

/** Green mornings in a row ending on `day`. A missing morning breaks the run. */
export function greenInARow(days: Record<string, Grade[]>, agent: Agent, day: string): number {
  let n = 0;
  for (let d = day; days[d]?.find((g) => g.agent === agent)?.status === "green"; d = dayBefore(d)) n += 1;
  return n;
}

export function summary(days: Record<string, Grade[]>, day: string): string {
  return (days[day] ?? []).map((g) => {
    const name = NAMES[g.agent];
    if (g.status === "off") return `${name}: off.`;
    if (g.status === "red") return `${name}: RED (${g.why}).`;
    const n = greenInARow(days, g.agent, day);
    return `${name}: green, ${n >= FULL_MORNINGS ? "full" : `full: not yet proven (${n}/${FULL_MORNINGS})`}.`;
  }).join(" ");
}

export interface Stats { runs: number; failed: number; overdue: number; good: number; firstActionMs: number | null }

/** One morning against the baseline (23.4). null = cannot be judged (no runs, or not read): never "within". */
export function overThreshold(base: Stats | undefined, today: Stats | undefined): boolean | null {
  if (!base || !today || !today.runs || !base.runs) return null;
  const rise = today.failed / today.runs - base.failed / base.runs;
  return rise >= 0.1 - 1e-9 || today.overdue - base.overdue >= 2;
}

/** The first day of a three-morning crossing, or null. An unjudged morning ends the run. */
export function crossedSince(over: Record<string, Partial<Record<Agent, boolean | null>>>, agent: Agent, day: string): string | null {
  let n = 0;
  let d = day;
  while (over[d]?.[agent] === true) { n += 1; d = dayBefore(d); }
  return n >= OVER_MORNINGS ? dayBefore(day, n - 1) : null;
}
