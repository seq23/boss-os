/**
 * An emailed ask with only a backup model's draft never waits in silence: after a day it has one alert card and her
 * own alarm, and the alarm goes once it is no longer waiting. Invented data only.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { DRAFT_WAIT_MS, watchWaitingDrafts } from "../../src/worker/boss/agents/waitingDrafts";
import { closeAlertCard } from "../../src/worker/boss/alarms/alertCards";
import { herAlarms, runKendraChecks } from "../../src/worker/boss/alarms/kendra";
import { zonedTime } from "../../src/shared/boss/timezone";
import { all } from "./helpers";

const E = env as any;
const NOW = zonedTime(2027, 1, 5, 10);
const worker = () => ({ ...env, TASKS: { send: async () => {} } } as unknown as typeof env);

async function ask(id: string, over: { draft?: boolean; age?: number; status?: string } = {}) {
  const input = { source: "boss_inbound_mail", agent: "simone", subject: "TEST ask",
    ...(over.draft === false ? {} : { simone_draft: { lane: "gemini", text: "TEST draft words", needs_tools: false } }) };
  await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at) VALUES (?, 'ops', 'emp_chief', 'TEST ask', ?, ?, ?)`)
    .bind(id, JSON.stringify(input), over.status ?? "queued", NOW - (over.age ?? DRAFT_WAIT_MS)).run();
}
const cards = () => all<{ id: string; dedupe: string }>("SELECT id, dedupe FROM alert_cards WHERE kind = 'draft-waiting' ORDER BY rowid");
const hers = async () => (await herAlarms(E.DB)).filter((a) => a.alarm_key === "mail:draft-waiting").map((a) => a.text);

beforeEach(async () => {
  await E.DB.prepare("DELETE FROM alert_cards").run();
  await E.DB.prepare("DELETE FROM system_alarms").run();
  await E.DB.prepare("DELETE FROM tasks").run();
});

describe("an emailed ask left with only a draft", () => {
  it("says nothing before a day, without a draft, or once the task is no longer waiting", async () => {
    await ask("tsk_young", { age: DRAFT_WAIT_MS - 1 });
    await ask("tsk_nodraft", { draft: false });
    await ask("tsk_running", { status: "running" });
    expect(await watchWaitingDrafts(E, NOW)).toEqual({ waiting: 0 });
    expect(await cards()).toEqual([]);
    expect(await hers()).toEqual([]);
  });

  it("at a day raises one card and her own alarm, and never a second card after it is closed", async () => {
    await ask("tsk_old1");
    expect(await watchWaitingDrafts(E, NOW)).toEqual({ waiting: 1 });
    expect((await cards()).map((c) => c.dedupe)).toEqual(["mail-task:tsk_old1"]);
    expect(await hers()).toEqual(["1 ask you emailed has waited more than a day with only a draft that was not sent. It is not done yet."]);
    await closeAlertCard(E, (await cards())[0]!.id, "TEST", "TEST closed", NOW);
    await watchWaitingDrafts(E, NOW + 60_000);
    expect(await cards()).toHaveLength(1);
    expect(await hers()).toHaveLength(1);
  });

  it("counts several, and clears her alarm once none wait", async () => {
    await ask("tsk_old1");
    await ask("tsk_old2");
    await watchWaitingDrafts(E, NOW);
    expect(await cards()).toHaveLength(2);
    expect((await hers())[0]).toContain("2 asks you emailed have waited");
    await E.DB.prepare("UPDATE tasks SET status = 'done'").run();
    await watchWaitingDrafts(E, NOW + 60_000);
    expect(await hers()).toEqual([]);
  });

  it("runs on the scheduled check", async () => {
    await ask("tsk_old1");
    await runKendraChecks(worker(), NOW);
    expect(await cards()).toHaveLength(1);
    expect(await hers()).toHaveLength(1);
  });
});
