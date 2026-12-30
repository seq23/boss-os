/**
 * SIMONE'S RUNS KEEP THEIR FINISHED WORK (28 Nov 2026, her "ok go do it all"). Mac half: a bad
 * HANDOFF item drops alone, a stop after real work keeps that work, an empty run is released as empty,
 * and a refused call inside a connector read is judged by what the read returned.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeStreamLimit, isCodexUsageLimit, launcherStop, runOnCodex, runSimone, salvageHandoff, simonePrompt, type SimoneCall } from "../scripts/ops/simone.mjs";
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
    expect(reply.text).toContain("I didn’t hand on “Words she never wrote.” to Camille");
    expect(reply.text).not.toContain("HANDOFF_DROPPED:");
    expect(reply.work).toEqual(["WebSearch"]);
  });

  it("an unreadable HANDOFF line is named and the rest of the run is still recorded", async () => {
    const f = fixture();
    const run = async () => ({ log: jsonl(tool("t1", "WebSearch"), ok("t1"),
      result("HANDOFF: [{\"employee\": \nI found the hours.\nOUTPUT: 1 done")), successful: true });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "done" });
    const reply = f.calls.find((c) => c.path === "/reply")!.body;
    expect(reply.assignments).toBeUndefined();
    expect(reply.text).toMatch(/^I found the hours\.\n\nI couldn’t read my own handoff note/);
    expect(reply.text).not.toContain("HANDOFF_UNREADABLE:");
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

it("a daily pass's recorded run names its unit (the outcome check greps this)", async () => {
  const f = fixture({ body: "Today’s daily work.", context: "", source: "simone_daily", unit: "whole" });
  const run = async () => ({ log: jsonl(result("Resumed one duty.\nOUTPUT: 1 done")), successful: true, receipts: ["resume_recovered_duty"] });
  expect(await runSimone({ api: f.api, run })).toEqual({ state: "done", id: "tsk_fixture", unit: "whole" });
});

describe("the daily pass checks once (5 Dec 2026: \"Stop the leak: Simone checks once a day\")", () => {
  const daily = { body: "Today’s daily work.", context: "", source: "simone_daily" as const, unit: "whole" };
  const checkedNothing = async () => ({ log: jsonl(result("Every miss is hers to decide.\nOUTPUT: 0 done")), successful: true, receipts: ["operations"] });

  it("a pass that read the inventory and changed nothing is recorded, never re-queued", async () => {
    const f = fixture(daily);
    expect(await runSimone({ api: f.api, run: checkedNothing })).toEqual({ state: "done", id: "tsk_fixture", unit: "whole", unchanged: true });
    expect(f.calls.map(({ path }) => path)).toEqual(["/claim", "/reply"]);
    expect(f.calls[1]!.body).toMatchObject({ text: expect.stringContaining("Every miss is hers to decide."), work: ["operations"] });
  });

  it("a pass that read nothing is not a check: released, never recorded", async () => {
    const f = fixture(daily);
    const run = async () => ({ log: jsonl(result("Nothing to report.\nOUTPUT: 0 done")), successful: true, receipts: [] });
    expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", code: "NOTHING_DONE" });
    expect(f.calls.map(({ path }) => path)).toEqual(["/claim", "/release"]);
  });

  it("her own message that changed nothing is still not recorded as done (its retries are bounded by the Worker)", async () => {
    const f = fixture({ body: "What is on today?", context: "", source: "boss_inbound_mail" });
    expect(await runSimone({ api: f.api, run: checkedNothing })).toMatchObject({ state: "retry", code: "NOTHING_DONE" });
    expect(f.calls.map(({ path }) => path)).toEqual(["/claim", "/release"]);
  });

  it("an idle poll starts no model run", async () => {
    let runs = 0;
    const api = async (_m: string, path: string) => (path === "/claim" ? {} : { released: true });
    expect(await runSimone({ api, run: async () => { runs++; return checkedNothing(); } })).toEqual({ state: "idle" });
    expect(runs).toBe(0);
  });
});

describe("a stop after real work keeps that work; an empty run is released as empty", () => {
  it("hands off a GitHub turn only when the Mac release is recorded", async () => {
    const run = async () => ({
      log: jsonl(result("I read the job. The keychain is left.\nNAMED STOP [MAC_ONLY] The keychain is only on her Mac.")),
      successful: true,
      receipts: ["read the failing run"],
    });
    for (const released of [true, false]) {
      const f = fixture();
      const api: typeof f.api = async (method, path, body) => {
        const response = await f.api(method, path, body);
        return path === "/release" ? { released } : response;
      };
      expect(await runSimone({ api, run, github: true })).toMatchObject({
        state: released ? "refused" : "retry",
        code: "MAC_ONLY",
      });
      expect(f.calls.map((entry) => entry.path)).toEqual(["/claim", "/release"]);
      expect(f.calls.at(-1)!.body).toEqual({
        id: "tsk_fixture", lease: 1, code: "MAC_ONLY",
        partial: { text: "I read the job. The keychain is left.", work: ["read the failing run"] },
      });
    }
  });

  it("does not count a GitHub turn that waits for her Mac as an empty run", async () => {
    const f = fixture();
    const run = async () => ({
      log: jsonl(result("NAMED STOP [MAC_ONLY] The keychain is only on her Mac.")),
      successful: true,
    });
    expect(await runSimone({ api: f.api, run, github: true })).toMatchObject({ state: "refused", code: "MAC_ONLY" });
    expect(f.calls.at(-1)!.body).toEqual({ id: "tsk_fixture", lease: 1, code: "MAC_ONLY" });
  });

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

  for (const [label, run, code] of [
    ["a crash", async () => { throw new Error("offline"); }, "SIMONE_LAUNCH_FAILED"],
    ["a named launch refusal", async () => { throw new Error("NAMED STOP [SANDBOX_UNAVAILABLE]"); }, "SANDBOX_UNAVAILABLE"],
    ["an empty log", async () => ({ log: "", successful: false, stop: "AI_RUN_MISSING" }), "AI_RUN_MISSING"],
    ["a result without a closing line", async () => ({ log: jsonl(result("")), successful: true }), "NO_OUTPUT_LINE"],
    ["Claude refusing the call inside a success result", async () => ({ log: jsonl(result("API Error: 401", { is_error: true, api_error_status: 401 })), successful: false, stop: "RUN_EXIT_1" }), "CLAUDE_API_401"],
    ["an API error with no status", async () => ({ log: jsonl(result("API Error: Connection error.", { is_error: true })), successful: true }), "CLAUDE_API_ERROR"],
    ["an errored session that gave no result text", async () => ({ log: jsonl({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["boom"] }), successful: true }), "CLAUDE_RUN_ERROR"],
    ["a launcher that failed after a result with no closing line", async () => ({ log: jsonl(result("half a sentence")), successful: false, stop: "RUN_EXIT_1" }), "RUN_EXIT_1"],
    ["a claim with no receipt", async () => ({ log: jsonl(result("I made the booking.\nOUTPUT: 1 done")), successful: true }), "NOTHING_DONE"],
  ] as const) {
    it(`${label} is released as an empty run, never as done`, async () => {
      const f = fixture();
      expect(await runSimone({ api: f.api, run })).toMatchObject({ state: "retry", code, zero: true });
      expect(f.calls.map((c) => c.path)).toEqual(["/claim", "/release"]);
      expect(f.calls[1]!.body).toMatchObject({ code, zero: true });
      expect(f.calls[1]!.body.partial).toBeUndefined();
    });
  }

  it.each(["CLAUDE_LIMIT", "CODEX_LIMIT"])("%s waits without spending an empty attempt", async (stop) => {
    const f = fixture();
    const run = async () => ({ log: "", successful: false, stop });
    expect(await runSimone({ api: f.api, run })).toEqual({ state: "retry", code: stop, id: "tsk_fixture" });
    expect(f.calls.at(-1)).toEqual({ path: "/release", body: { id: "tsk_fixture", lease: 1, code: stop } });
  });

  it("a Claude limit hands the same prompt to the next lane (her ask 9 Dec 2026); all lanes out is a wait, never empty", async () => {
    const f = fixture();
    const run = async () => ({
      log: jsonl(result("Usage limit reached")),
      successful: false,
      stop: "CLAUDE_LIMIT",
    });
    const prompts: string[] = [];
    const fallback = async (_c: unknown, prompt: string) => { prompts.push(prompt); return { log: "", successful: false, stop: "AI_RUN_MISSING" }; };
    expect(await runSimone({ api: f.api, run, fallback })).toEqual({ state: "retry", code: "CLAUDE_LIMIT", id: "tsk_fixture" });
    expect(prompts).toHaveLength(1);
    expect(f.calls.at(-1)!.body).toEqual({ id: "tsk_fixture", lease: 1, code: "CLAUDE_LIMIT" });
  });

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

describe("Claude stream-json usage limit, Codex fallback diagnostics, and launchd idle exit", () => {
  it("classifies Claude stream-json usage_limit_reached as CLAUDE_LIMIT and walks on to the next lane", async () => {
    const streamLimitLogs = [
      jsonl({ type: "result", subtype: "usage_limit_reached", is_error: true, result: "usage_limit_reached" }),
      jsonl({ type: "result", subtype: "error_during_execution", is_error: true, num_turns: 1, result: "usage_limit_reached" }),
      jsonl({ type: "error", error: { type: "usage_limit_reached", message: "Usage limit reached" } }),
      jsonl({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: "5pm" } }),
    ];
    for (const log of streamLimitLogs) {
      expect(claudeStreamLimit(log)).toBe(true);
      expect(launcherStop({ code: 1, log })).toBe("CLAUDE_LIMIT");
      expect(launcherStop({ code: 0, log })).toBe("CLAUDE_LIMIT");

      const f = fixture();
      let fellBack = false;
      const run = async () => ({ log, successful: false, stop: "RUN_EXIT_1" });
      const fallback = async () => { fellBack = true; return { log: "", successful: false, stop: "RUN_EXIT_1" }; };
      expect(await runSimone({ api: f.api, run, fallback })).toEqual({ state: "retry", code: "CLAUDE_LIMIT", id: "tsk_fixture" });
      expect(fellBack).toBe(true);
      expect(f.calls.at(-1)).toEqual({ path: "/release", body: { id: "tsk_fixture", lease: 1, code: "CLAUDE_LIMIT" } });
    }
  });

  it("classifies Codex usage limits as CODEX_LIMIT and writes Codex stdout/stderr to the run dir log", async () => {
    for (const sample of [
      "You've hit your usage limit. Try again later.",
      "ERROR: usage_limit_reached",
      "Rate limit exceeded for account",
      "Your quota resets at 4:00 PM Central",
    ]) {
      expect(isCodexUsageLimit(sample, "")).toBe(true);
    }

    const work = mkdtempSync(join(tmpdir(), "simone-codex-log-"));
    try {
      const stdout = JSON.stringify({ type: "error", message: "You've hit your usage limit. Resets at 5pm." });
      const stderr = "ERROR: usage limit reached";
      const execImpl = (async (_file: string, args: string[]) => {
        if (args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
        const err = Object.assign(new Error("codex exited 1"), { code: 1, stdout, stderr });
        throw err;
      }) as Parameters<typeof runOnCodex>[0]["execImpl"];

      const outcome = await runOnCodex({ home: work, work, socket: join(work, "tools.sock"), prompt: "check status", execImpl });
      expect(outcome).toMatchObject({ successful: false, stop: "CODEX_LIMIT" });

      const written = readFileSync(join(work, "codex.log"), "utf8");
      expect(written).toContain("You've hit your usage limit");
      expect(written).toContain("ERROR: usage limit reached");
      expect(written).toContain("stop=CODEX_LIMIT");

      const f = fixture();
      const run = async () => ({ log: "claude crashed", successful: false, stop: "RUN_EXIT_1" });
      const fallback = async () => outcome;
      expect(await runSimone({ api: f.api, run, fallback })).toEqual({ state: "retry", code: "CODEX_LIMIT", id: "tsk_fixture" });
      expect(f.calls.at(-1)).toEqual({ path: "/release", body: { id: "tsk_fixture", lease: 1, code: "CODEX_LIMIT" } });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("treats simone-commands idle exit 7 as clean 0 in the launchd wrapper while propagating real failures", () => {
    const installer = readFileSync("scripts/ops/install-simone-commands.sh", "utf8");
    const match = installer.match(/<string>-lc<\/string><string>([^<]+)<\/string>/);
    expect(match).not.toBeNull();
    const rawCmd = match![1]!
      .replaceAll("&amp;", "&")
      .replaceAll("\\$", "$")
      .replace(/cd \$REPO && /, "");

    const runWithCodes = (cmdRc: number, agentRc: number) => {
      const stubbed = rawCmd
        .replace("npm run --silent vault:run -- node scripts/ops/simone-commands.mjs", `(exit ${cmdRc})`)
        .replace("npm run --silent vault:run -- node scripts/ops/simone.mjs", `(exit ${agentRc})`);
      try {
        execFileSync("/bin/bash", ["-c", stubbed]);
        return 0;
      } catch (error: any) {
        return error.status;
      }
    };

    expect(runWithCodes(7, 0)).toBe(0);
    expect(runWithCodes(0, 0)).toBe(0);
    expect(runWithCodes(1, 0)).toBe(1);
    expect(runWithCodes(2, 0)).toBe(2);
    expect(runWithCodes(7, 1)).toBe(1);
    expect(runWithCodes(0, 3)).toBe(3);
  });
});

describe("every prompt asks for the line the code reads", () => {
  for (const source of ["simone_stuck", "simone_booked", "simone_daily"]) {
    it(`${source} is told how the reply must end`, () => {
      const prompt = simonePrompt({ id: "tsk_fixture", lease: 1, roster, message: { source, body: "Clear the stuck card.", context: "" } } as SimoneCall);
      expect(prompt).toContain("OUTPUT: <number> done");
      expect(prompt).toContain("NAMED STOP [CODE]");
    });
  }
});
