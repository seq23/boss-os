import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

// Each pass reads every live duty (42) and may admit a repair: give the end-to-end runs room.
vi.setConfig({ testTimeout: 60_000 });

// The business map's holds are this file's own, so a business going live or paused never turns these red.
const heldByMap = vi.hoisted(() => new Map<string, { rowId: string; line: string }>());
vi.mock("../../src/shared/boss/schedule/heldDuties.mjs", () => ({ heldDutyIds: () => heldByMap, heldRowIds: () => new Set(), dutyHoldReason: (id: string) => heldByMap.get(id)?.line ?? null }));
import { runKendraChecks, raiseAlarm, herAlarms, runsFor, morningEmailCheck, MORNING_ALARM_KEY } from "../../src/worker/boss/alarms/kendra";
import { isResearchWork } from "../../src/worker/boss/queue/freeRung";
import { noticeOnce } from "../../src/worker/boss/service/notices";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { repairOriginOf, planWaitsForOwner } from "../../src/shared/boss/repoChange/lane.mjs";

/**
 * KENDRA'S ALARMS, END TO END OVER THE REAL MIGRATIONS (0350; owner, 5 Nov 2026: stop "green but
 * did nothing"). A duty below its floor two runs in a row, a new duty's first-run check, and a task
 * stuck "running" each become a Systems alarm owned by Kendra (emp_continuity), and clear themselves.
 */

const E = env as any;
const H = 3_600_000;
const sinceOf = async (id: string) =>
  (await E.DB.prepare(`SELECT output_since FROM standing_duties WHERE id = ?`).bind(id).first()).output_since as number;
let n = 0;
const ran = (duty: string, job: string, outcome: "ok" | "failed", count: number | null, at: number) =>
  E.DB.prepare(`INSERT INTO duty_runs (id, duty_id, local_job, finished_at, outcome, reason, source, created_at, output_count) VALUES (?,?,?,?,?,?,'launchd',?,?)`)
    .bind(`dr_test_${++n}`, duty, job, at, outcome, outcome === "failed" ? "stopped" : null, at, count).run();
const alarm = (key: string) => E.DB.prepare(`SELECT * FROM system_alarms WHERE alarm_key = ?`).bind(key).first();

describe("the migration declares a floor on every live duty", () => {
  it("P&P outreach needs 1 email sent, two runs in a row", async () => {
    const d = await E.DB.prepare(`SELECT output_metric, output_floor, output_runs FROM standing_duties WHERE id = 'duty_pnp_corporate_outreach'`).first();
    expect(d).toEqual({ output_metric: "emails sent", output_floor: 1, output_runs: 2 });
    const missing = await E.DB.prepare(`SELECT id FROM standing_duties WHERE removed_at IS NULL AND output_floor IS NULL`).all();
    expect(missing.results).toEqual([]);
  });
});

describe("A: the P&P outreach replay", () => {
  it("raises Kendra's alarm after Tue 3 Nov's second low run and clears it on Fri's 8 sent", async () => {
    const t0 = (await sinceOf("duty_pnp_corporate_outreach")) + 1000;
    await ran("duty_pnp_corporate_outreach", "pnp-corporate-outreach.mjs", "failed", null, t0);        // Mon 2 Nov
    let r = await runKendraChecks(E, t0 + H);
    expect(r.floors.opened).not.toContain("duty_pnp_corporate_outreach");                              // one low run: quiet
    await ran("duty_pnp_corporate_outreach", "pnp-corporate-outreach.mjs", "ok", 0, t0 + 24 * H);      // Tue 3 Nov, 0 sent
    r = await runKendraChecks(E, t0 + 25 * H);
    expect(r.floors.opened).toContain("duty_pnp_corporate_outreach");
    const a = await alarm("output:duty_pnp_corporate_outreach");
    expect(a).toMatchObject({ kind: "output_floor", owner: "emp_continuity", status: "open", hers: 0 });
    expect(a.text).toBe("Office spring outreach ran but produced 0 emails sent (needs 1), 2 runs in a row.");
    expect(await herAlarms(E.DB)).toEqual([]);                                                          // Kendra's, not her Today

    await ran("duty_pnp_corporate_outreach", "pnp-corporate-outreach.mjs", "ok", 0, t0 + 72 * H);      // Thu 5 Nov, 0 sent
    r = await runKendraChecks(E, t0 + 73 * H);
    expect(r.floors.kept).toContain("duty_pnp_corporate_outreach");                                     // one row, not two
    await ran("duty_pnp_corporate_outreach", "pnp-corporate-outreach.mjs", "ok", 8, t0 + 96 * H);      // Fri 6 Nov, 8 sent
    r = await runKendraChecks(E, t0 + 97 * H);
    expect(r.floors.cleared).toContain("duty_pnp_corporate_outreach");
    expect((await alarm("output:duty_pnp_corporate_outreach")).status).toBe("closed");
  });

  it("closes the alarm of a job the business map pauses, naming the pause, and judges it again once live", async () => {
    const duty = "duty_business_loop_kdp";
    const t0 = (await sinceOf(duty)) + 1000;
    await ran(duty, "business-loop", "ok", 0, t0);
    await ran(duty, "business-loop", "ok", 0, t0 + 24 * H);
    await ran(duty, "business-loop", "ok", 0, t0 + 48 * H);
    expect((await runKendraChecks(E, t0 + 49 * H)).floors.opened).toContain(duty);

    heldByMap.set(duty, { rowId: "business-loop-kdp", line: "SKIPPED [PAUSED_BY_OWNER] business-loop-kdp: Books is paused since 2026-12-05 (business map)." });
    try {
      let r = await runKendraChecks(E, t0 + 50 * H);
      expect(r.floors.cleared).toContain(duty);
      expect(await alarm(`output:${duty}`)).toMatchObject({ status: "closed" });
      expect(JSON.stringify(await alarm(`output:${duty}`))).toContain("the job is paused: Books is paused since 2026-12-05 (business map).");
      r = await runKendraChecks(E, t0 + 51 * H);
      expect([...r.floors.opened, ...r.floors.kept]).not.toContain(duty);
    } finally {
      heldByMap.clear();
    }
    expect((await runKendraChecks(E, t0 + 52 * H)).floors.opened).toContain(duty);
  });

  it("a job that may honestly find nothing still alarms when it fails twice in a row, and its next good run closes it", async () => {
    const duty = "duty_site_audit_repair";
    await E.DB.prepare(`UPDATE standing_duties SET suspended = 0, removed_at = NULL, output_floor = 0 WHERE id = ?`).bind(duty).run();
    const t0 = (await sinceOf(duty)) + 1000;
    await ran(duty, "ahrefs-audit-fix", "failed", null, t0);
    expect((await runKendraChecks(E, t0 + H)).floors.opened).not.toContain(duty);
    await ran(duty, "ahrefs-audit-fix", "failed", null, t0 + 24 * H);
    expect((await runKendraChecks(E, t0 + 25 * H)).floors.opened).toContain(duty);
    expect((await alarm(`output:${duty}`)).text).toMatch(/has missed its result 2 runs in a row: the newest run failed\.$/);
    await ran(duty, "ahrefs-audit-fix", "ok", 0, t0 + 48 * H);
    expect((await runKendraChecks(E, t0 + 49 * H)).floors.cleared).toContain(duty);
  });

  it("reads a run that owed nothing as the honest zero of a job with no minimum: no alarm over older silent runs, and an open one closes", async () => {
    const duty = "duty_waiting_on";
    await E.DB.prepare(`UPDATE standing_duties SET suspended = 0, removed_at = NULL, output_floor = 0, output_runs = 2 WHERE id = ?`).bind(duty).run();
    const t0 = (await sinceOf(duty)) + 1000;
    const owedNothing = async (at: number, count: number | null) => {
      await ran(duty, "waiting-on", "ok", count, at);
      await E.DB.prepare(`UPDATE duty_runs SET owed_count = 0 WHERE duty_id = ? AND finished_at = ?`).bind(duty, at).run();
    };
    for (let i = 0; i < 4; i++) await ran(duty, "waiting-on", "ok", null, t0 + i * H);
    expect((await runKendraChecks(E, t0 + 5 * H)).floors.opened).toContain(duty);
    await owedNothing(t0 + 24 * H, 0);
    expect((await runKendraChecks(E, t0 + 25 * H)).floors.cleared).toContain(duty);
    // Owed nothing and printed no number: still nothing owed, never "never said what it did".
    await owedNothing(t0 + 48 * H, null);
    await owedNothing(t0 + 72 * H, null);
    expect((await runKendraChecks(E, t0 + 73 * H)).floors.opened).not.toContain(duty);
  });

  it("never counts a run that owed nothing as a miss for a job with a minimum", async () => {
    const duty = "duty_waiting_on";
    await E.DB.prepare(`UPDATE standing_duties SET suspended = 0, removed_at = NULL, output_floor = 1, output_runs = 2 WHERE id = ?`).bind(duty).run();
    const t0 = (await sinceOf(duty)) + 1000;
    for (const day of [0, 1, 2]) {
      await ran(duty, "waiting-on", "ok", 0, t0 + day * 24 * H);
      await E.DB.prepare(`UPDATE duty_runs SET owed_count = 0 WHERE duty_id = ? AND finished_at = ?`).bind(duty, t0 + day * 24 * H).run();
    }
    expect((await runKendraChecks(E, t0 + 49 * H)).floors.opened).not.toContain(duty);
    for (const day of [3, 4]) await ran(duty, "waiting-on", "ok", 0, t0 + day * 24 * H);
    expect((await runKendraChecks(E, t0 + 97 * H)).floors.opened).toContain(duty);
  });

  it("ignores runs from before the floor existed", async () => {
    const since = await sinceOf("duty_grid_watch");
    await ran("duty_grid_watch", "grid-watch.mjs", "ok", 0, since - 2 * H);
    await ran("duty_grid_watch", "grid-watch.mjs", "ok", 0, since - H);
    const r = await runKendraChecks(E, since + H);
    expect(r.floors.opened).not.toContain("duty_grid_watch");
  });
});

describe("B: a new duty gets its first-run check", () => {
  it("opens an Open Loops row for Kendra and closes it on the first above-floor run", async () => {
    const since = await sinceOf("duty_pnp_corporate_outreach");
    const born = since + 10 * H;
    await E.DB.prepare(
      `INSERT INTO standing_duties (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence, next_due_at, executor, task_kind, task_title, task_input, success_criteria, suspended, created_at, output_metric, output_floor, output_runs, output_since)
       VALUES ('duty_test_new','A brand-new job','emp_continuity','ops',8,0,'America/Chicago','daily',?, 'local_job','ops','A brand-new job', json_object('local_job','test-new.mjs'), 'It sends.', 0, ?, 'emails sent', 1, 2, ?)`,
    ).bind(born + 24 * H, born, since).run();
    let r = await runKendraChecks(E, born + H);
    expect(r.first_run.opened).toContain("duty_test_new");
    const loop = await E.DB.prepare(`SELECT * FROM owner_open_loops WHERE source_key = 'first-run#duty_test_new'`).first();
    expect(loop).toMatchObject({ owner: "emp_continuity", status: "open", section: "not_finished" });
    expect(loop.title).toMatch(/^Check A brand-new job produced emails sent by \d{4}-\d{2}-\d{2}$/);
    r = await runKendraChecks(E, born + 2 * H);
    expect(r.first_run.opened).not.toContain("duty_test_new");                                         // never twice
    await ran("duty_test_new", "test-new.mjs", "ok", 3, born + 20 * H);
    r = await runKendraChecks(E, born + 21 * H);
    expect(r.first_run.closed).toContain("duty_test_new");
    expect((await E.DB.prepare(`SELECT status, closed_reason FROM owner_open_loops WHERE source_key = 'first-run#duty_test_new'`).first()))
      .toEqual({ status: "closed", closed_reason: "first run produced 3 emails sent" });
  });
});

describe("B: the Cloudflare backup gets the same first-run check", () => {
  const row = () => E.DB.prepare(`SELECT status, closed_reason, title FROM owner_open_loops WHERE source_key = 'first-run#cloud-backup'`).first();
  const turn = (id: string, answered: number) =>
    E.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, 'tsk_test_backup', ?, 'container_run', ?)`)
      .bind(id, Date.now(), JSON.stringify({ answered })).run();

  it("none while switched off; opened when switched on; closed only by an answered turn", async () => {
    const now = Date.now();
    await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at) VALUES ('tsk_test_backup','ops','emp_continuity','a backup turn','done',?)`).bind(now).run();
    await setSetting(E.DB, "agents_container", "off");
    await runKendraChecks(E, now);
    expect(await row()).toBeNull();
    await setSetting(E.DB, "agents_container", "on");
    let r = await runKendraChecks(E, now + H);
    expect(r.first_run.opened).toContain("cloud-backup");
    expect((await row()).title).toMatch(/^Check the Cloudflare backup produced an answered turn by \d{4}-\d{2}-\d{2}$/);
    await turn("tev_run_test_unanswered", 0);
    await runKendraChecks(E, now + 2 * H);
    expect((await row()).status).toBe("open");
    await turn("tev_run_test_answered", 1);
    r = await runKendraChecks(E, now + 3 * H);
    expect(r.first_run.closed).toContain("cloud-backup");
    expect(await row()).toMatchObject({ status: "closed", closed_reason: "its first turn answered" });
  });
});

describe("G2: a task that sits running", () => {
  it("names the task and its seat, and clears once it stops running", async () => {
    const now = Date.now();
    await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, started_at, intake_kind) VALUES ('tsk_test_stuck','ops','emp_research','Deep research: a mobile DNA collection business','running',?,?,'research')`)
      .bind(now - 3 * H, now - 2.5 * H).run();
    await E.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, status, claimed_at) VALUES ('brn_test_stuck','tsk_test_stuck','bk_codex','{}',?, 'running', ?)`)
      .bind(now - 2.5 * H, now - 2.5 * H).run();
    let r = await runKendraChecks(E, now);
    expect(r.stale.opened).toContain("tsk_test_stuck");
    expect((await alarm("task:tsk_test_stuck")).text).toBe('"Deep research: a mobile DNA collection business" has been running 2 h 30 min on bk_codex, with no recorded progress for 2 h 30 min.');
    await E.DB.prepare(`UPDATE tasks SET status = 'failed' WHERE id = 'tsk_test_stuck'`).run();
    r = await runKendraChecks(E, now + H);
    expect(r.stale.cleared).toContain("tsk_test_stuck");
  });
});

describe("G2: the clock is the work's, and its usual is the job's own (9 Nov 2026, alarm task:tsk_m702ww3013yvqr98)", () => {
  it("a run parked on a switched-off Mac for two hours raises nothing, and is judged from its claim once claimed", async () => {
    const now = Date.now();
    await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, started_at, intake_kind) VALUES ('tsk_test_parked','ops','emp_research','Parked Sweep','running',?,?,'research')`)
      .bind(now - 2 * H, now - 2 * H).run();
    await E.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, status) VALUES ('brn_test_parked','tsk_test_parked','bk_claude_code','{}',?, 'running')`)
      .bind(now - 2 * H).run();
    let r = await runKendraChecks(E, now);
    expect(r.stale.opened).not.toContain("tsk_test_parked");
    expect(await alarm("task:tsk_test_parked")).toBeNull();
    // Claimed five minutes ago: five minutes of work is not stale, whatever the two-hour wait was.
    await E.DB.prepare(`UPDATE backend_runs SET claimed_at = ? WHERE id = 'brn_test_parked'`).bind(now - 5 * 60_000).run();
    r = await runKendraChecks(E, now);
    expect(r.stale.opened).not.toContain("tsk_test_parked");
    await E.DB.prepare(`UPDATE tasks SET status = 'done', finished_at = ? WHERE id = 'tsk_test_parked'`).bind(now).run();
  });

  it("reads the title's own work times before the kind's", async () => {
    const now = Date.now();
    const done = async (id: string, title: string, kind: string, workMin: number, waitMin: number, endAgo: number) => {
      const end = now - endAgo;
      const claimed = end - workMin * 60_000;
      await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, started_at, finished_at, intake_kind) VALUES (?,'ops','emp_research',?,'done',?,?,?,?)`)
        .bind(id, title, claimed - waitMin * 60_000, claimed - waitMin * 60_000, end, kind).run();
      await E.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, status, claimed_at, finished_at) VALUES (?,?,'bk_claude_code','{}',?,'succeeded',?,?)`)
        .bind(`brn_${id}`, id, claimed - waitMin * 60_000, claimed, end).run();
    };
    // The job's own runs: 5 minutes of work after a 90-minute wait for the seat. The kind's others: an hour of work.
    for (let i = 0; i < 5; i++) await done(`tsk_test_own_${i}`, "Title Sweep", "kind_g2_usual", 5, 90, (i + 1) * 24 * H);
    for (let i = 0; i < 5; i++) await done(`tsk_test_kin_${i}`, `Other job ${i}`, "kind_g2_usual", 60, 0, (i + 1) * 24 * H);
    await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, started_at, intake_kind) VALUES ('tsk_test_title','ops','emp_research','Title Sweep','running',?,?,'kind_g2_usual')`)
      .bind(now - 40 * 60_000, now - 40 * 60_000).run();
    await E.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, status, claimed_at) VALUES ('brn_test_title','tsk_test_title','bk_claude_code','{}',?,'running',?)`)
      .bind(now - 40 * 60_000, now - 40 * 60_000).run();
    const r = await runKendraChecks(E, now);
    expect(r.stale.opened).toContain("tsk_test_title");
    expect((await alarm("task:tsk_test_title")).text).toBe('"Title Sweep" has been running 40 min on bk_claude_code, more than twice its usual 5 min.');
  });
});

describe("G2: a run held for a usage reset is a wait, not a stuck task (30 Nov 2026, alarm alm_m8n6c6sw9w181gf0)", () => {
  it("opens no alarm while its seat is out of usage, clears an open one naming the reset, and still alarms on a seat that is not", async () => {
    const now = Date.now();
    const reset = now + 4 * 24 * H;
    await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, started_at, intake_kind) VALUES ('tsk_test_held','ops','emp_research','Practice — the week ahead','running',?,?,'research')`)
      .bind(now - 30 * H, now - 30 * H).run();
    await E.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, status) VALUES ('brn_test_held','tsk_test_held','bk_codex','{}',?, 'running')`)
      .bind(now - 30 * H).run();
    // Negative first: the seat is NOT out of usage, so thirty hours unclaimed is a live fault and is said.
    await E.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL WHERE id = 'bk_codex'`).run();
    let r = await runKendraChecks(E, now);
    expect(r.stale.opened).toContain("tsk_test_held");
    expect((await alarm("task:tsk_test_held")).text).toMatch(/no machine ever claimed it/);
    // Her Codex plan is out of usage: the wait is her rule (3 Nov 2026), so the alarm closes and says why.
    await E.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_codex'`).bind(reset).run();
    r = await runKendraChecks(E, now + 60_000);
    expect(r.stale.opened).not.toContain("tsk_test_held");
    expect(r.stale.kept).not.toContain("tsk_test_held");
    expect(r.stale.cleared).toContain("tsk_test_held");
    expect(r.stale.held).toBeGreaterThanOrEqual(1);
    const closed = await alarm("task:tsk_test_held");
    expect(closed.status).toBe("closed");
    expect(closed.closed_reason).toBe(`it is waiting for bk_codex's usage to reset at ${new Date(reset).toISOString()}`);
    // Not silent: the scan logs the held task and its reset.
    const ev = await E.DB.prepare(`SELECT detail FROM system_events WHERE event = 'stale_waiting_for_reset' ORDER BY ts DESC LIMIT 1`).first();
    expect(String(ev?.detail ?? "")).toContain("tsk_test_held");
    // A second scan while still held opens nothing again.
    r = await runKendraChecks(E, now + 2 * 60_000);
    expect(r.stale.opened).not.toContain("tsk_test_held");
    await E.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL, exhausted_by = NULL, exhausted_reason = NULL WHERE id = 'bk_codex'`).run();
    await E.DB.prepare(`UPDATE tasks SET status = 'done', finished_at = ? WHERE id = 'tsk_test_held'`).bind(now).run();
  });

  it("a 'device' hold past four polling hours IS said, naming the seat and the sign-in; a 'report' plan reset stays silent (5 Dec 2026)", async () => {
    // 2026-12-04T16:00Z = 10:00 Central (inside polling hours); 21:00Z = 15:00 Central (5 polling hours later).
    const parked = Date.parse("2026-12-04T16:00:00Z");
    const later = Date.parse("2026-12-04T21:00:00Z");
    const holdUntil = later + 15 * 60_000;
    await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, started_at, intake_kind) VALUES ('tsk_test_devhold','ops','emp_research','Brokerage Sourcing Sweep','running',?,?,'research')`)
      .bind(parked, parked).run();
    await E.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, status) VALUES ('brn_test_devhold','tsk_test_devhold','bk_codex','{}',?,'running')`)
      .bind(parked).run();

    // First: as a 'report' hold (plan reset), five polling hours later it stays silent.
    await E.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_by = 'report', exhausted_reason = 'weekly limit' WHERE id = 'bk_codex'`).bind(holdUntil).run();
    let r = await runKendraChecks(E, later);
    expect(r.stale.opened).not.toContain("tsk_test_devhold");
    expect(await alarm("task:tsk_test_devhold")).toBeNull();

    // Second: as a 'device' hold (her Mac cannot work the seat), five polling hours later Kendra raises it naming the seat and sign-in.
    await E.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_by = 'device', exhausted_reason = 'Codex CLI not signed in' WHERE id = 'bk_codex'`).bind(holdUntil).run();
    r = await runKendraChecks(E, later);
    expect(r.stale.opened).toContain("tsk_test_devhold");
    const a = await alarm("task:tsk_test_devhold");
    expect(a).toMatchObject({ kind: "stale_task", status: "open", hers: 1 });
    expect(a.text).toMatch(/bk_codex/);
    expect(a.text).toMatch(/Codex CLI not signed in/);
    expect(a.text).toMatch(/Sign bk_codex back in/);

    // Clean up and verify clearing when task finishes.
    await E.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL, exhausted_by = NULL, exhausted_reason = NULL WHERE id = 'bk_codex'`).run();
    await E.DB.prepare(`UPDATE tasks SET status = 'done', finished_at = ? WHERE id = 'tsk_test_devhold'`).bind(later).run();
    r = await runKendraChecks(E, later + 60_000);
    expect(r.stale.cleared).toContain("tsk_test_devhold");
  });
});

describe("G2: a stale-task alarm goes to the repair path, never research, and never feeds itself (7 Nov 2026)", () => {
  it("its repair is not research work, opens no research page, and a stale repair raises no alarm of its own", async () => {
    const now = Date.now();
    await E.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, started_at, intake_kind) VALUES ('tsk_test_dna','ops','emp_research','Deep research: a mobile DNA collection business for a relative','running',?,?,'research')`)
      .bind(now - 3 * H, now - 2.5 * H).run();
    const r = await runKendraChecks(E, now);
    expect(r.stale.opened).toContain("tsk_test_dna");
    const repairId = (await alarm("task:tsk_test_dna")).task_id as string;
    expect(repairId).toMatch(/^tsk_/);
    const repair = await E.DB.prepare(`SELECT id, title, intake_kind, input, started_at, employee_id, status FROM tasks WHERE id = ?`).bind(repairId).first();
    const input = JSON.parse(repair.input);
    expect(input).toMatchObject({ origin: "repair", repair_kind: "kendra_alarm" });
    // Danielle's repair lane, a repair by kind: no plan approval, never waiting on her.
    expect(repair.employee_id).toBe("emp_repo");
    expect(repair.status).not.toBe("awaiting_approval");
    expect(repairOriginOf(input)).toEqual({ origin: "repair", repair_kind: "kendra_alarm" });
    expect(planWaitsForOwner({ origin: "repair" })).toBe(false);
    // The title says "research", so the classifier may call it research: the queue must still not.
    expect(isResearchWork(repair, input)).toBe(false);
    expect(input.research_page).toBeUndefined();
    expect((await E.DB.prepare(`SELECT COUNT(*) AS n FROM research_pages WHERE task_id = ?`).bind(repairId).first()).n).toBe(0);

    // The repair itself sits running past the stale line: no alarm on it, no repair of the repair.
    await E.DB.prepare(`UPDATE tasks SET status = 'running', started_at = ? WHERE id = ?`).bind(now - 3 * H, repairId).run();
    const before = (await E.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE title LIKE '%Kendra''s alarm:%'`).first()).n;
    const r2 = await runKendraChecks(E, now + 1000);
    expect(r2.stale.opened).not.toContain(repairId);
    expect(await alarm(`task:${repairId}`)).toBeNull();
    expect(r2.stale.repairs).toBeGreaterThanOrEqual(1);
    expect((await E.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE title LIKE '%Kendra''s alarm:%'`).first()).n).toBe(before);
    expect((await E.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE title LIKE '%Kendra''s alarm:%Kendra''s alarm:%'`).first()).n).toBe(0);
    await E.DB.prepare(`UPDATE tasks SET status = 'done' WHERE id IN (?, ?)`).bind("tsk_test_dna", repairId).run();
  });
});

describe("repairs never wait on her (owner, 7 Nov 2026: Kendra's reports \"should not need my constant approval\")", () => {
  it("a repair's proposal, stop or could-not-do never becomes a needs-her notice; a key only she holds still does", async () => {
    await raiseAlarm(E, { key: "output:duty_test_repair_never_waits", kind: "output_floor", text: "A synthetic duty ran but produced 0 rows (needs 1), 2 runs in a row." });
    const repairId = (await alarm("output:duty_test_repair_never_waits")).task_id as string;
    expect(repairId).toMatch(/^tsk_/);
    const task = { id: repairId, lane: "ops", title: "Fix Kendra's alarm: a synthetic duty" };
    for (const kind of ["stopped", "could_not_do", "proposal", "done#0"]) {
      await noticeOnce(E, { task, fromName: "Kendra", kind, subject: `Proposal: clear the lock (${kind})`, lines: ["Reply with \"Reset\" and I will clear the lock."] });
    }
    await noticeOnce(E, { task, fromName: "Kendra", kind: "missing_secret", secretName: "SYNTHETIC_KEY", subject: "Needs a key", lines: ["Needs SYNTHETIC_KEY."] });
    const rows = (await E.DB.prepare(`SELECT kind, needs_her FROM boss_task_notices WHERE task_id = ?`).bind(repairId).all()).results as any[];
    expect(rows.length).toBe(5);
    expect(rows.filter((r) => r.needs_her === 1).map((r) => r.kind)).toEqual(["missing_secret"]);
  });
});

describe("G1: an owner email she alone can fix reaches her Today", () => {
  it("a `hers` alarm is listed for Today and opens no repair task", async () => {
    await raiseAlarm(E, { key: "mail:west-peek-os#test", kind: "owner_mail", text: "West Peek OS: owner emails failed 2 times in a row (auth (HTTP 401)).", hers: true });
    expect((await herAlarms(E.DB)).map((a) => a.alarm_key)).toContain("mail:west-peek-os#test");
    expect((await alarm("mail:west-peek-os#test")).task_id).toBeNull();
  });

  it("every one of hers is listed, the oldest included, and a code name or a date stamp is written as words", async () => {
    for (let i = 0; i < 14; i++) {
      await raiseAlarm(E, { key: `mail:b5-${i}#test`, kind: "owner_mail", text: `Sending key ${i} was refused.`, hers: true }, 1_700_000_000_000 + i * H);
    }
    await raiseAlarm(E, { key: "mail:b5-raw#test", kind: "owner_mail", text: "LP_REPLY_UNREAD since 2026-10-26T14:05:00Z.", hers: true }, 1_699_000_000_000);
    const listed = await herAlarms(E.DB);
    expect(listed.filter((a) => a.alarm_key.startsWith("mail:b5-"))).toHaveLength(15);
    const raw = listed.find((a) => a.alarm_key === "mail:b5-raw#test")!.text;
    expect(raw).not.toContain("LP_REPLY_UNREAD");
    expect(raw).not.toContain("2026-10-26T");
  });
});

describe("an agent duty is judged by what it delivered, not by tasks.output (8 Nov 2026, alarm output:duty_exec_intel)", () => {
  // The seat path (/backends/report) closes a task done and never writes tasks.output; the report
  // lands in the table the task declares. Two delivered mornings scored 0 and raised a false alarm.
  const duty = async (id: string) =>
    E.DB.prepare(`SELECT id, name, executor, created_at, output_metric, output_floor, output_runs, output_since FROM standing_duties WHERE id = ?`).bind(id).first();
  const materialised = async (dutyId: string, taskId: string, delivers: string, at: number) => {
    await E.DB.prepare(`INSERT INTO tasks (id, lane, title, input, status, created_at, finished_at) VALUES (?, 'ops', 'Duty run', ?, 'done', ?, ?)`)
      .bind(taskId, JSON.stringify({ delivers }), at, at + 60_000).run();
    await E.DB.prepare(`INSERT INTO audit_log (id, ts, actor, lane, entity_type, entity_id, action, detail) VALUES (?,?, 'system', 'ops', 'standing_duty', ?, 'materialised', ?)`)
      .bind(`aud_${taskId}`, at, dutyId, JSON.stringify({ task_id: taskId })).run();
  };
  const report = (taskId: string, day: string, at: number, status = "partial") =>
    E.DB.prepare(`INSERT INTO executive_reports (id, day_id, generated_at, task_id, status) VALUES (?,?,?,?,?)`).bind(`rep_${taskId}`, day, at, taskId, status).run();

  it("the morning report: two delivered runs with tasks.output NULL raise nothing; two runs that delivered nothing still alarm", async () => {
    const d = await duty("duty_exec_intel");
    expect(d).toMatchObject({ executor: "agent", output_floor: 1, output_runs: 2 });
    const t0 = Number(d.output_since) + 1000;
    await materialised("duty_exec_intel", "tsk_ei_7nov", "executive_reports", t0);
    await report("tsk_ei_7nov", "2099-11-07", t0 + 30_000);
    await materialised("duty_exec_intel", "tsk_ei_8nov", "executive_reports", t0 + 24 * H);
    await report("tsk_ei_8nov", "2099-11-08", t0 + 24 * H + 30_000);
    expect((await runsFor(E, d)).map((r) => r.output_count)).toEqual([1, 1]);
    let r = await runKendraChecks(E, t0 + 25 * H);
    expect(r.floors.opened).not.toContain("duty_exec_intel");
    expect(await alarm("output:duty_exec_intel")).toBeNull();

    // The proof it is not switched off: two done runs that wrote no report row (or only a failed one) alarm.
    await materialised("duty_exec_intel", "tsk_ei_9nov", "executive_reports", t0 + 48 * H);
    await report("tsk_ei_9nov", "2099-11-09", t0 + 48 * H + 30_000, "failed");
    await materialised("duty_exec_intel", "tsk_ei_10nov", "executive_reports", t0 + 72 * H);
    expect((await runsFor(E, d)).map((x) => x.output_count)).toEqual([0, 0, 1, 1]);
    r = await runKendraChecks(E, t0 + 73 * H);
    expect(r.floors.opened).toContain("duty_exec_intel");
    expect((await alarm("output:duty_exec_intel")).text).toMatch(/produced 0 reports delivered \(needs 1\), 2 runs in a row/);

    // And it closes itself once a run delivers again.
    await materialised("duty_exec_intel", "tsk_ei_11nov", "executive_reports", t0 + 96 * H);
    await report("tsk_ei_11nov", "2099-11-11", t0 + 96 * H + 30_000, "complete");
    r = await runKendraChecks(E, t0 + 97 * H);
    expect(r.floors.cleared).toContain("duty_exec_intel");
  });

  it("a run_id table counts the rows each run delivered, through backend_runs", async () => {
    const d = await duty("duty_link_prospects");
    expect(d).toMatchObject({ executor: "agent", output_floor: 1 });
    const t0 = Number(d.output_since) + 1000;
    await materialised("duty_link_prospects", "tsk_lp_a", "link_prospects", t0);
    await materialised("duty_link_prospects", "tsk_lp_b", "link_prospects", t0 + 24 * H);
    await E.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, cost_micros, started_at, status) VALUES ('brn_lp_a','tsk_lp_a','bk_claude_code','{}',0,?,'succeeded')`).bind(t0).run();
    for (const [i, url] of ["https://a.example/", "https://b.example/"].entries()) {
      await E.DB.prepare(`INSERT INTO link_prospects (id, property, url, status, run_id, created_at, updated_at) VALUES (?, 'time2read', ?, 'new', 'brn_lp_a', ?, ?)`)
        .bind(`lnk_t_${i}`, url, t0 + 1000, t0 + 1000).run();
    }
    // Run b found nothing: it is a real 0, newest first.
    expect((await runsFor(E, d)).map((r) => r.output_count)).toEqual([0, 2]);
  });

  it("an honest nothing-new sourcing run is not low; a zero with no such record still is (16 Nov 2026, alarm output:duty_brokerage_sourcing)", async () => {
    const d = await duty("duty_brokerage_sourcing");
    expect(d).toMatchObject({ executor: "agent", output_floor: 1, output_runs: 2 });
    const t0 = Number(d.output_since) + 1000;
    const measure = (taskId: string, at: number, pass: number, measured: Record<string, unknown>) =>
      E.DB.prepare(`INSERT INTO delivery_measures (id, at, deliverable, task_id, run_id, route, pass, misses, measured) VALUES (?,?, 'sourcing_candidates', ?, NULL, 'bk_claude_code', ?, '[]', ?)`)
        .bind(`dms_${taskId}_${at}`, at, taskId, pass, JSON.stringify(measured)).run();
    // Two runs that delivered no row but passed their floor on the "nothing new" record.
    await materialised("duty_brokerage_sourcing", "tsk_bs_13nov", "sourcing_candidates", t0);
    await measure("tsk_bs_13nov", t0 + 60_000, 1, { new_rows: 0, nothing_new: "20 searches, 3 firms turned down" });
    await materialised("duty_brokerage_sourcing", "tsk_bs_16nov", "sourcing_candidates", t0 + 72 * H);
    await measure("tsk_bs_16nov", t0 + 72 * H + 60_000, 1, { new_rows: 0, nothing_new: "21 searches, 3 firms turned down" });
    // The alarm already open from before the fix closes on the next tick, with no new run needed.
    await raiseAlarm(E, { key: "output:duty_brokerage_sourcing", kind: "output_floor", subject_id: "duty_brokerage_sourcing", text: "Brokerage Sourcing Sweep ran but produced 0 reports delivered (needs 1), 2 runs in a row." }, t0 + 73 * H);
    expect((await runsFor(E, d)).map((r) => r.honest_zero === true)).toEqual([true, true]);
    let r = await runKendraChecks(E, t0 + 74 * H);
    expect(r.floors.opened).not.toContain("duty_brokerage_sourcing");
    expect(r.floors.cleared).toContain("duty_brokerage_sourcing");
    expect((await alarm("output:duty_brokerage_sourcing")).status).toBe("closed");

    // Negative proof: two zeros with no honest record (a failed check, and a pass without nothing_new) still alarm.
    await materialised("duty_brokerage_sourcing", "tsk_bs_18nov", "sourcing_candidates", t0 + 120 * H);
    await measure("tsk_bs_18nov", t0 + 120 * H + 60_000, 0, { new_rows: 0, nothing_new: "2 searches" });
    await materialised("duty_brokerage_sourcing", "tsk_bs_20nov", "sourcing_candidates", t0 + 168 * H);
    await measure("tsk_bs_20nov", t0 + 168 * H + 60_000, 1, { new_rows: 0 });
    expect((await runsFor(E, d)).map((x) => x.honest_zero === true)).toEqual([false, false, true, true]);
    r = await runKendraChecks(E, t0 + 169 * H);
    expect(r.floors.opened).toContain("duty_brokerage_sourcing");
    expect((await alarm("output:duty_brokerage_sourcing")).text).toMatch(/produced 0 reports delivered \(needs 1\), 2 runs in a row/);
  });
});

describe("C: the morning email can never go missing silently (13 Nov 2026; both ticks refused on 10 Nov and nothing told her)", () => {
  // Tuesday 10 Nov 2026, Central (UTC-6).
  const at = (hhmm: string) => Date.parse(`2026-11-10T${hhmm}:00-06:00`);
  const notices = () => E.DB.prepare(`SELECT task_id, from_name, needs_her, subject, body FROM boss_task_notices WHERE kind = 'morning_missing'`).all().then((r: any) => r.results as any[]);
  it("not sent by 09:00 Central: Kendra's alarm opens with one repair, ONE notice a day is written for her; once it goes the alarm closes", async () => {
    await E.DB.prepare(`DELETE FROM morning_digests WHERE day = '2026-11-10'`).run();
    await E.DB.prepare(`DELETE FROM boss_sent_mail WHERE layout = 'digest'`).run();
    // Before the safety tick has had its turn, nothing is said.
    expect(await morningEmailCheck(E, at("08:00"))).toBe("early");
    expect(await alarm(MORNING_ALARM_KEY)).toBeNull();
    expect(await notices()).toEqual([]);
    // 09:00: said once.
    expect(await morningEmailCheck(E, at("09:00"))).toBe("told");
    const a = await alarm(MORNING_ALARM_KEY);
    expect(a.status).toBe("open");
    expect(a.hers).toBe(0);
    expect(a.task_id, "no repair was opened for it").toBeTruthy();
    expect(await morningEmailCheck(E, at("10:00"))).toBe("already told");
    const rows = await notices();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ task_id: "morning-2026-11-10", from_name: "Kendra", needs_her: 1 });
    expect(rows[0].body).toMatch(/^What broke: By 9 am it still had not been sent\./);
    expect(rows[0].body, "the body never repeats the subject line").not.toContain("has not gone out today");
    // The email goes on a later tick: the alarm closes and nothing more is written.
    await E.DB.prepare(`INSERT INTO morning_digests (day, payload, sent_at, created_at, updated_at) VALUES ('2026-11-10','{}',?,?,?)`).bind(at("09:31"), at("09:31"), at("09:31")).run();
    expect(await morningEmailCheck(E, at("10:00"))).toBe("sent");
    expect((await alarm(MORNING_ALARM_KEY)).status).toBe("closed");
    expect(await notices()).toHaveLength(1);
    // The notice still held for Simone is overtaken: it is never said later that the email did not go.
    expect(await E.DB.prepare(`SELECT sent_at FROM boss_task_notices WHERE kind = 'morning_missing'`).first()).toEqual({ sent_at: at("10:00") });
  });
  it("a morning that was sent, by its own mark or by a digest in the sent log, raises nothing (negative proof)", async () => {
    await E.DB.prepare(`DELETE FROM boss_task_notices WHERE kind = 'morning_missing'`).run();
    await E.DB.prepare(`DELETE FROM morning_digests WHERE day = '2026-11-11'`).run();
    const day = (hhmm: string) => Date.parse(`2026-11-11T${hhmm}:00-06:00`);
    // Sent, but its mark was not written (the keep-in-Boss-OS post failed): the sent log still says it went.
    await E.DB.prepare(`INSERT INTO boss_sent_mail (id, message_id, sent_at, delivery_state, from_addr, to_addr, subject, object_key, thread_id, layout) VALUES ('sm_test_digest','<digest-test@mail>',?, 'sent','simone@sequoiataylor.com','owner@example.test','Wednesday: 1 decision','boss-sent-mail/test.json','sm_test_digest','digest')`).bind(day("06:44")).run();
    expect(await morningEmailCheck(E, day("09:00"))).toBe("sent");
    expect(await notices()).toEqual([]);
    await E.DB.prepare(`DELETE FROM boss_sent_mail WHERE id = 'sm_test_digest'`).run();
  });
});

describe("an alarm whose condition no longer exists closes itself (5 Dec 2026, alarm output:duty_growth_director)", () => {
  const D = "duty_pnp_corporate_outreach";
  const KEY = `output:${D}`;
  const drive = async () => {
    const t0 = (await sinceOf(D)) + 1000;
    await ran(D, "pnp-corporate-outreach.mjs", "ok", 0, t0);
    await ran(D, "pnp-corporate-outreach.mjs", "ok", 0, t0 + 24 * H);
    const r = await runKendraChecks(E, t0 + 25 * H);
    expect(r.floors.opened).toContain(D);
    return t0 + 26 * H;
  };
  const vault = async (now: number) => {
    await raiseAlarm(E, { key: "output:vault-snapshot", kind: "output_floor", text: "The nightly copy did not land." } as any, now);
  };

  it("a floor corrected to 0 with output_since moved forward (as 0396 did) closes on the next pass, with no new run", async () => {
    const now = await drive();
    await vault(now);
    await E.DB.prepare(`UPDATE standing_duties SET output_metric = NULL, output_floor = 0, output_runs = 0, output_since = ? WHERE id = ?`).bind(now, D).run();
    const r = await runKendraChecks(E, now + H);
    expect(r.floors.cleared).toContain(D);
    expect(await alarm(KEY)).toMatchObject({ status: "closed", closed_reason: "this job has no output floor to miss" });
    expect((await alarm("output:vault-snapshot")).status).toBe("open");                                 // not a duty: untouched
    await E.DB.prepare(`UPDATE standing_duties SET output_metric = 'emails sent', output_floor = 1, output_runs = 2 WHERE id = ?`).bind(D).run();
    await E.DB.prepare(`DELETE FROM system_alarms WHERE alarm_key IN (?, 'output:vault-snapshot')`).bind(KEY).run();
  });

  it("a suspended duty's open alarm is closed by the sweep, saying so; the vault alarm stays open", async () => {
    const now = await drive();
    await vault(now);
    await E.DB.prepare(`UPDATE standing_duties SET suspended = 1 WHERE id = ?`).bind(D).run();
    const r = await runKendraChecks(E, now + H);
    expect(r.floors.cleared).toContain(D);
    expect(await alarm(KEY)).toMatchObject({ status: "closed", closed_reason: "the job is suspended" });
    expect((await alarm("output:vault-snapshot")).status).toBe("open");
    await E.DB.prepare(`UPDATE standing_duties SET suspended = 0 WHERE id = ?`).bind(D).run();
  });

  it("a floored duty with no run since its floor keeps its alarm open (negative proof)", async () => {
    const now = await drive();
    await E.DB.prepare(`UPDATE standing_duties SET output_since = ? WHERE id = ?`).bind(now, D).run();
    const r = await runKendraChecks(E, now + H);
    expect(r.floors.cleared).not.toContain(D);
    expect((await alarm(KEY)).status).toBe("open");
  });
});
