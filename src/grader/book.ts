/**
 * THE GRADER'S MORNING (agents plan p0-grader). The book lives in the grader's own store, which no agent can write to.
 * Each OS is reached only through its `GraderDoor`; a door that fails leaves the agent red, never skipped.
 */
import {
  AGENTS, BASELINE_DAYS, FILE_FROM, FILE_UNTIL, GRADE_FROM, REPORT_ONLY_DAYS, NAMES,
  acceptMail, central, crossedSince, dayBefore, grade, overThreshold, summary,
  type Agent, type Grade, type Run, type Stats,
} from "./grade";

/** The morning's result: the one line she reads, and each agent's own grade with its sentence. */
export interface Report {
  day: string;
  line: string;
  grades: (Grade & { text: string })[];
}

export interface Door {
  fileTest(test: { agent: Agent; day: string; nonce: string; word: string; broken?: boolean }): Promise<{ filed: boolean; off?: boolean }>;
  /** The text of each card the agent filed to a worker since the TEST card. */
  evidence(test: { agent: Agent; day: string; nonce: string }): Promise<{ cards: string[] }>;
  stats(fromMs: number, toMs: number): Promise<Partial<Record<Agent, Stats>>>;
}

/** Boss OS also keeps the grader's own run record (a dead grader is a missed duty) and takes Simone's cards. */
export interface BossDoor extends Door {
  report(run: Report): Promise<void>;
  regression(card: { key: string; text: string }): Promise<void>;
}

export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
}

export interface Deps {
  store: Store;
  boss: BossDoor;
  /** Absent until West Peek OS has its grader door: Wren and Walker read "not checked yet". */
  wp?: Door;
  /** The switch of the phase that is landing now (23.4), e.g. "stopgaps_enabled". */
  phaseSwitch: string;
  /** "YYYY-MM-DD:agent": that morning the word is left out of that agent's fixture, so it must come out red. */
  forceRed?: string;
  random?: () => string;
}

interface Book {
  first?: string;
  baseline?: Partial<Record<Agent, Stats>>;
  runs: Record<string, Run[]>;
  grades: Record<string, Grade[]>;
  over: Record<string, Partial<Record<Agent, boolean | null>>>;
}

const KEEP_DAYS = 30;
const doorFor = (deps: Deps, agent: Agent): Door | undefined => (agent === "wren" || agent === "walker" ? deps.wp : deps.boss);
/** A mail writes only its own key, so a tick in the middle of a slow door call can never write over it. */
const ringKey = (day: string, agent: Agent) => `ring:${day}:${agent}`;
const load = async (store: Store): Promise<Book> => (await store.get<Book>("book")) ?? { runs: {}, grades: {}, over: {} };

const randomWord = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function stats(deps: Deps, from: number, to: number): Promise<Partial<Record<Agent, Stats>> | null> {
  try {
    const [boss, wp] = await Promise.all([deps.boss.stats(from, to), deps.wp?.stats(from, to) ?? {}]);
    return { ...boss, ...wp };
  } catch (error) {
    console.error("grader: run records not read", error instanceof Error ? error.message : String(error));
    return null;
  }
}

const forced = (deps: Deps, day: string, agent: Agent): boolean => deps.forceRed === `${day}:${agent}`;

async function fileMorning(deps: Deps, book: Book, day: string, now: number): Promise<void> {
  book.first ??= day;
  book.baseline ??= (await stats(deps, now - BASELINE_DAYS * 86_400_000, now)) ?? undefined;
  const runs = (book.runs[day] ??= AGENTS.map((agent) => ({
    agent, day, nonce: (deps.random ?? randomWord)(), word: (deps.random ?? randomWord)(), filed: false,
  })));
  // The nonces are saved before a card exists, so a mail that comes back at once is already known.
  await deps.store.put("book", book);
  for (const run of runs) {
    if (run.filed || run.off) continue;
    const door = doorFor(deps, run.agent);
    run.none = !door;
    if (!door) continue;
    try {
      const broken = forced(deps, day, run.agent);
      const out = await door.fileTest({ agent: run.agent, day, nonce: run.nonce, word: run.word, ...(broken ? { broken } : {}) });
      run.down = false;
      run.drill = broken;
      // Only Noelle has an off switch. Any other agent called off is an agent that is down: red.
      if (out.off && run.agent === "noelle") run.off = true;
      else run.filed = out.filed === true;
      await deps.store.put("book", book);
    } catch (error) {
      run.down = true;
      await deps.store.put("book", book);
      console.error(`grader: ${run.agent} TEST not filed`, error instanceof Error ? error.message : String(error));
    }
  }
  // "No door" is kept too, or the grading tick would read those agents as a fail.
  await deps.store.put("book", book);
}

async function gradeMorning(deps: Deps, book: Book, day: string, now: number): Promise<void> {
  const runs = book.runs[day] ?? [];
  for (const run of runs) run.ring = await deps.store.get<Run["ring"]>(ringKey(day, run.agent));
  const grades: Grade[] = [];
  for (const agent of AGENTS) {
    const run = runs.find((r) => r.agent === agent);
    let cards: string[] | null = null;
    if (run?.filed) {
      try {
        cards = (await doorFor(deps, agent)!.evidence({ agent, day, nonce: run.nonce })).cards;
      } catch (error) {
        console.error(`grader: ${agent} evidence not read`, error instanceof Error ? error.message : String(error));
      }
    }
    // A morning never filed for an agent with no door is "not checked yet" too, not a fail.
    grades.push(!run && !doorFor(deps, agent) ? { agent, status: "none" } : grade(run, agent, cards));
  }
  book.grades[day] = grades;

  const today = await stats(deps, now - 86_400_000, now);
  book.over[day] = Object.fromEntries(AGENTS.map((a) => [a, overThreshold(book.baseline?.[a], today?.[a])]));

  const reportOnly = !book.first || dayBefore(day, REPORT_ONLY_DAYS) < book.first;
  const notes: string[] = [];
  if (!today) notes.push("Run records were not read this morning, so the thresholds are unknown.");
  if (!book.baseline) notes.push("No 14-day baseline yet: run records could not be read.");
  // Empty run records, or none for an agent, give no threshold: said, never read as "within".
  const unjudged = grades.filter((g) => g.status !== "off" && g.status !== "none" && book.over[day]![g.agent] === null).map((g) => NAMES[g.agent]);
  if (today && book.baseline && unjudged.length) notes.push(`Threshold unknown, no run records to judge: ${unjudged.join(", ")}.`);
  for (const agent of AGENTS) {
    const since = crossedSince(book.over, agent, day);
    if (!since) continue;
    const text = `TEST-grader threshold crossed: ${NAMES[agent]}'s failure rate or overdue count has been over the 14-day baseline since ${since}. `
      + `Switch for this phase: ${deps.phaseSwitch}. Check it and flip the switch if the phase caused it.`;
    if (reportOnly) notes.push(`${NAMES[agent]} is over the threshold since ${since} (report only).`);
    else {
      await deps.boss.regression({ key: `grader:${agent}:${deps.phaseSwitch}:${since}`, text });
      notes.push(`${NAMES[agent]} is over the threshold since ${since}: card filed to Simone (${deps.phaseSwitch}).`);
    }
  }
  // A failed report throws before the day is saved as graded, so the next tick tries again.
  await deps.boss.report({
    day,
    line: [summary(book.grades, day), ...notes].join(" "),
    grades: grades.map((g) => ({ ...g, text: summary({ [day]: [g] }, day) })),
  });

  const oldest = dayBefore(day, KEEP_DAYS);
  for (const old of Object.keys(book.runs).filter((k) => k < oldest)) {
    for (const agent of AGENTS) await deps.store.delete(ringKey(old, agent));
  }
  for (const part of [book.runs, book.grades, book.over] as Record<string, unknown>[]) {
    for (const key of Object.keys(part)) if (key < oldest) delete part[key];
  }
  await deps.store.put("book", book);
}

/** One cron tick. Safe to run any number of times: a day is filed once per agent and graded once. */
export async function tick(deps: Deps, now: number): Promise<void> {
  const { day, minute } = central(now);
  const book = await load(deps.store);
  if (minute >= FILE_FROM && minute < FILE_UNTIL) {
    if (!book.runs[day] || book.runs[day].some((r) => !r.filed && !r.off) || !book.baseline) await fileMorning(deps, book, day, now);
    return;
  }
  // A morning whose filing window was missed still gets a report ("could not check"), once there was a first one.
  if (minute >= GRADE_FROM && book.first && !book.grades[day]) await gradeMorning(deps, book, day, now);
}

/** A TEST mail to the grader. Returns false (and keeps nothing) unless it is one of today's. */
export async function receive(store: Store, mail: { to: string; subject: string }, now: number): Promise<boolean> {
  const { day } = central(now);
  const runs = (await load(store)).runs[day] ?? [];
  const hit = acceptMail(mail, runs);
  if (!hit) return false;
  const key = ringKey(day, hit.agent);
  const seen = await store.get<NonNullable<Run["ring"]>>(key);
  await store.put(key, { at: seen?.at ?? now, word: hit.word || Boolean(seen?.word) });
  return true;
}
