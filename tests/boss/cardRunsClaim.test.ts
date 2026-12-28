/**
 * The Worker's half of a locked card run (src/shared/boss/cardRun.mjs): which work counts as a card, which
 * seat and which runner may claim it, and what a report must carry before the card moves on.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { admitTask } from "../../src/worker/boss/tasks/admit";
import { handleTask, isCardWork } from "../../src/worker/boss/queue/consumer";
import { all, apiJson, row } from "./helpers";

const queueEnv = () => ({ ...env, TASKS: { send: async () => {} } }) as unknown as typeof env;

/** A card queued on its seat: the run row the Mac is offered. */
async function queuedCard() {
  const made = await admitTask(queueEnv(), {
    title: "TEST list what the invented record is missing", employee_id: "emp_continuity", intake_kind: "drafting",
    audience: "internal", sensitivity: "private", risk: "high",
    input: { source: "simone", simone_op: "test-open", prompt: "Read the test records and list what is missing." },
  });
  const taskId = made.task_id!;
  await handleTask(queueEnv(), { taskId, lane: "ops" });
  const run = await row<{ id: string; backend_id: string }>("SELECT id, backend_id FROM backend_runs WHERE task_id = ? AND status = 'running'", taskId);
  return { taskId, run: run! };
}

const claim = async (backend_id: string, locks?: string[]) =>
  (await apiJson("/api/backends/claim", { method: "POST", body: { device_id: "dev_card", backend_id, ...(locks ? { locks } : {}) } })).body.data.run;

const report = (runId: string, over: Record<string, unknown>) =>
  apiJson("/api/backends/report", {
    method: "POST", body: { device_id: "dev_card", evidence: {
      run_id: runId, status: "succeeded", error: null, files_touched: [], commands: [],
      checks_run: { run: 0, passed: 0, failed: 0, detail: [] }, remaining_risks: [], violations: [], ...over,
    } },
  });

describe("who may take a card", () => {
  it("is seated on Claude only", async () => {
    const { taskId, run } = await queuedCard();
    expect(run.backend_id).toBe("bk_claude_code");
    const requested = await all<{ requested: string }>("SELECT requested FROM backend_runs WHERE task_id = ?", taskId);
    expect(JSON.parse(requested[0]!.requested).backend_ladder).toEqual(["bk_claude_code"]);
  });

  it("is not handed to a runner that does not say it can lock it", async () => {
    const { taskId } = await queuedCard();
    expect(await claim("bk_claude_code")).toBeNull();
    expect(await claim("bk_claude_code", ["something-else"])).toBeNull();
    expect(await claim("bk_claude_code", ["card-draft"])).toMatchObject({ task_id: taskId });
  });

  it("is not handed to another seat, even one a run was parked on", async () => {
    const { run } = await queuedCard();
    await env.DB.prepare("UPDATE backend_runs SET backend_id = 'bk_codex' WHERE id = ?").bind(run.id).run();
    expect(await claim("bk_codex", ["card-draft"])).toBeNull();
  });
});

describe("what a card run must return", () => {
  it.each([["no summary", {}], ["an empty one", { summary: "" }]])("never closes a card on %s", async (_name, over) => {
    const { taskId, run } = await queuedCard();
    await claim("bk_claude_code", ["card-draft"]);
    expect((await report(run.id, over)).status).toBe(200);
    const kept = await row<{ status: string }>("SELECT status FROM backend_runs WHERE id = ?", run.id);
    expect(kept!.status).toBe("failed");
    const task = await row<{ status: string; error: string | null }>("SELECT status, error FROM tasks WHERE id = ?", taskId);
    expect(task!.status).not.toBe("done");
    expect(task!.status).not.toBe("awaiting_approval");
    expect(task!.error).toContain("NAMED STOP [NO_DRAFT_RETURNED]");
  });

  it("shows her the whole draft on the card it raises", async () => {
    const { run } = await queuedCard();
    await claim("bk_claude_code", ["card-draft"]);
    const summary = `TEST first line\n${"TEST middle line\n".repeat(200)}TEST last line`;
    const out = await report(run.id, { summary });
    expect(out.status).toBe(200);
    const card = await apiJson(`/api/approvals/${out.body.data.approval_id}`);
    expect(card.body.data.origin).toMatchObject({ type: "backend_run", run: { summary } });
    // It says what happened: nobody dispatched this by hand, and it could not act.
    expect(card.body.data.approval.summary).toContain("only drafted: nothing was sent or changed");
    expect(card.body.data.approval.summary).not.toContain("by hand");
  });
});

describe("what counts as a card", () => {
  const task = { intake_kind: "drafting" };
  const card = { source: "simone", prompt: "TEST" };

  it.each(["simone", "noelle", "boss_inbound_mail", "boss_page", "heartbeat"])("is words in, words out, from %s", (source) => {
    expect(isCardWork(task, { source, prompt: "TEST" })).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([["no source", {}], ["another source", { source: "trading_lane" }]])(
    "is not a queued task with %s, which keeps its own seats", (_name, over) => {
      expect(isCardWork(task, { prompt: "TEST", ...over })).toBe(false);
    });

  it.each<[string, Record<string, unknown>]>([
    ["names a repository", { requested: { repo_path: "/Users/owner/GitHub/example" } }],
    ["names allowed paths", { requested: { allowed_paths: ["src/**"] } }],
    ["must deliver a file", { delivers: "report" }],
    ["needs the web", { web_tools: ["WebSearch"] }],
    ["needs her browser", { browser: "chrome" }],
    ["reads files", { materials: ["/Users/owner/notes.txt"] }],
    ["runs commands", { requested: { verification: ["npm test"] } }],
    ["runs briefing steps", { briefing_steps: [{}] }],
    ["changes a repository", { repo_change: { repo: "example" } }],
    ["is a Chrome job", { chrome_job: true }],
    ["edits a brain", { brain_edit: { slug: "example" } }],
    ["is a research page", { research_page: { slug: "example" } }],
    ["is a repair", { origin: "repair" }],
    ["asks for a build", { build_ask: true }],
  ])("is not work that %s", (_name, input) => {
    expect(isCardWork(task, { ...card, ...input })).toBe(false);
  });

  it("is not repository work", () => {
    expect(isCardWork({ intake_kind: "repository" }, card)).toBe(false);
  });
});
