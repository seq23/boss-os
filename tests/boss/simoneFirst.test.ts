/**
 * SIMONE FIRST (owner, 27 Dec 2026: "if simone is such a full agent she would fix this and step in and this wount
 * never have reached me!!! it should only reach me if simone cant fixi t"). Invented cards only.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { claimSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { answerBlockFromMail } from "../../src/worker/boss/service/blockReply";
import { noticeOnce } from "../../src/worker/boss/service/notices";
import { heldNotices, ringSimoneForStuck } from "../../src/worker/boss/agents/stuckWork";
import { all, apiJson, row, uid } from "./helpers";

const DAY = 24 * 3_600_000;

const worker = () => ({ ...env, TASKS: { send: async () => {} } } as unknown as typeof env);

/** The shape of the two cards that reached her: private, high-risk, internal drafting that no model was cleared for. */
async function failedCard(over: Record<string, unknown> = {}) {
  const id = uid("tsk");
  const card: Record<string, unknown> = {
    id, lane: "ops", employee_id: "emp_research", title: `Fixture card ${id}`, input: '{"prompt":"Check the fixture"}',
    status: "failed", created_at: 1, started_at: 2, finished_at: Date.now(), error: "No model on this route satisfied policy",
    attempts: 1, risk: "high", sensitivity: "private", audience: "internal", execution_assignment: "AI_DRAFT",
    intake_kind: "decision_support", envelope_id: "env_fixture", ...over,
  };
  const cols = Object.keys(card);
  await env.DB.prepare(`INSERT INTO tasks (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`)
    .bind(...cols.map((c) => card[c])).run();
  return card.id as string;
}

async function notice(taskId: string, kind = "stopped") {
  const id = uid("tnt");
  await env.DB.prepare(`INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
    VALUES (?, ?, 'ops', 'Kendra', ?, 'Stopped: a fixture card', 'It stopped.', ?, 1)`).bind(id, taskId, kind, Date.now()).run();
  return id;
}

const emails = async () => (await apiJson<any>("/api/task-notices/pending")).body.data as { items: { task_id: string; body: string }[]; held_for_simone: number };
const unsent = (noticeId: string) => row<{ sent_at: number | null }>("SELECT sent_at FROM boss_task_notices WHERE id = ?", noticeId);
const stuckTurns = () => all<{ id: string; input: string }>(
  "SELECT id, input FROM tasks WHERE employee_id = 'emp_chief' AND json_extract(input, '$.unit') = 'stuck'");

/** Ring her and take the turn, as the Mac does. */
async function herTurn() {
  await ringSimoneForStuck(env, Date.now());
  const run = (await claimSimone(env))!;
  return (tool: string, args: Record<string, unknown>) =>
    simoneTool(worker(), { id: run.id, lease: run.lease, tool, task: JSON.stringify(args) }) as Promise<any>;
}

const told = (id: string) => ({ id, needs: "her_decision", brief: "Say whether this draft is still wanted.", reason: "Re-ran it and read the error." });

describe("a system fault goes to Simone, not to her", () => {
  it("is held from email and filed as her work turn", async () => {
    const id = await failedCard();
    const tnt = await notice(id);
    expect(await emails()).toMatchObject({ items: [], held_for_simone: 1 });
    expect((await ringSimoneForStuck(env, Date.now())).rung).toEqual([id]);
    const [turn] = await stuckTurns();
    expect(JSON.parse(turn!.input)).toMatchObject({ unit: "stuck", stuck: [id] });
    expect((await unsent(tnt))!.sent_at).toBeNull();
  });

  it("holds a kind nobody has listed", async () => {
    await notice(await failedCard(), "some_new_kind");
    expect((await emails()).items).toEqual([]);
  });

  it("rings her for a failed card that wrote no notice at all", async () => {
    const id = await failedCard();
    expect((await ringSimoneForStuck(env, Date.now())).rung).toEqual([id]);
  });
});

describe("the one email", () => {
  it("leaves once, saying what she tried and what is needed, after Simone records it", async () => {
    const id = await failedCard();
    await notice(id);
    const use = await herTurn();
    expect(await use("cannot_clear", told(id))).toMatchObject({ ok: true });
    const { items } = await emails();
    expect(items.map((i) => i.task_id)).toEqual([id]);
    expect(items[0]!.body).toContain("What Simone tried: Re-ran it and read the error.");
    expect(items[0]!.body).toContain("What is needed from you: Say whether this draft is still wanted.");
    expect(await use("cannot_clear", told(id))).toMatchObject({ ok: false, code: "ALREADY_TOLD" });
  });

  it("is refused as 'cannot fix' when Simone has not tried the card", async () => {
    const id = await failedCard();
    await notice(id);
    const use = await herTurn();
    expect(await use("cannot_clear", { ...told(id), needs: "cannot_fix" })).toMatchObject({ ok: false, code: "TRY_IT_FIRST" });
    expect((await emails()).items).toEqual([]);
  });

  it("still goes at once for a matter only she can act on", async () => {
    const id = await failedCard();
    await notice(id, "missing_secret");
    expect((await emails()).items.map((i) => i.task_id)).toEqual([id]);
  });
});

describe("Simone down", () => {
  it("holds the notice and rings her again the next day", async () => {
    const id = await failedCard();
    const tnt = await notice(id);
    const now = Date.now();
    expect((await ringSimoneForStuck(env, now)).rung).toEqual([id]);
    expect((await ringSimoneForStuck(env, now + 60_000)).rung).toEqual([]);
    expect((await ringSimoneForStuck(env, now + DAY + 60_000)).rung).toEqual([id]);
    expect((await unsent(tnt))!.sent_at).toBeNull();
    expect((await heldNotices(env)).map((n) => n.id)).toEqual([tnt]);
  });
});

describe("a turn that did not settle it", () => {
  it("is not filed again the same day, and is the next", async () => {
    const id = await failedCard();
    await notice(id);
    const now = Date.now();
    await ringSimoneForStuck(env, now);
    await env.DB.prepare("UPDATE tasks SET status = 'done' WHERE employee_id = 'emp_chief' AND json_extract(input, '$.unit') = 'stuck'").run();
    expect((await ringSimoneForStuck(env, now + 60_000)).rung).toEqual([]);
    expect((await ringSimoneForStuck(env, now + DAY + 60_000)).rung).toEqual([id]);
  });
});

describe("proof before closing", () => {
  it("will not mark a still-failed card cleared, and settles it once it is done", async () => {
    const id = await failedCard();
    const tnt = await notice(id);
    const use = await herTurn();
    expect(await use("mark_cleared", { id, reason: "Fine now." })).toMatchObject({ ok: false, code: "CARD_NOT_SETTLED_YET" });
    await env.DB.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").bind(id).run();
    expect(await use("mark_cleared", { id, reason: "Ran and finished." })).toMatchObject({ ok: true });
    expect((await unsent(tnt))!.sent_at).not.toBeNull();
    expect((await emails()).items).toEqual([]);
  });

  it("settles a held notice by itself when the card finished without her turn", async () => {
    const id = await failedCard({ status: "done" });
    const tnt = await notice(id);
    expect(await ringSimoneForStuck(env, Date.now())).toEqual({ rung: [], settled: 1 });
    expect((await unsent(tnt))!.sent_at).not.toBeNull();
  });
});

describe("she can act on what she is handed", () => {
  it("reopens a failed high-risk internal draft instead of opening a second card", async () => {
    const id = await failedCard();
    const use = await herTurn();
    expect(await use("open_card", { title: "A second go", seat: "emp_research", brief: "Again.", reason: "It failed." }))
      .toMatchObject({ ok: false, code: "USE_REOPEN_CARD" });
    expect(await use("reopen_card", { id, reason: "The model list is fixed." })).toMatchObject({ ok: true });
    expect(await row("SELECT status FROM tasks WHERE id = ?", id)).toMatchObject({ status: "queued" });
  });
});

describe("one email per stop, not once ever", () => {
  const stop = (id: string) => noticeOnce(worker(), { task: { id, lane: "ops", title: "A fixture card" }, fromName: "Kendra",
    kind: "stopped", subject: "Stopped: a fixture card", lines: ["It stopped."] });
  /** The card starts after whatever was written last, and fails again. */
  async function ranAndFailed(id: string) {
    await env.DB.prepare("INSERT INTO task_events (id, task_id, ts, event) VALUES (?, ?, ?, 'started')")
      .bind(uid("tev"), id, Date.now() + 5_000).run();
    await env.DB.prepare("UPDATE tasks SET status = 'failed', finished_at = ? WHERE id = ?").bind(Date.now(), id).run();
  }
  const delivered = () => env.DB.prepare("UPDATE boss_task_notices SET sent_at = ? WHERE tried IS NOT NULL AND sent_at IS NULL").bind(Date.now()).run();

  it("does not email the same stop twice, even after Simone runs the card again herself", async () => {
    const id = await failedCard({ id: "tsk_fixturesamestop" });
    expect(await stop(id)).not.toBeNull();
    expect(await stop(id)).toBeNull();
    const use = await herTurn();
    expect(await use("cannot_clear", told(id))).toMatchObject({ ok: true });
    await delivered();
    expect(await use("cannot_clear", told(id))).toMatchObject({ ok: false, code: "ALREADY_TOLD" });
    expect(await use("reopen_card", { id, reason: "Try once more." })).toMatchObject({ ok: true });
    await ranAndFailed(id);
    expect(await use("cannot_clear", told(id))).toMatchObject({ ok: false, code: "ALREADY_TOLD" });
  });

  it("holds the next stop and allows a second email once she answered and it ran again", async () => {
    const id = await failedCard({ id: "tsk_fixtureanswered" });
    await stop(id);
    const use = await herTurn();
    await use("cannot_clear", told(id));
    await delivered();
    await answerBlockFromMail(worker(), { subject: `Re: Stopped [${id}]`, text: "try again", mailId: "fixture-mail", now: Date.now() + 1_000 });
    expect(await use("cannot_clear", told(id))).toMatchObject({ ok: false, code: "ALREADY_TOLD" });
    await ranAndFailed(id);
    const second = await stop(id);
    expect(second).not.toBeNull();
    expect((await emails()).items).toEqual([]);
    expect((await heldNotices(env)).map((n) => n.id)).toContain(second);
    expect(await use("cannot_clear", told(id))).toMatchObject({ ok: true });
    expect((await emails()).items.map((i) => i.task_id)).toEqual([id]);
  });
});

describe("a held outage is closed by proof, not by hand", () => {
  it("a duty that has a good run since the notice is no longer held", async () => {
    const duty = (await row<{ task_title: string }>("SELECT task_title FROM standing_duties WHERE id = 'duty_brokerage_sourcing'"))!;
    const id = await notice("duty_brokerage_sourcing", "duty_not_running");
    await failedCard({ title: duty.task_title, status: "done", finished_at: 1 });
    await ringSimoneForStuck(env, Date.now());
    expect((await unsent(id))!.sent_at).toBeNull();
    await failedCard({ title: duty.task_title, status: "done", finished_at: Date.now() + 1_000 });
    await ringSimoneForStuck(env, Date.now() + 2_000);
    expect((await unsent(id))!.sent_at).not.toBeNull();
  });
});
