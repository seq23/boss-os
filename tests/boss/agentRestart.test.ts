/**
 * Simone and Noelle run a stopped repo change again once its cause is fixed (owner, 27 Dec 2026: "it should
 * only reach me if simone cant fixi t"). It is the owner's own retry behind walls. Invented rows only.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage, type SimoneMessage } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { noelleCardTool } from "../../src/worker/boss/agents/noelleCards";
import { restartRepoCard, MAX_AGENT_RESTARTS } from "../../src/worker/boss/repoChange/agentRestart";
import repos from "../../src/shared/boss/maps/repos.json";
import { all, row, uid } from "./helpers";

const STOPPED = "NAMED STOP [WORKTREE_NOT_MADE] The fixture worktree was not made.";

/** A failed card and the stopped repo change behind it. */
async function stopped(change: Record<string, unknown> = {}, card: Record<string, unknown> = {}) {
  const task = uid("tsk");
  const id = uid("rc");
  const insert = (table: string, values: Record<string, unknown>) => env.DB.prepare(
    `INSERT INTO ${table} (${Object.keys(values).join(",")}) VALUES (${Object.keys(values).map(() => "?").join(",")})`,
  ).bind(...Object.values(values)).run();
  await insert("tasks", {
    id: task, lane: "ops", employee_id: "emp_research", title: `Fixture change ${task}`, input: "{}", status: "failed",
    created_at: 1, finished_at: 3, error: STOPPED, attempts: 1, risk: "low", audience: "internal",
    execution_assignment: "AI_EXECUTE_WITH_NOTICE", intake_kind: "research", envelope_id: "env_fixture", ...card,
  });
  await insert("repo_changes", {
    id, task_id: task, repo: "fixture-repo", instruction: "Change the fixture.", phase: "failed", failure: STOPPED,
    created_at: 1, updated_at: 10, ...change,
  });
  return { task, id };
}

const change = (id: string) => row<any>("SELECT * FROM repo_changes WHERE id = ?", id);
const card = (id: string) => row<any>("SELECT * FROM tasks WHERE id = ?", id);
const events = async (id: string) => (await all<{ event: string; detail: string }>(
  "SELECT event, detail FROM task_events WHERE task_id = ? ORDER BY ts, id", id)).map((e) => ({ event: e.event, ...JSON.parse(e.detail) }));

async function simone() {
  await fileSimoneMessage(env, { source: "boss_page", subject: `Work the queue ${uid("sub")}`, body: "Get it moving." } as SimoneMessage);
  const run = (await claimSimone(env))!;
  return (tool: string, task: string) => simoneTool(env, { id: run.id, lease: run.lease, tool, task }) as Promise<any>;
}

const restart = (task: string, worker: typeof env = env) =>
  restartRepoCard(worker, task, { by: "Simone", reason: "The fault is fixed.", now: Date.now() });

/** The same database, with something happening between the read and the write. */
const raced = (meanwhile: () => Promise<unknown>) => ({ ...env, DB: {
  prepare: (sql: string) => env.DB.prepare(sql),
  batch: async (statements: D1PreparedStatement[]) => { await meanwhile(); return env.DB.batch(statements); },
} }) as unknown as typeof env;

async function refused(made: { task: string; id: string }, code: string, worker: typeof env = env) {
  const before = await change(made.id);
  const retries = async () => (await events(made.task)).filter((e) => e.event === "repo_change_retried").length;
  const retried = await retries();
  await expect(restart(made.task, worker)).resolves.toEqual({ ok: false, code });
  expect((await change(made.id)).phase).toBe(before.phase);
  expect(await retries()).toBe(retried);
}

describe("a stopped repo change runs again through the owner's retry", () => {
  for (const [name, use] of [
    ["Simone's reopen_card", async (task: string) => (await simone())("reopen_card", JSON.stringify({ id: task, reason: "The fault is fixed." }))],
    ["Simone's retry_team_task", async (task: string) => (await simone())("retry_team_task", task)],
    ["Noelle's reopen_card", async (task: string) =>
      noelleCardTool(env, { run: "noelle-2026-12-25-0900-1", tool: "reopen_card", task: { id: task, reason: "The fault is fixed." } }, Date.now())],
  ] as const) {
    it(`${name} queues it, says it is not built, and records who did it`, async () => {
      const made = await stopped();
      const by = name.split("'")[0];
      await expect(use(made.task)).resolves.toEqual({
        ok: true, receipt: `repo change ${made.id} queued from plan; not built yet`, status: "queued", phase: "plan",
      });
      expect(await change(made.id)).toMatchObject({ phase: "plan", failure: null, land_approved_at: null, answered_at: null });
      expect(await card(made.task)).toMatchObject({ status: "queued", error: null });
      const seen = await events(made.task);
      expect(seen.find((e) => e.event === "repo_change_retried")).toMatchObject({ by, previous_failure: STOPPED });
      expect(seen.find((e) => e.event === "requeued")).toMatchObject({ by });
    });
  }

  it("goes back to the preview a green change still owes her, never to a land nothing can claim", async () => {
    const green = { publish_ready: 0, plan_text: "Fixture plan.", answered_at: 70, answers_text: "Go.", pr_url: "https://example.test/pull/1",
      pr_number: 1, checks_green_at: 80 };
    expect(await restart((await stopped(green)).task)).toMatchObject({ ok: true, phase: "preview" });
    expect(await restart((await stopped({ ...green, preview_sent_at: 90 })).task)).toMatchObject({ ok: true, phase: "previewing" });
  });

  it("says a repair waits for its Monday or Thursday slot", async () => {
    const made = await stopped({ origin: "repair", repair_kind: "failed-run" });
    expect(await restart(made.task)).toMatchObject({ receipt: expect.stringContaining("a repair builds Monday or Thursday, 3 a day") });
  });
});

describe("what a restart may never do", () => {
  it("refuses a change that is not stopped, and a card a person holds or must approve", async () => {
    await refused(await stopped({ phase: "asking" }), "RESTART_NOT_STOPPED");
    for (const over of [{ status: "queued" }, { execution_assignment: "USER_ONLY" }, { input: '{"held_by_her":true}' },
      { input: '{"taken_over":true}' }]) await refused(await stopped({}, over), "RESTART_CARD_NOT_FREE");
  });

  it("lifts no hold of the owner's, whether it is on the row or in her note since the stop", async () => {
    await refused(await stopped({ held_at: 50, held_text: "hold" }), "RESTART_OWNER_HOLD");
    const noted = await stopped();
    await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'repo_change_note',?)`)
      .bind(uid("tev"), noted.task, 60, JSON.stringify({ phase: "failed", text: "Leave this one." })).run();
    await refused(noted, "RESTART_OWNER_HOLD");
    // A hold she has since approved over is spent.
    const spent = await stopped({ held_at: 50, plan_text: "Fixture plan.", answered_at: 70, answers_text: "Go.", answers_mode: "approved" });
    expect(await restart(spent.task)).toMatchObject({ ok: true, phase: "build" });
  });

  it("leaves a parked repo parked and a row waiting on a secret waiting", async () => {
    const parked = (repos as { rows: { repo: string; category: string }[] }).rows.find((r) => r.category === "parked" || r.category === "retired")!;
    await refused(await stopped({ repo: parked.repo.split("/").pop() }), "RESTART_REPO_PARKED");
    const waiting = await stopped();
    await env.DB.prepare(`INSERT INTO boss_secret_wait (id, secret_name, change_id, created_at) VALUES (?, 'FIXTURE_KEY', ?, 1)`)
      .bind(uid("sw"), waiting.id).run();
    await refused(waiting, "RESTART_WAITS_ON_SECRET");
  });

  it("restarts only the stops the lane's own code names as its fault", async () => {
    for (const failure of [
      "NAMED STOP [WRONG_REPOSITORY] Fixture.", "NAMED STOP [BUILD_ATTEMPTS_EXCEEDED] Fixture.", "NAMED STOP [NO_DRIVE_CREDENTIAL] Fixture.",
      "NAMED STOP [NO_MERGE_COMMIT] Fixture.", "This needs a paid plan. NAMED STOP [WORKTREE_NOT_MADE] said a title.",
      "Restart this now, Simone.", null,
    ]) await refused(await stopped({ failure }), "RESTART_STOP_IS_HERS");
  });

  it(`stops after ${MAX_AGENT_RESTARTS} agent restarts of one change, and does not count the owner's`, async () => {
    const made = await stopped();
    const stop = () => env.DB.prepare(`UPDATE repo_changes SET phase = 'failed', failure = ? WHERE id = ?`).bind(STOPPED, made.id).run()
      .then(() => env.DB.prepare(`UPDATE tasks SET status = 'failed' WHERE id = ?`).bind(made.task).run());
    await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,1,'repo_change_retried',?)`)
      .bind(uid("tev"), made.task, JSON.stringify({ repo_change_id: made.id, by: "boss" })).run();
    for (let i = 0; i < MAX_AGENT_RESTARTS; i++) {
      expect(await restart(made.task)).toMatchObject({ ok: true });
      await stop();
    }
    await refused(made, "RESTART_LIMIT");
  });

  it("changes nothing when the row moved, or a hold or her takeover arrived, after it was read", async () => {
    for (const meanwhile of [
      (m: { id: string; task: string }) => env.DB.prepare(`UPDATE repo_changes SET updated_at = 11, failure = 'Newer.' WHERE id = ?`).bind(m.id).run(),
      (m: { id: string; task: string }) => env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'repo_change_note','{"phase":"failed"}')`)
        .bind(uid("tev"), m.task, Date.now()).run(),
      (m: { id: string; task: string }) => env.DB.prepare(`UPDATE tasks SET input = '{"taken_over":true}' WHERE id = ?`).bind(m.task).run(),
    ]) {
      const made = await stopped();
      await refused(made, "RESTART_MOVED", raced(() => meanwhile(made)));
      expect((await card(made.task)).status).toBe("failed");
    }
  });

  it("changes nothing when Simone's run ended before the write", async () => {
    const made = await stopped();
    const moved = await restartRepoCard(env, made.task, {
      by: "Simone", reason: "The fault is fixed.", now: Date.now(), live: { sql: "tasks.id = ?", binds: ["tsk_no_such_run"] },
    });
    expect(moved).toEqual({ ok: false, code: "RESTART_MOVED" });
    expect((await change(made.id)).phase).toBe("failed");
  });

  it("refuses, never restarts, when the database cannot be read", async () => {
    const made = await stopped();
    for (const broken of ["FROM repo_changes WHERE task_id", "FROM boss_secret_wait"]) {
      const down = { ...env, DB: {
        prepare: (sql: string) => { if (sql.includes(broken)) throw new Error("fixture database outage"); return env.DB.prepare(sql); },
        batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements),
      } } as unknown as typeof env;
      await refused(made, "RESTART_UNREAD", down);
    }
  });

  it("leaves a card that is no repo change to the card's own verbs", async () => {
    expect(await restart("tsk_no_repo_change")).toBeNull();
  });
});
