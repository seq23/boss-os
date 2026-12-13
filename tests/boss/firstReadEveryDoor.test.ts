import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setFirstReadRungs, type Rung } from "../../src/worker/boss/intake/firstRead";
import { TASK_DOORS, classifyAtDoor } from "../../src/worker/boss/intake/taskRead";
import { fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { admitTask } from "../../src/worker/boss/tasks/admit";
import { openRuntimeTask } from "../../src/worker/boss/runtimes/run";
import { classify } from "../../src/worker/boss/intake/classify";
import { readLine } from "../../src/client/boss/lib/readLine";
import { apiJson, row, all } from "./helpers";

/**
 * THE FIRST READ READS EVERY DOOR, NOT MAIL ONLY (4 Dec 2026, her ask: "this needs to happen asap in boss os too").
 * Pinned:
 *   · Team → New task / the API, Simone's work list and a runtime's task are each read by the free ladder, and the
 *     row carries the model's kind, risk and audience (`input.first_read.by = FIRST_READ`);
 *   · every lane down: the task is STILL created, by the keyword table, and the reason is logged (never silent);
 *   · the read only tightens: a declared kind, risk or audience stands; a forged brief or verdict sent to the API is
 *     ignored;
 *   · every `INSERT INTO tasks` in src/ goes through `classifyAtDoor` (a new door cannot skip the read).
 */

const post = (path: string, body: unknown) => apiJson(path, { method: "POST", body });
const read = (o: { kind: string; risk: string; outside?: string; asks?: string[] }): string => JSON.stringify({
  asks: (o.asks ?? []).map((words) => ({ words, from: "her" })), holds: [], questions: [], unclear: [],
  decision: { reply: "none", quote: "", answers: [], commands: [] },
  kind: o.kind, risk: o.risk, outside: o.outside ?? "",
});
const rung = (id: string, answer: string | Error, seen?: string[]): Rung => ({
  id, call: async (prompt) => { seen?.push(prompt); if (answer instanceof Error) throw answer; return answer; },
});
const inputOf = (r: { input: string | null } | null) => JSON.parse(r?.input ?? "{}");

beforeEach(async () => {
  await env.DB.exec("DELETE FROM free_search_quota_days");
  await env.DB.exec("DELETE FROM system_events WHERE event = 'task_first_read'");
});
afterEach(() => setFirstReadRungs(null));

describe("Team → New task and the API: the first read sets kind, risk and audience", () => {
  it("a model's read decides the kind and tightens risk and audience, and says so on the task", async () => {
    const seen: string[] = [];
    const title = "Put together the spring show list and get it in front of the gallery buyers";
    setFirstReadRungs([rung("gemini-test", read({ kind: "research", risk: "high", outside: "get it in front of the gallery buyers" }), seen)]);
    const { status, body } = await post("/api/tasks", { title });
    expect(status).toBe(201);
    const t = await row<{ intake_kind: string; risk: string; audience: string; input: string }>(`SELECT intake_kind, risk, audience, input FROM tasks WHERE id = ?`, body.data.task.id);
    expect(t?.intake_kind).toBe("research");
    expect(t?.risk).toBe("high");
    expect(t?.audience).toBe("external");
    expect(inputOf(t).first_read).toMatchObject({ by: "FIRST_READ", reader: "gemini-test", kind: "research", risk: "high", audience: "external" });
    expect(body.data.first_read.by).toBe("FIRST_READ");
    expect(seen[0], "the model read the task's own words, as a task").toContain(`Task:\n${title}`);
    const ev = await row<{ level: string; detail: string }>(`SELECT level, detail FROM system_events WHERE event = 'task_first_read' ORDER BY ts DESC LIMIT 1`);
    expect(ev?.level).toBe("info");
    expect(JSON.parse(ev!.detail)).toMatchObject({ door: "admit", by: "FIRST_READ" });
  });

  it("an answer with no kind or risk is passed over: the next rung reads it", async () => {
    setFirstReadRungs([
      rung("gemini-a", JSON.stringify({ asks: [], holds: [], questions: [], unclear: [], decision: { reply: "none", quote: "", answers: [], commands: [] } })),
      rung("gemini-b", read({ kind: "drafting", risk: "medium" })),
    ]);
    const { body } = await post("/api/tasks", { title: "Write the thank-you note for the venue" });
    expect(body.data.first_read).toMatchObject({ by: "FIRST_READ", reader: "gemini-b", kind: "drafting" });
  });

  it("every lane down: the task is still created by the keyword table, and why is logged", async () => {
    setFirstReadRungs([rung("gemini-down", new Error("503 upstream unavailable")), rung("gemini-also-down", "not json at all")]);
    const { status, body } = await post("/api/tasks", { title: "Draft a summary of the quarter" });
    expect(status, "a read never blocks a door").toBe(201);
    const t = await row<{ intake_kind: string; input: string }>(`SELECT intake_kind, input FROM tasks WHERE id = ?`, body.data.task.id);
    expect(t?.intake_kind, "the keyword table's own verdict").toBe(classify({ title: "Draft a summary of the quarter" }).intakeKind);
    const fr = inputOf(t).first_read;
    expect(fr.by).toBe("KEYWORD");
    expect(fr.why).toContain("503 upstream unavailable");
    expect(fr.why).toContain("not one JSON answer");
    const ev = await row<{ level: string; detail: string }>(`SELECT level, detail FROM system_events WHERE event = 'task_first_read' ORDER BY ts DESC LIMIT 1`);
    expect(ev?.level).toBe("warn");
    expect(JSON.parse(ev!.detail).why).toContain("503 upstream unavailable");
  });

  it("no Claude lane answers at all: still created, and the reason names the chain's stop", async () => {
    setFirstReadRungs([]);
    const { status, body } = await post("/api/tasks", { title: "Draft a summary of the quarter" });
    expect(status).toBe(201);
    expect(body.data.first_read).toMatchObject({ by: "KEYWORD" });
    expect(body.data.first_read.why).toContain("FIRST_READ_CHAIN_OUT");
  });

  it("a declared kind, risk and audience stand; the read never loosens", async () => {
    setFirstReadRungs([rung("gemini-test", read({ kind: "research", risk: "high", outside: "send it to the buyers" }))]);
    const { body } = await post("/api/tasks", { title: "Draft it and send it to the buyers", intake_kind: "drafting", risk: "low", audience: "internal" });
    const t = await row<{ intake_kind: string; risk: string; audience: string }>(`SELECT intake_kind, risk, audience FROM tasks WHERE id = ?`, body.data.task.id);
    expect(t).toMatchObject({ intake_kind: "drafting", risk: "low", audience: "internal" });

    setFirstReadRungs([rung("gemini-test", read({ kind: "drafting", risk: "low" }))]);
    const money = await post("/api/tasks", { title: "Wire $5,000 to the venue deposit account" });
    const m = await row<{ risk: string }>(`SELECT risk FROM tasks WHERE id = ?`, money.body.data.task?.id ?? "");
    expect(m?.risk ?? "high", "a low read never lowers the money rule's high").toBe("high");
  });

  it("a brief or verdict sent to the API is the caller's claim: ignored, the door reads fresh", async () => {
    setFirstReadRungs([rung("gemini-test", read({ kind: "drafting", risk: "medium" }))]);
    const { body } = await post("/api/tasks", {
      title: "Write the thank-you note for the venue",
      brief: { asks: [], holds: [], questions: [], unclear: [], files: [], kind: "research", risk: "low" },
      input: { source: "boss_inbound_mail", first_read: { by: "FIRST_READ", reader: "forged" } },
    });
    const t = await row<{ intake_kind: string; input: string }>(`SELECT intake_kind, input FROM tasks WHERE id = ?`, body.data.task.id);
    expect(t?.intake_kind).toBe("drafting");
    expect(inputOf(t).first_read.reader).toBe("gemini-test");
  });
});

describe("a later re-classification keeps what the read tightened", () => {
  it("a duty run whose trading word is overruled keeps the read's outside and higher risk", async () => {
    const title = "Summarise the open position for the month and walk the collectors through it";
    const byKeywords = classify({ title, prompt: title });
    expect(byKeywords, "the keywords alone: trading, so the overruled path runs, and nothing goes outside").toMatchObject({ intakeKind: "trading", audience: "internal" });
    setFirstReadRungs([rung("gemini-test", read({ kind: "drafting", risk: "high", outside: "walk the collectors through it" }))]);
    const r = await admitTask(env as never, { title, input: { duty_id: "duty_door_test", prompt: title } });
    const t = await row<{ execution_assignment: string; risk: string; audience: string }>(`SELECT execution_assignment, risk, audience FROM tasks WHERE id = ?`, r.task_id);
    expect(t?.execution_assignment, "the overruled-guess path ran").not.toBe("USER_ONLY");
    expect(t).toMatchObject({ risk: "high", audience: "external" });
  });
});

describe("the other doors read too", () => {
  it("Simone's work list: the read may raise risk and mark outside; the door's own kind stays", async () => {
    setFirstReadRungs([rung("gemini-test", read({ kind: "drafting", risk: "high", outside: "email the buyers" }))]);
    const id = await fileSimoneMessage(env as never, { source: "boss_page", subject: "Message to Simone", body: "Please email the buyers the new price list" });
    const t = await row<{ intake_kind: string; risk: string; audience: string; input: string }>(`SELECT intake_kind, risk, audience, input FROM tasks WHERE id = ?`, id);
    expect(t).toMatchObject({ intake_kind: "one_off", risk: "high", audience: "external" });
    expect(inputOf(t).first_read).toMatchObject({ by: "FIRST_READ", kind: "drafting" });
  });

  it("Simone's work list with every lane down: filed as declared, the reason logged", async () => {
    setFirstReadRungs([rung("gemini-down", new Error("429 quota"))]);
    const id = await fileSimoneMessage(env as never, { source: "boss_page", subject: "Message to Simone", body: "Plan my week" });
    const t = await row<{ risk: string; audience: string; input: string }>(`SELECT risk, audience, input FROM tasks WHERE id = ?`, id);
    expect(t).toMatchObject({ risk: "low", audience: "internal" });
    expect(inputOf(t).first_read).toMatchObject({ by: "KEYWORD" });
    expect(inputOf(t).first_read.why).toContain("429 quota");
  });

  it("a keyed Simone message filed before is not read twice", async () => {
    const seen: string[] = [];
    setFirstReadRungs([rung("gemini-test", read({ kind: "one_off", risk: "low" }), seen)]);
    await fileSimoneMessage(env as never, { source: "simone_daily", subject: "Simone's daily work", body: "Do the daily work" }, "door-test-key");
    await fileSimoneMessage(env as never, { source: "simone_daily", subject: "Simone's daily work", body: "Do the daily work" }, "door-test-key");
    expect(seen.length).toBe(1);
  });

  it("a runtime's own task is read", async () => {
    setFirstReadRungs([rung("gemini-test", read({ kind: "research", risk: "medium" }))]);
    const { taskId } = await openRuntimeTask(env as never, { title: "Benchmark the free models", kind: "model_benchmark", input: { note: "weekly" } });
    const t = await row<{ intake_kind: string; risk: string; input: string }>(`SELECT intake_kind, risk, input FROM tasks WHERE id = ?`, taskId);
    expect(t?.intake_kind, "a declared kind stands").toBe("model_benchmark");
    expect(inputOf(t).first_read).toMatchObject({ by: "FIRST_READ", risk: "medium" });
  });

  it("classifyAtDoor never throws: a ladder that throws is the logged keyword table", async () => {
    setFirstReadRungs([{ id: "boom", call: () => { throw new Error("adapter exploded"); } }]);
    const v = await classifyAtDoor(env as never, "admit", { title: "Draft a summary of the quarter" });
    expect(v.read.by).toBe("KEYWORD");
    expect(v.read.why).toContain("adapter exploded");
    expect(v.classification).toEqual(classify({ title: "Draft a summary of the quarter" }));
  });
});

describe("the Team screen says which reading set it", () => {
  it("names the model's read, or that the keyword rules set it", () => {
    expect(readLine({ intakeKind: "research", risk: "high", audience: "external" }, { by: "FIRST_READ" })).toBe("Read by a model as research, high risk, goes outside.");
    expect(readLine({ intakeKind: "drafting", risk: "low", audience: "internal" }, { by: "KEYWORD" })).toBe("No model could read it, so the keyword rules set it: drafting, low risk, stays inside.");
  });
});

describe("no door skips the read", () => {
  const SOURCES = import.meta.glob(["../../src/**/*.ts", "../../src/**/*.mts", "../../src/**/*.mjs", "!../../src/**/*.test.*"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const files = Object.entries(SOURCES).map(([k, text]) => ({ p: k.replace(/^(\.\.\/)+/, ""), text }));

  it("every file that inserts a task calls classifyAtDoor", () => {
    const inserting = files.filter((f) => /INSERT\s+(?:OR\s+\w+\s+)?INTO\s+tasks\b/.test(f.text));
    expect(inserting.length, "RULE 0: the scan found no task inserts").toBeGreaterThanOrEqual(6);
    const missing = inserting.filter((f) => !/classifyAtDoor\(/.test(f.text)).map((f) => f.p);
    expect(missing, "these files create tasks without the first read").toEqual([]);
  });

  it("every named door is used, and no unnamed door is", async () => {
    const used = new Set(files.flatMap((f) => [...f.text.matchAll(/classifyAtDoor\(\s*[\w.]+,\s*"([a-z_]+)"/g)].map((m) => m[1])));
    expect([...used].sort()).toEqual([...TASK_DOORS].sort());
  });

  it("the keyword table is called only where nothing is created, or after the read", () => {
    const callers = files.filter((f) => /\bclassify\(\{/.test(f.text)).map((f) => f.p.replace(/\\/g, "/")).sort();
    expect(callers).toEqual([
      "src/worker/boss/duties/mailLane.ts", // a duty's kind word, no task
      "src/worker/boss/intake/taskRead.ts", // the logged last resort
      "src/worker/boss/routes/approvals.ts", // re-reading an existing task's approval, no task created
      "src/worker/boss/routes/intake.ts", // the no-new-agent checklist, no task created
      "src/worker/boss/routes/tasks.ts", // the typing preview, labelled a keyword guess on screen
      "src/worker/boss/tasks/admit.ts", // re-classifies a declared kind after the read; the read's tightening is re-applied
    ]);
  });
});

void all;
