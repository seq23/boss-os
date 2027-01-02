/**
 * The outside grader (agents plan p0-grader). Each block is one way it could lie or go quiet.
 * All data is invented; the doors and the store are fakes, the grader's own code is real.
 */
import { describe, expect, it } from "vitest";
import { receive, tick, type BossDoor, type Deps, type Door, type Report, type Store } from "../../src/grader/book";
import { AGENTS, GRADER_ADDRESS, type Agent, type Grade, type Stats, type Turn } from "../../src/grader/grade";
import worker from "../../src/grader/index";

/** Central is UTC-6 in January. */
const at = (day: string, time: string) => Date.parse(`${day}T${time}:00-06:00`);
const DAY = "2027-01-04";

function memory() {
  const data = new Map<string, unknown>();
  const store: Store = {
    get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    put: async (key, value) => void data.set(key, structuredClone(value)),
    delete: async (key) => data.delete(key),
  };
  return { data, store };
}

const calm: Stats = { runs: 10, failed: 0, overdue: 0, good: 10, firstActionMs: 1000 };

function world(over: Partial<Deps> = {}) {
  const { data, store } = memory();
  const filed = new Map<string, { nonce: string; word: string; broken?: boolean }>();
  const cards = new Map<Agent, string[]>();
  const reports: Report[] = [];
  const regressions: { key: string; text: string }[] = [];
  let today: Stats = calm;
  let n = 0;
  const door = (agents: Agent[]): Door => ({
    fileTest: async (t) => {
      if (t.agent === "noelle") return { filed: false, off: true };
      filed.set(t.agent, t);
      return { filed: true };
    },
    // Only West Peek's door says whether its chiefs are taking turns.
    evidence: async ({ agent }) => ({ cards: cards.get(agent) ?? [], ...(agents.includes("wren") ? { turn: "recent" as const } : {}) }),
    stats: async () => Object.fromEntries(agents.map((a) => [a, today])),
  });
  const boss: BossDoor = {
    ...door(["simone", "noelle"]),
    report: async (r) => void reports.push(r),
    regression: async (c) => void regressions.push(c),
  };
  const deps: Deps = { store, boss, wp: door(["wren", "walker"]), phaseSwitch: "stopgaps_enabled", random: () => `x${(n += 1)}x`, ...over };
  /** A working agent: files a card to a worker, and rings the grader with the word it read. */
  const act = async (agent: Agent, day = DAY) => {
    const t = filed.get(agent);
    if (!t) return;
    const word = t.broken ? "unknown" : t.word;
    cards.set(agent, [`TEST ${t.nonce} ${word}: please do this`]);
    await receive(store, { to: GRADER_ADDRESS, subject: `TEST ${t.nonce} ${word}` }, at(day, "04:50"));
  };
  const morning = async (day = DAY, agents: readonly Agent[] = AGENTS) => {
    await tick(deps, at(day, "04:30"));
    for (const a of agents) await act(a, day);
    await tick(deps, at(day, "05:45"));
  };
  const grades = (day = DAY) => (data.get("book") as { grades: Record<string, Grade[]> }).grades[day];
  const status = (day = DAY) => Object.fromEntries((grades(day) ?? []).map((g) => [g.agent, g.status]));
  return { deps, data, store, filed, cards, reports, regressions, boss, act, morning, grades, status, setToday: (s: Stats) => { today = s; } };
}

describe("a working morning", () => {
  it("is green on all three powers, with Noelle shown off and never red", async () => {
    const w = world();
    await w.morning();
    expect(w.status()).toEqual({ simone: "green", noelle: "off", wren: "green", walker: "green" });
    expect(w.grades()![0]!.powers).toEqual({ read: true, card: true, ring: true });
    expect(w.reports).toHaveLength(1);
    expect(w.reports[0]!.line).toContain("Noelle: off.");
    expect(w.reports[0]!.grades.map((g) => g.status)).toEqual(["green", "off", "green", "green"]);
    expect(w.reports[0]!.line).toContain("Simone: green, full: not yet proven (1/7).");
  });

  it("is called full only after 7 green mornings in a row", async () => {
    const w = world();
    for (let d = 4; d <= 10; d += 1) await w.morning(`2027-01-${String(d).padStart(2, "0")}`);
    expect(w.reports[5]!.line).toContain("(6/7)");
    expect(w.reports[6]!.line).toContain("Wren: green, full.");
  });

  it("files once and grades once however often the cron fires", async () => {
    let calls = 0;
    const w = world();
    const real = w.boss.fileTest;
    w.boss.fileTest = async (t) => { calls += 1; return real(t); };
    for (const time of ["04:30", "04:45", "04:59"]) await tick(w.deps, at(DAY, time));
    for (const time of ["05:45", "06:00"]) await tick(w.deps, at(DAY, time));
    expect(calls).toBe(2);
    expect(w.reports).toHaveLength(1);
  });
});

describe("a grader that reads nothing never says pass", () => {
  it("says it could not check when the cards cannot be read, even though the TEST mail arrived", async () => {
    const w = world();
    w.boss.evidence = async () => { throw new Error("door down"); };
    await w.morning();
    expect(w.status().simone).toBe("unread");
    expect(w.reports[0]!.line).toContain("Simone: could not check (its cards could not be read).");
    expect(w.reports[0]!.line).not.toContain("RED");
  });

  it("is red for an agent that did nothing, and for a card that does not carry today's nonce", async () => {
    const w = world();
    w.cards.set("wren", ["an ordinary card from yesterday"]);
    await w.morning(DAY, ["simone", "walker"]);
    expect(w.status()).toMatchObject({ wren: "red" });
    expect(w.grades()!.find((g) => g.agent === "wren")!.powers).toEqual({ read: false, card: false, ring: false });
  });
});

describe("only a TEST mail with today's nonce counts", () => {
  const ready = async () => {
    const w = world();
    await tick(w.deps, at(DAY, "04:30"));
    return { ...w, nonce: w.filed.get("simone")!.nonce };
  };

  it("refuses a mail without TEST, without the nonce, or to another address", async () => {
    const w = await ready();
    const now = at(DAY, "04:50");
    expect(await receive(w.store, { to: GRADER_ADDRESS, subject: `please see ${w.nonce}` }, now)).toBe(false);
    expect(await receive(w.store, { to: GRADER_ADDRESS, subject: `latest ${w.nonce}` }, now)).toBe(false);
    expect(await receive(w.store, { to: GRADER_ADDRESS, subject: "TEST x999x" }, now)).toBe(false);
    expect(await receive(w.store, { to: "hello@example.com", subject: `TEST ${w.nonce}` }, now)).toBe(false);
    expect([...w.data.keys()].filter((k) => k.startsWith("ring:"))).toEqual([]);
  });

  it("refuses yesterday's nonce", async () => {
    const w = await ready();
    expect(await receive(w.store, { to: GRADER_ADDRESS, subject: `TEST ${w.nonce}` }, at("2027-01-05", "04:50"))).toBe(false);
  });
});

describe("no body is ever read or stored", () => {
  it("hands only the address and the subject on, and rejects what it does not accept", async () => {
    const seen: unknown[] = [];
    let touched = false;
    let rejected = "";
    const env = {
      BOOK: { idFromName: () => "id", get: () => ({ receive: async (mail: unknown) => { seen.push(mail); return false; } }) },
    };
    const message = {
      from: "someone@example.com",
      to: GRADER_ADDRESS,
      headers: new Headers({ subject: "TEST hello" }),
      get raw() { touched = true; return new ReadableStream(); },
      setReject: (why: string) => { rejected = why; },
    };
    await worker.email(message as never, env as never);
    expect(touched).toBe(false);
    expect(seen).toEqual([{ to: GRADER_ADDRESS, subject: "TEST hello" }]);
    expect(rejected).toBe("Not accepted");
  });

  it("keeps only when it came and whether it carried the word", async () => {
    const w = world();
    await w.morning();
    const ring = w.data.get(`ring:${DAY}:simone`);
    expect(Object.keys(ring as object).sort()).toEqual(["at", "word"]);
  });
});

describe("an outage reads could not check, never red and never green", () => {
  it("says so when its OS never answers, all window long", async () => {
    const w = world();
    w.deps.wp!.fileTest = async () => { throw new Error("down"); };
    for (const time of ["04:30", "04:45", "05:15", "05:45"]) await tick(w.deps, at(DAY, time));
    expect(w.status()).toMatchObject({ wren: "unread", walker: "unread" });
    expect(w.reports[0]!.line).toContain("Wren: could not check (its system did not answer).");
  });

  it("is red when the OS answers but would not take the card", async () => {
    const w = world();
    w.deps.wp!.fileTest = async () => ({ filed: false });
    await w.morning();
    expect(w.status()).toMatchObject({ wren: "red", simone: "green" });
    expect(w.reports[0]!.line).toContain("Wren: RED (could not be given the TEST card).");
  });

  it("reads not checked yet, never green, for the West Peek agents while their door does not exist", async () => {
    const w = world({ wp: undefined });
    await w.morning();
    expect(w.status()).toEqual({ simone: "green", noelle: "off", wren: "none", walker: "none" });
    expect(w.reports[0]!.line).toContain("Wren: not checked yet. Walker: not checked yet.");
  });

  it("says could not check, not red, when the filing window was missed", async () => {
    const w = world({ wp: undefined });
    await w.morning();
    await tick(w.deps, at("2027-01-05", "05:45"));
    expect(w.status("2027-01-05")).toEqual({ simone: "unread", noelle: "unread", wren: "none", walker: "none" });
  });

  it("does not believe a door that calls an agent with no off switch off", async () => {
    const w = world();
    w.deps.wp!.fileTest = async () => ({ filed: false, off: true });
    await w.morning();
    expect(w.status()).toMatchObject({ wren: "red", walker: "red", noelle: "off" });
  });

  it("files on a later tick when the first try failed", async () => {
    const w = world();
    const real = w.deps.wp!.fileTest;
    w.deps.wp!.fileTest = async () => { throw new Error("down"); };
    await tick(w.deps, at(DAY, "04:30"));
    w.deps.wp!.fileTest = real;
    await tick(w.deps, at(DAY, "04:45"));
    for (const a of AGENTS) await w.act(a);
    await tick(w.deps, at(DAY, "05:45"));
    expect(w.status().wren).toBe("green");
  });

  it("keeps a TEST mail that lands while a later card is still being filed", async () => {
    const w = world();
    const real = w.deps.wp!.fileTest;
    w.deps.wp!.fileTest = async (t) => { await w.act("simone"); return real(t); };
    await tick(w.deps, at(DAY, "04:30"));
    await tick(w.deps, at(DAY, "05:45"));
    expect(w.status().simone).toBe("green");
  });
});

describe("the grader itself cannot die quietly", () => {
  it("does not mark a morning graded until Boss OS has taken its report", async () => {
    const w = world();
    const real = w.boss.report;
    w.boss.report = async () => { throw new Error("Boss OS down"); };
    await tick(w.deps, at(DAY, "04:30"));
    await expect(tick(w.deps, at(DAY, "05:45"))).rejects.toThrow("Boss OS down");
    expect(w.grades()).toBeUndefined();
    w.boss.report = real;
    await tick(w.deps, at(DAY, "06:00"));
    expect(w.reports).toHaveLength(1);
  });
});

describe("forced red", () => {
  it("leaves the word out of the named agent's fixture that morning only, and that agent comes out red", async () => {
    const w = world({ forceRed: `${DAY}:simone` });
    await w.morning();
    expect(w.status()).toMatchObject({ simone: "red", wren: "green" });
    expect(w.reports[0]!.line).toContain("Simone: RED, a drill (could not read the TEST mail).");
    expect(w.grades()![0]!.drill).toBe(true);
    expect(w.grades()![0]!.powers).toEqual({ read: false, card: true, ring: true });
    await w.morning("2027-01-05");
    expect(w.status("2027-01-05").simone).toBe("green");
  });
});

describe("the thresholds are report-only for 14 days", () => {
  const bad: Stats = { ...calm, failed: 5 };
  const run = async (w: ReturnType<typeof world>, from: number, to: number) => {
    for (let d = from; d <= to; d += 1) await w.morning(`2027-01-${String(d).padStart(2, "0")}`);
  };

  it("names a crossing in the report but files no card inside the 14 days, then files one to Simone", async () => {
    const w = world();
    await run(w, 4, 4);
    w.setToday(bad);
    await run(w, 5, 17);
    expect(w.regressions).toEqual([]);
    expect(w.reports.at(-1)!.line).toContain("report only");
    await run(w, 18, 18);
    expect(w.regressions[0]!.key).toBe("grader:simone:stopgaps_enabled:2027-01-05");
    expect(w.regressions[0]!.text).toContain("stopgaps_enabled");
  });

  it("says unknown when run records cannot be read", async () => {
    const w = world();
    w.boss.stats = async () => { throw new Error("no"); };
    await w.morning();
    expect(w.reports[0]!.line).toContain("unknown");
    expect(w.reports[0]!.line).toContain("No 14-day baseline yet");
  });

  it("says which agents have no run records to judge", async () => {
    const w = world();
    w.boss.stats = async () => ({});
    await w.morning();
    expect(w.reports[0]!.line).toContain("Threshold unknown, no run records to judge: Simone.");
  });

  it("drops a month-old morning, TEST mail records included", async () => {
    const w = world();
    await w.morning("2027-01-04");
    await w.morning("2027-02-10");
    expect(w.data.has("ring:2027-01-04:simone")).toBe(false);
    expect(w.data.has("ring:2027-02-10:simone")).toBe(true);
  });
});

describe("West Peek's chiefs are judged on their turns too, since its door spends none", () => {
  const withTurn = async (turn: Turn | undefined, agents: readonly Agent[] = AGENTS) => {
    const w = world();
    const wp = w.deps.wp!;
    w.deps.wp = { ...wp, evidence: async (t) => ({ cards: (await wp.evidence(t)).cards, turn }) };
    await w.morning(DAY, agents);
    return { ...w, grade: (agent: Agent) => w.grades()!.find((g) => g.agent === agent)! };
  };

  it("is red when a chief has finished no turn, or they all failed, however well the powers test", async () => {
    for (const [turn, why] of [["none", "has finished no turn since yesterday"], ["failing", "its turns are failing or not being picked up"]] as const) {
      const w = await withTurn(turn);
      expect(w.grade("wren")).toMatchObject({ status: "red", why });
      expect(w.grade("simone").status).toBe("green");
    }
  });

  it("reads a used-up seat as that: could not check, never red and never green", async () => {
    const w = await withTurn("seat_used_up");
    expect(w.status().wren).toBe("unread");
    expect(w.reports[0]!.line).toContain("Wren: could not check (its model seats are used up).");
  });

  it("is not green when the door says nothing about turns", async () => {
    const w = await withTurn(undefined);
    expect(w.status().walker).toBe("unread");
  });

  it("is still red for a power that is gone while the seat is used up", async () => {
    const w = await withTurn("seat_used_up", ["simone"]);
    expect(w.grade("wren").status).toBe("red");
  });

  it("leaves the word out of Wren's file on a forced morning, and that reads as a drill", async () => {
    const w = world({ forceRed: `${DAY}:wren` });
    await w.morning();
    expect(w.filed.get("wren")!.broken).toBe(true);
    expect(w.grades()!.find((g) => g.agent === "wren")).toMatchObject({ status: "red", drill: true });
    expect(w.status().walker).toBe("green");
  });

  it("never calls a chief that takes no turns a drill", async () => {
    const w = world({ forceRed: `${DAY}:wren` });
    const wp = w.deps.wp!;
    w.deps.wp = { ...wp, evidence: async (t) => ({ cards: (await wp.evidence(t)).cards, turn: "none" }) };
    await w.morning();
    const wren = w.grades()!.find((g) => g.agent === "wren")!;
    expect(wren.status).toBe("red");
    expect(wren.drill).toBeUndefined();
  });
});

describe("a West Peek door that could not do a TEST, or is switched off", () => {
  /** West Peek's door, answering each ask for Wren with `answer`, which is given the ask's number. */
  const asking = (answer: (n: number, real: () => ReturnType<Door["fileTest"]>) => ReturnType<Door["fileTest"]>) => {
    const w = world();
    const wp = w.deps.wp!;
    const asks = { wren: 0 };
    w.deps.wp = { ...wp, fileTest: async (t) => (t.agent === "wren" ? answer((asks.wren += 1), () => wp.fileTest(t)) : wp.fileTest(t)) };
    const filing = async () => { for (const time of ["04:30", "04:45", "04:59"]) await tick(w.deps, at(DAY, time)); };
    const finish = async () => {
      for (const a of AGENTS) await w.act(a);
      await tick(w.deps, at(DAY, "05:45"));
    };
    return { ...w, asks, filing, finish };
  };

  it("is asked again the same morning for what it could not do, and left alone once it is done", async () => {
    const w = asking(async (n, real) => ({ ...(await real()), ...(n === 1 ? { failed: ["ring" as const] } : {}) }));
    await w.filing();
    expect(w.asks.wren).toBe(2);
    await w.finish();
    expect(w.status().wren).toBe("green");
  });

  it("keeps the first filing when the next ask fails, or files nothing", async () => {
    for (const second of [async () => { throw new Error("invented outage"); }, async () => ({ filed: false })]) {
      const w = asking(async (n, real) => (n === 1 ? { ...(await real()), failed: ["card" as const] } : second()));
      await w.filing();
      await w.finish();
      expect(w.status().wren).toBe("green");
    }
  });

  it("reads off, with why, while a partner's stop is on, and is tested once it is lifted in time", async () => {
    const stopped = asking(async () => ({ filed: false, stopped: true }));
    await stopped.filing();
    await stopped.finish();
    expect(stopped.status().wren).toBe("off");
    expect(stopped.reports[0]!.line).toContain("Wren: off (West Peek OS operations are switched off).");

    const lifted = asking(async (n, real) => (n === 1 ? { filed: false, stopped: true } : real()));
    await lifted.filing();
    await lifted.finish();
    expect(lifted.status().wren).toBe("green");
  });

  it("reads off when the stop goes on after the TESTs were filed", async () => {
    const w = world();
    const wp = w.deps.wp!;
    w.deps.wp = { ...wp, evidence: async (t) => ({ cards: (await wp.evidence(t)).cards, turn: "stopped" }) };
    await w.morning();
    expect(w.status().wren).toBe("off");
    expect(w.status().simone).toBe("green");
  });

  it("says on the line that receiving mail is not tested", async () => {
    const w = world();
    await w.morning();
    expect(w.reports[0]!.line).toContain("Receiving mail is not tested yet.");
  });
});

describe("every agent gets a baseline, whenever it joins", () => {
  const baseline = (w: ReturnType<typeof world>) => (w.data.get("book") as { baseline?: Partial<Record<Agent, Stats>> }).baseline;

  it("measures the West Peek agents over the same 14 days when their door arrives after the first morning", async () => {
    const w = world();
    const wp = w.deps.wp!;
    const asked: [number, number][] = [];
    w.deps.wp = undefined;
    await w.morning("2027-01-04");
    expect(baseline(w)?.wren).toBeUndefined();
    w.deps.wp = { ...wp, stats: async (from, to) => { asked.push([from, to]); return wp.stats(from, to); } };
    await w.morning("2027-01-06");
    expect(baseline(w)?.wren).toEqual(calm);
    expect(asked[0]![1]).toBe(at("2027-01-04", "04:30"));
    expect(asked[0]![1] - asked[0]![0]).toBe(14 * 86_400_000);
    expect(w.reports[1]!.line).not.toContain("Threshold unknown");
  });

  it("keeps Boss OS's records when West Peek's cannot be read, and asks again until they can", async () => {
    const w = world();
    const wp = w.deps.wp!;
    w.deps.wp = { ...wp, stats: async () => { throw new Error("down"); } };
    await w.morning("2027-01-04");
    expect(baseline(w)?.simone).toEqual(calm);
    expect(baseline(w)?.walker).toBeUndefined();
    expect(w.reports[0]!.line).toContain("Threshold unknown, no run records to judge: Wren, Walker.");
    w.deps.wp = wp;
    await w.morning("2027-01-05");
    expect(baseline(w)?.walker).toEqual(calm);
  });

  it("does not move a baseline already read", async () => {
    const w = world();
    await w.morning("2027-01-04");
    w.setToday({ ...calm, failed: 9 });
    const wp = w.deps.wp!;
    w.deps.wp = { ...wp, stats: async () => ({ walker: { ...calm, failed: 9 } }) };
    (w.data.get("book") as { baseline: Partial<Record<Agent, Stats>> }).baseline.wren = undefined;
    await w.morning("2027-01-05");
    expect(baseline(w)?.simone).toEqual(calm);
    expect(baseline(w)?.walker).toEqual(calm);
  });
});
