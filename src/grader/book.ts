/**
 * THE GRADER'S MORNING (agents plan p0-grader). The book lives in the grader's own store, which no agent can write to.
 * Each OS is reached only through its `GraderDoor`; a door that fails leaves the agent red, never skipped.
 */
import {
  AGENTS, BASELINE_DAYS, FILE_FROM, FILE_UNTIL, GRADE_FROM, REPORT_ONLY_DAYS, NAMES,
  acceptMail, central, crossedSince, dayBefore, grade, overThreshold, summary,
  type Agent, type Grade, type Power, type Run, type Stats, type Turn,
} from "./grade";

/** The morning's result: the one line she reads, and each agent's own grade with its sentence. */
export interface Report {
  day: string;
  line: string;
  grades: (Grade & { text: string })[];
}

export interface Door {
  /** West Peek's door adds `stopped` (a partner's stop is on) and `failed` (the TESTs it could not do). */
  fileTest(test: { agent: Agent; day: string; nonce: string; word: string; broken?: boolean }): Promise<{ filed: boolean; off?: boolean; stopped?: boolean; failed?: Power[] }>;
  /** The text of each card the agent filed to a worker since the TEST card. West Peek's door adds `turn`. */
  evidence(test: { agent: Agent; day: string; nonce: string }): Promise<{ cards: string[]; turn?: Turn }>;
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
  /** West Peek OS's grader door. Without it Wren and Walker read "not checked yet". */
  wp?: Door;
  /** The switch of the phase that is landing now (23.4), e.g. "stopgaps_enabled". */
  phaseSwitch: string;
  /** "YYYY-MM-DD:agent": that morning the word is left out of that agent's fixture, so it must come out red. */
  forceRed?: string;
  random?: () => string;
}

interface Book {
  first?: string;
  /** The end of the 14 days every agent's baseline is read over, so one who joins later is measured on the same days. */
  baselineAt?: number;
  baseline?: Partial<Record<Agent, Stats>>;
  runs: Record<string, Run[]>;
  grades: Record<string, Grade[]>;
  over: Record<string, Partial<Record<Agent, boolean | null>>>;
}

const KEEP_DAYS = 30;
/** Nothing more to ask of this agent's OS this morning. */
const settled = (run: Run): boolean => Boolean(run.off) || (run.filed && !run.failed?.length);
const doorFor = (deps: Deps, agent: Agent): Door | undefined => (agent === "wren" || agent === "walker" ? deps.wp : deps.boss);
/** A mail writes only its own key, so a tick in the middle of a slow door call can never write over it. */
const ringKey = (day: string, agent: Agent) => `ring:${day}:${agent}`;
const load = async (store: Store): Promise<Book> => (await store.get<Book>("book")) ?? { runs: {}, grades: {}, over: {} };

const randomWord = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Each door is read on its own, so one system that is down never hides the other's records. null = neither was read. */
async function stats(deps: Deps, from: number, to: number): Promise<Partial<Record<Agent, Stats>> | null> {
  const doors = [deps.boss, deps.wp].filter((door): door is Door => Boolean(door));
  const read = await Promise.allSettled(doors.map(async (door) => door.stats(from, to)));
  for (const r of read) {
    if (r.status === "rejected") console.error("grader: run records not read", r.reason instanceof Error ? r.reason.message : String(r.reason));
  }
  const got = read.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  return got.length ? Object.assign({}, ...got) : null;
}

const noBaseline = (deps: Deps, book: Book): boolean => AGENTS.some((a) => doorFor(deps, a) && !book.baseline?.[a]);

/** Noon UTC on a day is that morning in Central, close to when it was filed. */
const morningOf = (day: string): number => Date.parse(`${day}T12:00:00Z`);

const forced = (deps: Deps, day: string, agent: Agent): boolean => deps.forceRed === `${day}:${agent}`;

async function fileMorning(deps: Deps, book: Book, day: string, now: number): Promise<void> {
  book.first ??= day;
  // Filled agent by agent: a door that was not there, or did not answer, is asked again until it has.
  if (noBaseline(deps, book)) {
    book.baselineAt ??= book.first === day ? now : morningOf(book.first);
    const read = await stats(deps, book.baselineAt - BASELINE_DAYS * 86_400_000, book.baselineAt);
    if (read) book.baseline = { ...read, ...book.baseline };
  }
  const runs = (book.runs[day] ??= AGENTS.map((agent) => ({
    agent, day, nonce: (deps.random ?? randomWord)(), word: (deps.random ?? randomWord)(), filed: false,
  })));
  // The nonces are saved before a card exists, so a mail that comes back at once is already known.
  await deps.store.put("book", book);
  for (const run of runs) {
    if (settled(run)) continue;
    const door = doorFor(deps, run.agent);
    run.none = !door;
    if (!door) continue;
    try {
      const broken = forced(deps, day, run.agent);
      const out = await door.fileTest({ agent: run.agent, day, nonce: run.nonce, word: run.word, ...(broken ? { broken } : {}) });
      run.down = false;
      run.drill = broken;
      run.stopped = out.stopped === true;
      // Only Noelle has an off switch. Any other agent called off is an agent that is down: red.
      if (out.off && run.agent === "noelle") run.off = true;
      // A later ask that files nothing never takes back an earlier filing.
      else if (out.filed === true) {
        run.filed = true;
        run.failed = out.failed;
      }
      await deps.store.put("book", book);
    } catch (error) {
      // A failed second ask leaves the first filing to be graded.
      if (!run.filed) run.down = true;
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
    let turn: Turn | undefined;
    if (run?.filed) {
      try {
        ({ cards, turn } = await doorFor(deps, agent)!.evidence({ agent, day, nonce: run.nonce }));
      } catch (error) {
        console.error(`grader: ${agent} evidence not read`, error instanceof Error ? error.message : String(error));
      }
    }
    // A morning never filed for an agent with no door is "not checked yet" too, not a fail.
    grades.push(!run && !doorFor(deps, agent) ? { agent, status: "none" } : grade(run, agent, cards, turn));
  }
  book.grades[day] = grades;

  const today = await stats(deps, now - 86_400_000, now);
  book.over[day] = Object.fromEntries(AGENTS.map((a) => [a, overThreshold(book.baseline?.[a], today?.[a])]));

  const reportOnly = !book.first || dayBefore(day, REPORT_ONLY_DAYS) < book.first;
  const notes: string[] = [];
  if (!today) notes.push("Run records were not read this morning, so the thresholds are unknown.");
  // Said per agent: one system's records can be read while the other's are not.
  const counted = grades.filter((g) => g.status !== "off" && g.status !== "none").map((g) => g.agent);
  // No TEST sends an agent mail and waits for it to arrive, so no line may read as if one had.
  if (counted.length) notes.push("Receiving mail is not tested yet.");
  const noBase = counted.filter((a) => !book.baseline?.[a]);
  if (noBase.length) notes.push(`No 14-day baseline yet: ${noBase.map((a) => NAMES[a]).join(", ")}.`);
  // Empty run records, or none for an agent, give no threshold: said, never read as "within".
  const unjudged = counted.filter((a) => book.over[day]![a] === null).map((a) => NAMES[a]);
  if (today && unjudged.length) notes.push(`Threshold unknown, no run records to judge: ${unjudged.join(", ")}.`);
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

/** One cron tick. Safe to run any number of times: a door is asked again only for what is not done, and a day is graded once. */
export async function tick(deps: Deps, now: number): Promise<void> {
  const { day, minute } = central(now);
  const book = await load(deps.store);
  if (minute >= FILE_FROM && minute < FILE_UNTIL) {
    if (!book.runs[day] || book.runs[day].some((r) => !settled(r)) || noBaseline(deps, book)) await fileMorning(deps, book, day, now);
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
