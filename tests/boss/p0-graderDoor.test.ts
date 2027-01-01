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
import { claimSimone, fileSimoneMessage, finishSimoneHandoff, releaseSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { acceptMail, grade, GRADER_ADDRESS, type Run } from "../../src/grader/grade";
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
    expect(sent.mails).toEqual([{ from: "simone@sequoiataylor.com", to: GRADER_ADDRESS, subject: `TEST ${TEST.nonce} ${TEST.word}` }]);

    const run: Run = { ...TEST, filed: true };
    const heard = acceptMail({ to: sent.mails[0]!.to, subject: sent.mails[0]!.subject }, [run])!;
    expect(grade({ ...run, ring: { at: NOW, word: heard.word } }, "simone", cards))
      .toMatchObject({ status: "green", powers: { read: true, card: true, ring: true } });
  });

  it("never runs a colleague on the TEST card", async () => {
    const call = await filedRun();
    await finishSimoneHandoff(boss, { id: call.id, lease: call.lease, assignments: [{ employee: "emp_knowledge", words: CARD, delivery: "ordinary" }], text: "done", work: [] });
    const { results } = await env.DB.prepare("SELECT status FROM tasks WHERE json_extract(input, '$.simone_handoff') = ?").bind(call.id).all<{ status: string }>();
    expect(results).toEqual([{ status: "cancelled" }]);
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
  it("a grader that has never run, or has gone quiet, is a stop on the daily check", () => {
    const job = (now: number, slots: Parameters<typeof judgeJobs>[3] = []) => judgeJobs([], [], now, slots).find((i) => i.id === "boss-os-grader");
    const day = 86_400_000;
    expect(job(Date.parse("2027-01-03") + day)).toMatchObject({ state: "unproven" });
    expect(job(Date.parse("2027-01-03") + 2 * day)).toMatchObject({ state: "stopped", code: "NO_RUN" });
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

  it("records a red morning as a failed run, and a green one as ok", async () => {
    const row = () => env.DB.prepare("SELECT outcome, detail FROM cloud_job_dispatches WHERE job = 'boss-os-grader'").first<{ outcome: string; detail: string | null }>();
    await graderReport(boss, { day: DAY, red: true, line: "Wren is red." }, NOW);
    expect(await row()).toEqual({ outcome: "failed", detail: "Wren is red." });
    await graderReport(boss, { day: DAY, red: false, line: "All green." }, NOW);
    expect(await row()).toEqual({ outcome: "ok", detail: null });
  });

  it("files a regression once per crossing, marked as filed by code", async () => {
    const card = { key: "grader:simone:on:2027-01-02", text: "Regression: an invented line." };
    await graderRegression(boss, card, NOW);
    await graderRegression(boss, card, NOW);
    const { results } = await env.DB.prepare("SELECT json_extract(input, '$.body') AS body FROM tasks WHERE json_extract(input, '$.source') = 'tell_simone'").all<{ body: string }>();
    expect(results).toHaveLength(1);
    expect(results[0]!.body).toMatch(/^Filed by the outside grader \(code\), not by Sequoia\./);
  });
});
