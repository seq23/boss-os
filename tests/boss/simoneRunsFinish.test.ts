/**
 * SIMONE'S RUNS KEEP THEIR FINISHED WORK (28 Nov 2026, her "ok go do it all": "each duty and each ask
 * keeps its own result; one failure never discards the others; a limit hit keeps finished work and
 * retries only the rest; a run with nothing gets one automatic retry, then one plain Notices line").
 * Worker half: the daily units, the partial keep, the bounded empty retry and per-handoff failures.
 */
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { dayIdInZone } from "../../src/shared/boss/timezone";
import { claimSimone, fileSimoneDaily, fileSimoneMessage, finishSimoneHandoff, releaseSimone, replySimone } from "../../src/worker/boss/agents/simone";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { all, apiJson, row } from "./helpers";

const KINDS = ["agent", "duty", "launchd", "sender", "workflow"] as const;
const miss = (kind: string, n: number) => ({ id: `${kind}:${n}`, name: `${kind} ${n}`, aim: "Do its job", evidence: "No proof read today.",
  kind, state: "missing", coverage: "listed" });

async function seedReport(now: number, rows = KINDS.map((kind, i) => miss(kind, i))) {
  const report = { day: dayIdInZone(now), issues: [], proposal: null, rows: [
    ...rows,
    { ...miss("site", 9), state: "verified" },
    { ...miss("schedule", 8), coverage: "paused" },
  ] };
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('simone_operations', ?, ?)")
    .bind(JSON.stringify(report), now).run();
}

const status = async (id: string) => row<{ status: string; error: string | null }>("SELECT status, error FROM tasks WHERE id = ?", id);

it("files one daily task per inventory kind with a miss plus the rest, once a day", async () => {
  const now = Date.now();
  await seedReport(now);
  const ids = await fileSimoneDaily(env, now);
  expect(ids).toHaveLength(KINDS.length + 1);
  const units = await all<{ unit: string; context: string | null; body: string }>(`SELECT json_extract(input, '$.unit') AS unit,
    json_extract(input, '$.context') AS context, json_extract(input, '$.body') AS body FROM tasks
    WHERE json_extract(input, '$.source') = 'simone_daily' ORDER BY unit`);
  expect(units.map(({ unit }) => unit)).toEqual([...KINDS, "rest"].sort());
  for (const kind of KINDS) {
    const unit = units.find((u) => u.unit === kind)!;
    expect(JSON.parse(unit.context!).map((r: { id: string }) => r.id)).toEqual([`${kind}:${KINDS.indexOf(kind)}`]);
  }
  // A verified row and a row paused on purpose are no one's unit.
  expect(units.some(({ unit }) => unit === "site" || unit === "schedule")).toBe(false);
  expect(units.find((u) => u.unit === "rest")!.body).toContain("each their own task");
  // A later wake the same day files nothing new.
  expect(await fileSimoneDaily(env, now + 600_000)).toEqual([ids[0]]);
  expect(await row("SELECT count(*) AS n FROM tasks WHERE json_extract(input, '$.source') = 'simone_daily'")).toEqual({ n: KINDS.length + 1 });
});

it("with no inventory yet, the day is one whole task, as before", async () => {
  const ids = await fileSimoneDaily(env, Date.now());
  expect(ids).toHaveLength(1);
  expect(await row("SELECT json_extract(input, '$.unit') AS unit FROM tasks WHERE id = ?", ids[0])).toEqual({ unit: "whole" });
});

for (const [label, failing] of [["the first unit", [0]], ["the last unit", [KINDS.length]], ["every unit", [0, 1, 2, 3, 4, 5]]] as const) {
  it(`a fatal stop on ${label} re-queues that unit alone; the others keep their results`, async () => {
    const now = Date.now();
    await seedReport(now);
    const ids = await fileSimoneDaily(env, now);
    const claimed: string[] = [];
    for (let n = 0; n < ids.length; n++) {
      const call = (await claimSimone(env, now + n))!;
      claimed.push(call.id);
      if ((failing as readonly number[]).includes(n)) expect(await releaseSimone(env, call.id, call.lease, "CALENDAR_UNAVAILABLE")).toBe(true);
      else expect(await replySimone(env, { id: call.id, lease: call.lease, text: `Unit ${n} handled.`, work: ["duties"] })).toBe(true);
    }
    expect(new Set(claimed)).toEqual(new Set(ids));
    for (const [n, id] of claimed.entries()) {
      expect(await status(id)).toEqual((failing as readonly number[]).includes(n)
        ? { status: "queued", error: "CALENDAR_UNAVAILABLE" } : { status: "done", error: null });
    }
  });
}

it("claims her own message ahead of the day's units", async () => {
  const now = Date.now();
  await seedReport(now);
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

it("a daily unit that is empty twice is told on Updates only", async () => {
  const [id] = await fileSimoneDaily(env, Date.now());
  for (let n = 0; n < 2; n++) {
    const call = (await claimSimone(env))!;
    expect(call.id).toBe(id);
    expect(await releaseSimone(env, call.id, call.lease, "NO_OUTPUT_LINE", { zero: true })).toBe(true);
  }
  expect(await all("SELECT needs_her FROM boss_task_notices WHERE task_id = ?", id)).toEqual([{ needs_her: 0 }]);
});

/*
 * NO MODEL RAN, NOTHING TO JUDGE (4 Dec 2026). The 3 Dec agents unit (tsk_85b2…) was failed for good as
 * RUN_EXIT_1 after two ten-minute ticks while the Mac's Claude launcher died in 1-3 s for every caller.
 * A launcher outage waits like a usage limit, keeps its reason, and is told once, never per tick.
 */
it("a run no model started re-queues however often it repeats, never fails, and keeps the launcher's words", async () => {
  const id = (await fileSimoneDaily(env, Date.now()))[0]!;
  const why = "claude: Error: Claude Code process exited before the session started";
  const notices = () => all<{ subject: string; body: string; needs_her: number }>("SELECT subject, body, needs_her FROM boss_task_notices WHERE task_id = ?", id);
  for (let n = 1; n <= 5; n++) {
    const call = (await claimSimone(env))!;
    expect(call.id).toBe(id);
    expect(await releaseSimone(env, id, call.lease, "RUN_EXIT_1", { noModel: true, why })).toBe(true);
    expect(await status(id)).toEqual({ status: "queued", error: "RUN_EXIT_1" });
    // One notice at the third outage in a row; none before it, none after it.
    expect(await notices()).toHaveLength(n < 3 ? 0 : 1);
  }
  const told = await notices();
  expect(told[0]!.subject).toMatch(/^NOT WORKING: no model could run Simone’s work /);
  expect(told[0]!.body).toContain(why);
  expect(told[0]!.body).toContain("waiting, not failed");
  expect(told[0]!.needs_her).toBe(0);
  const stops = await all<{ detail: string }>("SELECT detail FROM task_events WHERE task_id = ? AND event = 'named_stop' ORDER BY ts, id", id);
  expect(stops).toHaveLength(5);
  expect(JSON.parse(stops[0]!.detail)).toEqual({ code: "RUN_EXIT_1", why, resume_at: null });
  // Her two empty tries are untouched: a model-answered empty run after the outage still gets its retry.
  expect(await row("SELECT json_extract(input, '$.simone_zero_runs') AS z, json_extract(input, '$.simone_no_model') AS m FROM tasks WHERE id = ?", id))
    .toEqual({ z: null, m: 5 });
  const answered = (await claimSimone(env))!;
  expect(await releaseSimone(env, id, answered.lease, "NO_OUTPUT_LINE", { zero: true })).toBe(true);
  expect(await status(id)).toEqual({ status: "queued", error: "NO_OUTPUT_LINE" });
  expect(await row("SELECT json_extract(input, '$.simone_no_model') AS m FROM tasks WHERE id = ?", id)).toEqual({ m: null });
});

it("a model-answered empty run still fails on its second, however many outages came first", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Find it", body: "Find it." });
  for (let n = 0; n < 2; n++) {
    const call = (await claimSimone(env))!;
    expect(await releaseSimone(env, id, call.lease, "RUN_EXIT_1", { noModel: true })).toBe(true);
  }
  for (const code of ["NO_OUTPUT_LINE", "NOTHING_DONE"]) {
    const call = (await claimSimone(env))!;
    expect(await releaseSimone(env, id, call.lease, code, { zero: true })).toBe(true);
  }
  expect(await status(id)).toEqual({ status: "failed", error: "NOTHING_DONE" });
});

it("never records a launcher line that carries a credential", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "x", body: "Do it." });
  const call = (await claimSimone(env))!;
  const secret = "re_" + "B".repeat(32);
  expect(await releaseSimone({ ...env, RESEND_API_KEY: secret } as typeof env, id, call.lease, "RUN_EXIT_1",
    { noModel: true, why: `claude: bad key ${secret}` })).toBe(true);
  const stop = await row<{ detail: string }>("SELECT detail FROM task_events WHERE task_id = ? AND event = 'named_stop'", id);
  expect(JSON.parse(stop!.detail)).toEqual({ code: "RUN_EXIT_1", why: null, resume_at: null });
});

it("the release route reads no_model and why, and refuses a no-model run called empty or partial", async () => {
  const token = "olt_" + "c".repeat(64);
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
  const headers = { authorization: `Bearer ${token}` };
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "x", body: "Do it." });
  const call = (await claimSimone(env))!;
  const post = (body: unknown) => apiJson("/api/simone/release", { method: "POST", headers, body });
  const base = { id, lease: call.lease, code: "RUN_EXIT_1" };
  expect((await post({ ...base, no_model: true, zero: true })).status).toBe(400);
  expect((await post({ ...base, no_model: true, partial: { text: "", work: ["x"] } })).status).toBe(400);
  expect((await post({ ...base, no_model: "yes" })).status).toBe(400);
  expect((await post({ ...base, no_model: true, why: "x".repeat(301) })).status).toBe(400);
  expect((await post({ ...base, no_model: true, why: "codex: not logged in" })).body.data).toEqual({ released: true });
  expect(await status(id)).toEqual({ status: "queued", error: "RUN_EXIT_1" });
  const stop = await row<{ detail: string }>("SELECT detail FROM task_events WHERE task_id = ? AND event = 'named_stop'", id);
  expect(JSON.parse(stop!.detail).why).toBe("codex: not logged in");
});

it("a task requeued by hand gets its empty-run and no-model counts back", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Find it", body: "Find it." });
  for (const code of ["NO_OUTPUT_LINE", "NOTHING_DONE"]) {
    const call = (await claimSimone(env))!;
    expect(await releaseSimone(env, id, call.lease, code, { zero: true })).toBe(true);
  }
  expect(await status(id)).toEqual({ status: "failed", error: "NOTHING_DONE" });
  expect((await apiJson(`/api/tasks/${id}/requeue`, { method: "POST" })).status).toBe(200);
  expect(await row("SELECT status, json_extract(input, '$.simone_zero_runs') AS z, json_extract(input, '$.agent') AS agent FROM tasks WHERE id = ?", id))
    .toEqual({ status: "queued", z: null, agent: "simone" });
  // A fair retry: one empty run does not fail it again.
  const call = (await claimSimone(env))!;
  expect(await releaseSimone(env, id, call.lease, "NO_OUTPUT_LINE", { zero: true })).toBe(true);
  expect(await status(id)).toEqual({ status: "queued", error: "NO_OUTPUT_LINE" });
});
