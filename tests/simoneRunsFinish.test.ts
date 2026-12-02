/**
 * SIMONE'S RUNS KEEP THEIR FINISHED WORK (28 Nov 2026, her "ok go do it all"). Mac half: a bad
 * HANDOFF item drops alone, a stop after real work keeps that work, an empty run is released as empty,
 * and a refused call inside a connector read is judged by what the read returned.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runSimone, salvageHandoff, sessionEnding, type SimoneCall } from "../scripts/ops/simone.mjs";
// @ts-expect-error plain .mjs script, no types
import { runOutcome, runResult } from "../scripts/ops/noelle.mjs";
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
    ["a crash", async () => { throw new Error("offline"); }],
    ["an empty log", async () => ({ log: "", successful: false })],
    ["a claim with no receipt", async () => ({ log: jsonl(result("I made the booking.\nOUTPUT: 1 done")), successful: true })],
  ] as const) {
    it(`${label} is released as an empty run, never as done`, async () => {
      const f = fixture();
      expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", zero: true });
      expect(f.calls.map((c) => c.path)).toEqual(["/claim", "/release"]);
      expect(f.calls[1]!.body.zero).toBe(true);
      expect(f.calls[1]!.body.partial).toBeUndefined();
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

/*
 * A SESSION THAT SAID NOTHING IS NAMED BY HOW IT ENDED (2 Dec 2026, tsk_61426794088a4d544b35a7a8c260ba04: her
 * daily unit failed as NO_OUTPUT_LINE twice when her session had produced nothing at all; the launcher's own
 * reason was thrown away). The ending comes from runAs's exit code, timeout and unavailable reason.
 */
describe("an empty session is released as its real ending, never NO_OUTPUT_LINE", () => {
  const cases = [
    ["a usage limit", { code: 76, timedOut: false, unavailable: null, codexLimit: null }, "CLAUDE_LIMIT", /exited 76/],
    ["a timeout", { code: null, timedOut: true, unavailable: null, codexLimit: null }, "SESSION_TIMEOUT", /60-minute limit/],
    ["a missing launcher", { code: 127, timedOut: false, unavailable: "AI_RUN_MISSING", codexLimit: null }, "AI_RUN_MISSING", /not installed/],
    ["a launcher that would not start", { code: 127, timedOut: false, unavailable: "AI_RUN_FAILED_TO_START", codexLimit: null }, "AI_RUN_FAILED_TO_START", /could not be started/],
    ["Codex unavailable", { code: 1, timedOut: false, unavailable: "CODEX_UNAVAILABLE", codexLimit: null }, "CODEX_UNAVAILABLE", /Codex was unavailable/],
    ["a Codex limit", { code: 75, timedOut: false, unavailable: null, codexLimit: { resets: "14:00" } }, "CODEX_LIMIT", /resets 14:00/],
    ["a non-zero exit", { code: 1, timedOut: false, unavailable: null, codexLimit: null }, "CLAUDE_SESSION_FAILED", /exited 1/],
  ] as const;

  it("sessionEnding names each shape runAs returns, and a clean exit is no ending", () => {
    for (const [, shape, code, why] of cases) {
      const ending = sessionEnding(shape);
      expect(ending?.code).toBe(code);
      expect(ending?.why).toMatch(why);
    }
    expect(sessionEnding({ code: 0, timedOut: false, unavailable: null, codexLimit: null })).toBeNull();
    expect(sessionEnding({ code: null, timedOut: true }, { timeoutMin: 45 })?.why).toMatch(/45-minute/);
  });

  for (const [label, shape, code] of cases) {
    it(`${label} with an empty session log is released as ${code}`, async () => {
      const f = fixture();
      const ending = sessionEnding(shape);
      const run = async () => ({ log: "", successful: false, ending });
      const out = await runSimone({ api: f.api, run });
      expect(out).toMatchObject({ state: "retry", code, why: ending!.why });
      const release = f.calls.at(-1)!;
      expect(release.path).toBe("/release");
      expect(release.body.code).toBe(code);
      expect(release.body.code).not.toBe("NO_OUTPUT_LINE");
      expect(release.body.partial).toBeUndefined();
    });
  }

  it("a usage limit waits for her next tick: neither zero nor partial, so the task returns to queued", async () => {
    const f = fixture();
    const run = async () => ({ log: "", successful: false, ending: sessionEnding({ code: 76 }) });
    const out = await runSimone({ api: f.api, run });
    expect(out).not.toHaveProperty("zero");
    expect(f.calls.at(-1)!.body).toEqual({ id: "tsk_fixture", lease: 1, code: "CLAUDE_LIMIT" });
  });

  it("a usage limit stays the reason when the Codex stand-in produced nothing either", async () => {
    const f = fixture();
    const run = async () => ({ log: "", successful: false, ending: sessionEnding({ code: 76 }) });
    const fallback = async () => ({ log: "", successful: false, ending: { code: "CODEX_NOT_SIGNED_IN", why: "Codex is not signed in" } });
    expect(await runSimone({ api: f.api, run, fallback })).toMatchObject({ state: "retry", code: "CLAUDE_LIMIT" });
    expect(f.calls.at(-1)!.body).toEqual({ id: "tsk_fixture", lease: 1, code: "CLAUDE_LIMIT" });
  });

  it("any other empty ending is still the bounded empty run (zero), named by its ending", async () => {
    const f = fixture();
    const run = async () => ({ log: "", successful: false, ending: sessionEnding({ code: 1 }) });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", code: "CLAUDE_SESSION_FAILED", zero: true });
  });

  it("an empty session with no named ending is NO_CLAUDE_RESULT, never NO_OUTPUT_LINE", async () => {
    const f = fixture();
    const run = async () => ({ log: "", successful: false });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", code: "NO_CLAUDE_RESULT", zero: true });
  });

  it("a session killed mid-stream never puts the raw log into partial text or a reply", async () => {
    const f = fixture();
    const log = jsonl(tool("t1", "WebSearch"), ok("t1", "secret-ish page text"), { type: "assistant", message: { content: [{ type: "text", text: "Halfway through" }] } });
    const run = async () => ({ log, successful: false, ending: sessionEnding({ code: null, timedOut: true }) });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", code: "SESSION_TIMEOUT", kept: 1 });
    expect(f.calls.some((c) => c.path === "/reply")).toBe(false);
    const release = f.calls.at(-1)!.body;
    expect(release.partial).toEqual({ text: "", work: ["WebSearch"] });
  });

  it("a real final message without its OUTPUT line is still NO_OUTPUT_LINE (the contract is unchanged)", async () => {
    const f = fixture();
    const run = async () => ({ log: jsonl(result("I looked at the calendar and stopped.")), successful: true });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", code: "NO_OUTPUT_LINE" });
    expect(runOutcome(runResult(jsonl(result("Said something.\nOUTPUT: nothing")))).code).toBe("NO_OUTPUT_LINE");
  });

  it("an error result with nothing said is CLAUDE_SESSION_ERROR, naming the subtype", async () => {
    const f = fixture();
    const run = async () => ({ log: jsonl({ type: "result", subtype: "error_during_execution", result: "" }), successful: true });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", code: "CLAUDE_SESSION_ERROR", zero: true });
    expect(runOutcome(runResult(jsonl({ type: "result", subtype: "error_during_execution", result: "" }))).line).toMatch(/error_during_execution/);
  });

  it("the run log's why is launcher facts only, never her words", async () => {
    const f = fixture();
    const run = async () => ({ log: jsonl(result("Private words she wrote.\nNAMED STOP [CALENDAR_UNAVAILABLE] private detail")), successful: false, ending: sessionEnding({ code: 1 }) });
    const out = await runSimone({ api: f.api, run });
    expect(out).toMatchObject({ code: "CALENDAR_UNAVAILABLE" });
    expect(out).not.toHaveProperty("why");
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
