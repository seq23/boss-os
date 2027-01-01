/**
 * An emailed ask that is not done after a day never waits in silence, drafted or not: it has one alert card and her
 * own alarm, which names it and links to it, and the alarm goes once it is no longer waiting. Invented data only.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { DRAFT_WAIT_MS, watchWaitingDrafts } from "../../src/worker/boss/agents/waitingDrafts";
import { closeAlertCard } from "../../src/worker/boss/alarms/alertCards";
import { herAlarms, runKendraChecks } from "../../src/worker/boss/alarms/kendra";
import { zonedTime } from "../../src/shared/boss/timezone";
import { all, apiJson } from "./helpers";

const E = env as any;
const NOW = zonedTime(2027, 1, 5, 10);
const worker = () => ({ ...env, TASKS: { send: async () => {} } } as unknown as typeof env);

async function ask(id: string, over: { draft?: boolean; age?: number; status?: string; subject?: string; input?: Record<string, unknown> } = {}) {
  const input = { source: "boss_inbound_mail", agent: "simone", subject: over.subject ?? `TEST ${id}`, ...over.input,
    ...(over.draft === false ? {} : { simone_draft: { lane: "gemini", text: "TEST draft words", needs_tools: false } }) };
  await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at) VALUES (?, 'ops', 'emp_chief', 'TEST ask', ?, ?, ?)`)
    .bind(id, JSON.stringify(input), over.status ?? "queued", NOW - (over.age ?? DRAFT_WAIT_MS)).run();
}
const cards = () => all<{ id: string; dedupe: string }>("SELECT id, dedupe FROM alert_cards WHERE kind = 'draft-waiting' ORDER BY rowid");
const hers = async () => (await herAlarms(E.DB)).filter((a) => a.alarm_key === "mail:draft-waiting");

beforeEach(async () => {
  await E.DB.prepare("DELETE FROM alert_cards").run();
  await E.DB.prepare("DELETE FROM system_alarms").run();
  await E.DB.prepare("DELETE FROM tasks").run();
});

describe("an emailed ask that is not done after a day", () => {
  it("says nothing before a day, once it is finished, or before a booked start is a day old", async () => {
    await ask("tsk_young", { age: DRAFT_WAIT_MS - 1 });
    await ask("tsk_done", { status: "done" });
    await ask("tsk_booked", { age: 10 * DRAFT_WAIT_MS, input: { not_before: { at: new Date(NOW - DRAFT_WAIT_MS + 60_000).toISOString() } } });
    await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at) VALUES ('tsk_broken', 'ops', 'emp_chief', 'TEST', 'not json', 'queued', 1)`).run();
    expect(await watchWaitingDrafts(E, NOW)).toEqual({ waiting: 0 });
    expect(await cards()).toEqual([]);
    expect(await hers()).toEqual([]);
    expect(await watchWaitingDrafts(E, NOW + 60_000)).toEqual({ waiting: 2 });
  });

  it("leaves out a job she stopped, held or took over", async () => {
    await ask("tsk_stopped", { status: "cancelled" });
    await ask("tsk_held", { input: { held_by_her: { words: "TEST hold", at: 1 } } });
    await ask("tsk_taken", { input: { taken_over: { at: 1 } } });
    expect(await watchWaitingDrafts(E, NOW)).toEqual({ waiting: 0 });
    expect(await cards()).toEqual([]);
    expect(await hers()).toEqual([]);
  });

  it("at a day raises one card and names the drafted job, and never a second card after it is closed", async () => {
    await ask("tsk_old1");
    expect(await watchWaitingDrafts(E, NOW)).toEqual({ waiting: 1 });
    expect((await cards()).map((c) => c.dedupe)).toEqual(["mail-task:tsk_old1"]);
    expect(await hers()).toEqual([expect.objectContaining({ subject_id: "tsk_old1",
      text: 'An ask you emailed has waited more than a day and is not done: "TEST tsk_old1". A draft is saved on its page and was not sent.' })]);
    await closeAlertCard(E, (await cards())[0]!.id, "TEST", "TEST closed", NOW);
    await watchWaitingDrafts(E, NOW + 60_000);
    expect(await cards()).toHaveLength(1);
    expect(await hers()).toHaveLength(1);
  });

  it("gives an ask with no draft the same card and alarm, and says nothing is drafted", async () => {
    await ask("tsk_nodraft", { draft: false });
    expect(await watchWaitingDrafts(E, NOW)).toEqual({ waiting: 1 });
    expect(await cards()).toHaveLength(1);
    expect((await hers())[0]!.text).toBe('An ask you emailed has waited more than a day and is not done: "TEST tsk_nodraft". Nothing is drafted yet.');
  });

  it("keeps the alarm while the job is running, and clears it once none wait", async () => {
    await ask("tsk_old1");
    await watchWaitingDrafts(E, NOW);
    await E.DB.prepare("UPDATE tasks SET status = 'running'").run();
    expect(await watchWaitingDrafts(E, NOW + 60_000)).toEqual({ waiting: 1 });
    expect(await hers()).toHaveLength(1);
    await E.DB.prepare("UPDATE tasks SET status = 'done'").run();
    await watchWaitingDrafts(E, NOW + 120_000);
    expect(await hers()).toEqual([]);
  });

  it("counts several, names three and points at the oldest", async () => {
    for (const [i, id] of ["tsk_a", "tsk_b", "tsk_c", "tsk_d"].entries()) await ask(id, { age: DRAFT_WAIT_MS + (4 - i) * 1000 });
    expect(await watchWaitingDrafts(E, NOW)).toEqual({ waiting: 4 });
    expect(await cards()).toHaveLength(4);
    expect(await hers()).toEqual([expect.objectContaining({ subject_id: "tsk_a",
      text: '4 asks you emailed have waited more than a day and are not done: "TEST tsk_a", "TEST tsk_b", "TEST tsk_c" and 1 more. The link opens the oldest.' })]);
  });

  it("puts a link to the job on her Today screen", async () => {
    await ask("tsk_old1");
    await watchWaitingDrafts(E, NOW);
    const day = await apiJson<any>("/api/today");
    const shown = JSON.stringify(day.body);
    expect(shown).toContain('"source_id":"mail:draft-waiting","href":"/?task=tsk_old1"');
  });

  it("runs on the scheduled check", async () => {
    await ask("tsk_old1");
    await runKendraChecks(worker(), NOW);
    expect(await cards()).toHaveLength(1);
    expect(await hers()).toHaveLength(1);
  });
});
