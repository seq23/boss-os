/**
 * The queue of auto-opened repairs (27 Dec 2026): offered only when it may build, closed only on a record,
 * one repair per fault, the live failure first. Invented data only.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { all, apiJson, insertTask, row, uid } from "./helpers";
import { closeRepair, faultFixed, foldRepeat, openRepeat, orderRepairs, REPAIR_RESERVED_EVENT, sweepRepairs } from "../../src/worker/boss/repoChange/repairQueue";
import { jobItems, superviseJobs } from "../../src/worker/boss/agents/supervision";
import { raiseAlarm, REFILE_AFTER_MS, refileFolded } from "../../src/worker/boss/alarms/kendra";
import { admitTask } from "../../src/worker/boss/tasks/admit";
import { MAX_NOT_TESTED } from "../../src/shared/boss/repoChange/lane.mjs";

const SUNDAY = Date.parse("2026-12-13T18:00:00Z");
const MONDAY = Date.parse("2026-12-14T18:00:00Z");
const FILED = Date.parse("2026-12-10T18:00:00Z"); // every repair below was filed before anything that proves it
const LATER = FILED + 3_600_000;

let clock: MockInstance<typeof Date.now>;
const at = (ms: number | string) => clock.mockReturnValue(typeof ms === "string" ? Date.parse(ms) : ms);
beforeEach(() => { clock = vi.spyOn(Date, "now"); at(MONDAY); });
afterEach(() => { clock.mockRestore(); });

interface Seed {
  title?: string; input?: Record<string, unknown>; taskStatus?: string; finished?: number;
  origin?: string; phase?: string; created?: number; prUrl?: string; claimedAt?: number;
}

async function repair(o: Seed = {}) {
  const task = uid("tsk");
  const title = o.title ?? `Repair ${task}`;
  await insertTask({ id: task, title, input: JSON.stringify({ origin: "repair", ...o.input }), status: o.taskStatus });
  if (o.finished) await env.DB.prepare("UPDATE tasks SET finished_at = ? WHERE id = ?").bind(o.finished, task).run();
  const id = `rc_${task.replace("_", "")}`;
  const created = o.created ?? FILED;
  await env.DB.prepare(`INSERT INTO repo_changes (id, task_id, instruction, origin, phase, plan_text, answered_at, answers_text,
      created_at, updated_at, pr_url, claimed_at, claimed_by, claimed_phase)
    VALUES (?,?,?,?,?,'A plan',?,'Approved',?,?,?,?,?,?)`)
    .bind(id, task, "Fix the fixture", o.origin ?? "repair", o.phase ?? "build", created, created, created,
      o.prUrl ?? null, o.claimedAt ?? null, o.claimedAt ? "mac-test" : null, o.claimedAt ? "build" : null).run();
  return { id, task, title };
}

/** A task with no repair of its own, such as the one a "Find why" repair is about. */
async function plainTask(o: { title?: string; status?: string; finished?: number; duty?: string } = {}) {
  const id = uid("tsk");
  await insertTask({ id, title: o.title ?? `Job ${id}`, status: o.status ?? "failed", input: JSON.stringify(o.duty ? { duty_id: o.duty } : {}) });
  await env.DB.prepare("UPDATE tasks SET finished_at = ? WHERE id = ?").bind(o.finished ?? FILED - 1000, id).run();
  return id;
}

const about = (failed: string, extra: Record<string, unknown> = {}) => ({ repair_kind: "failed_task", failed_task_id: failed, ...extra });
const change = (id: string) => row<{ phase: string; superseded_reason: string | null }>("SELECT phase, superseded_reason FROM repo_changes WHERE id = ?", id);
const task = (id: string) => row<{ status: string }>("SELECT status FROM tasks WHERE id = ?", id);
const sweep = (items: any[] = [], fetchImpl?: any) => sweepRepairs(env as any, items, Date.now(), fetchImpl);
const closedIds = async (items: any[] = [], fetchImpl?: any) => (await sweep(items, fetchImpl)).closed.map((c) => c.id);
const queue = async (query = "") => (await apiJson(`/api/repo-changes/claimable${query}`)).body.data as
  { claimable: { id: string; phase: string }[]; waiting: { id: string; why: string }[] };
const offered = async (query = "") => (await queue(query)).claimable.map((c) => c.id);

async function useSlots(n: number, ts: number) {
  const t = await plainTask({ status: "done" });
  for (let i = 0; i < n; i++) {
    await env.DB.prepare("INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,?,'{}')")
      .bind(uid("tev"), t, ts + i, REPAIR_RESERVED_EVENT).run();
  }
}

async function alarm(key: string, o: { status?: string; subject?: string; first?: number; taskId?: string } = {}) {
  await env.DB.prepare(`INSERT INTO system_alarms (id, alarm_key, kind, owner, subject_id, text, hers, status, first_at, last_at, seen, task_id)
    VALUES (?,?,'output_floor','emp_continuity',?,'fixture',0,?,?,?,1,?)`)
    .bind(uid("alm"), key, o.subject ?? null, o.status ?? "closed", o.first ?? FILED - 1000, o.first ?? FILED - 1000, o.taskId ?? null).run();
}

const dutyIds = async () => (await all<{ id: string }>("SELECT id FROM standing_duties ORDER BY id LIMIT 2")).map((d) => d.id);
const dutyRun = (duty: string, when: number, output = 1, outcome = "ok") => env.DB.prepare(
  "INSERT INTO duty_runs (id, duty_id, local_job, finished_at, outcome, output_count, created_at) VALUES (?,?,'fixture.mjs',?,?,?,?)")
  .bind(uid("run"), duty, when, outcome, output, when).run();

describe("nothing is claimed only to be released", () => {
  it("a Sunday offers no repair build, so claimed and released stay at zero; her own work is still offered", async () => {
    at(SUNDAY);
    const repairs = [await repair(), await repair(), await repair()];
    const hers = await repair({ origin: "owner" });
    const q = await queue();
    for (const item of q.claimable) await apiJson(`/api/repo-changes/${item.id}/claim`, { method: "POST", body: { device_id: "mac-test" } });
    expect(q.claimable.map((c) => c.id)).toEqual([hers.id]);
    for (const r of repairs) expect(q.waiting.find((w) => w.id === r.id)?.why).toContain("Monday and Thursday Central only");
    const events = await all(`SELECT 1 FROM task_events WHERE event IN ('repo_change_claimed','repo_change_released')
      AND task_id IN (${repairs.map(() => "?").join(",")})`, ...repairs.map((r) => r.task));
    expect(events).toEqual([]);
  });

  it("a Monday with no slot used offers three repair builds and names why the rest wait", async () => {
    const repairs = [];
    for (let i = 0; i < 5; i++) repairs.push(await repair({ created: FILED + i }));
    const q = await queue();
    expect(q.claimable.map((c) => c.id)).toEqual(repairs.slice(0, 3).map((r) => r.id));
    expect(q.waiting.map((w) => w.id)).toEqual(repairs.slice(3).map((r) => r.id));
    expect(q.waiting[0]!.why).toContain("go to the ones ahead of it");
  });

  it("a Monday with three slots used offers none", async () => {
    const r = await repair();
    await useSlots(3, MONDAY - 3_600_000);
    const q = await queue();
    expect(q.claimable).toEqual([]);
    expect(q.waiting.find((w) => w.id === r.id)?.why).toContain("three repair build slots are used");
  });

  it("a claimed build that has not reserved holds a slot, and a lapsed claim does not", async () => {
    await useSlots(2, MONDAY - 3_600_000);
    const free = await repair({ created: FILED + 5 });
    const held = await repair({ claimedAt: MONDAY - 60_000 });
    expect(await offered()).toEqual([]);
    await env.DB.prepare("UPDATE repo_changes SET claimed_at = ? WHERE id = ?").bind(MONDAY - 48 * 3_600_000, held.id).run();
    expect(await offered()).toHaveLength(1);
    expect(await change(free.id)).toMatchObject({ phase: "build" });
  });

  it("turns over at midnight Central, not UTC, on both sides of a Monday", async () => {
    const r = await repair();
    for (const [when, open] of [
      ["2026-12-14T05:59:00Z", false], ["2026-12-14T06:00:00Z", true],
      ["2026-12-15T05:59:00Z", true], ["2026-12-15T06:00:00Z", false],
    ] as const) {
      at(when);
      expect([when, await offered()]).toEqual([when, open ? [r.id] : []]);
    }
  });

  it("Monday's used slots do not count on Thursday", async () => {
    const r = await repair();
    await useSlots(3, MONDAY);
    at("2026-12-17T06:00:00Z");
    expect(await offered()).toEqual([r.id]);
  });

  it("still offers a plan, and a finished build the runner has yet to report", async () => {
    at(SUNDAY);
    const plan = await repair({ phase: "plan" });
    const built = await repair();
    expect(await offered()).toEqual([plan.id]);
    expect(await offered(`?unreported=${built.id}`)).toEqual([plan.id, built.id]);
  });
});

describe("a repair closes only on a record that its fault is gone", () => {
  it("its task was withdrawn", async () => {
    const r = await repair({ taskStatus: "cancelled" });
    expect(await closedIds()).toEqual([r.id]);
    expect((await task(r.task))?.status).toBe("cancelled");
  });

  it("the task it was about has succeeded since, and not before it was filed or not at all", async () => {
    const since = await repair({ input: about(await plainTask({ status: "done", finished: LATER })) });
    const before = await repair({ input: about(await plainTask({ status: "done", finished: FILED - 1000 })) });
    const still = await repair({ input: about(await plainTask()) });
    const gone = await repair({ input: about("tsk_never_was") });
    expect(await closedIds()).toEqual([since.id]);
    expect(await change(since.id)).toMatchObject({ phase: "done", superseded_reason: expect.stringContaining("succeeded since") });
    expect((await task(since.task))?.status).toBe("done");
    for (const r of [before, still, gone]) expect(await change(r.id)).toMatchObject({ phase: "build" });
  });

  it("its duty ran well since; a failed run, an empty one or another duty's run proves nothing", async () => {
    const [mine, other] = await dutyIds();
    const r = await repair({ input: about(await plainTask({ duty: mine })) });
    await dutyRun(other!, LATER);
    await dutyRun(mine!, LATER, 0);
    await dutyRun(mine!, LATER, 1, "failed");
    await dutyRun(mine!, FILED - 1000);
    expect(await closedIds()).toEqual([]);
    await dutyRun(mine!, LATER + 1000);
    expect(await closedIds()).toEqual([r.id]);
  });

  it("a repair about a repair follows it: unfixed while that one is open, closed when it is finished", async () => {
    const first = await repair({ title: "Fix the reader", input: about(await plainTask()), phase: "landing", prUrl: "https://example.test/1" });
    const second = await repair({ title: "Find why it failed", input: about(first.task) });
    // Asked of the check itself: a sweep here would merge the two (one fault, one repair), which is tested below.
    const why = async () => faultFixed(env as any, (await row<any>("SELECT * FROM repo_changes WHERE id = ?", second.id))!, { items: new Map(), now: MONDAY });
    expect(await why()).toEqual({ fixed: false, why: "the repair it was about is still open" });
    await env.DB.prepare("UPDATE repo_changes SET phase = 'done' WHERE id = ?").bind(first.id).run();
    expect(await why()).toEqual({ fixed: false, why: "the repair it was about was closed without finishing" });
    expect(await closedIds()).toEqual([]);
    const finished = (at: number) => env.DB.prepare("UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ?").bind(at, first.task).run();
    await finished(FILED - 5000);
    expect(await why()).toEqual({ fixed: false, why: "the repair it was about finished before this failed" });
    await finished(LATER);
    expect(await closedIds()).toEqual([second.id]);
  });

  it("a watch alarm needs both: the alarm closed and the card it watched done since", async () => {
    const done = await plainTask({ status: "done", finished: LATER });
    const done2 = await plainTask({ status: "done", finished: LATER });
    const failed = await plainTask();
    await alarm(`task:repair:${done}`);
    await alarm(`task:repair:${done2}`, { status: "open" });
    await alarm(`task:repair:${failed}`);
    const fixed = await repair({ input: { repair_kind: "kendra_alarm", alarm_key: `task:repair:${done}` } });
    const open = await repair({ input: { repair_kind: "kendra_alarm", alarm_key: `task:repair:${done2}` } });
    const notRun = await repair({ input: { repair_kind: "kendra_alarm", alarm_key: `task:repair:${failed}` } });
    const unread = await repair({ input: { repair_kind: "kendra_alarm", alarm_key: "task:repair:tsk_no_alarm" } });
    expect(await closedIds()).toEqual([fixed.id]);
    for (const r of [open, notRun, unread]) expect(await change(r.id)).toMatchObject({ phase: "build" });
  });

  it("an owed-work alarm needs a good run of every job it names; an unread or missing job keeps it", async () => {
    const item = (id: string, state: string) => ({ id, name: id, group: "jobs", state, okAt: LATER, ranAt: LATER as number | null, reports: true, proof: "3 done, 0 owed" });
    const items = [item("alpha", "done"), item("beta", "nothing_owed"), item("gamma", "unread"), { ...item("delta", "done"), okAt: FILED - 5000 }, item("zeta", "done"),
      // Read as checked today, with no run of its own since the repair was filed.
      { ...item("eta", "done"), ranAt: null }];
    const owed = async (suffix: string, subject: string) => {
      await alarm(`output:owed:jobs:${suffix}`, { subject });
      return repair({ title: `Owed ${suffix}`, input: { repair_kind: "kendra_alarm", alarm_key: `output:owed:jobs:${suffix}` } });
    };
    const good = await owed("good", "alpha,zeta");
    // "Nothing owed" is not work done: it keeps the repair.
    const rest = [await owed("unread", "gamma"), await owed("missing", "epsilon"), await owed("half", "alpha,gamma"), await owed("old", "delta"),
      await owed("nothing", "alpha,beta"), await owed("checked", "eta")];
    expect(await closedIds(items)).toEqual([good.id]);
    expect((await change(good.id))?.superseded_reason).toContain("3 done, 0 owed");
    for (const r of rest) expect(await change(r.id)).toMatchObject({ phase: "build" });
  });

  it("a duty's own alarm is proven by its work, found by the duty's id; an empty run proves nothing", async () => {
    // The Schedule row's id is not the duty's id, and the alarm names the duty.
    const known = (await all<{ id: string }>("SELECT id FROM standing_duties")).map((d) => d.id);
    const listed = (await jobItems(env as any, MONDAY)).find((i) => i.duty && i.duty !== i.id && i.state !== "off" && !i.reports && known.includes(i.duty))!;
    await alarm(`output:${listed.duty}`);
    const r = await repair({ input: { repair_kind: "kendra_alarm", alarm_key: `output:${listed.duty}` } });
    const closed = async () => closedIds(await jobItems(env as any, MONDAY));
    await dutyRun(listed.duty!, MONDAY - 3_600_000, 0);
    expect(await closed()).toEqual([]);
    await dutyRun(listed.duty!, MONDAY - 60_000);
    expect(await closed()).toEqual([r.id]);
  });

  it("a PR with more comments than are read is unread, not passed", async () => {
    const r = await repair({ input: { repair_kind: "red_check", repair_source: "live_outcome", prompt: "Check https://github.com/seq23/boss-os/pull/9 failed." } });
    const page = Array.from({ length: 100 }, () => ({ user: { login: "seq23" }, body: "Outcome check (live): PASS — 3 rows",
      created_at: new Date(LATER).toISOString(), html_url: "https://github.com/seq23/boss-os/pull/9#issuecomment-1" }));
    expect(await closedIds([], async () => Response.json(page))).toEqual([]);
    expect(await change(r.id)).toMatchObject({ phase: "build" });
  });

  it("a live-check repair needs a newer passing check; a fail, an old pass or a silent GitHub keeps it", async () => {
    const live = (n: number) => repair({ title: `Live ${n}`, input: {
      repair_kind: "red_check", repair_source: "live_outcome", prompt: `The check of https://github.com/seq23/boss-os/pull/${n} failed.` } });
    const [passes, fails, old, silent] = [await live(1), await live(2), await live(3), await live(4)];
    const said = (verdict: string, when: number) => [{ user: { login: "seq23" }, body: `Outcome check (live): ${verdict} — 3 rows`,
      created_at: new Date(when).toISOString(), html_url: "https://github.com/seq23/boss-os/pull/1#issuecomment-1" }];
    const github = async (url: string) => {
      const n = Number(/issues\/(\d+)\//.exec(url)?.[1]);
      if (n === 4) return new Response("rate limited", { status: 403 });
      return Response.json(n === 1 ? said("PASS", LATER) : n === 2 ? said("FAIL", LATER) : said("PASS", FILED - 1000));
    };
    expect(await closedIds([], github)).toEqual([passes.id]);
    for (const r of [fails, old, silent]) expect(await change(r.id)).toMatchObject({ phase: "build" });
  });

  it("never closes her own work, a repair with a PR, or one claimed now", async () => {
    const proof = async () => about(await plainTask({ status: "done", finished: LATER }));
    const hers = await repair({ origin: "owner", input: await proof() });
    const withPr = await repair({ input: await proof(), prUrl: "https://example.test/2" });
    const claimed = await repair({ input: await proof(), claimedAt: MONDAY - 60_000 });
    // A number with no link yet is still a PR somebody opened.
    const numbered = await repair({ input: await proof() });
    await env.DB.prepare("UPDATE repo_changes SET pr_number = 3 WHERE id = ?").bind(numbered.id).run();
    expect(await closedIds()).toEqual([]);
    for (const r of [hers, withPr, claimed, numbered]) expect(await change(r.id)).toMatchObject({ phase: "build" });
    // Asked of the check itself: build-start and follow-a-repair call it on rows the sweep never filtered.
    const started = (await row<any>("SELECT * FROM repo_changes WHERE id = ?", numbered.id))!;
    expect(await faultFixed(env as any, started, { items: new Map(), now: MONDAY }))
      .toEqual({ fixed: false, why: "work has already started on it" });
    // And the closing write refuses it too, whoever asked.
    expect(await closeRepair(env as any, started, MONDAY, { reason: "x", task: "done" })).toBe(false);
    expect(await change(numbered.id)).toMatchObject({ phase: "build" });
  });

  it("leaves a repair somebody claimed after it was read", async () => {
    const r = await repair();
    const read = await row<any>("SELECT * FROM repo_changes WHERE id = ?", r.id);
    await env.DB.prepare("UPDATE repo_changes SET claimed_at = ? WHERE id = ?").bind(MONDAY, r.id).run();
    expect(await closeRepair(env as any, read, MONDAY, { reason: "x", task: "done" })).toBe(false);
    expect(await change(r.id)).toMatchObject({ phase: "build" });
    expect((await task(r.task))?.status).toBe("awaiting_approval");
  });

  it("a claim that lands after its task was withdrawn is refused", async () => {
    const r = await repair({ taskStatus: "cancelled" });
    const claim = await apiJson(`/api/repo-changes/${r.id}/claim`, { method: "POST", body: { device_id: "mac-test" } });
    expect(claim.status).toBe(409);
    expect(await row("SELECT claimed_at FROM repo_changes WHERE id = ?", r.id)).toEqual({ claimed_at: null });
  });

  it("closes and merges at most twenty a run", async () => {
    for (let i = 0; i < 23; i++) await repair({ taskStatus: "cancelled" });
    expect((await sweep()).closed).toHaveLength(20);
    expect((await sweep()).closed).toHaveLength(3);
  });

  it("build-start closes a fixed repair and takes no slot", async () => {
    const failed = await plainTask();
    const r = await repair({ input: about(failed) });
    const lease = await apiJson(`/api/repo-changes/${r.id}/claim`, { method: "POST", body: { device_id: "mac-test" } });
    await env.DB.prepare("UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ?").bind(LATER, failed).run();
    const start = await apiJson(`/api/repo-changes/${r.id}/build-start`, { method: "POST", body: { device_id: "mac-test", claimed_at: lease.body.data.claimed_at } });
    expect(start.status).toBe(409);
    expect(JSON.stringify(start.body)).toContain("NAMED STOP [REPAIR_ALREADY_FIXED]");
    expect(await change(r.id)).toMatchObject({ phase: "done" });
    expect(await all("SELECT 1 FROM task_events WHERE event = ?", REPAIR_RESERVED_EVENT)).toEqual([]);
  });

  it("is run by Simone's daily supervision and said in its note", async () => {
    const r = await repair({ taskStatus: "cancelled" });
    const done = await repair({ input: about(await plainTask({ status: "done", finished: LATER })) });
    const said = await superviseJobs(env as any, [], MONDAY);
    expect(await change(r.id)).toMatchObject({ phase: "done" });
    expect(await change(done.id)).toMatchObject({ phase: "done" });
    // A withdrawn repair fixed nothing, so it is never counted as proof.
    expect(said.note).toContain("REPAIR QUEUE: 1 closed with proof; 1 withdrawn, not fixed; 0 repeats merged.");
  });
});

describe("one fault, one repair", () => {
  it("merges a Find-why into the repair it is about, and two filings of one subject, keeping the older", async () => {
    const source = await plainTask({ title: "Weekly digest did not send" });
    const older = await repair({ title: "Fix the digest", input: about(source) });
    const findWhy = await repair({ title: "Find why Fix the digest failed", input: about(older.task), created: FILED + 10 });
    const twinA = await repair({ title: "Prospect search did not report in", created: FILED + 20 });
    const twinB = await repair({ title: "Prospect search did not report in", created: FILED + 30 });
    const other = await repair({ title: "Calendar sync did not report in", created: FILED + 40 });
    await alarm(`task:repair:${source}`, { status: "open", subject: findWhy.task, taskId: findWhy.task });
    const { merged } = await sweep();
    expect(merged).toEqual(expect.arrayContaining([{ id: findWhy.id, into: older.id }, { id: twinB.id, into: twinA.id }]));
    expect(merged).toHaveLength(2);
    expect((await task(findWhy.task))?.status).toBe("cancelled");
    expect(await change(other.id)).toMatchObject({ phase: "build" });
    expect(await row("SELECT subject_id, task_id FROM system_alarms WHERE alarm_key = ?", `task:repair:${source}`))
      .toEqual({ subject_id: older.task, task_id: older.task });
    expect(await all("SELECT task_id, event FROM task_events WHERE event LIKE 'repo_change_%merged%' AND task_id = ?", older.task)).toHaveLength(1);
  });

  const file = (title: string, input: Record<string, unknown>) => admitTask(env as any, {
    title, lane: "ops", employee_id: "emp_repo", input: { origin: "repair", prompt: "seq23/boss-os — find the cause and fix it.", ...input },
  });
  const changes = async () => (await row<{ n: number }>("SELECT COUNT(*) n FROM repo_changes"))!.n;

  it("one generic title over different jobs is two repairs; the same request again is one", async () => {
    const title = "Finish the job from her email";
    const mail = (report: string) => ({ repair_kind: "self_repair", prompt: `seq23/boss-os — finish it (report ${report} on her Mac).` });
    const first = await file(title, mail("report-1.txt"));
    const second = await file(title, mail("report-2.txt"));
    expect([first.created, second.created]).toEqual([true, true]);
    expect(await file(title, mail("report-2.txt"))).toMatchObject({ created: false, task_id: second.task_id });
    expect((await sweep()).merged).toEqual([]);
    expect(await changes()).toBe(2);
  });

  it("does not file a repeat and hands back the queued one; a live check and a new fault are filed", async () => {
    const source = await plainTask();
    const queued = await repair({ input: about(source) });
    const repeat = await file("Find why it failed again", about(source));
    expect(repeat).toMatchObject({ created: false, task_id: queued.task });
    expect(await changes()).toBe(1);
    expect((await file("Live outcome repair", { ...about(source), repair_kind: "red_check", repair_source: "live_outcome" })).created).toBe(true);
    expect((await file("Find why another failed", about(await plainTask()))).created).toBe(true);
    expect(await changes()).toBe(3);
  });

  it("a shared title is not one fault: another kind of repair, or a longer title, is filed", async () => {
    const long = "Fix the reader that stopped on the fixture mailbox for the first site";
    // The same request as `file` sends, so only the kind and the title differ below.
    await repair({ title: long, input: { repair_kind: "self_repair", prompt: "seq23/boss-os — find the cause and fix it." } });
    expect(await file(long, { repair_kind: "self_repair" })).toMatchObject({ created: false });
    expect((await file(long, { repair_kind: "red_check" })).created).toBe(true);
    expect((await file(`${long} and the second`, { repair_kind: "self_repair" })).created).toBe(true);
    expect(await changes()).toBe(3);
  });

  it("the task route says which repair it is already queued as", async () => {
    const source = await plainTask();
    const queued = await repair({ input: about(source) });
    const posted = await apiJson("/api/tasks", { method: "POST", body: { title: "Find why it failed again", lane: "ops", employee_id: "emp_repo",
      input: { origin: "repair", prompt: "seq23/boss-os — find the cause and fix it.", ...about(source) } } });
    expect(posted.body.data).toMatchObject({ created: false, task_id: queued.task });
  });

  it("an alarm whose repair is already queued is linked to it", async () => {
    const [duty] = await dutyIds();
    const queued = await repair({ input: about(await plainTask({ duty })) });
    await raiseAlarm(env as any, { key: `output:${duty}`, kind: "output_floor", text: "The job made nothing." }, MONDAY);
    expect(await row("SELECT task_id FROM system_alarms WHERE alarm_key = ?", `output:${duty}`)).toEqual({ task_id: queued.task });
    expect(await changes()).toBe(1);
  });
});

describe("what is still failing goes first", () => {
  it("a repair no record shows failing ages to the front instead of waiting behind every new failure", async () => {
    const stale = await repair({ title: "Old and unrecorded", created: MONDAY - 30 * 86_400_000 });
    await alarm("output:duty_new", { status: "open", first: MONDAY - 3 * 86_400_000 });
    const fresh = await repair({ input: { alarm_key: "output:duty_new" }, created: MONDAY - 2 * 86_400_000 });
    const young = await repair({ title: "New and unrecorded", created: MONDAY - 4 * 86_400_000 });
    const rows = await all<any>("SELECT * FROM repo_changes ORDER BY created_at");
    expect((await orderRepairs(env.DB, rows)).map((r: any) => r.id)).toEqual([stale.id, fresh.id, young.id]);
  });

  it("orders the repairs by how long they have failed and leaves her rows where they were", async () => {
    const quiet = await repair({ title: "Quiet", created: FILED });
    const hers = await repair({ title: "Hers", origin: "owner", phase: "plan", created: FILED + 1 });
    const failedRecently = await repair({ input: about(await plainTask({ finished: FILED - 1000 })), created: FILED + 2 });
    await alarm("output:duty_long", { status: "open", first: FILED - 90_000_000 });
    const longest = await repair({ input: { alarm_key: "output:duty_long" }, created: FILED + 3 });
    const rows = await all<any>("SELECT * FROM repo_changes ORDER BY created_at");
    expect((await orderRepairs(env.DB, rows)).map((r: any) => r.id)).toEqual([longest.id, hers.id, failedRecently.id, quiet.id]);
    expect((await queue()).claimable.map((c) => c.id)).toEqual([longest.id, hers.id, failedRecently.id, quiet.id]);
  });
});

describe("a fault is fixed only by a record from after it failed", () => {
  const HOUR = 3_600_000;
  const file = (title: string, input: Record<string, unknown>) => admitTask(env as any, {
    title, lane: "ops", employee_id: "emp_repo", input: { origin: "repair", prompt: "seq23/boss-os — find the cause and fix it.", ...input },
  });
  const oneDuty = async () => (await dutyIds())[0]!;
  const byHand = async () => {
    const it = await repair({ origin: "owner", phase: "done", taskStatus: "done", finished: LATER });
    await env.DB.prepare("UPDATE repo_changes SET superseded_reason = 'Done another way' WHERE id = ?").bind(it.id).run();
    return it;
  };

  it("folded in at admission: a good run from before the second failure does not close it, and the note says once what is open", async () => {
    const duty = await oneDuty();
    const kept = await repair({ input: about(await plainTask({ duty })) });
    await dutyRun(duty, LATER);
    const second = await plainTask({ duty, title: "Second job", finished: LATER + HOUR });
    expect(await file("Find why it failed", about(second))).toMatchObject({ created: false, task_id: kept.task });
    const said = await superviseJobs(env as any, [], MONDAY);
    expect(said.note.join(" ")).toContain("Kept open, a folded fault has no later proof: Second job.");
    expect((await sweep()).held).toEqual([]);
    expect(await change(kept.id)).toMatchObject({ phase: "build" });
    await dutyRun(duty, LATER + 2 * HOUR);
    expect(await closedIds()).toEqual([kept.id]);
  });

  it("folded in by the sweep: the kept repair waits for each fault's own later proof", async () => {
    const duty = await oneDuty();
    const older = await repair({ input: about(await plainTask({ duty })) });
    const younger = await repair({ input: about(await plainTask({ duty, finished: LATER + HOUR })), created: FILED + 1000 });
    expect((await sweep()).merged).toEqual([{ id: younger.id, into: older.id }]);
    await dutyRun(duty, LATER);
    const held = await sweep();
    expect(held.closed).toEqual([]);
    expect(held.held).toEqual([{ id: older.id, open: [younger.title] }]);
    await dutyRun(duty, LATER + 2 * HOUR);
    expect(await closedIds()).toEqual([older.id]);
  });

  it("what a merged repair had folded in goes with it", async () => {
    const duty = await oneDuty();
    const older = await repair({ input: about(await plainTask({ duty })) });
    const younger = await repair({ input: about(await plainTask({ duty })), created: FILED + 1000 });
    const third = await plainTask({ duty, title: "Third job", finished: LATER + HOUR });
    expect(await foldRepeat(env as any, younger.task, { title: "Find why", input: about(third) }, Date.now())).toBe(true);
    await sweep();
    await dutyRun(duty, LATER);
    expect((await sweep()).held).toEqual([{ id: older.id, open: ["Third job"] }]);
    expect(await change(older.id)).toMatchObject({ phase: "build" });
  });

  it("a repair about the kept one moves its bar to then, and does not block it for good", async () => {
    const duty = await oneDuty();
    const kept = await repair({ input: about(await plainTask({ duty })) });
    const why = await repair({ input: about(kept.task), created: LATER + HOUR });
    expect((await sweep()).merged).toEqual([{ id: why.id, into: kept.id }]);
    await dutyRun(duty, LATER);
    expect(await closedIds()).toEqual([]);
    await dutyRun(duty, LATER + 2 * HOUR);
    expect(await closedIds()).toEqual([kept.id]);
  });

  it("two tasks that share only a title, with no duty and no request, are two faults", async () => {
    const [a, b] = [await plainTask({ title: "Same job" }), await plainTask({ title: "Same job" })];
    await repair({ title: "Find why it failed", input: about(a) });
    expect(await file("Find why it failed", about(b))).toMatchObject({ created: true });
    expect((await sweep()).merged).toEqual([]);
  });

  it("a good run followed by a failed one proves nothing", async () => {
    const duty = await oneDuty();
    const r = await repair({ input: about(await plainTask({ duty })) });
    await dutyRun(duty, LATER);
    await dutyRun(duty, LATER + 1000, 0, "failed");
    expect(await closedIds()).toEqual([]);
    await dutyRun(duty, LATER + 2000);
    expect(await closedIds()).toEqual([r.id]);
  });

  it("a task that failed again after the good run is not fixed by it", async () => {
    const duty = await oneDuty();
    const r = await repair({ input: about(await plainTask({ duty, finished: LATER + HOUR })) });
    await dutyRun(duty, LATER);
    expect(await closedIds()).toEqual([]);
    await dutyRun(duty, LATER + 2 * HOUR);
    expect(await closedIds()).toEqual([r.id]);
  });

  it("a task closed by hand as done another way is not proof that it ran", async () => {
    const closed = await byHand();
    await alarm(`task:repair:${closed.task}`);
    const failed = await repair({ input: about(closed.task) });
    const watched = await repair({ input: { repair_kind: "kendra_alarm", alarm_key: `task:repair:${closed.task}` } });
    expect(await closedIds()).toEqual([]);
    expect(await change(failed.id)).toMatchObject({ phase: "build" });
  });

  it("a repair closed by hand does not prove the fault it was about", async () => {
    const duty = await oneDuty();
    const first = await repair({ input: about(await plainTask({ duty })), phase: "done", taskStatus: "done", finished: LATER });
    await env.DB.prepare("UPDATE repo_changes SET superseded_reason = 'Done another way' WHERE id = ?").bind(first.id).run();
    const second = await repair({ title: "Find why it failed", input: about(first.task) });
    expect(await closedIds()).toEqual([]);
    await dutyRun(duty, LATER);
    expect(await closedIds()).toEqual([second.id]);
  });

  it("a fault folded in while the sweep is proving stops that close", async () => {
    const r = await repair({ title: "Live", input: {
      repair_kind: "red_check", repair_source: "live_outcome", prompt: "The check of https://github.com/seq23/boss-os/pull/7 failed." } });
    const github = async () => {
      await foldRepeat(env as any, r.task, { title: "Late fault", input: {} }, Date.now());
      return Response.json([{ user: { login: "seq23" }, body: "Outcome check (live): PASS — 3 rows",
        created_at: new Date(LATER).toISOString(), html_url: "https://github.com/seq23/boss-os/pull/7#issuecomment-1" }]);
    };
    expect(await closedIds([], github)).toEqual([]);
    expect(await change(r.id)).toMatchObject({ phase: "build" });
  });

  it("nothing is folded into a repair that gave up on its live check while the fault was being filed", async () => {
    const r = await repair();
    await env.DB.prepare(`UPDATE repo_changes SET phase = 'land', proof_not_tested_count = 12 WHERE id = ?`).bind(r.id).run();
    expect(await foldRepeat(env as any, r.task, { title: "Another", input: {} }, Date.now())).toBe(false);
  });

  it("nothing is folded into a repair that has closed", async () => {
    const r = await repair();
    const read = (await row<any>("SELECT * FROM repo_changes WHERE id = ?", r.id))!;
    expect(await closeRepair(env as any, read, Date.now(), { reason: "proof", task: "done" })).toBe(true);
    expect(await foldRepeat(env as any, r.task, { title: "Another", input: {} }, Date.now())).toBe(false);
  });
});

describe("an alarm's proof is newer than its last sighting", () => {
  it("a good run before the fault was last seen proves nothing", async () => {
    const duty = (await dutyIds())[0]!;
    const card = await plainTask({ duty });
    await alarm(`task:repair:${card}`);
    await env.DB.prepare("UPDATE system_alarms SET last_at = ? WHERE alarm_key = ?").bind(LATER + 3_600_000, `task:repair:${card}`).run();
    const r = await repair({ input: { repair_kind: "kendra_alarm", alarm_key: `task:repair:${card}` } });
    await dutyRun(duty, LATER);
    expect(await closedIds()).toEqual([]);
    await dutyRun(duty, LATER + 7_200_000);
    expect(await closedIds()).toEqual([r.id]);
  });
});

describe("a folded fault is not lost with the repair that took it in", () => {
  const linked = async (key: string) => (await row<{ task_id: string }>("SELECT task_id FROM system_alarms WHERE alarm_key = ?", key))!.task_id;
  const finish = async (id: string) => closeRepair(env as any, (await row<any>("SELECT * FROM repo_changes WHERE id = ?", id))!, Date.now(), { reason: "its PR landed", task: "done" });
  const refiled = () => refileFolded(env as any, Date.now());
  /** A repair filed for one alarm, holding a second fault folded into it. */
  async function holding() {
    const own = `own:${uid("k")}`;
    const late = `late:${uid("k")}`;
    const r = await repair({ input: { repair_kind: "kendra_alarm", alarm_key: own } });
    await alarm(own, { status: "open", taskId: r.task });
    await alarm(late, { status: "open", taskId: r.task });
    for (const key of [own, late]) {
      expect(await foldRepeat(env as any, r.task, { title: `Fault ${key}`, input: { alarm_key: key } }, Date.now())).toBe(true);
    }
    return { ...r, own, late };
  }

  it("is filed again a day after that repair finished, while its alarm is still open", async () => {
    const [duty] = await dutyIds();
    const queued = await repair({ input: about(await plainTask({ duty })) });
    const key = `output:${duty}`;
    await raiseAlarm(env as any, { key, kind: "output_floor", text: "The job made nothing." }, MONDAY);
    expect(await linked(key)).toBe(queued.task);
    await finish(queued.id);
    at(MONDAY + REFILE_AFTER_MS - 1);
    await superviseJobs(env as any, [], Date.now());
    expect(await linked(key)).toBe(queued.task);
    at(MONDAY + REFILE_AFTER_MS);
    const said = await superviseJobs(env as any, [], Date.now());
    const next = await linked(key);
    expect(next).not.toBe(queued.task);
    expect(await row("SELECT phase, origin FROM repo_changes WHERE task_id = ?", next)).toMatchObject({ origin: "repair" });
    expect(said.note.join(" ")).toContain("filed again, still open after the repair that took it in: The job made nothing.");
    expect(await refiled()).toEqual([]);
  });

  it("is filed again at once when that repair is withdrawn, and the withdrawal names what it held", async () => {
    const r = await holding();
    await env.DB.prepare("UPDATE tasks SET status = 'cancelled' WHERE id = ?").bind(r.task).run();
    const said = await superviseJobs(env as any, [], MONDAY);
    expect(said.note.join(" ")).toContain("A withdrawn repair also held, not fixed: ");
    expect(said.note.join(" ")).toContain(`Fault ${r.late}`);
    expect((await row<any>("SELECT superseded_reason FROM repo_changes WHERE id = ?", r.id))!.superseded_reason).toContain(`Fault ${r.late}`);
    expect(await linked(r.late)).not.toBe(r.task);
    // Withdrawing a repair answers the fault it was filed for; that one is not put back.
    expect(await linked(r.own)).toBe(r.task);
  });

  it("is left alone while the repair can still be built or retried, and once the alarm is closed or hers", async () => {
    const r = await holding();
    at(MONDAY + 3 * REFILE_AFTER_MS);
    expect(await refiled()).toEqual([]);
    await env.DB.prepare("UPDATE repo_changes SET phase = 'failed', done_at = ? WHERE id = ?").bind(MONDAY, r.id).run();
    expect(await refiled()).toEqual([]);
    await env.DB.prepare("UPDATE repo_changes SET phase = 'done' WHERE id = ?").bind(r.id).run();
    await env.DB.prepare("UPDATE system_alarms SET status = 'closed' WHERE alarm_key = ?").bind(r.late).run();
    await env.DB.prepare("UPDATE system_alarms SET hers = 1 WHERE alarm_key = ?").bind(r.own).run();
    expect(await refiled()).toEqual([]);
    expect([await linked(r.own), await linked(r.late)]).toEqual([r.task, r.task]);
  });

  it("says it could not look, and files nothing, when the read fails", async () => {
    const r = await holding();
    await env.DB.prepare("UPDATE tasks SET status = 'cancelled' WHERE id = ?").bind(r.task).run();
    const real = env.DB.prepare.bind(env.DB);
    const spy = vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
      if (sql.includes("FROM system_alarms a JOIN tasks t")) throw new Error("database is down");
      return real(sql);
    });
    try {
      const said = await superviseJobs(env as any, [], MONDAY);
      expect(said.note.join(" ")).toContain("folded faults could not be checked today (database is down); none was filed again.");
    } finally {
      spy.mockRestore();
    }
    expect(await linked(r.late)).toBe(r.task);
  });
});

describe("a change parked NOT PROVEN is not open work", () => {
  it("a repeat of its fault is filed again, while one still waiting for its check takes the repeat in", async () => {
    const it_ = { title: "Repair the parked thing", input: { origin: "repair", duty_id: "duty_parked_fixture" } };
    const parked = await repair({ title: it_.title, input: { duty_id: "duty_parked_fixture" }, phase: "land" });
    const set = (n: number) => env.DB.prepare("UPDATE repo_changes SET proof_not_tested_count = ? WHERE id = ?").bind(n, parked.id).run();
    await set(MAX_NOT_TESTED - 1);
    expect(await openRepeat(env.DB, it_)).toBe(parked.task);
    await set(MAX_NOT_TESTED);
    expect(await openRepeat(env.DB, it_)).toBeNull();
  });
});

describe("a live check that passes again settles only the fault it is about", () => {
  const device = "mac-test";
  const settle = (id: string) => apiJson(`/api/repo-changes/${id}/settle-proven`, { method: "POST", body: { device_id: device, reason: "the recorded live check passed" } });

  it("stays unsettled while a folded fault is unproven, and settles once it is proven too", async () => {
    const other = await plainTask();
    const r = await repair({ claimedAt: MONDAY - 60_000 });
    expect(await foldRepeat(env as any, r.task, { title: "Find why", input: about(other) }, Date.now())).toBe(true);

    const refused = await settle(r.id);
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain("FOLDED_FAULTS_UNPROVEN");
    expect(await change(r.id)).toMatchObject({ phase: "build" });
    expect((await task(r.task))!.status).not.toBe("done");

    await env.DB.prepare("UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ?").bind(MONDAY + 1000, other).run();
    at(MONDAY + 2000);
    expect((await settle(r.id)).status).toBe(200);
    expect(await change(r.id)).toMatchObject({ phase: "done", superseded_reason: "the recorded live check passed" });
    expect((await task(r.task))!.status).toBe("done");
  });

  it("a fault folded in while the folded ones are being proven stops the settle", async () => {
    const r = await repair({ claimedAt: MONDAY - 60_000 });
    await foldRepeat(env as any, r.task, { title: "Live", input: {
      repair_source: "live_outcome", prompt: "The check of https://github.com/seq23/boss-os/pull/7 failed." } }, LATER);
    vi.stubGlobal("fetch", async () => {
      await foldRepeat(env as any, r.task, { title: "Late fault", input: {} }, Date.now());
      return Response.json([{ user: { login: "seq23" }, body: "Outcome check (live): PASS — 3 rows",
        created_at: new Date(LATER + 1000).toISOString(), html_url: "https://github.com/seq23/boss-os/pull/7#issuecomment-1" }]);
    });
    try {
      const refused = await settle(r.id);
      expect(refused.status).toBe(409);
      expect(JSON.stringify(refused.body)).toContain("changed while its faults were being checked");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await change(r.id)).toMatchObject({ phase: "build" });
  });

  it("settles a repair with nothing folded into it, and only for the device that holds the claim", async () => {
    const unclaimed = await repair();
    expect((await settle(unclaimed.id)).status).toBe(409);
    const r = await repair({ claimedAt: MONDAY - 60_000 });
    expect((await settle(r.id)).status).toBe(200);
    expect(await change(r.id)).toMatchObject({ phase: "done" });
  });
});
