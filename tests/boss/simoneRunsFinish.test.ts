/**
 * SIMONE'S RUNS KEEP THEIR FINISHED WORK (28 Nov 2026, her "ok go do it all": "each duty and each ask
 * keeps its own result; one failure never discards the others; a limit hit keeps finished work and
 * retries only the rest; a run with nothing gets one automatic retry, then one plain Notices line").
 * Worker half: the one daily pass, the bounded retries, the partial keep, the bounded empty retry and per-handoff failures.
 */
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { dayIdInZone, zonedTime } from "../../src/shared/boss/timezone";
import { claimSimone, fileSimoneDaily, fileSimoneMessage, finishSimoneHandoff, releaseSimone, replySimone } from "../../src/worker/boss/agents/simone";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { SIMONE_RUN_ATTEMPTS } from "../../src/shared/boss/simoneBudget.mjs";
import { all, apiJson, row } from "./helpers";

const status = async (id: string) => row<{ status: string; error: string | null }>("SELECT status, error FROM tasks WHERE id = ?", id);
const dailyCount = async () => (await row<{ n: number }>("SELECT count(*) AS n FROM tasks WHERE json_extract(input, '$.source') = 'simone_daily'"))!.n;
const DAY = 24 * 60 * 60_000;

/*
 * ONE DAILY PASS (5 Dec 2026, her "Stop the leak: Simone checks once a day"). 4 Dec: eleven daily
 * unit tasks, each re-queued on every "OUTPUT: 0 done", ran 55 times; the sender unit alone 22.
 */
it("files one daily pass a day, however many wakes and however many misses", async () => {
  const now = Date.now();
  const report = { day: dayIdInZone(now), issues: [], proposal: null, rows: ["agent", "duty", "launchd", "sender", "workflow"].map((kind, n) =>
    ({ id: `${kind}:${n}`, name: `${kind} ${n}`, aim: "Do its job", evidence: "No proof read today.", kind, state: "missing", coverage: "listed" })) };
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('simone_operations', ?, ?)").bind(JSON.stringify(report), now).run();
  const ids = await fileSimoneDaily(env, now);
  expect(ids).toHaveLength(1);
  expect(await row("SELECT json_extract(input, '$.unit') AS unit FROM tasks WHERE id = ?", ids[0])).toEqual({ unit: "whole" });
  // Every tick of her Mac's day (06:00-23:50 Central), and the first minute after midnight is a new day.
  const [y, m, d] = dayIdInZone(now).split("-").map(Number) as [number, number, number];
  for (let minute = 6 * 60; minute < 24 * 60; minute += 10) expect(await fileSimoneDaily(env, zonedTime(y, m, d, 0) + minute * 60_000)).toEqual(ids);
  expect(await fileSimoneDaily(env, zonedTime(y, m, d, 0) + DAY + 60_000)).not.toEqual(ids);
  expect(await dailyCount()).toBe(2);
});

it("a pass that keeps ending \"0 done\" or on any stop runs at most SIMONE_RUN_ATTEMPTS times, then says so on Updates", async () => {
  for (const code of ["NOTHING_DONE", "CALENDAR_UNAVAILABLE"]) {
    await env.DB.batch([env.DB.prepare("DELETE FROM tasks"), env.DB.prepare("DELETE FROM boss_task_notices")]);
    const id = (await fileSimoneDaily(env, Date.now()))[0]!;
    for (let n = 1; n <= SIMONE_RUN_ATTEMPTS; n++) {
      const call = (await claimSimone(env))!;
      expect(call.id).toBe(id);
      expect(await releaseSimone(env, id, call.lease, code)).toBe(true);
      expect(await status(id)).toEqual({ status: n < SIMONE_RUN_ATTEMPTS ? "queued" : "failed", error: code });
    }
    expect(await claimSimone(env)).toBeNull();
    const told = await all<{ subject: string; needs_her: number }>("SELECT subject, needs_her FROM boss_task_notices WHERE task_id = ?", id);
    expect(told).toEqual([{ subject: expect.stringMatching(/^NOT WORKING: Simone’s run stopped for good/), needs_her: 0 }]);
  }
});

it("a usage limit on the pass waits for the limit, never spending its attempts", async () => {
  const id = (await fileSimoneDaily(env, Date.now()))[0]!;
  for (let n = 0; n < SIMONE_RUN_ATTEMPTS + 2; n++) {
    const call = (await claimSimone(env))!;
    expect(await releaseSimone(env, id, call.lease, "CLAUDE_LIMIT")).toBe(true);
  }
  expect(await status(id)).toEqual({ status: "queued", error: "CLAUDE_LIMIT" });
});

it("her own message that keeps ending \"0 done\" stops at the budget with one line to her", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Find the venue", body: "Find the venue." });
  for (let n = 1; n <= SIMONE_RUN_ATTEMPTS; n++) {
    const call = (await claimSimone(env))!;
    expect(await releaseSimone(env, id, call.lease, "NOTHING_DONE")).toBe(true);
  }
  expect(await status(id)).toEqual({ status: "failed", error: "NOTHING_DONE" });
  expect(await all("SELECT needs_her FROM boss_task_notices WHERE task_id = ?", id)).toEqual([{ needs_her: 1 }]);
  expect(await claimSimone(env)).toBeNull();
});

it("yesterday's pass left queued never runs beside today's", async () => {
  const now = Date.now();
  const [yesterday] = await fileSimoneDaily(env, now - DAY);
  expect(await claimSimone(env, now)).toBeNull();
  const [today] = await fileSimoneDaily(env, now);
  expect(today).not.toBe(yesterday);
  expect((await claimSimone(env, now))!.id).toBe(today);
  expect(await status(yesterday!)).toEqual({ status: "queued", error: null });
});

it("claims her own message ahead of the daily pass", async () => {
  const now = Date.now();
  await fileSimoneDaily(env, now - 60_000);
  const mine = await fileSimoneMessage(env, { source: "boss_page", subject: "Message to Simone", body: "Move my 3pm." }, undefined, now);
  expect((await claimSimone(env, now + 1))!.id).toBe(mine);
});

it("keeps a stopped run's finished work, shows it to the retry, and records it once", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Two things", body: "Queue the errand and check my calendar." });
  const first = (await claimSimone(env))!;
  const partial = { text: "I queued the errand.", work: ["queue_errand"] };
  expect(await releaseSimone(env, id, first.lease, "CALENDAR_UNAVAILABLE", { partial })).toBe(true);
  // A stale lease cannot add to it.
  expect(await releaseSimone(env, id, first.lease, "CALENDAR_UNAVAILABLE", { partial })).toBe(false);
  expect(await all("SELECT event, detail FROM task_events WHERE task_id = ? AND event = 'partial'", id))
    .toEqual([{ event: "partial", detail: JSON.stringify(["queue_errand"]) }]);
  const retry = (await claimSimone(env))!;
  expect(retry.id).toBe(id);
  expect(retry.message.simone_done).toEqual([{ lease: first.lease, ...partial }]);
  expect(await replySimone(env, { id, lease: retry.lease, text: "Errand queued; your calendar is clear.", work: ["queue_errand", "calendar_busy"] })).toBe(true);
  expect(await status(id)).toEqual({ status: "done", error: null });
});

it("never keeps a partial that carries a credential", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "x", body: "Do it." });
  const call = (await claimSimone(env))!;
  const secret = "re_" + "A".repeat(32);
  expect(await releaseSimone({ ...env, RESEND_API_KEY: secret } as typeof env, id, call.lease, "RUN_FAILED",
    { partial: { text: `the key is ${secret}`, work: ["queue_errand"] } })).toBe(true);
  expect((await claimSimone(env))!.message.simone_done).toBeUndefined();
});

it("an empty run gets one retry; the second empty run fails it with one Notices line", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Find the venue", body: "Find the venue." });
  const notices = () => all<{ subject: string; body: string; needs_her: number }>("SELECT subject, body, needs_her FROM boss_task_notices WHERE task_id = ?", id);
  const first = (await claimSimone(env))!;
  expect(await releaseSimone(env, id, first.lease, "NO_OUTPUT_LINE", { zero: true })).toBe(true);
  expect(await status(id)).toEqual({ status: "queued", error: "NO_OUTPUT_LINE" });
  expect(await notices()).toEqual([]);
  const second = (await claimSimone(env))!;
  expect(second.id).toBe(id);
  expect(await releaseSimone(env, id, second.lease, "NOTHING_DONE", { zero: true })).toBe(true);
  expect(await status(id)).toEqual({ status: "failed", error: "NOTHING_DONE" });
  const told = await notices();
  expect(told).toHaveLength(1);
  expect(told[0]!.subject).toMatch(/^NOT WORKING: Simone’s run produced nothing /);
  // Work she asked for reaches her inbox (noticeGate.mjs); a daily unit of her own stays on Updates (below).
  expect(told[0]!.needs_her).toBe(1);
  expect(told[0]!.body).toContain("“Find the venue” twice");
  expect(told[0]!.body).toContain("not done");
  // No third try: nothing claims it, and a repeat release changes nothing.
  expect(await claimSimone(env)).toBeNull();
  expect(await releaseSimone(env, id, second.lease, "NOTHING_DONE", { zero: true })).toBe(false);
  expect(await notices()).toHaveLength(1);
});

it("a stop with a reason is not an empty run: it keeps retrying without a notice", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Calendar", body: "Check my calendar." });
  for (let n = 0; n < 3; n++) {
    const call = (await claimSimone(env))!;
    expect(await releaseSimone(env, id, call.lease, "CALENDAR_UNAVAILABLE")).toBe(true);
  }
  expect(await status(id)).toEqual({ status: "queued", error: "CALENDAR_UNAVAILABLE" });
  expect(await row("SELECT count(*) AS n FROM boss_task_notices WHERE task_id = ?", id)).toEqual({ n: 0 });
});

it("the release route refuses a forged empty run that claims work, and a partial with no receipts", async () => {
  const token = "olt_" + "b".repeat(64);
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
  const headers = { authorization: `Bearer ${token}` };
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "x", body: "Do it." });
  const call = (await claimSimone(env))!;
  const post = (body: unknown) => apiJson("/api/simone/release", { method: "POST", headers, body });
  const base = { id, lease: call.lease, code: "RUN_FAILED" };
  expect((await post({ ...base, zero: true, partial: { text: "", work: ["x"] } })).status).toBe(400);
  expect((await post({ ...base, partial: { text: "", work: [] } })).status).toBe(400);
  expect((await post({ ...base, zero: "yes" })).status).toBe(400);
  expect((await post({ ...base, partial: { text: "Did one.", work: ["queue_errand"] } })).body.data).toEqual({ released: true });
  expect((await claimSimone(env))!.message.simone_done).toHaveLength(1);
});

it("a handoff with no permission envelope fails that handoff only", async () => {
  const camille = "Ask Camille to research opening hours.";
  const zora = "Ask Zora to file the note.";
  const id = await fileSimoneMessage(env, { ...{ source: "boss_page", subject: "Two asks" } as const, body: `${camille} ${zora}` });
  const call = (await claimSimone(env))!;
  const broken = `tsk_${(await sha256Hex(JSON.stringify([id, "emp_research", camille]))).slice(0, 32)}`;
  await env.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at, intake_kind,
      execution_assignment, risk, sensitivity, audience, cost_mode)
    SELECT ?, lane, id, 'old copy', '{}', 'queued', 1, 'one_off', 'AI_EXECUTE_WITH_NOTICE', 'low', 'internal', 'internal', 'FREE_ONLY'
    FROM employees WHERE id = 'emp_research'`).bind(broken).run();
  const assignments = [{ employee: "emp_research", words: camille }, { employee: "emp_knowledge", words: zora }];
  expect(await finishSimoneHandoff(env, { id, lease: call.lease, assignments, text: "Handing these on.", work: [] }))
    .toEqual({ replied: true, refused: false });
  const output = JSON.parse((await row<{ output: string }>("SELECT output FROM tasks WHERE id = ?", id))!.output);
  expect(output.text).toContain("no permission envelope");
  expect(await all("SELECT employee_id FROM tasks WHERE json_extract(input, '$.simone_handoff') = ?", id)).toEqual([{ employee_id: "emp_knowledge" }]);
});

it("an outage on one handoff still admits the others; the retry admits only the rest, never twice", async () => {
  const camille = "Ask Camille to research opening hours.";
  const zora = "Ask Zora to file the note.";
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Two asks", body: `${camille} ${zora}` });
  const call = (await claimSimone(env))!;
  let sends = 0;
  const flaky = { ...env, TASKS: { send: async () => { sends += 1; if (sends === 1) throw new Error("queue down"); } } } as unknown as typeof env;
  const assignments = [{ employee: "emp_research", words: camille }, { employee: "emp_knowledge", words: zora }];
  expect(await finishSimoneHandoff(flaky, { id, lease: call.lease, assignments, text: "Handing these on.", work: [] }))
    .toEqual({ replied: false, refused: false });
  const children = () => all<{ employee_id: string }>("SELECT employee_id FROM tasks WHERE json_extract(input, '$.simone_handoff') = ? ORDER BY employee_id", id);
  // Zora's was admitted in the same pass as Camille's outage.
  expect((await children()).map((c) => c.employee_id)).toContain("emp_knowledge");
  expect(await releaseSimone(env, id, call.lease, "HANDOFF_UNAVAILABLE")).toBe(true);
  const retry = (await claimSimone(env))!;
  expect(await finishSimoneHandoff(env, { id, lease: retry.lease, assignments: retry.pendingHandoffs })).toEqual({ replied: true, refused: false });
  expect(await children()).toEqual([{ employee_id: "emp_knowledge" }, { employee_id: "emp_research" }]);
});

it("a daily pass that is empty twice is told on Updates only", async () => {
  const id = (await fileSimoneDaily(env, Date.now()))[0]!;
  for (let n = 0; n < 2; n++) {
    const call = (await claimSimone(env))!;
    expect(call.id).toBe(id);
    expect(await releaseSimone(env, call.id, call.lease, "NO_OUTPUT_LINE", { zero: true })).toBe(true);
  }
  expect(await all("SELECT needs_her FROM boss_task_notices WHERE task_id = ?", id)).toEqual([{ needs_her: 0 }]);
});
