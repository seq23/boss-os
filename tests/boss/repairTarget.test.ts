/**
 * A REPAIR GOES WHERE ITS OPENER SAYS (30 Dec 2026). Boss OS alarm repairs quoting "seq23/approvalprep#299" or
 * "seq23/peace-be-still#279" were filed on those sites and stopped as WRONG_REPOSITORY, because any grid repo named
 * in a card beat the address it starts with. The error texts below are the shapes the live stops had.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { raiseAlarm } from "../../src/worker/boss/alarms/kendra";
import { admitTask } from "../../src/worker/boss/tasks/admit";
import { failedRepairTarget, parseRepoChange, repairTargetFor, repairTargetOf } from "../../src/shared/boss/repoChange/lane.mjs";

const E = env as any;
const WORDS = "seq23/boss-os — Live outcome repair for seq23/approvalprep#299: the peace-be-still lane counted it too";
const repair = (extra: object = {}) => ({ origin: "repair", repair_kind: "self_repair", repair_target: "seq23/boss-os", ...extra });
const repoOf = async (taskId: string) =>
  (await E.DB.prepare(`SELECT repo FROM repo_changes WHERE task_id = ?`).bind(taskId).first())?.repo;

describe("a declared repair target", () => {
  it("beats every repository the card's words quote", () => {
    expect(parseRepoChange(WORDS, { target: repairTargetOf(repair()) })).toMatchObject({ repo: "boss-os", github_repo: "seq23/boss-os" });
    expect(parseRepoChange(WORDS, { target: repairTargetOf(repair({ repair_target: "seq23/seq-bin" })) })).toMatchObject({ repo: "seq-bin" });
    expect(parseRepoChange(WORDS, { target: repairTargetOf(repair({ repair_target: "seq23/approvalprep" })) }))
      .toMatchObject({ repo: "approvalprep", property: "approvalprep", registered: false });
  });

  it("is trusted only on a repair Boss OS opened, never on mail or her own work", () => {
    expect(repairTargetOf(repair({ origin: "owner" }))).toBeNull();
    expect(repairTargetOf({ repair_target: "seq23/boss-os" })).toBeNull();
    expect(repairTargetOf(repair({ mail_id: "m1" }))).toBeNull();
    expect(repairTargetOf({ origin: "repair", repair_kind: "self_repair" })).toBeNull();
  });

  it("is refused when it is not a seq23 repository or is one the grid excludes", () => {
    expect(repairTargetOf(repair({ repair_target: "other/thing" }))).toHaveProperty("excluded");
    expect(repairTargetOf(repair({ repair_target: "seq23/west-peek-os" }))).toHaveProperty("excluded");
  });
});

describe("where a failed change's repair goes", () => {
  const at = "seq23/approvalprep";
  it("follows the stop, else stays where the change was", () => {
    expect(repairTargetFor({ error: "NAMED STOP [FIX_BELONGS_IN_BOSS_OS] x", githubRepo: at })).toBe("seq23/boss-os");
    expect(repairTargetFor({ error: "NAMED STOP [FIX_BELONGS_IN_SEQ_BIN] x", githubRepo: at })).toBe("seq23/seq-bin");
    expect(repairTargetFor({ error: "NAMED STOP [FIX_IS_IN_SEQ_BIN] x", githubRepo: "seq23/boss-os" })).toBe("seq23/seq-bin");
    expect(repairTargetFor({ error: "NAMED STOP [WRONG_REPOSITORY] x", githubRepo: at })).toBe("seq23/boss-os");
    expect(repairTargetFor({ error: "NAMED STOP [REPAIR_FILED_ON_WRONG_REPO] x", githubRepo: at })).toBe("seq23/boss-os");
    expect(repairTargetFor({ error: "NAMED STOP [RUNBOOK_FORBIDS] x", githubRepo: at })).toBe(at);
    expect(repairTargetFor({ error: "NAMED STOP [FIX_BELONGS_IN_SOMEWHERE_ELSE] x", githubRepo: at })).toBe(at);
    expect(repairTargetFor()).toBe("seq23/boss-os");
  });
  it("reads the failed task's own record for the morning's Find why repair", () => {
    const input = JSON.stringify({ repo_change: { github_repo: at } });
    expect(failedRepairTarget({ input, error: "tests failed in seq23/peace-be-still" })).toBe(at);
    expect(failedRepairTarget({ input: "not json", error: null })).toBe("seq23/boss-os");
  });
});

describe("through the real intake", () => {
  it("files a repair that quotes a site on its declared repository", async () => {
    const r: any = await admitTask(E, { title: "Find why \"Live outcome repair for seq23/approvalprep#299\" failed", lane: "ops", employee_id: "emp_repo", input: repair({ prompt: WORDS }) } as any);
    expect(await repoOf(r.task_id)).toBe("boss-os");
  });

  it("files an alarm about a failed site change on Boss OS when the stop says so, and on the site when it does not", async () => {
    for (const [id, code, want] of [["tsk_test_route_a", "FIX_BELONGS_IN_BOSS_OS", "boss-os"], ["tsk_test_route_b", "BUILD_ATTEMPTS_EXCEEDED", "approvalprep"]] as const) {
      await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, input, error) VALUES (?,'ops','emp_repo','x','failed',?,?,?)`)
        .bind(id, Date.now(), JSON.stringify({ repo_change: { github_repo: "seq23/approvalprep" } }), `NAMED STOP [${code}] x`).run();
      await raiseAlarm(E, { key: `task:repair:${id}`, kind: "output_floor", text: `Fix Kendra's alarm: Live outcome repair for seq23/peace-be-still#279 (${id}) failed` });
      const a = await E.DB.prepare(`SELECT task_id FROM system_alarms WHERE alarm_key = ?`).bind(`task:repair:${id}`).first();
      expect(await repoOf(a.task_id)).toBe(want);
    }
  });
});
