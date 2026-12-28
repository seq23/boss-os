/**
 * EVERY KIND OF WORK HAS A LANE (27 Dec 2026). The only live model was cleared to medium risk, so
 * high-risk private work was refused at "capability" and reached the owner as "try again or drop
 * it". Walked here: every kind × risk × sensitivity × cost mode gets a router model, one of her
 * seats, or one of four named rules. Then both doors: the task is seated when it is made, and a task
 * that skipped admission is seated before the router can refuse it. Synthetic content only.
 */
import { env } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COST_MODES, INTAKE_KINDS } from "../../src/shared/boss/governance";
import { backendKindFor } from "../../src/worker/boss/backends/taskKind";
import { clearanceFor, type Clearance } from "../../src/worker/boss/router";
import { admitTask } from "../../src/worker/boss/tasks/admit";
import { handleTask } from "../../src/worker/boss/queue/consumer";
import { validateEnvelope } from "../../scripts/sync-agent/runner.mjs";
import { all, apiJson, insertTask, row } from "./helpers";

let before: { id: string; max_risk: string }[] = [];
/** The live shape: no model on file is cleared above medium. */
beforeAll(async () => {
  before = await all<{ id: string; max_risk: string }>(`SELECT id, max_risk FROM models`);
  await env.DB.prepare(`UPDATE models SET max_risk = 'medium' WHERE max_risk = 'high'`).run();
  await env.DB.prepare(`INSERT OR REPLACE INTO model_job_policies (job_key, label, paid_allowed, updated_at) VALUES ('t_free_job', 'A free-only job', 0, 0)`).run();
});
afterAll(async () => {
  for (const m of before) await env.DB.prepare(`UPDATE models SET max_risk = ? WHERE id = ?`).bind(m.max_risk, m.id).run();
  await env.DB.prepare(`DELETE FROM model_job_policies WHERE job_key = 't_free_job'`).run();
});

const work = (over: Partial<Parameters<typeof clearanceFor>[1]> = {}) => ({
  risk: "high", sensitivity: "private", intakeKind: "decision_support", costMode: "NORMAL",
  jobKey: null, cloudForRestrictedAllowed: false, ...over,
});
const queueEnv = () => ({ ...env, TASKS: { send: async () => {} } }) as unknown as typeof env;

describe("every combination of work has a lane", () => {
  it("is a router model, a seat that takes the kind, or a named rule", async () => {
    const seatKinds = new Map((await all<{ id: string; allowed_kinds: string }>(
      `SELECT id, allowed_kinds FROM execution_backends WHERE id IN ('bk_claude_code','bk_codex')`)).map((b) => [b.id, b.allowed_kinds]));
    const wrong: string[] = [];
    const lanes = new Set<string>();
    for (const intakeKind of INTAKE_KINDS) {
      for (const risk of ["low", "medium", "high"]) {
        for (const sensitivity of ["public", "internal", "private", "restricted"]) {
          for (const costMode of COST_MODES) {
            for (const jobKey of [null, "t_free_job"]) {
              const c: Clearance = await clearanceFor(env.DB, work({ intakeKind, risk, sensitivity, costMode, jobKey }));
              const at = `${intakeKind}/${risk}/${sensitivity}/${costMode}/${jobKey ?? "-"}`;
              lanes.add(c.lane === "rule" ? `rule:${c.rule}` : c.lane);
              if (c.lane === "seat") {
                const kind = backendKindFor(intakeKind);
                if (!kind || !c.seats.some((s) => (seatKinds.get(s) ?? "").includes(`"${kind}"`))) wrong.push(`${at} has no seat for ${kind}`);
              }
              // A rule refuses only under its own condition; anything else refused is a gap.
              if (c.lane === "rule") {
                const holds = { shutdown: costMode === "SHUTDOWN_MANUAL", routing_card: sensitivity === "restricted",
                  free_only: costMode === "FREE_ONLY", free_job_list: jobKey === "t_free_job" }[c.rule];
                if (!holds) wrong.push(`${at} refused by ${c.rule} without its condition`);
              }
              if (risk === "high" && c.lane === "router") wrong.push(`${at} went to a router model that is not cleared`);
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect([...lanes].sort()).toEqual(["router", "rule:free_job_list", "rule:free_only", "rule:routing_card", "rule:shutdown", "seat"]);
  });

  it("keeps private high-risk work on her seats, and names the rule where one refuses", async () => {
    expect(await clearanceFor(env.DB, work())).toEqual({ lane: "seat", seats: ["bk_claude_code", "bk_codex"] });
    expect(await clearanceFor(env.DB, work({ intakeKind: "drafting" }))).toMatchObject({ lane: "seat" });
    expect(await clearanceFor(env.DB, work({ costMode: "FREE_ONLY" }))).toEqual({ lane: "rule", rule: "free_only" });
    expect(await clearanceFor(env.DB, work({ risk: "low" }))).toEqual({ lane: "router" });
  });
});

describe("it is answered when the task is made, not at first run", () => {
  const made = async (over: Record<string, unknown>) => {
    const r = await admitTask(queueEnv(), { title: "Decide the thing", intake_kind: "decision_support", sensitivity: "private", ...over } as any);
    return row<{ input: string; risk: string }>(`SELECT input, risk FROM tasks WHERE id = ?`, r.task_id);
  };

  it("seats high-risk work and says why", async () => {
    const t = await made({ risk: "high", input: { instruction: "Weigh the two options and recommend one." } });
    expect(t!.risk).toBe("high");
    expect(JSON.parse(t!.input)).toMatchObject({ backend_ladder: ["bk_claude_code", "bk_codex"], cloud_fallback: false });
    expect(await all(`SELECT 1 FROM task_events e JOIN tasks t ON t.id = e.task_id WHERE e.event = 'seated_at_creation' AND t.risk = 'high'`)).not.toHaveLength(0);
  });

  it("leaves work a router model can do, and work with its own seats, as it was", async () => {
    const low = await made({ risk: "low", input: { instruction: "Sort these notes." } });
    expect(JSON.parse(low!.input).backend_ladder).toBeUndefined();
    const own = await made({ risk: "high", input: { instruction: "x", backend_id: "bk_codex" } });
    expect(JSON.parse(own!.input).backend_ladder).toBeUndefined();
  });
});

describe("Simone's internal drafts on the Mac", () => {
  it("claims a draft in its own workspace and records a runner refusal on the card", async () => {
    const made = await admitTask(queueEnv(), {
      title: "List the replies that are still missing", employee_id: "emp_continuity", intake_kind: "drafting",
      audience: "internal", sensitivity: "private", risk: "high",
      input: { source: "simone", simone_op: "test-open", prompt: "Read the test records and list what is missing." },
    });
    expect(made.queued).toBe(true);
    const taskId = made.task_id!;
    await handleTask(queueEnv(), { taskId, lane: "ops" });
    const run = await row<{ id: string; backend_id: string }>("SELECT id, backend_id FROM backend_runs WHERE task_id = ? AND status = 'running'", taskId);
    const device_id = "dev_internal_draft";
    const claim = await apiJson("/api/backends/claim", {
      method: "POST", body: { device_id, backend_id: run!.backend_id, locks: ["card-draft"] },
    });
    const packet = claim.body.data.run;
    const workspace = `/Users/sequoiataylor/.boss-os/cards/card-${taskId}`;
    expect(packet).toMatchObject({ task_id: taskId, repo_path: workspace, allowed_paths: [workspace] });
    expect(packet.web_tools).toBeUndefined();
    expect(validateEnvelope(packet)).toMatchObject({ ok: true });

    const report = await apiJson("/api/backends/report", {
      method: "POST", body: { device_id, evidence: {
        run_id: run!.id, status: "refused", refusal_reason: "no_allowed_paths", error: null,
        files_touched: [], commands: [], checks_run: { run: 0, passed: 0, failed: 0, detail: [] },
        remaining_risks: [], violations: [],
      } },
    });
    expect(report.status).toBe(200);
    const card = await apiJson(`/api/tasks/${taskId}`);
    expect(card.body.data.task).toMatchObject({ status: "cancelled", error: "no_allowed_paths" });
  });
});

describe("a task that skipped admission is seated before the router can refuse it", () => {
  it("offers it to a seat instead of stopping for a model", async () => {
    const id = await insertTask({ status: "queued", risk: "high", intake_kind: "decision_support", input: JSON.stringify({ instruction: "Recommend one." }) });
    await handleTask(queueEnv(), { taskId: id, lane: "ops" });
    const events = await all<{ event: string; detail: string }>(`SELECT event, detail FROM task_events WHERE task_id = ? ORDER BY ts`, id);
    const said = JSON.stringify(events);
    expect(said).not.toContain("cleared to");
    expect(events.map((e) => e.event)).toContain("ladder_step");
    expect(said).toContain("No router model is cleared");
  });
});

describe("a rule that refuses the work answers whoever asked, when it is made", () => {
  let n = 0;
  const ask = (over: Record<string, unknown>, input: Record<string, unknown> = {}) => admitTask(queueEnv(), {
    title: `Refusal case ${(n += 1)}`, intake_kind: "decision_support", sensitivity: "private", risk: "high",
    input: { instruction: "Weigh the two options and recommend one.", ...input }, ...over,
  } as any);

  it.each([
    ["shutdown", { cost_mode: "SHUTDOWN_MANUAL" }, {}, "Shutdown"],
    ["free only", { cost_mode: "FREE_ONLY" }, {}, "free models only"],
    ["the free job list", {}, { job_key: "t_free_job" }, "free-models-only list"],
  ])("says no in plain words under %s", async (_rule, over, input, words) => {
    const r = await ask({ answer_now: true, ...over }, input);
    expect(r).toMatchObject({ created: false, task_id: null, queued: false });
    expect(r.reason).toContain(words);
  });

  it("still makes the task for work nobody is waiting on, for a later date, and for a call parked for Noelle", async () => {
    const free = { cost_mode: "FREE_ONLY" };
    expect((await ask(free)).created).toBe(true);
    expect((await ask({ ...free, answer_now: true, not_before: Date.now() + 86_400_000 })).created).toBe(true);
    expect((await ask({ ...free, answer_now: true, employee_id: "emp_growth" }, { source: "boss_page" })).created).toBe(true);
  });

  it("answers her own page the same way", async () => {
    const { apiJson } = await import("./helpers");
    const { body } = await apiJson<any>("/api/tasks", { method: "POST", body: {
      title: "Refusal from her page", intake_kind: "decision_support", sensitivity: "private", risk: "high",
      cost_mode: "FREE_ONLY", input: { instruction: "Weigh the two options and recommend one." },
    } as any });
    expect(body.data ?? body).toMatchObject({ created: false });
    expect((body.data ?? body).reason).toContain("free models only");
  });
});
