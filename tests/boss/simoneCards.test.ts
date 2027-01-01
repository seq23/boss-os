/**
 * Simone works the queue like the tail does (her ruling; FEATURE_RULES "Simone: was the work really done" 8).
 * Every card verb is an additive, logged write with her as actor; none deletes. Invented cards only.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage, type SimoneMessage } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { checkSimoneRepairs, SIMONE_CARD_TOOLS } from "../../src/worker/boss/agents/simoneCards";
import { superviseJobs } from "../../src/worker/boss/agents/supervision";
import { buildPromptParts } from "../../src/worker/boss/queue/consumer";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { pastOneWorkingDay } from "../../src/shared/boss/supervision/owed.mjs";
import { all, apiJson, row, uid } from "./helpers";

const HOUR = 3_600_000;

const RULED = "It is Saturday; check the calendar again before answering.";

/** A brain with invented Settled decisions lines: what an overrule may quote. */
const recorded = (lines = `- 2026-01-05 \u2014 ${RULED} \u2014 invented\n- 2026-01-06 \u2014 **Never send the weekly note** without a second read. \u2014 invented`,
  outside = "An invented note that sits outside the rulings.") =>
  env.DB.prepare(`INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES ('personal', 'Personal', ?, 1, 'test')`)
    .bind(`# Personal\n\n## History\n\n${outside}\n\n## Settled decisions\n\n${lines}\n`).run();

/** A queue that records what was sent, or is down. Nothing is consumed behind the test's back. */
function queue() {
  const sent: unknown[] = [];
  const state = { down: false };
  const worker = { ...env, TASKS: { send: async (message: unknown) => {
    if (state.down) throw new Error("fixture queue outage");
    sent.push(message);
  } } } as unknown as typeof env;
  return { worker, sent, state };
}

/** A live Simone run from a message of the given source. */
async function aRun(source: SimoneMessage["source"] = "boss_page") {
  const id = await fileSimoneMessage(env, { source, subject: `Work the queue ${uid("sub")}`, body: "Get it moving." } as SimoneMessage);
  const { lease } = (await claimSimone(env))!;
  return { id, lease };
}

async function simone(worker = queue().worker, source?: SimoneMessage["source"]) {
  const run = await aRun(source);
  return {
    run,
    use: (tool: string, args: Record<string, unknown> | string) => simoneTool(worker, {
      ...run, tool, task: typeof args === "string" ? args : JSON.stringify(args),
    }) as Promise<any>,
  };
}

/** A research card that may run again without a person, unless a field says otherwise. */
async function aCard(over: Record<string, unknown> = {}) {
  const id = (over.id as string) ?? uid("tsk");
  const card: Record<string, unknown> = {
    id, lane: "ops", employee_id: "emp_research", title: `Fixture card ${id}`, input: '{"prompt":"Check the fixture"}',
    status: "failed", created_at: 1, started_at: 2, finished_at: 3, error: "The source was unavailable", output: null,
    attempts: 1, risk: "low", audience: "internal", execution_assignment: "AI_EXECUTE_WITH_NOTICE",
    intake_kind: "research", envelope_id: "env_fixture", ...over,
  };
  const cols = Object.keys(card);
  await env.DB.prepare(`INSERT INTO tasks (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`)
    .bind(...cols.map((c) => card[c])).run();
  return id;
}

const card = (id: string) => row<any>("SELECT * FROM tasks WHERE id = ?", id);
const events = (id: string) => all<{ event: string; detail: string }>(
  "SELECT event, detail FROM task_events WHERE task_id = ? AND event <> 'intake' ORDER BY ts, id", id);
const liveRunOf = (id: string, finished: number | null = null) => env.DB.prepare(
  `INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?, ?, 'bk_codex', '{}', 2, ?, 'running')`,
).bind(uid("brn"), id, finished).run();

/** The event is on the card with Simone as actor, and the audit log says the same. */
async function logged(id: string, event: string, verb: string, run: string) {
  const found = (await events(id)).find((e) => e.event === event);
  expect(found, `${verb} left no ${event} event`).toBeTruthy();
  const detail = JSON.parse(found!.detail);
  expect(detail).toMatchObject({ by: "Simone", verb, run });
  expect(await row("SELECT actor FROM audit_log WHERE entity_id = ? AND action = ?", id, `card.${verb}`)).toEqual({ actor: "Simone" });
  return detail;
}

describe("the real /api/simone/tool route", () => {
  it("lets every card verb, and retry_team_task, through her named-tool registry", async () => {
    const token = `olt_${"d".repeat(64)}`;
    await setSetting(env.DB, TOKEN_KEY, await sha256Hex(token));
    const run = await aRun();
    const call = (tool: string, task: string) => apiJson<any>("/api/simone/tool",
      { method: "POST", body: { ...run, tool, task }, headers: { authorization: `Bearer ${token}` } });
    for (const tool of SIMONE_CARD_TOOLS) {
      expect((await call(tool, "not json")).body.data, tool).toMatchObject({ ok: false, code: "CARD_ARGUMENTS_REQUIRED" });
    }
    expect((await call("retry_team_task", "tsk_nobody")).body.data).toMatchObject({ ok: false, code: "TASK_NOT_RETRYABLE" });
    const id = await aCard({ status: "queued", error: null, finished_at: null });
    expect((await call("assign_card", JSON.stringify({ id, seat: "emp_knowledge", reason: "Knowledge owns it." }))).body.data)
      .toMatchObject({ ok: true, receipt: id });
  });
});

describe("only a trusted, unsteered run may work a card", () => {
  const close = (id: string) => ({ id, reason: "No longer needed." });

  it("refuses a run filed by mail that no verified message of hers stands behind", async () => {
    const id = await aCard();
    const { use } = await simone(queue().worker, "boss_inbound_mail");
    for (const tool of SIMONE_CARD_TOOLS) expect(await use(tool, close(id)), tool).toEqual({ ok: false, code: "CARD_NOT_AUTHORIZED" });
    expect((await card(id)).status).toBe("failed");
    expect(await events(id)).toEqual([]);
  });

  it("refuses a run that was steered to a hold", async () => {
    const id = await aCard();
    const { run, use } = await simone();
    await env.DB.prepare("UPDATE tasks SET input = json_set(input, '$.steer_pending', 1) WHERE id = ?").bind(run.id).run();
    expect(await use("close_card", close(id))).toEqual({ ok: false, code: "CARD_NOT_AUTHORIZED" });
    expect((await card(id)).status).toBe("failed");
  });

  it("writes nothing when the run is steered to a hold between the gate and the write", async () => {
    const id = await aCard();
    let running = "";
    const DB = {
      batch: env.DB.batch.bind(env.DB),
      prepare: (sql: string) => {
        const real = env.DB.prepare(sql);
        if (!sql.startsWith("UPDATE tasks SET status = 'cancelled'")) return real; // the write close_card makes
        return { bind: (...args: unknown[]) => ({ first: async () => {
          await env.DB.prepare("UPDATE tasks SET input = json_set(input, '$.steer_pending', 1) WHERE id = ?").bind(running).run();
          return real.bind(...args).first();
        } }) };
      },
    };
    const { run, use } = await simone({ ...queue().worker, DB } as unknown as typeof env);
    running = run.id;
    expect(await use("close_card", close(id))).toEqual({ ok: false, code: "CARD_NOT_ELIGIBLE" });
    expect((await card(id)).status).toBe("failed");
    expect(await events(id)).toEqual([]);
  });
});

describe("the cards she may touch", () => {
  it.each([
    ["her own card", { execution_assignment: "USER_ONLY" }],
    ["a held card", { input: '{"held_by_her":true}' }],
    ["a card a person took over", { input: '{"taken_over":true}' }],
    ["a card outside the ops lane", { lane: "trading" }],
    ["a card waiting on her approval", { status: "awaiting_approval" }],
    ["a card whose input cannot be read", { input: "not json" }],
  ])("leaves %s alone", async (_name, over) => {
    const id = await aCard(over);
    const before = await card(id);
    const { use } = await simone();
    for (const tool of ["close_card", "reopen_card", "assign_card"]) {
      const args = tool === "assign_card" ? { id, seat: "emp_knowledge", reason: "Try." } : { id, reason: "Try." };
      expect(await use(tool, args), tool).toEqual({ ok: false, code: "CARD_NOT_ELIGIBLE" });
    }
    expect(await card(id)).toEqual(before);
  });

  it("refuses bad arguments, a secret, an unknown card and an unknown seat", async () => {
    const id = await aCard();
    const { use } = await simone({ ...queue().worker, FIXTURE_API_KEY: "fixture-credential-0001" } as typeof env);
    expect(await use("close_card", { id })).toEqual({ ok: false, code: "CARD_REASON_REQUIRED" });
    expect(await use("close_card", { id, reason: "x", delete: "yes" })).toEqual({ ok: false, code: "CARD_ARGUMENTS_UNKNOWN" });
    expect(await use("close_card", { id, reason: "the key is fixture-credential-0001" })).toEqual({ ok: false, code: "CARD_HOLDS_A_SECRET" });
    expect(await use("close_card", { id: "tsk_nobody", reason: "x" })).toEqual({ ok: false, code: "CARD_NOT_FOUND" });
    expect(await use("assign_card", { id, seat: "emp_nobody", reason: "x" })).toEqual({ ok: false, code: "SEAT_NOT_AVAILABLE" });
    expect(await use("assign_card", { id, seat: "emp_repo", reason: "x" })).toEqual({ ok: false, code: "USE_FILE_REPAIR" });
    expect((await card(id)).status).toBe("failed");
  });

  it("refuses to run again a card that needs a person, has run three times or still has a live run", async () => {
    const { use } = await simone();
    const risky = await aCard({ risk: "high" });
    const spent = await aCard({ attempts: 3 });
    const busy = await aCard();
    await liveRunOf(busy);
    for (const id of [risky, spent, busy]) {
      expect(await use("reopen_card", { id, reason: "Again." })).toEqual({ ok: false, code: "CARD_NOT_ELIGIBLE" });
      expect((await card(id)).status).toBe("failed");
    }
  });
});

describe("each verb writes, logs Simone and deletes nothing", () => {
  it("opens a card once, whatever the number of calls", async () => {
    const q = queue();
    const { run, use } = await simone(q.worker);
    const args = { title: "Look into the fixture schedule", seat: "emp_research", brief: "Find the Saturday time.", reason: "It is owed." };
    const first = await use("open_card", args);
    expect(first).toMatchObject({ ok: true });
    expect(await use("open_card", args)).toMatchObject({ ok: true, receipt: first.receipt });
    expect(await card(first.receipt)).toMatchObject({ lane: "ops", employee_id: "emp_research", title: args.title });
    expect(JSON.parse((await card(first.receipt)).input)).toMatchObject({ prompt: args.brief, source: "simone", simone_run: run.id });
    expect(await row("SELECT count(*) AS n FROM tasks WHERE title = ?", args.title)).toEqual({ n: 1 });
    await logged(first.receipt, "opened", "open_card", run.id);
  });

  it("assigns", async () => {
    const id = await aCard({ employee_id: null });
    const { run, use } = await simone();
    expect(await use("assign_card", { id, seat: "emp_research", reason: "Research owns it." })).toEqual({ ok: true, receipt: id });
    expect((await card(id)).employee_id).toBe("emp_research");
    expect(await logged(id, "handed_off", "assign_card", run.id)).toMatchObject({ from: null, to: "emp_research" });
  });

  it("says a card is already on that desk and records no handoff", async () => {
    const id = await aCard();
    const { use } = await simone();
    expect(await use("assign_card", { id, seat: "emp_research", reason: "Research owns it." }))
      .toEqual({ ok: false, code: "CARD_ALREADY_THERE" });
    expect(await events(id)).toEqual([]);
  });

  it("re-plans, and the worker reads her note over the old brief", async () => {
    const id = await aCard();
    const { run, use } = await simone();
    expect(await use("replan_card", { id, brief: "Ask the venue page instead.", reason: "Wrong source." }))
      .toEqual({ ok: true, receipt: id, status: "failed" });
    const after = await card(id);
    const input = JSON.parse(after.input);
    expect(input).toEqual({ prompt: "Check the fixture", simone_note: "Ask the venue page instead." });
    await logged(id, "replanned", "replan_card", run.id);
    const parts = await buildPromptParts(env, after, input);
    expect(parts.instruction).toContain("From Simone, the chief of staff");
    expect(parts.instruction).toContain("Ask the venue page instead.");
    expect((await buildPromptParts(env, after, { prompt: "Check the fixture" })).instruction).not.toContain("From Simone");
  });

  it("closes, keeps the card and what it said, then reopens it", async () => {
    const id = await aCard();
    const q = queue();
    const { run, use } = await simone(q.worker);
    expect(await use("close_card", { id, reason: "Duplicate." })).toEqual({ ok: true, receipt: id, status: "cancelled" });
    expect(await card(id)).toMatchObject({ status: "cancelled", error: "Closed by Simone: Duplicate." });
    expect(await logged(id, "closed", "close_card", run.id)).toMatchObject({ from: { status: "failed", error: "The source was unavailable" } });
    expect(await use("reopen_card", { id, reason: "Not a duplicate." })).toEqual({ ok: true, receipt: id, status: "queued" });
    expect(await card(id)).toMatchObject({ status: "queued", error: null, finished_at: null });
    expect(q.sent).toEqual([{ taskId: id, lane: "ops" }]);
    await logged(id, "requeued", "reopen_card", run.id);
  });

  it("never reopens a card she or the queue cancelled", async () => {
    const id = await aCard({ status: "cancelled", error: "Cancelled by the owner" });
    const { use } = await simone();
    for (const tool of ["reopen_card", "restart_run"]) expect(await use(tool, { id, reason: "x" }), tool).toEqual({ ok: false, code: "CARD_NOT_ELIGIBLE" });
    expect((await card(id)).status).toBe("cancelled");
  });

  it("will not stop or restart a cloud run that is still alive", async () => {
    const id = await aCard({ status: "running", error: null, finished_at: null, started_at: Date.now() });
    const { use } = await simone();
    expect(await use("stop_run", { id, reason: "Stuck." })).toEqual({ ok: false, code: "CARD_STILL_RUNNING" });
    expect(await use("restart_run", { id, reason: "Stuck." })).toEqual({ ok: false, code: "CARD_STILL_RUNNING" });
    expect((await card(id)).status).toBe("running");
  });

  it("goes by the latest start, not the first, to call a run dead", async () => {
    const id = await aCard({ status: "running", error: null, finished_at: null, started_at: 2 });
    await env.DB.prepare("INSERT INTO task_events (id, task_id, ts, event) VALUES (?, ?, ?, 'started')").bind(uid("tev"), id, Date.now()).run();
    const { use } = await simone();
    expect(await use("restart_run", { id, reason: "Stuck." })).toEqual({ ok: false, code: "CARD_STILL_RUNNING" });
  });

  it("stops a live Mac run and closes its run record", async () => {
    const id = await aCard({ status: "running", error: null, finished_at: null, started_at: Date.now() });
    await liveRunOf(id);
    const { run, use } = await simone();
    expect(await use("stop_run", { id, reason: "Wrong brief." })).toEqual({ ok: true, receipt: id, status: "cancelled" });
    expect(await all("SELECT status, error, finished_at IS NOT NULL AS done FROM backend_runs WHERE task_id = ?", id))
      .toEqual([{ status: "cancelled", error: "Stopped by Simone: Wrong brief.", done: 1 }]);
    await logged(id, "stopped", "stop_run", run.id);
  });

  it("restarts a dead run and a run she stopped", async () => {
    const dead = await aCard({ status: "running", error: null, finished_at: null, started_at: Date.now() - HOUR });
    const q = queue();
    const { run, use } = await simone(q.worker);
    expect(await use("restart_run", { id: dead, reason: "It died." })).toEqual({ ok: true, receipt: dead, status: "queued" });
    await logged(dead, "requeued", "restart_run", run.id);
    const stopped = await aCard({ status: "queued", error: null, finished_at: null });
    await use("stop_run", { id: stopped, reason: "Hold on." });
    expect(await use("restart_run", { id: stopped, reason: "Go." })).toEqual({ ok: true, receipt: stopped, status: "queued" });
    expect(q.sent).toEqual([{ taskId: dead, lane: "ops" }, { taskId: stopped, lane: "ops" }]);
  });

  it("overrules a finished card: it runs again with the ruling, and the old result is kept", async () => {
    const id = await aCard({ status: "done", error: null, output: "The meeting is on Friday." });
    const q = queue();
    await recorded();
    const { run, use } = await simone(q.worker);
    expect(await use("overrule_card", { id, ruling: RULED, reason: "Wrong day." }))
      .toEqual({ ok: true, receipt: id, status: "queued" });
    expect(JSON.parse((await card(id)).input).simone_note).toBe(`The last result was overruled. Ruling: ${RULED}`);
    expect(await logged(id, "overruled", "overrule_card", run.id)).toMatchObject({ from: { status: "done", output: "The meeting is on Friday." } });
    expect(q.sent).toEqual([{ taskId: id, lane: "ops" }]);
  });

  it.each([
    ["reopen_card", "failed", {}],
    ["overrule_card", "done", { ruling: RULED }],
  ])("%s puts the card back exactly as it was when the queue is down", async (tool, status, extra) => {
    const id = await aCard({ status });
    const before = await card(id);
    const q = queue();
    q.state.down = true;
    await recorded();
    const { use } = await simone(q.worker);
    expect(await use(tool, { id, reason: "Again.", ...extra })).toEqual({ ok: false, code: "QUEUE_UNAVAILABLE" });
    expect(await card(id)).toEqual(before);
    expect(await events(id)).toEqual([]);
  });
});

describe("an overrule quotes a ruling on record", () => {
  const tryIt = async (ruling: string, worker?: typeof env) => {
    const id = await aCard({ status: "done", error: null, output: "Old answer." });
    const q = queue();
    const before = await card(id);
    const { use } = await simone(worker ?? q.worker);
    const result = await use("overrule_card", { id, ruling, reason: "Wrong." });
    return { id, result, before, sent: q.sent };
  };

  it("takes a whole sentence from a Settled decisions line, whatever its emphasis, and says which brain", async () => {
    await recorded();
    const { id, result } = await tryIt("never send the weekly note without a second read");
    expect(result).toEqual({ ok: true, receipt: id, status: "queued" });
    const [event] = (await events(id)).filter((e: any) => e.event === "overruled");
    expect(JSON.parse((event as any).detail).ruling_brain).toBe("personal");
  });

  it.each([
    ["words nobody recorded", "Always send the weekly note at once."],
    ["a cut quote that drops its never", "send the weekly note without a second read"],
    ["a cut quote that drops its end", "Never send the weekly note"],
    ["a line that is not a Settled decision", "An invented note that sits outside the rulings."],
  ])("refuses %s and changes nothing", async (_why, ruling) => {
    await recorded();
    const { id, result, before, sent } = await tryIt(ruling);
    expect(result).toEqual({ ok: false, code: "RULING_NOT_RECORDED" });
    expect(await card(id)).toEqual(before);
    expect(await events(id)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("refuses a quote too short to be a ruling", async () => {
    await recorded("- 2026-01-05 \u2014 Check it. \u2014 invented");
    expect((await tryIt("Check it.")).result).toEqual({ ok: false, code: "RULING_TOO_SHORT" });
  });

  it("refuses when the brains cannot be read, or hold no rulings at all", async () => {
    await recorded();
    const q = queue();
    const down = { ...q.worker, DB: new Proxy(env.DB, { get: (db, key) => key === "prepare"
      ? (sql: string) => { if (/FROM brains/.test(sql)) throw new Error("fixture brains outage"); return db.prepare(sql); }
      : typeof (db as any)[key] === "function" ? (db as any)[key].bind(db) : (db as any)[key] }) } as typeof env;
    expect((await tryIt(RULED, down)).result).toEqual({ ok: false, code: "RULINGS_UNREADABLE" });
    await env.DB.prepare(`DELETE FROM brains`).run();
    expect((await tryIt(RULED)).result).toEqual({ ok: false, code: "RULINGS_UNREADABLE" });
  });
});

describe("a card she moves to another desk", () => {
  it("comes back to its old desk when the queue is down, with the move and the put-back both on record", async () => {
    const id = await aCard({ status: "done" });
    const before = await card(id);
    const q = queue();
    q.state.down = true;
    await recorded();
    const { use } = await simone(q.worker);
    expect(await use("overrule_card", { id, seat: "emp_knowledge", ruling: RULED, reason: "Wrong desk." }))
      .toEqual({ ok: false, code: "QUEUE_UNAVAILABLE" });
    expect(await card(id)).toEqual(before);
    const moves = (await events(id)).map((e: any) => [e.event, JSON.parse(e.detail).from, JSON.parse(e.detail).to]);
    expect(moves.sort()).toEqual([["handed_off", "emp_knowledge", "emp_research"], ["handed_off", "emp_research", "emp_knowledge"]]);
  });
});

describe("a repair she files stays on her check until a later run proves it", () => {
  const overdue = (first: number, now: number) => pastOneWorkingDay(first, now);
  const watch = (id: string) => row<any>("SELECT status, hers, first_at FROM system_alarms WHERE alarm_key = ?", `task:repair:${id}`);

  it("files the repair at once, keeps it while unproven and closes it on a good later run", async () => {
    const id = await aCard();
    const q = queue();
    const { run, use } = await simone(q.worker);
    const filed = await use("file_repair", { id, reason: "The source reader is broken." });
    expect(filed).toMatchObject({ ok: true, receipt: `task:repair:${id}` });
    expect(filed.repair).toBeTruthy();
    await logged(id, "repair_filed", "file_repair", run.id);
    const first = (await watch(id)).first_at;

    const lines = await checkSimoneRepairs(q.worker, first + HOUR, () => false);
    expect(lines.filter((l) => l.text.includes(id))).toEqual([expect.objectContaining({ hers: false, told: false })]);
    expect(await watch(id)).toMatchObject({ status: "open" });

    const later = await checkSimoneRepairs(q.worker, first + 96 * HOUR, overdue);
    expect(later.find((l) => l.text.includes(id))).toMatchObject({ hers: true });

    await env.DB.prepare("UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ?").bind(first + 97 * HOUR, id).run();
    await checkSimoneRepairs(q.worker, first + 98 * HOUR, overdue);
    expect(await watch(id)).toMatchObject({ status: "closed" });
  });

  it("does not take a run that finished before the filing as proof", async () => {
    const id = await aCard();
    const q = queue();
    const { use } = await simone(q.worker);
    await env.DB.prepare("UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ?").bind(Date.now() - HOUR, id).run();
    expect(await use("file_repair", { id, reason: "It said done and produced nothing." })).toMatchObject({ ok: true });
    const first = (await watch(id)).first_at;
    await checkSimoneRepairs(q.worker, first + HOUR, () => false);
    expect(await watch(id)).toMatchObject({ status: "open" });
  });

  it("is checked by her daily job check", async () => {
    const id = await aCard();
    const q = queue();
    const { use } = await simone(q.worker);
    await use("file_repair", { id, reason: "Broken." });
    const first = (await watch(id)).first_at;
    await env.DB.prepare("UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ?").bind(first + HOUR, id).run();
    await superviseJobs(q.worker, [], first + 2 * HOUR);
    expect(await watch(id)).toMatchObject({ status: "closed" });
  });
});

describe("withdrawing a queued repair", () => {
  async function queuedRepair(claimedAt: number | null, origin = "repair") {
    const id = await aCard({ employee_id: "emp_repo", status: "queued", error: null, finished_at: null });
    const change = uid("rc");
    await env.DB.prepare(`INSERT INTO repo_changes
      (id, task_id, origin, instruction, phase, claimed_at, claimed_by, claimed_phase, created_at, updated_at)
      VALUES (?, ?, ?, 'Check the fixture', 'plan', ?, ?, ?, 1, 1)`)
      .bind(change, id, origin, claimedAt, claimedAt ? "fixture-runner" : null, claimedAt ? "plan" : null).run();
    return { id, change };
  }

  it.each([null, 1])("closes a repair with claim timestamp %s and removes it from the runner queue", async (claimedAt) => {
    const { id, change } = await queuedRepair(claimedAt);
    const { run, use } = await simone();
    const reason = "Duplicate repair filed by mistake.";
    const queueView = async () => (await apiJson("/api/repo-changes/claimable")).body.data;
    expect((await queueView()).claimable).toContainEqual(expect.objectContaining({ id: change }));
    expect(await use("stop_run", { id, reason })).toEqual({ ok: false, code: "CARD_NOT_ELIGIBLE" });
    expect(await use("close_card", { id, reason })).toEqual({ ok: true, receipt: id, status: "cancelled" });
    expect(await card(id)).toMatchObject({ status: "cancelled", error: `Closed by Simone: ${reason}` });
    expect(await logged(id, "closed", "close_card", run.id)).toMatchObject({ reason, repo_change_id: change });
    expect((await queueView()).claimable).not.toContainEqual(expect.objectContaining({ id: change }));
    expect((await apiJson(`/api/repo-changes/${change}/claim`,
      { method: "POST", body: { device_id: "fixture-runner" } })).status).toBe(409);
    expect((await use("reopen_card", { id, reason: "Try again." })).ok).toBe(false);
  });

  it.each([
    ["a live runner claim", "repair", true, "CARD_STILL_RUNNING"],
    ["an owner-requested change", "owner", false, "CARD_NOT_ELIGIBLE"],
  ] as const)("leaves %s alone", async (_name, origin, live, code) => {
    const { id } = await queuedRepair(live ? Date.now() : null, origin);
    const { use } = await simone();
    expect(await use("close_card", { id, reason: "Duplicate." })).toEqual({ ok: false, code });
    expect(await card(id)).toMatchObject({ status: "queued" });
    expect(await events(id)).toEqual([]);
  });
});
