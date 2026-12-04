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
import { all, apiJson, insertTask, row, uid } from "./helpers";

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
 * A STOP CARRIES ITS REASON (4 Dec 2026, rc_m90h5mh43jfzk8x3): the 3 December schedules unit was failed
 * RUN_EXIT_1 with the launcher's own words thrown away. The reason now reaches the task's events, the
 * Notices line and the one failed-task alert; a requeue is a real retry.
 */
const WHY = "The Codex fallback exited 1 (RUN_EXIT_1): “Error: unknown config key”. Log: /fixture/runs/abc";
const stopEvents = (id: string) => all<{ id: string; detail: string }>("SELECT id, detail FROM task_events WHERE task_id = ? AND event = 'named_stop' ORDER BY ts, id", id);
const failedEvents = (id: string) => all<{ detail: string }>("SELECT detail FROM system_events WHERE scope = 'queue' AND event = 'task_failed' AND entity_id = ?", id);

it("a release keeps its reason: one named_stop event per attempt, the Notices line and the failed-task alert say why", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Find the venue", body: "Find the venue." });
  const first = (await claimSimone(env))!;
  expect(await releaseSimone(env, id, first.lease, "RUN_EXIT_1", { zero: true, why: WHY })).toBe(true);
  expect((await stopEvents(id)).map((e) => JSON.parse(e.detail))).toEqual([{ code: "RUN_EXIT_1", why: WHY }]);
  expect(await failedEvents(id)).toEqual([]);
  const second = (await claimSimone(env))!;
  expect(await releaseSimone(env, id, second.lease, "RUN_EXIT_1", { zero: true, why: WHY })).toBe(true);
  // A repeat release of the same lease writes nothing new.
  expect(await releaseSimone(env, id, second.lease, "RUN_EXIT_1", { zero: true, why: WHY })).toBe(false);
  expect(await stopEvents(id)).toHaveLength(2);
  expect(await status(id)).toEqual({ status: "failed", error: "RUN_EXIT_1" });
  const body = (await row<{ body: string }>("SELECT body FROM boss_task_notices WHERE task_id = ?", id))!.body;
  expect(body).toContain("Error: unknown config key");
  const failed = await failedEvents(id);
  expect(failed).toHaveLength(1);
  const message = JSON.parse(failed[0]!.detail).message as string;
  expect(message).toBe(`RUN_EXIT_1: ${WHY}`);
  const { failedTaskAlertText, groupErrorEvents } = await import("../../src/worker/boss/today/errorAlerts");
  const group = groupErrorEvents([{ id: "e1", ts: Date.now(), scope: "queue", event: "task_failed", detail: failed[0]!.detail }])[0]!;
  expect(failedTaskAlertText(1, group)).toContain("Error: unknown config key");
});

it("a failure with no reason still says so on the alert, and a reason holding a credential is never stored", async () => {
  const secret = "sk_live_" + "Z".repeat(30);
  const withKey = { ...env, STRIPE_SECRET_KEY: secret } as unknown as typeof env;
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "x", body: "Do it." });
  for (let n = 0; n < 2; n++) {
    const call = (await claimSimone(env))!;
    expect(await releaseSimone(withKey, id, call.lease, "RUN_EXIT_1", { zero: true, why: `crashed with ${secret}` })).toBe(true);
  }
  const events = await all<{ detail: string }>("SELECT detail FROM task_events WHERE task_id = ?", id);
  expect(JSON.stringify(events)).not.toContain(secret);
  expect((await stopEvents(id)).map((e) => JSON.parse(e.detail).why)).toEqual([null, null]);
  const notices = await all<{ body: string }>("SELECT body FROM boss_task_notices WHERE task_id = ?", id);
  expect(JSON.stringify(notices)).not.toContain(secret);
  expect(JSON.parse((await failedEvents(id))[0]!.detail).message).toBe("RUN_EXIT_1: Simone's run stopped and gave no reason.");
});

it("the release route takes one plain line of reason and refuses a multi-line or over-long one", async () => {
  const token = "olt_" + "c".repeat(64);
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
  const headers = { authorization: `Bearer ${token}` };
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "x", body: "Do it." });
  const call = (await claimSimone(env))!;
  const post = (body: unknown) => apiJson("/api/simone/release", { method: "POST", headers, body });
  const base = { id, lease: call.lease, code: "RUN_EXIT_1" };
  expect((await post({ ...base, why: "line one\nline two" })).status).toBe(400);
  expect((await post({ ...base, why: "x".repeat(301) })).status).toBe(400);
  expect((await post({ ...base, why: 42 })).status).toBe(400);
  expect((await post({ ...base, why: "   " })).status).toBe(400);
  expect((await post({ ...base, why: WHY })).body.data).toEqual({ released: true });
  expect((await stopEvents(id)).map((e) => JSON.parse(e.detail))).toEqual([{ code: "RUN_EXIT_1", why: WHY }]);
});

it("a requeued Simone task gets a real retry: its spent empty-run budget is cleared; another task's input is untouched", async () => {
  const id = await fileSimoneMessage(env, { source: "boss_page", subject: "Find the venue", body: "Find the venue." });
  for (let n = 0; n < 2; n++) {
    const call = (await claimSimone(env))!;
    await releaseSimone(env, id, call.lease, "RUN_EXIT_1", { zero: true, why: WHY });
  }
  expect(await status(id)).toEqual({ status: "failed", error: "RUN_EXIT_1" });
  expect((await apiJson(`/api/tasks/${id}/requeue`, { method: "POST" })).status).toBe(200);
  expect(await row("SELECT json_extract(input, '$.simone_zero_runs') AS zeros, json_extract(input, '$.agent') AS agent FROM tasks WHERE id = ?", id))
    .toEqual({ zeros: null, agent: "simone" });
  const again = (await claimSimone(env))!;
  expect(again.id).toBe(id);
  expect(await releaseSimone(env, id, again.lease, "RUN_EXIT_1", { zero: true, why: WHY })).toBe(true);
  // The first empty stop after a requeue queues once more instead of failing on the spot.
  expect(await status(id)).toEqual({ status: "queued", error: "RUN_EXIT_1" });

  const other = uid("tsk");
  await insertTask({ id: other, status: "failed", input: JSON.stringify({ simone_zero_runs: 2, agent: "someone_else" }) });
  expect((await apiJson(`/api/tasks/${other}/requeue`, { method: "POST" })).status).toBe(200);
  expect(await row("SELECT json_extract(input, '$.simone_zero_runs') AS zeros FROM tasks WHERE id = ?", other)).toEqual({ zeros: 2 });
});
