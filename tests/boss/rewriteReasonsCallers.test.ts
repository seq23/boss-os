/**
 * THE THREE CALLERS #880 NAMED AS MISSING (13 Dec 2026): her correction of Danielle's repo change, and of a job she
 * steers on an email thread, kept in the one store and read by that agent's next prompt. Driven through the real
 * mailbox, the real claim and the real tool. Synthetic data only.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiJson, row } from "./helpers";
import { handleBossInboundMail } from "../../src/worker/boss/intake/inboundMail";
import { claimSimone, finishSimoneHandoff } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { buildPromptParts } from "../../src/worker/boss/queue/consumer";
import { answerFromMail } from "../../src/worker/boss/repoChange/answer";
import { steerRound } from "../../src/worker/boss/service/round";
import { businessOfRepo, correctionIn } from "../../src/shared/boss/repoChange/corrections.mjs";
import { stripConfidential } from "../../src/shared/boss/brains/brain.mjs";

const QUOTED = "\n\nOn Sat, Dec 12, 2026 at 9:00 AM Danielle <danielle@example.com> wrote:\n> Old plan words: paint it red.";
let n = 0;
function mail(o: { from?: string; subject: string; body: string; messageId?: string; inReplyTo?: string }) {
  const from = o.from ?? "Sequoia <owner@example.com>";
  const raw = `From: ${from}\r\nSubject: ${o.subject}\r\n\r\n${o.body}`;
  return {
    from: from.replace(/.*<|>.*/g, ""), to: "boss@sequoiataylor.com",
    headers: new Headers({
      from, subject: o.subject, "message-id": o.messageId ?? `<rr-${++n}@mail.example.com>`,
      "authentication-results": "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=example.com",
      ...(o.inReplyTo ? { "in-reply-to": o.inReplyTo, references: o.inReplyTo } : {}),
    }),
    raw: new Response(raw).body!, rawSize: new TextEncoder().encode(raw).length,
  };
}
const kept = async () => ((await env.DB.prepare(
  `SELECT agent, business, surface, item_id, kind, note, private FROM owner_rewrite_reasons ORDER BY created_at, id`).all<any>()).results ?? []);

async function change(phase: string, repo: string | null = "p-n-p", id = `rc_${String(++n).padStart(16, "t")}`) {
  const task = `tsk_rr_${id}`;
  await env.DB.prepare(`INSERT INTO tasks (id, lane, title, status, employee_id, input, created_at) VALUES (?, 'ops', 'A change', 'queued', 'emp_repo', '{}', ?)`).bind(task, Date.now()).run();
  await env.DB.prepare(`INSERT INTO repo_changes (id, task_id, repo, instruction, phase, plan_text, answered_at, answers_text, failure, created_at, updated_at)
      VALUES (?, ?, ?, 'Make the button bigger.', ?, '# Plan', ?, ?, ?, ?, ?)`)
    .bind(id, task, repo, phase, ["build", "landing", "previewing"].includes(phase) ? 1 : null, ["build", "landing", "previewing"].includes(phase) ? "approved" : null,
      phase === "failed" ? "It stopped." : null, Date.now(), Date.now()).run();
  return id;
}
const reply = (id: string, text: string, read: any = null) => answerFromMail(env as never, {
  seatId: "emp_repo", subject: `Re: plan [${id}]`, text, mailId: "iml_rr", now: Date.now(), sender: "owner@example.com", read,
});
const claim = (id: string) => apiJson(`/api/repo-changes/${id}/claim`, { method: "POST", body: { device_id: "mac-test" } });
const storeDown = async (run: () => Promise<void>) => {
  const loud = vi.spyOn(console, "error").mockImplementation(() => {});
  await env.DB.exec("ALTER TABLE owner_rewrite_reasons RENAME TO owner_rewrite_reasons_away");
  try {
    await run();
    expect(loud.mock.calls.some((c) => String(c[0]).includes("REWRITE_REASON_UNSAVED"))).toBe(true);
  } finally {
    await env.DB.exec("ALTER TABLE owner_rewrite_reasons_away RENAME TO owner_rewrite_reasons");
    loud.mockRestore();
  }
};

beforeEach(async () => {
  await env.DB.exec("DELETE FROM owner_rewrite_reasons");
  await env.DB.exec("DELETE FROM repo_changes");
  await env.DB.exec("DELETE FROM boss_inbound_mail");
});

describe("Danielle's repo changes", () => {
  it("her emailed correction is kept in her own words, without the quoted plan, and Danielle's next claim carries it", async () => {
    const id = await change("asking");
    const res = await handleBossInboundMail(mail({ subject: `Re: plan for p-n-p [${id}]`, body: `changes: keep the button green${QUOTED}` }), env as never);
    expect(res.outcome).toBe("PLAN_ANSWERED");
    const rows = await kept();
    expect(rows).toEqual([{ agent: "emp_repo", business: "porch-and-party", surface: "repo_change", item_id: id, kind: "change", note: "keep the button green", private: 0 }]);
    const next = await claim(await change("plan"));
    expect(next.status).toBe(201);
    expect(next.body.data.rewrite_reasons).toContain("keep the button green");
  });

  it.each(["failed", "asking", "build", "landing", "previewing"])("at %s, a correction and a hold with its reason are both kept", async (phase) => {
    await reply(await change(phase), "changes: use the short headline");
    await reply(await change(phase), "no, the photo is the wrong venue");
    expect((await kept()).map((r) => [r.kind, r.note])).toEqual([["change", "use the short headline"], ["hold", "no, the photo is the wrong venue"]]);
  });

  it.each([
    ["asking", "approved"], ["asking", "   "], ["asking", "stop"], ["asking", "no, not yet."], ["asking", "changes:"],
    ["asking", "Use the second photo for question 1."], ["failed", "try again"], ["failed", "drop it"], ["previewing", "approved"], ["done", "Thanks, looks good."],
  ])("at %s, %j is no correction and keeps nothing", async (phase, words) => {
    await reply(await change(phase), words);
    expect(await kept()).toEqual([]);
  });

  it("the first read's meaning decides: words it reads as an answer to the plan are not a hold", async () => {
    await reply(await change("asking"), "No preference on the photo, go with yours.", "answers");
    expect(await kept()).toEqual([]);
  });

  it("a stranger's or Scooter's reply that carries the token keeps nothing", async () => {
    const id = await change("asking");
    const res = await handleBossInboundMail(mail({ from: "Scooter <scooter@example.com>", subject: `Re: plan [${id}]`, body: "changes: make it red" }), env as never);
    expect(res.outcome).toBe("REFUSED_SENDER");
    expect(await kept()).toEqual([]);
  });

  it("the same mail handled twice is one row", async () => {
    const id = await change("build");
    await reply(id, "stop, the price is wrong");
    await reply(id, "stop, the price is wrong");
    expect(await kept()).toHaveLength(1);
  });

  it("with the store down her hold still holds, and the failure is logged", async () => {
    const id = await change("build");
    await storeDown(async () => { expect((await reply(id, "stop, the price is wrong"))?.resumed).toBe(false); });
    expect(await row<any>(`SELECT phase, held_text FROM repo_changes WHERE id = ?`, id)).toEqual({ phase: "asking", held_text: "stop, the price is wrong" });
  });

  it("a claim is refused, and not spent, while her corrections cannot be read", async () => {
    const id = await change("plan");
    await env.DB.exec("ALTER TABLE owner_rewrite_reasons RENAME TO owner_rewrite_reasons_away");
    try { expect((await claim(id)).status).toBeGreaterThanOrEqual(500); } finally {
      await env.DB.exec("ALTER TABLE owner_rewrite_reasons_away RENAME TO owner_rewrite_reasons");
    }
    expect((await claim(id)).status).toBe(201);
  });

  it("an unknown or private business rides only on the phase Claude runs, inside the private span, never on Codex's build", async () => {
    expect([businessOfRepo("p-n-p"), businessOfRepo("seq23/WKYS"), businessOfRepo("dailystory"), businessOfRepo("how-we-know"), businessOfRepo("nobody-knows-this"), businessOfRepo(null)])
      .toEqual(["porch-and-party", "wkys", "time-2-read", "spry", null, null]);
    for (const repo of ["WKYS", null]) {
      await env.DB.exec("DELETE FROM owner_rewrite_reasons");
      await reply(await change("asking", repo), "changes: never name the client");
      expect((await kept())[0]).toMatchObject({ private: 1 });
      const plan = (await claim(await change("plan", repo))).body.data.rewrite_reasons;
      expect(plan).toContain("never name the client");
      expect(stripConfidential(plan)).not.toContain("never name the client");
      const build = await claim(await change("build", repo));
      expect(build.status).toBe(201);
      expect(build.body.data.rewrite_reasons).not.toContain("never name the client");
    }
  });

  it("another business's correction is not read", async () => {
    await reply(await change("asking", "keepmyproof"), "changes: only for KeepMyProof");
    expect((await claim(await change("plan", "p-n-p"))).body.data.rewrite_reasons).not.toContain("only for KeepMyProof");
  });

  it("a reply form is read as its form only where the meaning allows it", () => {
    expect(correctionIn("changes: none, go ahead", "approved")).toBeNull();
    expect(correctionIn("changes: shorter", "answers")).toEqual({ kind: "change", note: "shorter" });
  });
});

describe("a job steered on its email thread", () => {
  async function job(ask = "Research the three cheapest ways to host a static site.") {
    const messageId = `<rr-job-${++n}@mail.example.com>`;
    const first = await handleBossInboundMail(mail({ subject: "#camille research", body: ask, messageId }), env as never);
    const call = (await claimSimone(env as never))!;
    expect(call.id).toBe(first.taskId);
    await finishSimoneHandoff(env as never, { ...call, assignments: [{ employee: "emp_research", words: ask, delivery: "ordinary" }] } as never);
    const id = (await row<{ id: string }>(`SELECT id FROM tasks WHERE json_extract(input, '$.simone_handoff') = ?`, first.taskId))!.id;
    return { id, messageId };
  }
  async function steer(on: string, action: string, quote: string, extra: Record<string, unknown> = {}) {
    await handleBossInboundMail(mail({ subject: "Re: #camille research", body: `${quote}${QUOTED}`, inReplyTo: on }), env as never);
    const call = (await claimSimone(env as never))!;
    const run = (words = quote) => simoneTool(env as never, { ...call, tool: "steer_thread", task: JSON.stringify({ action, quote: words, ...extra }) } as never);
    return { run, first: await run() };
  }

  it("a correction is kept for the agent whose job it is, and that agent's next prompt carries it", async () => {
    const j = await job();
    const { first, run } = await steer(j.messageId, "amend", "Too formal, don't write like that.", { correction: true });
    expect(first).toMatchObject({ ok: true, outcome: "STEERED" });
    await run("Too formal"); // the run is tried again and quotes less of the same email
    const rows = await kept();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agent: "emp_research", business: null, kind: "change", note: "Too formal, don't write like that.", private: 1 });
    const next = { id: "t_next", title: "Another job", employee_id: "emp_research" };
    const prompt = async (backendId: string) => (await buildPromptParts(env as any, next, { prompt: "go" }, { backendId })).firmContext;
    expect(await prompt("bk_claude_code")).toContain("Too formal, don't write like that.");
    expect(await prompt("bk_codex")).not.toContain("Too formal");
  });

  it("a hold that corrects is kept; a plain hold, an addition, or anything but a plain true keeps nothing", async () => {
    for (const [action, words, extra] of [
      ["amend", "Also check the parking.", {}], ["amend", "Also check the weather.", { correction: false }],
      ["amend", "Also check the train.", { correction: "yes" }], ["hold", "Hold this one.", {}],
    ] as const) {
      const j = await job();
      expect((await steer(j.messageId, action, words, extra)).first).toMatchObject({ ok: true });
    }
    expect(await kept()).toEqual([]);
    const j = await job();
    expect((await steer(j.messageId, "hold", "Stop, you quoted last year's prices.", { correction: true })).first).toMatchObject({ ok: true, outcome: "HELD" });
    expect(await kept()).toMatchObject([{ agent: "emp_research", kind: "hold", note: "Stop, you quoted last year's prices." }]);
  });

  it("concurrent replays quoting different words keep one reason per job and email", async () => {
    const j = await job();
    const steer = (own: string, mailId: string) => steerRound(env as never, {
      chain: [j.messageId], owner: "owner@example.com", decision: "hold", correction: true, own, mailId, now: Date.now(),
    });
    const outcomes = await Promise.all([
      steer("Stop, the price is from last year.", "iml_replay"),
      steer("The price is from last year.", "iml_replay"),
    ]);
    for (const outcome of outcomes) expect(outcome).toMatchObject({ outcome: "HELD" });
    expect((await kept()).map(({ item_id }) => item_id)).toEqual([`${j.id}:iml_replay`]);

    await steer("Stop, check the source date.", "iml_other");
    expect((await kept()).map(({ item_id }) => item_id).sort()).toEqual([`${j.id}:iml_other`, `${j.id}:iml_replay`]);
  });

  it("quoted words are refused and keep nothing", async () => {
    const j = await job();
    const { run } = await steer(j.messageId, "amend", "Also check the parking.");
    expect(await simoneRefuses(run)).toBe(true);
    expect(await kept()).toEqual([]);
  });
  const simoneRefuses = async (run: (w?: string) => Promise<any>) => !(await run("Old plan words: paint it red.")).ok;

  it("with the store down the change and the hold still happen, and the failure is logged", async () => {
    const j = await job();
    const direct = (decision: "amend" | "hold", own: string, mailId: string) => steerRound(env as never, { chain: [j.messageId], owner: "owner@example.com", decision, correction: true, own, mailId, now: Date.now() });
    await storeDown(async () => {
      expect(await direct("amend", "Too formal.", "iml_down_1")).toMatchObject({ outcome: "STEERED" });
      expect(await direct("hold", "Stop, wrong prices.", "iml_down_2")).toMatchObject({ outcome: "HELD" });
    });
    const input = JSON.parse((await row<any>(`SELECT input FROM tasks WHERE id = ?`, j.id))!.input);
    expect(input.body).toContain("Too formal.");
    expect(input.held_by_her).toBeTruthy();
  });

  it("the older reply path, where no model says what she meant, keeps nothing", async () => {
    const j = await job();
    await steerRound(env as never, { chain: [j.messageId], own: "Too formal, don't write like that.", mailId: "iml_old", now: Date.now() });
    expect(await kept()).toEqual([]);
  });
});
