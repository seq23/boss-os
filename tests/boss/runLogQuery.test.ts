import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
// @ts-ignore plain ESM module
import { runsSql } from "../../scripts/ops/lib/run-log-sql.mjs";

/**
 * The run log reads every executor, the way alarms/kendra.ts `runsFor` does: a local job's duty_runs row, a Worker
 * duty's `ran_in_worker` audit row, and an agent duty's materialised task once it has finished.
 */
const E = env as any;
const H = 3_600_000;

describe("the run log's runs query, against the real schema", () => {
  it("counts a run from each executor, and leaves out old rows and tasks still open", async () => {
    const pick = async (executor: string) =>
      (await E.DB.prepare(`SELECT s.id, e.name FROM standing_duties s JOIN employees e ON e.id = s.employee_id WHERE s.executor = ? AND s.removed_at IS NULL ORDER BY s.id LIMIT 1`)
        .bind(executor).first()) as { id: string; name: string };
    const local = await pick("local_job");
    const worker = await pick("worker");
    const agent = await pick("agent");
    expect(local && worker && agent).toBeTruthy();
    const now = 2_000_000_000_000;
    const since = now - 24 * H;
    const audit = (id: string, duty: string, action: string, ts: number, detail = "{}") =>
      E.DB.prepare(`INSERT INTO audit_log (id, ts, actor, lane, entity_type, entity_id, action, detail) VALUES (?,?, 'system', 'ops', 'standing_duty', ?, ?, ?)`)
        .bind(id, ts, duty, action, detail).run();
    await E.DB.prepare(`INSERT INTO duty_runs (id, duty_id, local_job, finished_at, outcome, source, created_at) VALUES ('dr_rl_new', ?, 'x', ?, 'ok', 'launchd', ?)`).bind(local.id, now - H, now - H).run();
    await E.DB.prepare(`INSERT INTO duty_runs (id, duty_id, local_job, finished_at, outcome, source, created_at) VALUES ('dr_rl_old', ?, 'x', ?, 'ok', 'launchd', ?)`).bind(local.id, since - H, since - H).run();
    await audit("al_rl_worker", worker.id, "ran_in_worker", now - 2 * H, JSON.stringify({ written: 3 }));
    for (const [task, status] of [["tsk_rl_done", "done"], ["tsk_rl_failed", "failed"], ["tsk_rl_open", "running"]] as const) {
      await E.DB.prepare(`INSERT INTO tasks (id, lane, title, status, created_at) VALUES (?, 'ops', 'A run', ?, ?)`).bind(task, status, now - 3 * H).run();
      await audit(`al_rl_${task}`, agent.id, "materialised", now - 3 * H, JSON.stringify({ task_id: task }));
    }
    const { results } = await E.DB.prepare(runsSql(since)).all();
    const mine = (results as Array<{ duty_id: string; outcome: string; owner: string }>)
      .filter((r) => [local.id, worker.id, agent.id].includes(r.duty_id))
      .map((r) => `${r.duty_id}:${r.outcome}:${r.owner}`)
      .sort();
    expect(mine).toEqual([
      `${agent.id}:failed:${agent.name}`,
      `${agent.id}:ok:${agent.name}`,
      `${local.id}:ok:${local.name}`,
      `${worker.id}:ok:${worker.name}`,
    ].sort());
  });
});
