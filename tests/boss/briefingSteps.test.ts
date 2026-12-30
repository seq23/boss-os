import { describe, expect, it } from "vitest";
import { CHAINS } from "../../src/shared/models/chains.mjs";
import {
  runBriefingSteps, stepsRefusal, readAnswers, STEP_KEYS, MAX_REPAIRS, briefingIssueKind,
} from "../../scripts/sync-agent/briefingSteps.mjs";
import { executeRun, validateEnvelope, REQUIRED_FORBIDDEN, REFUSAL } from "../../scripts/sync-agent/runner.mjs";
import { composeBriefingPrompt } from "../../src/worker/boss/duties/briefingSpec";
import { composeWeeklyPersonalPrompt } from "../../src/worker/boss/duties/weeklyBriefing";
import { GRADE_QUESTION_COUNT, GRADER_QUESTIONS, fitSentence, notVerifiedLines, normaliseGrade, couldNotVerify, composePersonalPrompt, composeGraderPrompt, composeRepairPrompt } from "../../src/worker/boss/duties/briefingGrade";

/**
 * STEPS 2 AND 3 OF THE DAILY BRIEFING (21 Dec 2026): the "for you" writing, a separate grader and one targeted daily
 * repair and regrade, run by the Mac runner with a fake seat. All text is invented. Nothing here starts a model.
 */

const STEPS = {
  reader_md: "TESTREADER private file", last_issue_md: "TESTLAST notes",
  personal_prompt: "PERSONAL", grader_prompt: "GRADER", repair_prompt: "REPAIR",
  issue_kind: "daily", question_count: 12, repair_until: "2026-12-21T12:40:00.000Z",
};
const BEFORE = () => Date.parse("2026-12-21T10:00:00Z");
const AFTER = () => Date.parse("2026-12-21T13:00:00Z");

const answers = (bad: number[], n = 12) => JSON.stringify({ answers: Array.from({ length: n }, (_, i) => ({ q: i + 1, ok: !bad.includes(i + 1), fault: bad.includes(i + 1) ? `fault ${i + 1}` : "" })) });

/** A workspace in memory, and a seat whose replies come from `script`, in order of the calls it receives. */
function world(script: { grades: (string | null)[]; repairs?: (object | null)[] }) {
  const files = new Map<string, string>();
  const calls: { prompt: string; had: string[] }[] = [];
  let g = 0; let r = 0;
  const io = {
    write: async (n: string, t: string) => { files.set(n, t); },
    read: async (n: string) => { const v = files.get(n); if (v === undefined) throw new Error("ENOENT"); return v; },
    remove: async (n: string) => { files.delete(n); },
  };
  const run = async (prompt: string) => {
    calls.push({ prompt, had: [...files.keys()] });
    if (prompt === "PERSONAL") return { delivers: { sections: [{ key: "what_this_means_for_you", bullets: ["TESTPERSONAL"] }], v: "personal" }, commands: [{ cmd: "claude", exit_code: 0 }] };
    if (prompt === "GRADER") { const t = script.grades[g++] ?? null; if (t) files.set("GRADE.json", t); return { commands: [] }; }
    const d = script.repairs?.[r++]; return { delivers: d ?? undefined, commands: [] };
  };
  return { io, run, calls, files };
}
const draft = { v: "draft", sections: [] };

describe("the grade file is read as twelve answers or not at all", () => {
  it("accepts twelve distinct well-formed answers, and refuses anything short or doubled", () => {
    expect(readAnswers(answers([]), 12)).toHaveLength(12);
    expect(readAnswers(answers([], 11), 12)).toBeNull();
    expect(readAnswers("not json", 12)).toBeNull();
    const doubled = JSON.stringify({ answers: Array.from({ length: 12 }, () => ({ q: 1, ok: true })) });
    expect(readAnswers(doubled, 12)).toBeNull();
    expect(readAnswers(JSON.stringify({ answers: Array.from({ length: 12 }, (_, i) => ({ q: i + 1, ok: "yes" })) }), 12)).toBeNull();
  });
});

describe("the daily loop: write, grade, repair once, ship the best", () => {
  it("passes a clean first grade with no repair, files the grade, and removes the private files", async () => {
    const w = world({ grades: [answers([])] });
    const out = await runBriefingSteps({ steps: STEPS, draft, run: w.run, io: w.io, now: BEFORE });
    expect(out.delivers.grade.answers).toHaveLength(12);
    expect(out.delivers.grade.tries).toBe(0);
    expect(w.calls.map((c) => c.prompt)).toEqual(["PERSONAL", "GRADER"]);
    expect([...w.files.keys()]).toEqual(["delivers.json"]);
    expect(w.calls[0]!.had).toEqual(expect.arrayContaining(["READER.md", "LAST_ISSUE.md"]));
  });

  it("repairs the best draft, with the grader's faults in the repair prompt, and keeps the better one", async () => {
    const w = world({ grades: [answers([3, 5]), answers([])], repairs: [{ v: "repaired" }] });
    const out = await runBriefingSteps({ steps: STEPS, draft, run: w.run, io: w.io, now: BEFORE });
    expect(out.delivers.v).toBe("repaired");
    expect(out.delivers.grade.tries).toBe(1);
    expect(normaliseGrade(out.delivers.grade)).toMatchObject({ graded: true, failed: [] });
    const repairCall = w.calls.find((c) => c.prompt.startsWith("REPAIR"))!;
    expect(repairCall.prompt).toContain("Question 3: fault 3");
    expect(repairCall.prompt).toContain("Question 5: fault 5");
  });

  it("never keeps a repair that grades worse: the earlier draft stands and delivers.json is put back", async () => {
    const w = world({ grades: [answers([3]), answers([3, 4, 5]), answers([3, 4, 5, 6]), answers([3, 4, 5, 6, 7])], repairs: [{ v: "worse1" }, { v: "worse2" }, { v: "worse3" }] });
    const out = await runBriefingSteps({ steps: STEPS, draft, run: w.run, io: w.io, now: BEFORE });
    expect(out.delivers.v).toBe("personal");
    expect(JSON.parse(w.files.get("delivers.json")!).v).toBe("personal");
    expect(normaliseGrade(out.delivers.grade)!.failed.map((f) => f.q)).toEqual([3]);
  });

  it("will not accept a newly failed sourcing/safety question to fix two unrelated faults", async () => {
    const w = world({ grades: [answers([1, 2]), answers([11])], repairs: [{ v: "regression" }] });
    const out = await runBriefingSteps({ steps: STEPS, draft, run: w.run, io: w.io, now: BEFORE });
    expect(out.delivers.v).toBe("personal");
    expect(normaliseGrade(out.delivers.grade)?.failed.map(f => f.q)).toEqual([1, 2]);
    expect(w.calls.filter(c => c.prompt.startsWith("REPAIR"))).toHaveLength(1);
  });

  it("stops after ONE daily repair even if the grade improved but still has faults", async () => {
    const w = world({ grades: [answers([1, 2, 3, 4]), answers([1, 2, 3]), answers([1, 2]), answers([1]), answers([])], repairs: [{ v: "a" }, { v: "b" }, { v: "c" }, { v: "d" }] });
    const out = await runBriefingSteps({ steps: STEPS, draft, run: w.run, io: w.io, now: BEFORE });
    expect(MAX_REPAIRS).toBe(1);
    expect(w.calls.filter((c) => c.prompt.startsWith("REPAIR"))).toHaveLength(1);
    expect(w.calls.filter((c) => c.prompt === "GRADER")).toHaveLength(2);
    expect(out.delivers.grade.tries).toBe(1);
    expect(out.delivers.v).toBe("a");
    expect(normaliseGrade(out.delivers.grade)?.failed).toHaveLength(3);
  });

  it("recognises a legacy weekly claim during a rolling Worker/Mac release", () => {
    expect(briefingIssueKind({ personal_prompt: composeWeeklyPersonalPrompt() })).toBe("weekly");
    expect(briefingIssueKind({ personal_prompt: composePersonalPrompt() })).toBe("daily");
    expect(briefingIssueKind({ ...STEPS, issue_kind: "weekly" })).toBe("weekly");
  });

  it("does not alter the separate weekly's three-repair ceiling", async () => {
    const w = world({ grades: [answers([1, 2, 3, 4]), answers([1, 2, 3]), answers([1, 2]), answers([1])], repairs: [{ v: "a" }, { v: "b" }, { v: "c" }] });
    const out = await runBriefingSteps({ steps: { ...STEPS, issue_kind: "weekly" }, draft, run: w.run, io: w.io, now: BEFORE });
    expect(w.calls.filter((c) => c.prompt.startsWith("REPAIR"))).toHaveLength(3);
    expect(out.delivers.grade.tries).toBe(3);
    expect(out.delivers.v).toBe("c");
  });

  it("starts no repair after 06:40 Central: it ships with what is wrong, and says time ran out", async () => {
    const w = world({ grades: [answers([2])], repairs: [{ v: "late" }] });
    const out = await runBriefingSteps({ steps: STEPS, draft, run: w.run, io: w.io, now: AFTER });
    expect(w.calls.some((c) => c.prompt.startsWith("REPAIR"))).toBe(false);
    expect(normaliseGrade(out.delivers.grade)!.failed).toHaveLength(1);
    expect(out.risks.join(" ")).toMatch(/time to ship/);
  });

  it("a grade that never comes back is ungraded, never a pass, and nothing is repaired", async () => {
    for (const grades of [[null], ["{not json"], [answers([], 7)]]) {
      const w = world({ grades });
      const out = await runBriefingSteps({ steps: STEPS, draft, run: w.run, io: w.io, now: BEFORE });
      const g = normaliseGrade(out.delivers.grade)!;
      expect(g.graded).toBe(false);
      expect(couldNotVerify(g)).toMatch(/^Could not verify:/);
      expect(w.calls.some((c) => c.prompt.startsWith("REPAIR"))).toBe(false);
    }
  });

  it("a step that was killed (exit -1) leaves a stale delivers.json that is never read as its answer, and the cause is named", async () => {
    const w = world({ grades: [answers([])] });
    const killed = async (prompt: string) => (prompt === "PERSONAL" || prompt === "GRADER"
      ? { delivers: { sections: [], v: "STALE" }, commands: [{ cmd: "claude", exit_code: -1 }] }
      : w.run(prompt));
    const out = await runBriefingSteps({ steps: STEPS, draft, run: killed, io: w.io, now: BEFORE });
    expect((out.delivers as any).v).not.toBe("STALE");
    expect(out.risks.join(" ")).toMatch(/Step 2 .* exited with code -1/);
    expect(out.risks.join(" ")).toMatch(/grader's call exited with code -1/);
    expect(normaliseGrade(out.delivers.grade)!.graded).toBe(false);
  });
  it("removes the reader file even when a step throws, and the grader's call is told nothing the writer noted", async () => {
    const w = world({ grades: [] });
    const boom = async (p: string) => { if (p === "GRADER") throw new Error("seat down"); return w.run(p); };
    const out = await runBriefingSteps({ steps: STEPS, draft, run: boom, io: w.io, now: BEFORE });
    expect(out.delivers.grade.note).toMatch(/did not return a usable grade/);
    expect([...w.files.keys()]).toEqual(["delivers.json"]);
    const throwing = { ...w.io, write: async (n: string, t: string) => { if (n === "LAST_ISSUE.md") throw new Error("disk"); await w.io.write(n, t); } };
    await expect(runBriefingSteps({ steps: STEPS, draft, run: w.run, io: throwing, now: BEFORE })).rejects.toThrow("disk");
    expect([...w.files.keys()]).not.toContain("READER.md");
  });

  it("leaves a step-1 draft that cannot be read alone", async () => {
    const w = world({ grades: [] });
    const out = await runBriefingSteps({ steps: STEPS, draft: null, run: w.run, io: w.io, now: BEFORE });
    expect(w.calls).toHaveLength(0);
    expect(out.risks[0]).toMatch(/step 1 left no readable draft/);
  });
});

describe("the envelope: who may carry the private file", () => {
  const base = { backend_id: "bk_claude_code", briefing_steps: STEPS };
  it("admits Claude's seat and Codex and nothing else", () => {
    expect(stepsRefusal(base)).toBeNull();
    expect(stepsRefusal({ ...base, backend_id: "bk_codex" })).toBeNull();
    for (const id of ["bk_gemini", "bk_workers_ai", "bk_openrouter", undefined, ""]) {
      expect(stepsRefusal({ ...base, backend_id: id }), String(id)).toMatch(/only for/);
    }
    expect(stepsRefusal({ backend_id: "bk_gemini" })).toBeNull(); // no private file, nothing to refuse
  });
  it("refuses an unknown key, a missing prompt, an array, and a silly question count", () => {
    expect(stepsRefusal({ ...base, briefing_steps: { ...STEPS, extra: 1 } })).toMatch(/key the runner does not know/);
    expect(stepsRefusal({ ...base, briefing_steps: { ...STEPS, grader_prompt: " " } })).toMatch(/grader_prompt is missing/);
    expect(stepsRefusal({ ...base, briefing_steps: [] })).toMatch(/not an object/);
    expect(stepsRefusal({ ...base, briefing_steps: { ...STEPS, question_count: 0 } })).toMatch(/question_count/);
    expect(stepsRefusal({ ...base, briefing_steps: { ...STEPS, issue_kind: "other" } })).toMatch(/issue_kind/);
    expect(STEP_KEYS).toContain("reader_md");
  });
  it("is checked by validateEnvelope, so a free seat's run with the file is refused before it starts", () => {
    const env = {
      run_id: "r", task_id: "t", backend_id: "bk_gemini", approved: true, approval_receipt: "rcpt", kind: "research", repo_path: "/Users/o/x",
      allowed_paths: ["**"], instruction: "x", instruction_origin: "owner", verification: [], forbidden_actions: [...REQUIRED_FORBIDDEN],
      allowed_kinds: ["research"], capabilities: ["research"], credential_ref: "local:claude-code-session", max_seconds: 60, briefing_steps: STEPS,
    };
    const v = validateEnvelope(env as any) as any;
    expect(v.ok).toBe(false);
    expect(v.reason).toBe(REFUSAL.ESCALATION_REQUESTED);
    const forged = validateEnvelope({ ...env, backend_id: "bk_codex", private_briefing_step: "daily" } as any) as any;
    expect(forged.ok).toBe(false);
    expect(forged.detail).toContain("private_briefing_step");
  });
});

describe("through the runner: step calls carry no web tool and the packet carries the grade", () => {
  it.each(["bk_claude_code", "bk_codex", "weekly", "legacy-weekly"] as const)("runs the steps with web tools off and correct same-seat model (%s)", async (mode) => {
    const backend = mode === "bk_claude_code" ? mode : "bk_codex";
    const initialModel = backend === "bk_codex" ? CHAINS.models.codex_seat.routine_escalation : "opus";
    const seen: { prompt: string; web: unknown; model: unknown; privateStep: unknown }[] = [];
    const files = new Map<string, string>();
    const briefingIo = {
      write: async (n: string, t: string) => { files.set(n, t); },
      read: async (n: string) => { const v = files.get(n); if (v === undefined) throw new Error("ENOENT"); return v; },
      remove: async (n: string) => { files.delete(n); },
    };
    const env = {
      run_id: "r", task_id: "t", backend_id: backend, model: initialModel, approved: true, approval_receipt: "rcpt", kind: "research", repo_path: "/Users/o/x",
      allowed_paths: ["**"], instruction: "STEP ONE", instruction_origin: "owner", verification: [], forbidden_actions: [...REQUIRED_FORBIDDEN],
      allowed_kinds: ["research"], capabilities: ["research"], credential_ref: "local:claude-code-session", max_seconds: 60,
      web_tools: ["WebSearch", "WebFetch"], briefing_steps: {
        ...STEPS, repair_until: "2099-01-01T00:00:00Z",
        issue_kind: mode === "weekly" ? "weekly" : mode === "legacy-weekly" ? undefined : "daily",
        personal_prompt: mode === "legacy-weekly" ? composeWeeklyPersonalPrompt() + "\nPERSONAL" : STEPS.personal_prompt,
      },
    };
    const execute = async (call: any) => {
      seen.push({ prompt: String(call.prompt).slice(0, 60), web: call.envelope.web_tools, model: call.envelope.model, privateStep: call.envelope.private_briefing_step });
      const p = String(call.prompt);
      if (p.includes("PERSONAL") || p.includes("REPAIR")) return { summary: "ok", exit_code: 0, commands: [], files_touched: [], cost_micros: 0, remaining_risks: [], error: null, delivers: { v: "personal" } };
      if (p.includes("GRADER")) { files.set("GRADE.json", answers(seen.filter(c => c.prompt.includes("GRADER")).length > 1 ? [] : [3])); return { summary: "ok", exit_code: 0, commands: [], files_touched: [], cost_micros: 0, remaining_risks: [], error: null }; }
      return { summary: "ok", exit_code: 0, commands: [], files_touched: [], cost_micros: 0, remaining_risks: [], error: null, delivers: { v: "research" } };
    };
    const out: any = await executeRun(env as any, { execute, briefingIo, gitProbe: async () => ({ head: "a", branch: "b", upstream: "c", dirty: false, changed_files: [] }) } as any);
    const stepCalls = seen.slice(1);
    expect(out.refusal_reason ?? out.error ?? "").toBe("");
    expect(seen[0]!.web).toEqual(["WebSearch", "WebFetch"]);
    expect(stepCalls.length).toBe(4);
    expect(seen.map(c => c.model)).toEqual(mode === "bk_codex"
      ? [initialModel, initialModel, CHAINS.models.codex_seat.routine, initialModel, CHAINS.models.codex_seat.routine]
      : Array(5).fill(initialModel));
    expect(seen[0]?.privateStep).toBeUndefined();
    for (const c of stepCalls) {
      expect(c.web).toEqual([]);
      expect(c.privateStep).toBe(mode.includes("weekly") ? "weekly" : "daily");
    }
    expect(out.status).not.toBe("refused");
    expect(out.delivers.grade.answers).toHaveLength(12);
    expect([...files.keys()]).toEqual(["delivers.json"]);
  });
});

describe("the prompts", () => {
  it("are twelve questions, with no private text, the no-trade and no-fees bans, and the unattended line", () => {
    expect(GRADE_QUESTION_COUNT).toBe(12);
    for (const p of [composePersonalPrompt(), composeGraderPrompt(), composeRepairPrompt()]) {
      expect(p).toMatch(/unattended/);
      expect(p).toMatch(/READER\.md|delivers\.json/);
    }
    expect(composePersonalPrompt()).toMatch(/trade|fees/i);
    expect(composeGraderPrompt()).toContain("GRADE.json");
  });
});

describe("what the Worker does with a stored grade", () => {
  it("never reads a missing, short or malformed grade as a pass", () => {
    expect(couldNotVerify(null)).toMatch(/^Could not verify/);
    expect(couldNotVerify(normaliseGrade({ answers: [{ q: 1, ok: true }] }))).toMatch(/^Could not verify/);
    expect(normaliseGrade("yes")).toBeNull();
    expect(couldNotVerify(normaliseGrade(JSON.parse(`{"answers":${JSON.stringify(JSON.parse(answers([])).answers)},"tries":9}`)))).toBeNull();
    const failed = couldNotVerify(normaliseGrade(JSON.parse(answers([4]))));
    expect(failed).toMatch(/^Could not verify: .*fault 4/);
  });

  it("never prints the grader's question to her: one plain sentence, the rest behind a count (21 Dec 2026)", () => {
    const long = "In Markets, the SpaceX line prints a live quote as a close, so the reader would trade on a wrong label; label it live with its time and rerun. ".repeat(4);
    const raw = { tries: 3, answers: Array.from({ length: 12 }, (_, i) => ({ q: i + 1, ok: ![3, 8, 12].includes(i + 1), fault: [3, 8, 12].includes(i + 1) ? (i === 2 ? long : `Plain fault ${i + 1}.`) : "" })) };
    const line = couldNotVerify(normaliseGrade(raw))!;
    for (const q of GRADER_QUESTIONS) expect(line).not.toContain(q.text.slice(0, 30));
    expect(line).toMatch(/^Could not verify: In Markets, the SpaceX line prints a live quote as a close/);
    expect(line).toMatch(/2 more things were not verified\.$/);
    expect(line.length).toBeLessThan(330);
    expect(line).not.toMatch(/…$|\|/);
    expect(notVerifiedLines(normaliseGrade(raw))).toHaveLength(3);
    expect(notVerifiedLines(null)).toEqual([]);
    const short = { tries: 3, answers: Array.from({ length: 12 }, (_, i) => ({ q: i + 1, ok: ![3, 8].includes(i + 1), fault: [3, 8].includes(i + 1) ? `Plain fault ${i + 1}.` : "" })) };
    expect(notVerifiedLines(normaliseGrade(short))).toEqual(["Not verified: Plain fault 8."]);
  });
  it("fitSentence ends on a sentence or a word, never in the middle of one", () => {
    expect(fitSentence("One short sentence. Another that runs on and on and on.", 30)).toBe("One short sentence.");
    expect(fitSentence("word ".repeat(40), 22)).toMatch(/word…$/);
    expect(fitSentence("fits", 30)).toBe("fits");
  });

  it("the writer is told to check a title, state a duration's clock, never call a live quote a close, and tell each story once", () => {
    const p = composeBriefingPrompt({ dayLabel: "Monday, December 21, 2026", hasMarketData: true, priorDraft: null });
    expect(p).toMatch(/title is a fact that expires/i);
    expect(p).toMatch(/START, its END and\s+what the clock counts/);
    expect(p).toMatch(/live quote is never called a close/i);
    expect(p).toMatch(/told in full once/i);
  });
  it("the for-you writer puts the strongest line first, dates it, says by when, and treats paused work as a market reading only", () => {
    const p = composePersonalPrompt();
    expect(p).toMatch(/STRONGEST FIRST/);
    expect(p).toMatch(/by when/);
    expect(p).toMatch(/what the news MEANS for it, as a reading of the market/);
    expect(p).toMatch(/until the restart/);
    expect(p).toMatch(/only after checking today's/);
  });
  it("the grader asks, in the questions themselves, about titles, durations, repeats and paused work", () => {
    const all = GRADER_QUESTIONS.map((q) => q.text).join("\n");
    expect(GRADER_QUESTIONS).toHaveLength(12);
    expect(all).toMatch(/current title/);
    expect(all).toMatch(/start, its end and what the clock counts/);
    expect(all).toMatch(/told in full in one place/);
    expect(all).toMatch(/no task that waits for a restart/);
    expect(all).toMatch(/by when/);
  });
});
