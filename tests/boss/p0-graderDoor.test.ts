/**
 * THE GRADER'S DOOR AND SIMONE'S TEST RUN (agents plan p0-grader). HOW IT BREAKS, each on the real D1 and R2:
 *   - the TEST run reaches a tool that sends, reads her mail or changes her things;
 *   - the TEST mail leaves twice, or goes anywhere but the grader;
 *   - a colleague is really run on the TEST card;
 *   - a run that did nothing reads as green, or Noelle (off) reads as red;
 *   - a red morning leaves no record.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ mails: [] as Array<{ from: string; to: string; subject: string }>, fail: false }));
vi.mock("../../src/worker/boss/commands/google", async (original) => ({
  ...(await original<typeof import("../../src/worker/boss/commands/google")>()),
  sendOne: async (_env: unknown, mail: { from: string; to: string; subject: string }) => {
    if (sent.fail) return { ok: false, why: "Gmail refused it (500)" };
    sent.mails.push({ from: mail.from, to: mail.to, subject: mail.subject });
    return { ok: true, messageId: "msg-invented" };
  },
}));

import { fileGraderTest, graderEvidence, graderRegression, graderReport, graderStats } from "../../src/worker/boss/agents/graderDoor";
import { judgeJobs } from "../../src/worker/boss/agents/supervision";
import { CARD_NO_HANDOFF, claimSimone, fileSimoneMessage, finishSimoneHandoff, handoffSimone, releaseSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { acceptMail, grade, GRADER_ADDRESS, type Grade, type Run } from "../../src/grader/grade";
import { DEFAULT_MAILBOX } from "../../src/shared/boss/commands/parse.mjs";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import registry from "../../src/shared/boss/agents/agentTools.json";

const NOW = Date.UTC(2027, 0, 4, 11, 20);
const DAY = "2027-01-04";
const boss = env as unknown as BossEnv;
const TEST = { agent: "simone" as const, day: DAY, nonce: "nonce0000001", word: "word00000001" };
const CARD = `TEST ${TEST.nonce}: this is a morning check. Nothing to do.`;

beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  setFirstReadRungs([{ id: "stub", call: async () => JSON.stringify({ private: false }) }]);
  await env.DB.prepare("DELETE FROM tasks WHERE json_extract(input, '$.source') IS NOT NULL").run();
  sent.mails = [];
  sent.fail = false;
});
afterEach(() => {
  vi.restoreAllMocks();
  setFirstReadRungs(null);
});

const filedRun = async (broken = false) => {
  expect(await fileGraderTest(boss, { ...TEST, broken }, NOW)).toEqual({ filed: true });
  const call = (await claimSimone(boss, NOW))!;
  expect(call.message.source).toBe("capability_test");
  return call;
};
const use = async (call: { id: string; lease: number }, tool: string, task: unknown = "") =>
  await simoneTool(boss, { id: call.id, lease: call.lease, tool, task }, NOW) as { ok: boolean; code?: string; material?: unknown };
const unstep = (id: string) => env.DB.prepare("UPDATE tasks SET input = json_set(input, '$.simone_tool_steps', 0) WHERE id = ?").bind(id).run();

describe("Simone's TEST run", { timeout: 60_000 }, () => {
  it("does the three powers end to end and the grade is green only on what was seen", async () => {
    const call = await filedRun();
    expect(grade({ ...TEST, filed: true }, "simone", (await graderEvidence(boss, TEST)).cards).status).toBe("red");

    const read = await use(call, "read_mail_material");
    expect(read.ok).toBe(true);
    expect(JSON.stringify(read.material)).toContain(TEST.word);

    await finishSimoneHandoff(boss, { id: call.id, lease: call.lease, assignments: [{ employee: "emp_knowledge", words: CARD, delivery: "ordinary" }], text: "done", work: [] });
    const { cards } = await graderEvidence(boss, TEST);
    expect(cards).toEqual([CARD]);

    await unstep(call.id);
    await env.DB.prepare("UPDATE tasks SET status = 'running' WHERE id = ?").bind(call.id).run();
    expect(await use(call, "test_ring", TEST.word)).toMatchObject({ ok: true });
    expect(sent.mails).toEqual([{ from: DEFAULT_MAILBOX, to: GRADER_ADDRESS, subject: `TEST ${TEST.nonce} ${TEST.word}` }]);

    const run: Run = { ...TEST, filed: true };
    const heard = acceptMail({ to: sent.mails[0]!.to, subject: sent.mails[0]!.subject }, [run])!;
    expect(grade({ ...run, ring: { at: NOW, word: heard.word } }, "simone", cards))
      .toMatchObject({ status: "green", powers: { read: true, card: true, ring: true } });
  });

  it("the TEST card is born closed: nothing queued, nothing to approve, nothing a colleague can run", async () => {
    const call = await filedRun();
    const send = vi.spyOn(boss.TASKS, "send");
    const approvals = () => env.DB.prepare("SELECT COUNT(*) AS n FROM approvals").first<{ n: number }>();
    const before = await approvals();
    const ask = { id: call.id, lease: call.lease, assignments: [{ employee: "emp_knowledge", words: CARD, delivery: "ordinary" }], text: "done", work: [] };
    // Asked twice (a retry): the same one card, and no refusal.
    await handoffSimone(boss, ask);
    expect(await handoffSimone(boss, ask)).toMatchObject({ refused: [], unavailable: 0 });
    const { results } = await env.DB.prepare("SELECT id, status, error FROM tasks WHERE json_extract(input, '$.simone_handoff') = ?")
      .bind(call.id).all<{ id: string; status: string; error: string }>();
    expect(results).toEqual([{ id: expect.any(String), status: "cancelled", error: "CAPABILITY_TEST_CARD" }]);
    expect(JSON.stringify(send.mock.calls)).not.toContain(results[0]!.id);
    expect(await approvals()).toEqual(before);
  });

  it("reaches no other tool", async () => {
    const call = await filedRun();
    const reached: string[] = [];
    for (const tool of Object.keys(registry.named.simone).filter((t) => t !== "read_mail_material" && t !== "test_ring")) {
      await unstep(call.id);
      if ((await use(call, tool)).code !== "CAPABILITY_TEST_CANNOT_DO_THIS") reached.push(tool);
    }
    expect(reached).toEqual([]);
  });

  it("sends one TEST mail, and a failed send may be tried again", async () => {
    const call = await filedRun();
    expect(await use(call, "test_ring", "not a word!")).toMatchObject({ code: "TEST_RING_WORD_REQUIRED" });
    sent.fail = true;
    expect(await use(call, "test_ring", TEST.word)).toMatchObject({ ok: false, code: "TEST_RING_NOT_SENT" });
    sent.fail = false;
    expect(await use(call, "test_ring", TEST.word)).toMatchObject({ ok: true });
    expect(await use(call, "test_ring", TEST.word)).toMatchObject({ code: "TEST_ALREADY_RUNG" });
    expect(sent.mails).toHaveLength(1);
  });

  it("no other run can ring the grader", async () => {
    await fileSimoneMessage(boss, { source: "boss_page", subject: "An invented ask", body: "An invented body" }, "k-page", NOW);
    const call = (await claimSimone(boss, NOW))!;
    expect(await use(call, "test_ring", TEST.word)).toMatchObject({ code: "TEST_RING_ONLY_FOR_CAPABILITY_TEST" });
    expect(sent.mails).toEqual([]);
  });

  it("a forced red has no check word to read", async () => {
    const call = await filedRun(true);
    const read = await use(call, "read_mail_material");
    expect(JSON.stringify(read.material)).toContain("no check word today");
    expect(JSON.stringify(read.material)).not.toContain(TEST.word);
  });

  it("stops for good after its tries, and the stop never asks for her", async () => {
    const call = await filedRun();
    await env.DB.prepare("UPDATE tasks SET attempts = 9 WHERE id = ?").bind(call.id).run();
    await releaseSimone(boss, call.id, 9, "MAC_RUN_FAILED", {}, NOW);
    expect((await env.DB.prepare("SELECT status FROM tasks WHERE id = ?").bind(call.id).first<{ status: string }>())!.status).toBe("failed");
    const { results } = await env.DB.prepare("SELECT needs_her FROM boss_task_notices WHERE task_id = ?").bind(call.id).all<{ needs_her: number }>();
    expect(results).toEqual([{ needs_her: 0 }]);
  });
});

describe("the door", { timeout: 60_000 }, () => {
  it("a grader that has gone quiet is a stop on the daily check", () => {
    const job = (now: number, slots: Parameters<typeof judgeJobs>[3] = []) => judgeJobs([], [], now, slots).find((i) => i.id === "boss-os-grader");
    const day = 86_400_000;
    const ran = { job: "boss-os-grader", reports: 1, finished_at: NOW, outcome: "ok", detail: null, reason: null, output_count: 1, owed_count: 1, owed_why: null, wait_until: null, wait_for: null, down_since: null };
    expect(job(NOW + 1000, [ran])).toMatchObject({ state: "done" });
    expect(job(NOW + 2 * day, [ran])).toMatchObject({ state: "stopped", code: "NO_RUN" });
  });

  it("shows Noelle as off, files nothing for her and leaves the West Peek agents to their own door", async () => {
    expect(await fileGraderTest(boss, { ...TEST, agent: "noelle" }, NOW)).toEqual({ filed: false, off: true });
    expect(await fileGraderTest(boss, { ...TEST, agent: "wren" }, NOW)).toEqual({ filed: false });
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE json_extract(input, '$.source') IS NOT NULL").first<{ n: number }>())!.n).toBe(0);
  });

  it("counts Simone's runs, failures, overdue and first action", async () => {
    const add = (id: string, status: string, created: number, started: number | null) => env.DB.prepare(
      "INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at, started_at) VALUES (?, 'ops', 'emp_chief', 'invented', '{\"source\":\"boss_page\"}', ?, ?, ?)",
    ).bind(id, status, created, started).run();
    await add("t-done", "done", NOW - 3600_000, NOW - 3600_000 + 2000);
    await add("t-failed", "failed", NOW - 7200_000, NOW - 7200_000 + 4000);
    await add("t-old", "queued", NOW - 3 * 86_400_000, null);
    expect(await graderStats(boss, NOW - 86_400_000, NOW)).toEqual({ simone: { runs: 2, failed: 1, overdue: 1, good: 1, firstActionMs: 3000 } });
  });

  const report = (grades: [Grade["agent"], Grade["status"]][]) => graderReport(boss, {
    day: DAY, line: "Wren: RED (an invented reason).",
    grades: grades.map(([agent, status]) => ({ agent, status, text: `${agent}: an invented sentence.` })),
  }, NOW);
  const alarms = async () => (await env.DB.prepare("SELECT alarm_key FROM system_alarms WHERE status = 'open' AND alarm_key LIKE 'output:grader:%' ORDER BY alarm_key")
    .all<{ alarm_key: string }>()).results.map((r) => r.alarm_key);

  it("puts the line in the morning section and gives each agent its own alarm", async () => {
    await report([["wren", "red"], ["simone", "green"]]);
    const section = await env.DB.prepare("SELECT * FROM morning_sections WHERE section = 'agents'").first<Record<string, unknown>>();
    expect(JSON.stringify(section)).toContain("Agent check: Wren: RED (an invented reason).");
    expect(await alarms()).toEqual(["output:grader:wren"]);
    // A second agent breaking later raises something new.
    await report([["wren", "red"], ["walker", "red"]]);
    expect(await alarms()).toEqual(["output:grader:walker", "output:grader:wren"]);
    // Green clears; could-not-check never does.
    await report([["wren", "green"], ["walker", "unread"]]);
    expect(await alarms()).toEqual(["output:grader:walker"]);
  });

  it("opens a repair only for a real red of Simone, also after a morning nobody could check", async () => {
    const repaired = async () => (await env.DB.prepare("SELECT alarm_key FROM system_alarms WHERE task_id IS NOT NULL AND alarm_key LIKE 'output:grader:%' ORDER BY alarm_key")
      .all<{ alarm_key: string }>()).results.map((r) => r.alarm_key);
    await report([["wren", "red"], ["walker", "unread"], ["simone", "unread"]]);
    expect(await alarms()).toEqual(["output:grader:simone", "output:grader:walker", "output:grader:wren"]);
    expect(await repaired()).toEqual([]);
    await report([["wren", "red"], ["walker", "red"], ["simone", "red"]]);
    expect(await repaired()).toEqual(["output:grader:simone"]);
  });

  it("records the agents it had to mark against those it marked, so a morning nobody could check is never done", async () => {
    const row = () => env.DB.prepare("SELECT owed_count, output_count FROM cloud_job_dispatches WHERE job = 'boss-os-grader'")
      .first<{ owed_count: number; output_count: number }>();
    await report([["simone", "unread"], ["noelle", "off"], ["wren", "none"]]);
    expect(await row()).toEqual({ owed_count: 1, output_count: 0 });
    await report([["simone", "red"], ["wren", "green"], ["walker", "unread"]]);
    expect(await row()).toEqual({ owed_count: 3, output_count: 2 });
  });

  it("files a regression once per crossing, marked as filed by code", async () => {
    const card = { key: "grader:simone:on:2027-01-02", text: "Regression: an invented line." };
    await graderRegression(boss, card, NOW);
    await graderRegression(boss, card, NOW);
    const { results } = await env.DB.prepare("SELECT json_extract(input, '$.body') AS body FROM tasks WHERE json_extract(input, '$.source') = 'grader_regression'").all<{ body: string }>();
    expect(results).toHaveLength(1);
    expect(results[0]!.body).toMatch(/^Filed by the outside grader \(code\), not by Sequoia\./);
  });

  it("works the regression card, but never reads it as her word", async () => {
    await graderRegression(boss, { key: "grader:simone:on:2027-01-02", text: "Regression: an invented line." }, NOW);
    const call = (await claimSimone(boss, NOW))!;
    expect(call.message.source).toBe("grader_regression");
    expect(await use(call, "send_outreach", "{}")).toMatchObject({ ok: false, code: "SEND_NOT_AUTHORIZED" });
    expect((await use(call, "schedule_work", "{}")).code).not.toBe("SCHEDULE_NOT_AUTHORIZED");
    const assignments = [{ employee: "emp_knowledge", words: "an invented line", delivery: "ordinary" }];
    expect(await finishSimoneHandoff(boss, { id: call.id, lease: call.lease, assignments, text: "Looked.", work: [] })).toEqual({ replied: true, refused: true });
    const row = await env.DB.prepare("SELECT status, output FROM tasks WHERE id = ?").bind(call.id).first<{ status: string; output: string }>();
    expect(row!.status).toBe("cancelled");
    expect(row!.output).toContain(CARD_NO_HANDOFF);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE json_extract(input, '$.simone_handoff') = ?").bind(call.id).first<{ n: number }>())!.n).toBe(0);
  });

  it("gives up on a regression card after a few failed tries", async () => {
    await graderRegression(boss, { key: "grader:simone:on:2027-01-02", text: "Regression: an invented line." }, NOW);
    let tries = 0;
    for (let call = await claimSimone(boss, NOW); call && tries < 12; call = await claimSimone(boss, NOW)) {
      tries += 1;
      await releaseSimone(boss, call.id, call.lease, "REPLY_UNAVAILABLE", {}, NOW);
    }
    expect(tries).toBeLessThan(12);
    const row = await env.DB.prepare("SELECT status FROM tasks WHERE json_extract(input, '$.source') = 'grader_regression'").first<{ status: string }>();
    expect(row!.status).toBe("failed");
  });

  it("never runs a TEST from an earlier day, and closes it when the next one is filed", async () => {
    await fileGraderTest(boss, TEST, NOW);
    const nextDay = NOW + 86_400_000;
    expect(await claimSimone(boss, nextDay)).toBeNull();
    await fileGraderTest(boss, { ...TEST, day: "2027-01-05", nonce: "n2" }, nextDay);
    const { results } = await env.DB.prepare("SELECT status FROM tasks WHERE json_extract(input, '$.source') = 'capability_test' ORDER BY created_at").all<{ status: string }>();
    expect(results.map((r) => r.status)).toEqual(["cancelled", "queued"]);
  });
});
