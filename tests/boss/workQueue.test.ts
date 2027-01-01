import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { QUEUE_SETTING, dueAt, lateOf, parseDueAnswer, readQueue } from "../../src/worker/boss/queue/due";
import { admitTask } from "../../src/worker/boss/tasks/admit";
import { apiJson, row, all, insertTask } from "./helpers";

/**
 * THE WORK QUEUE (plan step 5): an owner, a boss and a due date on every item, and a late one reads late.
 * Off by default. A due date comes only from a date the ask names; unread never reads as on time.
 */

const BRIEF = JSON.stringify({
  asks: [], holds: [], questions: [], unclear: [],
  decision: { reply: "none", quote: "", answers: [], commands: [] }, kind: "research", risk: "low", outside: "",
});
/** One rung answers both the door's read and the due read; `asked` collects the due prompts it was sent. */
function model(due: string | Error): string[] {
  const asked: string[] = [];
  setFirstReadRungs([{
    id: "test-lane",
    call: async (prompt) => {
      if (!prompt.includes("<<<REQUEST")) return BRIEF;
      asked.push(prompt);
      if (due instanceof Error) throw due;
      return due;
    },
  }]);
  return asked;
}
const on = () => setSetting(env.DB, QUEUE_SETTING, "true");
const ASK = "Pull the gallery numbers together by June 12 2030";
const NAMED = JSON.stringify({ date: "2030-06-12", words: "by June 12 2030" });
const post = (title: string) => apiJson("/api/tasks", { method: "POST", body: { title } });
type Row = { boss_id: string | null; due_at: number | null; due_basis: string | null; ask_key: string | null };
const queued = (id: string) => row<Row>(`SELECT boss_id, due_at, due_basis, ask_key FROM tasks WHERE id = ?`, id);
const states = async (now = Date.now()) => {
  const q = await readQueue(env, now);
  if (!q.read) throw new Error(q.why);
  return new Map(q.items.map((i) => [i.id, i]));
};

afterEach(() => setFirstReadRungs(null));

describe("the switch is off", () => {
  it("writes no queue column, asks no model for a date, and files a repeat as it does today", async () => {
    const asked = model(NAMED);
    const a = await post(ASK);
    const b = await post(ASK);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(asked).toEqual([]);
    expect(await queued(a.body.data.task.id)).toEqual({ boss_id: null, due_at: null, due_basis: null, ask_key: null });
    expect(await readQueue(env)).toEqual({ read: false, why: "the queue is off" });
  });
});

describe("the door, switch on", () => {
  it("stamps a boss and a due time from the named date: one working day before, Central", async () => {
    await on();
    model(NAMED);
    const { body } = await post(ASK);
    expect(await queued(body.data.task.id)).toMatchObject({
      boss_id: "emp_chief", due_basis: "named", due_at: Date.parse("2030-06-12T04:59:00Z"), // Tue 11 June, 11:59 PM CDT
    });
  });

  it("says no date when the ask names none, and never makes one up", async () => {
    await on();
    model(JSON.stringify({ date: null, words: null }));
    const { body } = await post("Pull the gallery numbers together");
    expect(await queued(body.data.task.id)).toMatchObject({ due_at: null, due_basis: "no_date" });
    expect((await states()).get(body.data.task.id)?.state).toBe("no_date");
  });

  it.each([
    ["every lane is down", new Error("no lane")],
    ["the date is not one the ask names", JSON.stringify({ date: "2030-06-12", words: "next week" })],
  ])("reads not known when %s", async (_why, answer) => {
    await on();
    model(answer);
    const { body } = await post(ASK);
    expect(await queued(body.data.task.id)).toMatchObject({ due_at: null, due_basis: "not_read" });
    expect((await states()).get(body.data.task.id)?.state).toBe("not_known");
  });

  it("the same ask admitted twice is one row, until the first is closed", async () => {
    await on();
    model(NAMED);
    const a = await post(ASK);
    const b = await post(`  ${ASK.toUpperCase()} `);
    expect(b.body.data).toMatchObject({ created: false, task_id: a.body.data.task.id });
    expect(await all(`SELECT id FROM tasks WHERE ask_key IS NOT NULL`)).toHaveLength(1);
    await env.DB.prepare(`UPDATE tasks SET status = 'done' WHERE id = ?`).bind(a.body.data.task.id).run();
    expect((await post(ASK)).status).toBe(201);
  });

  it("a job's own title is not a deadline: no date is read, and a repeat is still filed", async () => {
    await on();
    const asked = model(NAMED);
    const a = await admitTask(env, { title: ASK });
    const b = await admitTask(env, { title: ASK });
    expect([a.created, b.created]).toEqual([true, true]);
    expect(asked).toEqual([]);
    expect(await queued(a.task_id!)).toMatchObject({ due_at: null, due_basis: "no_date" });
  });
});

describe("the due time", () => {
  const at = (iso: string) => Date.parse(iso);

  it("a site change asked two days out is due 4 hours before the named day ends; other work a working day before", () => {
    const asked = at("2027-12-29T19:46:00Z"); // Wed 29 Dec, 1:46 PM CST
    expect(dueAt("2027-12-31", asked, true)).toBe(at("2028-01-01T01:59:00Z")); // Fri 31 Dec, 7:59 PM CST
    expect(dueAt("2027-12-31", asked, false)).toBe(at("2027-12-31T05:59:00Z")); // Thu 30 Dec, 11:59 PM CST
  });

  it("keeps Central wall time across the spring clock change, and skips the weekend", () => {
    const asked = at("2027-03-01T15:00:00Z");
    expect(dueAt("2027-03-15", asked, false)).toBe(at("2027-03-13T05:59:00Z")); // Fri 12 Mar, 11:59 PM CST
    expect(dueAt("2027-03-14", asked, true)).toBe(at("2027-03-15T00:59:00Z")); // Sun 14 Mar, 7:59 PM CDT
  });

  it("is never before the ask: asked on the day itself it is due at that day's end", () => {
    expect(dueAt("2027-03-15", at("2027-03-15T15:00:00Z"), false)).toBe(at("2027-03-16T04:59:00Z"));
  });

  it("refuses a past day, a day that does not exist and words nobody wrote", () => {
    const asked = at("2027-01-05T15:00:00Z");
    const ask = "send it by March 2";
    const read = (date: string, words: string) => parseDueAnswer(JSON.stringify({ date, words }), ask, asked);
    expect(read("2027-03-02", "by March 2")).toEqual({ date: "2027-03-02" });
    expect(typeof read("2027-01-04", "by March 2")).toBe("string");
    expect(typeof read("2027-02-30", "by March 2")).toBe("string");
    expect(typeof read("2027-03-02", "by Friday")).toBe("string");
    expect(typeof parseDueAnswer("soon", ask, asked)).toBe("string");
  });
});

describe("the late result", () => {
  const now = Date.parse("2027-03-10T18:00:00Z"); // 10 Mar, noon Central

  it("reads late only past the due time; an old row with empty columns is not known, never on time", async () => {
    await on();
    const late = await insertTask({ title: "a" });
    const due = await insertTask({ title: "b" });
    const old = await insertTask({ title: "c" });
    await env.DB.prepare(`UPDATE tasks SET due_at = ?, due_basis = 'named' WHERE id = ?`).bind(now - 1, late).run();
    await env.DB.prepare(`UPDATE tasks SET due_at = ?, due_basis = 'named' WHERE id = ?`).bind(now, due).run();
    const got = await states(now);
    expect([late, due, old].map((id) => got.get(id)?.state)).toEqual(["late", "not_late", "not_known"]);
    expect(got.get(old)).toMatchObject({ boss: "emp_chief", due_day: null });
    expect(lateOf({}, now)).toBe("not_known");
  });

  it("folds in Open Loops where the rows are: late once the day has passed, parked rows left out", async () => {
    await on();
    const loop = (id: string, next: string | null, section = "not_finished") =>
      env.DB.prepare(
        `INSERT INTO owner_open_loops (id, title, finish_line, owner, next_date, business, section, created_at, updated_at)
         VALUES (?, ?, 'done', 'claude', ?, 'personal', ?, ?, ?)`,
      ).bind(id, id, next, section, now, now).run();
    await loop("olp_past", "2027-03-09");
    await loop("olp_today", "2027-03-10");
    await loop("olp_none", null);
    await loop("olp_parked", "2027-03-01", "parked");
    const got = await states(now);
    expect(["olp_past", "olp_today", "olp_none", "olp_parked"].map((id) => got.get(id)?.state))
      .toEqual(["late", "not_late", "no_date", undefined]);
    expect(await all(`SELECT id FROM tasks`)).toHaveLength(0);
  });

  it("a database that cannot be read is not known, never an empty list", async () => {
    await on();
    const DB = { prepare: (sql: string) => { if (sql.includes("FROM tasks")) throw new Error("D1 down"); return env.DB.prepare(sql); } };
    const q = await readQueue({ ...env, DB } as unknown as typeof env, now);
    expect(q).toMatchObject({ read: false });
    expect(q).not.toHaveProperty("items");
    // The whole database down is not "switched off".
    const down = { prepare: () => { throw new Error("D1 down"); } };
    expect(await readQueue({ ...env, DB: down } as unknown as typeof env, now)).toMatchObject({
      read: false, why: expect.stringContaining("could not be read"),
    });
  });
});
