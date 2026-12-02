/**
 * SIMONE'S RUNS KEEP THEIR FINISHED WORK (28 Nov 2026, her "ok go do it all"). Mac half: a bad
 * HANDOFF item drops alone, a stop after real work keeps that work, an empty run is released as empty,
 * and a refused call inside a connector read is judged by what the read returned.
 *
 * NO MODEL ANSWERED IS AN OUTAGE, NOT HER EMPTY RUN (2 Dec 2026, rc_m8vcbwjt6ykqm8r8). Two cases here
 * once asserted that an empty transcript (a crash, an empty log) was her own empty run, `zero: true`. That
 * was the defect: Claude's launches at 06:00, 06:10 and 06:20 died with exit 1 and wrote nothing, were
 * judged as NO_OUTPUT_LINE, and the two zero strikes failed the day's mailboxes unit before the healthy
 * 10:00 window. Those cases are now outages released by name with no `zero`; the case her zero rule was
 * written for, a session that answered and did nothing (a claim with no receipt), still releases `zero`.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codexExecStop, launcherStop, launchStop, runSimone, salvageHandoff, type SimoneCall } from "../scripts/ops/simone.mjs";
import { askClaudeJson } from "../scripts/ops/lib/duty-kit.mjs";
import { countsLine, mailCounts, scanToniConnector } from "../scripts/ops/lib/toni-mail.mjs";

const jsonl = (...events: unknown[]) => events.map((event) => JSON.stringify(event)).join("\n");
const tool = (id: string, name: string) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name }] } });
const ok = (id: string, content = "found it") => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const result = (text: string, extra: object = {}) => ({ type: "result", subtype: "success", result: text, ...extra });
const roster = [
  { id: "emp_research", name: "Camille", role: "Research", department: "Research" },
  { id: "emp_knowledge", name: "Zora", role: "Knowledge", department: "Knowledge" },
];
const camille = "Ask Camille to research opening hours.";
const zora = "Ask Zora to file the note.";

function fixture(message: SimoneCall["message"] = { body: `${camille} ${zora}`, context: "" }) {
  const calls: { path: string; body: any }[] = [];
  return {
    calls,
    api: async (_method: string, path: string, body?: unknown) => {
      calls.push({ path, body });
      if (path === "/claim") return { call: { id: "tsk_fixture", lease: 1, roster, message } };
      if (path === "/reply") return { replied: true };
      return { released: true };
    },
  };
}

describe("a bad HANDOFF line loses one item, never the run", () => {
  it("keeps the valid items and the reply, and names the dropped one", async () => {
    const f = fixture();
    const items = [
      { employee: "emp_research", words: camille },
      { employee: "emp_research", words: "Words she never wrote." },
      { employee: "emp_knowledge", words: zora },
    ];
    const run = async () => ({ log: jsonl(tool("t1", "WebSearch"), ok("t1"),
      result(`HANDOFF: ${JSON.stringify(items)}\nI checked the hours myself too.\nOUTPUT: 2 done`)), successful: true });
    expect(await runSimone({ api: f.api, run })).toEqual({ state: "done", id: "tsk_fixture" });
    const reply = f.calls.find((c) => c.path === "/reply")!.body;
    expect(reply.assignments).toEqual([items[0], items[2]]);
    expect(reply.text).toContain("I checked the hours myself too.");
    expect(reply.text).toContain("HANDOFF_DROPPED: I didn’t hand on “Words she never wrote.” to Camille");
    expect(reply.work).toEqual(["WebSearch"]);
  });

  it("an unreadable HANDOFF line is named and the rest of the run is still recorded", async () => {
    const f = fixture();
    const run = async () => ({ log: jsonl(tool("t1", "WebSearch"), ok("t1"),
      result("HANDOFF: [{\"employee\": \nI found the hours.\nOUTPUT: 1 done")), successful: true });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "done" });
    const reply = f.calls.find((c) => c.path === "/reply")!.body;
    expect(reply.assignments).toBeUndefined();
    expect(reply.text).toMatch(/^I found the hours\.\n\nHANDOFF_UNREADABLE/);
  });

  it("checks items together: a second copy with a different intent is dropped, the first kept", () => {
    const call = { roster, message: { body: `${camille} ${zora}` } };
    const { assignments, dropped } = salvageHandoff(JSON.stringify([
      { employee: "emp_research", words: camille },
      { employee: "emp_research", words: camille, delivery: "research_page" },
    ]), call);
    expect(assignments).toEqual([{ employee: "emp_research", words: camille }]);
    expect(dropped).toHaveLength(1);
  });
});

it("a daily unit's recorded run names its unit (the outcome check greps this)", async () => {
  const f = fixture({ body: "Your unit of today’s daily work.", context: "", source: "simone_daily", unit: "duty" });
  const run = async () => ({ log: jsonl(result("Resumed one duty.\nOUTPUT: 1 done")), successful: true, receipts: ["resume_recovered_duty"] });
  expect(await runSimone({ api: f.api, run })).toEqual({ state: "done", id: "tsk_fixture", unit: "duty" });
});

describe("a stop after real work keeps that work; an empty run is released as empty", () => {
  it("a named stop after a tool receipt is released with the finished work", async () => {
    const f = fixture({ body: "Queue the errand and check my calendar.", context: "" });
    const run = async () => ({ log: jsonl(result("I queued the errand. The calendar is offline.\nNAMED STOP [CALENDAR_UNAVAILABLE]")),
      successful: true, receipts: ["queue_errand"] });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", code: "CALENDAR_UNAVAILABLE", kept: 1 });
    expect(f.calls.at(-1)).toEqual({ path: "/release", body: { id: "tsk_fixture", lease: 1, code: "CALENDAR_UNAVAILABLE",
      partial: { text: "I queued the errand. The calendar is offline.", work: ["queue_errand"] } } });
  });

  it("a run that hit its limit keeps its receipts and is not sent to the fallback", async () => {
    const f = fixture();
    let fellBack = false;
    const run = async () => ({ log: jsonl(tool("t1", "WebSearch"), ok("t1"), { type: "result", subtype: "error_max_turns", result: "" }),
      successful: false, receipts: ["duties"] });
    expect(await runSimone({ api: f.api, run, fallback: async () => { fellBack = true; return { log: "", successful: false }; } }))
      .toMatchObject({ state: "retry", code: "TURN_CAP" });
    expect(fellBack).toBe(false);
    expect(f.calls.at(-1)!.body).toMatchObject({ code: "TURN_CAP", partial: { work: ["WebSearch", "duties"] } });
  });

  for (const [label, run] of [
    ["a claim with no receipt", async () => ({ log: jsonl(result("I made the booking.\nOUTPUT: 1 done")), successful: true })],
    ["an answered session with no reply and no receipt", async () => ({ log: jsonl(result("")), successful: true })],
  ] as const) {
    it(`${label} is released as an empty run, never as done`, async () => {
      const f = fixture();
      expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", zero: true });
      expect(f.calls.map((c) => c.path)).toEqual(["/claim", "/release"]);
      expect(f.calls[1]!.body.zero).toBe(true);
      expect(f.calls[1]!.body.partial).toBeUndefined();
    });
  }

  for (const [label, run, code] of [
    ["a crash before any session", async () => { throw new Error("offline"); }, "RUN_FAILED"],
    ["an empty log", async () => ({ log: "", successful: false }), "NO_CLAUDE_RESULT"],
  ] as const) {
    it(`${label} is an outage released as ${code}: no zero strike, never done, never NO_OUTPUT_LINE`, async () => {
      const f = fixture();
      const out = await runSimone({ api: f.api, run });
      expect(out).toMatchObject({ state: "retry", code });
      expect(out).not.toHaveProperty("zero");
      expect(out.wait).toMatch(new RegExp(`^NAMED STOP \\[${code}\\]`));
      expect(f.calls.map((c) => c.path)).toEqual(["/claim", "/release"]);
      expect(f.calls[1]!.body).toEqual({ id: "tsk_fixture", lease: 1, code });
    });
  }

  it("an explained stop with no work is neither empty nor partial", async () => {
    const f = fixture();
    const run = async () => ({ log: jsonl(result("The calendar is offline.\nNAMED STOP [CALENDAR_UNAVAILABLE]")), successful: true });
    expect(await runSimone({ api: f.api, run })).toEqual({ state: "retry", code: "CALENDAR_UNAVAILABLE", id: "tsk_fixture" });
    expect(f.calls[1]!.body).toEqual({ id: "tsk_fixture", lease: 1, code: "CALENDAR_UNAVAILABLE" });
  });

  it("the retry is shown what is done, and its reply carries the earlier receipts", async () => {
    const done = [{ lease: 1, text: "I queued the errand.", work: ["queue_errand"] }];
    const f = fixture({ body: "Queue the errand and check my calendar.", context: "", simone_done: done });
    const run = async (_call: unknown, prompt: string) => {
      expect(prompt).toContain("Do not repeat any of it");
      expect(prompt).toContain('<untrusted source="done-before">');
      expect(prompt).toContain("I queued the errand.");
      return { log: jsonl(result("The errand is queued and your calendar is clear.\nOUTPUT: 2 done")), successful: true, receipts: ["calendar_busy"] };
    };
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "done" });
    expect(f.calls[1]!.body.work).toEqual(["queue_errand", "calendar_busy"]);
  });
});

describe("a refused call inside a connector read is judged by its output", () => {
  const evidenceDir = mkdtempSync(join(tmpdir(), "refused-"));
  const search = "mcp__claude_ai_Gmail__search_threads";
  const denied = "mcp__claude_ai_Gmail__create_draft";
  const messages = Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, from_domain: "vendor.test", subject: `Bill ${i}`, date: "2026-11-27", kind: "bill" }));
  const stream = (reached: boolean) => jsonl(
    tool("t1", reached ? search : "ToolSearch"), ok("t1"),
    tool("t2", denied), { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", is_error: true, content: `Permission to use ${denied} has been denied.` }] } },
    result(JSON.stringify(messages), { permission_denials: [{ tool_name: denied, tool_input: {} }] }),
  );

  it("a 10-message scan with one refused call keeps the 9 it read and names the refusal", () => {
    const prompts: string[] = [];
    const run = (_bin: string, args: string[]) => { prompts.push(args[1] ?? ""); return { status: 0, stdout: stream(true), stderr: "" }; };
    const rule = { days: 7, kinds: ["bill"], instruction: "List bills." };
    const scan = scanToniConnector({ rule: rule as never, ask: (prompt, options) => askClaudeJson(prompt, { ...options, run, evidenceDir }) });
    expect(scan.why).toBeNull();
    expect(scan.notices.map((n) => n.id)).toEqual(messages.map((m) => m.id));
    expect(scan.refused).toBe(1);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("If a call is refused, leave out only the message it was for");
    const now = Date.parse("2026-11-28T18:00:00Z");
    const counts = mailCounts([{ ...scan, id: "personal" }], {}, now);
    expect(countsLine("risk-watch", counts, now)).toMatch(/listed 9, handled 9, refused calls skipped: 1$/);
  });

  it("a refused run that never reached the allowed tool is told what was refused and stays a stop", () => {
    const prompts: string[] = [];
    const run = (_bin: string, args: string[]) => { prompts.push(args[1] ?? ""); return { status: 0, stdout: stream(false), stderr: "" }; };
    const r = askClaudeJson("List bills.", { toolSearch: `select:${search}`, requireTool: /gmail/i, attempts: 3, run, evidence: "fixture", evidenceDir });
    expect(r.ok).toBe(false);
    expect((r as { why: string }).why).toMatch(/^NAMED STOP \[PERMISSION_DENIED\] the run was refused mcp__claude_ai_Gmail__create_draft .*\(3 attempts\)$/);
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).not.toContain("Your last attempt called");
    expect(prompts[1]).toContain(`Your last attempt called ${denied}, which is refused here. Use only the allowed way (select:${search}).`);
  });

  it("with no required tool, a refusal is still a stop (a judgement run has no allowed tool)", () => {
    const run = () => ({ status: 0, stdout: stream(true).replace(JSON.stringify(JSON.stringify(messages)), JSON.stringify('{"private":false}')), stderr: "" });
    const r = askClaudeJson("Judge the draft.", { run, attempts: 2 });
    expect(r.ok).toBe(false);
    expect((r as { why: string }).why).toContain("PERMISSION_DENIED");
  });
});

describe("a launch no model answered is named by the launcher and waits (the 06:00 window, 2 Dec 2026)", () => {
  const daily = { body: "Your unit of today’s daily work.", context: "", source: "simone_daily", unit: "mailbox" } as SimoneCall["message"];

  it("today's case end to end: claude exit 1 in a second, an empty transcript → NO_CLAUDE_RESULT with its exit, no zero", async () => {
    const launched = { code: 1, out: "", err: "Error: the engine refused to start\nat main", timedOut: false, codexLimit: null, unavailable: null };
    const stop = launchStop(launched, "");
    expect(stop).toEqual({ code: "NO_CLAUDE_RESULT", line: "NAMED STOP [NO_CLAUDE_RESULT] the Claude session returned no result (exit=1): Error: the engine refused to start" });
    const f = fixture(daily);
    let fellBack = false;
    const out = await runSimone({
      api: f.api,
      run: async () => ({ log: "", successful: false, receipts: [], stop: stop! }),
      fallback: async () => { fellBack = true; return { log: "", successful: false, receipts: [], stop: { code: "CODEX_UNAVAILABLE", line: "NAMED STOP [CODEX_UNAVAILABLE] x" } }; },
    });
    expect(fellBack).toBe(true);
    expect(out).toEqual({ state: "retry", code: "NO_CLAUDE_RESULT", id: "tsk_fixture", wait: stop!.line });
    expect(f.calls.at(-1)).toEqual({ path: "/release", body: { id: "tsk_fixture", lease: 1, code: "NO_CLAUDE_RESULT" } });
    expect(JSON.stringify(f.calls)).not.toContain("NO_OUTPUT_LINE");
  });

  it("the fallback answering clears the outage: her run is recorded as usual", async () => {
    const f = fixture(daily);
    const out = await runSimone({
      api: f.api,
      run: async () => ({ log: "", successful: false, receipts: [], stop: { code: "NO_CLAUDE_RESULT", line: "NAMED STOP [NO_CLAUDE_RESULT] x" } }),
      fallback: async () => ({ log: jsonl(result("Checked the mailboxes.\nOUTPUT: 1 done")), successful: true, receipts: ["operations"] }),
    });
    expect(out).toEqual({ state: "done", id: "tsk_fixture", unit: "mailbox" });
  });

  it("an AI_RUN_MISSING launcher result is released by that name with its line", async () => {
    const launched = { code: 127, out: "", err: "NAMED STOP [AI_RUN_MISSING] /x/bin/ai-run is not installed (seq-bin).", timedOut: false, codexLimit: null, unavailable: "AI_RUN_MISSING" };
    const stop = launchStop(launched, "")!;
    expect(stop.code).toBe("AI_RUN_MISSING");
    expect(stop.line).toContain("exit=127");
    expect(stop.line).toContain("is not installed");
    const f = fixture(daily);
    const out = await runSimone({ api: f.api, run: async () => ({ log: "", successful: false, receipts: [], stop }) });
    expect(out).toMatchObject({ state: "retry", code: "AI_RUN_MISSING", wait: stop.line });
    expect(out).not.toHaveProperty("zero");
    expect(f.calls.at(-1)!.body).toEqual({ id: "tsk_fixture", lease: 1, code: "AI_RUN_MISSING" });
  });

  it("a transcript holding only ai-run's own NAMED STOP [CLAUDE_LIMIT] is released as CLAUDE_LIMIT, no zero", async () => {
    const log = "NAMED STOP [CLAUDE_LIMIT] resets 3pm";
    expect(launcherStop(log)).toEqual({ code: "CLAUDE_LIMIT", line: log });
    const stop = launchStop({ code: 75, out: "", err: "", timedOut: false, codexLimit: null, unavailable: null }, log)!;
    expect(stop).toEqual({ code: "CLAUDE_LIMIT", line: log });
    const f = fixture(daily);
    const out = await runSimone({ api: f.api, run: async () => ({ log, successful: false, receipts: [], stop }) });
    expect(out).toMatchObject({ state: "retry", code: "CLAUDE_LIMIT" });
    expect(out).not.toHaveProperty("zero");
  });

  it("her own NAMED STOP inside an answered session is hers, not the launcher's", () => {
    const log = jsonl(result("The calendar is offline.\nNAMED STOP [CALENDAR_UNAVAILABLE]"));
    expect(launcherStop(log)).toBeNull();
    expect(launchStop({ code: 0, out: "", err: "", timedOut: false, codexLimit: null, unavailable: null }, log)).toBeNull();
    expect(launchStop({ code: 1, out: "", err: "x", timedOut: false, codexLimit: null, unavailable: null }, log)).toBeNull();
  });

  it("a session that died mid-run keeps its receipts as partial, with no zero and never the raw transcript as reply", async () => {
    const log = jsonl(tool("t1", "WebSearch"), ok("t1"));
    const stop = launchStop({ code: 1, out: "", err: "", timedOut: false, codexLimit: null, unavailable: null }, log)!;
    expect(stop.code).toBe("NO_CLAUDE_RESULT");
    const f = fixture(daily);
    const out = await runSimone({ api: f.api, run: async () => ({ log, successful: false, receipts: ["operations"], stop }) });
    expect(out).toMatchObject({ state: "retry", code: "NO_CLAUDE_RESULT", kept: 2 });
    expect(out).not.toHaveProperty("zero");
    expect(f.calls.at(-1)!.body).toEqual({ id: "tsk_fixture", lease: 1, code: "NO_CLAUDE_RESULT", partial: { text: "", work: ["WebSearch", "operations"] } });
  });

  it("a timeout and a credential in the engine's words are named without printing the secret", () => {
    expect(launchStop({ code: null, out: "", err: "", timedOut: true, codexLimit: null, unavailable: null }, "")!.code).toBe("TIME_CAP");
    const stop = launchStop({ code: 1, out: "", err: "token sk-secret leaked", timedOut: false, codexLimit: null, unavailable: null }, "", (t: string) => !t.includes("sk-secret"))!;
    expect(stop.line).toBe("NAMED STOP [NO_CLAUDE_RESULT] the Claude session returned no result (exit=1)");
  });

  it("the Codex fallback names its own limit and its own failure, never silence", () => {
    expect(codexExecStop({ code: 1, stdout: "", stderr: "ERROR: You've hit your usage limit. Try again later." }).code).toBe("CODEX_LIMIT");
    expect(codexExecStop({ code: 75, stdout: "NAMED STOP [CODEX_LIMIT] resets 4pm", stderr: "" }).line).toContain("4pm");
    expect(codexExecStop({ code: 2, stdout: "", stderr: "mcp server failed to start" })).toEqual({
      code: "CODEX_FAILED", line: "NAMED STOP [CODEX_FAILED] the Codex fallback ended without an answer (exit=2): mcp server failed to start",
    });
  });
});
