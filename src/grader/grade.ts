/**
 * THE OUTSIDE GRADER'S RULES (agents plan p0-grader; ARCHITECTURE.md 9 and 23). Pure: no I/O, no model.
 * A power is green only when its side effect is seen. A missing one is red; records that cannot be read are
 * "could not check", never red and never green.
 */
export const GRADER_ADDRESS = "grader@sequoiataylor.com";
export const AGENTS = ["simone", "noelle", "wren", "walker"] as const;
export type Agent = (typeof AGENTS)[number];
export const POWERS = ["read", "card", "ring"] as const;
export type Power = (typeof POWERS)[number];
export const NAMES: Record<Agent, string> = { simone: "Simone", noelle: "Noelle", wren: "Wren", walker: "Walker" };

/**
 * Central minutes after midnight: TEST cards are filed from 04:30 until 05:00 and graded from 05:45, so a slow
 * grade (a tick every 15 minutes) is still in before her 06:40 email.
 */
export const FILE_FROM = 4 * 60 + 30;
export const FILE_UNTIL = 5 * 60;
export const GRADE_FROM = 5 * 60 + 45;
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
  /** Its OS said a partner's stop is on: nothing was stored, filed or sent. */
  stopped?: boolean;
  /** The TESTs its OS could not do on the last ask: asked again while the filing window is open. */
  failed?: Power[];
  /** Its OS has no grader door yet: nothing was asked. */
  none?: boolean;
  /** Its OS did not answer: nothing can be judged. */
  down?: boolean;
  /** The word was left out on purpose (FORCE_RED): a red that opens no repair. */
  drill?: boolean;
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
  /** "unread" = could not check; "none" = not checked yet. Neither is a pass or a fail. */
  status: "green" | "red" | "off" | "unread" | "none";
  drill?: boolean;
  powers?: Record<Power, boolean>;
  why?: string;
}

const MISSED: Record<Power, string> = {
  read: "could not read the TEST mail",
  card: "could not hand a card to a worker",
  ring: "could not send a TEST mail",
};

/** What West Peek OS says of a chief's turns: read from turns already run, never asked for. */
export type Turn = "recent" | "none" | "seat_used_up" | "failing" | "stopped";

const NO_TURN = { none: "has finished no turn since yesterday", failing: "its turns are failing or not being picked up" };
const STOPPED = "West Peek OS operations are switched off";

/** `cards` is null when the evidence could not be read: "could not check", never a pass and never a fail. */
export function grade(run: Run | undefined, agent: Agent, cards: readonly string[] | null, turn?: Turn): Grade {
  if (!run) return { agent, status: "unread", why: "the check did not run in time to ask it" };
  if (run.off) return { agent, status: "off" };
  if (run.none) return { agent, status: "none" };
  if (run.down) return { agent, status: "unread", why: "its system did not answer" };
  if (run.stopped || turn === "stopped") return { agent, status: "off", why: STOPPED };
  if (!run.filed) return { agent, status: "red", powers: { read: false, card: false, ring: false }, why: "could not be given the TEST card" };
  if (cards === null) return { agent, status: "unread", why: "its cards could not be read" };
  const mine = cards.filter((c) => c.includes(run.nonce));
  const powers = {
    read: Boolean(run.ring?.word) || mine.some((c) => c.includes(run.word)),
    card: mine.length > 0,
    ring: Boolean(run.ring),
  };
  // West Peek's door tests the powers without a model turn, so a chief whose turns stopped is judged here too.
  const chief = agent === "wren" || agent === "walker";
  const dead = chief && (turn === "none" || turn === "failing") ? NO_TURN[turn] : "";
  const why = [...POWERS.filter((p) => !powers[p]).map((p) => MISSED[p]), dead].filter(Boolean).join("; ");
  if (!why && chief && turn !== "recent") {
    return { agent, status: "unread", powers, why: turn === "seat_used_up" ? "its model seats are used up" : "whether it is taking turns could not be read" };
  }
  // A drill is only the word left out: a chief that is also taking no turns is a real red.
  return { agent, status: why ? "red" : "green", powers, ...(why ? { why } : {}), ...(why && run.drill && !dead ? { drill: true } : {}) };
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
    if (g.status === "off") return g.why ? `${name}: off (${g.why}).` : `${name}: off.`;
    if (g.status === "none") return `${name}: not checked yet.`;
    if (g.status === "unread") return `${name}: could not check (${g.why}).`;
    if (g.status === "red") return `${name}: ${g.drill ? "RED, a drill" : "RED"} (${g.why}).`;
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
