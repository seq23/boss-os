/**
 * STEPS 2 AND 3 OF THE DAILY BRIEFING, ON THE MAC (21 Dec 2026, panel must-fix 3 and 5).
 *
 * Step 1 (the normal run) researched the issue without her file. Here, on the Claude or Codex seat
 * only, the private reader file is placed in the workspace for the "for you" writing and for the
 * separate grader, and removed again in every case. Every call has `web_tools: []`: the reader file
 * never meets a web search.
 *
 * The grader is a SEPARATE call that sees the files and never the writer's notes. It writes
 * GRADE.json; this module only checks that the file is well-formed and hands it on. One daily targeted
 * repair/regrade runs on the named faults; no repeat full report. The weekly keeps its previous
 * three-repair ceiling. The best draft is kept and the issue ships with what is still wrong. A grade that never came back is `graded: false`, never a pass.
 *
 * The Worker re-reads the grade (briefingGrade.ts normaliseGrade); nothing here is trusted as is.
 */
// Node built-ins are loaded inside workspaceIo only: the runner tests run in workerd, which has none.

export const BRIEFING_SEATS = ["bk_claude_code", "bk_codex"];
export const BRIEFING_STEP_FILES = ["READER.md", "LAST_ISSUE.md", "GRADE.json"];
export const PERSONAL_SECONDS = 600;
export const GRADE_SECONDS = 420;
export const REPAIR_SECONDS = 420;
export const MAX_REPAIRS = 1;
export const WEEKLY_MAX_REPAIRS = 3;

/** The keys the envelope's briefing_steps may carry; the runner refuses any other. */
export const STEP_KEYS = ["reader_md", "last_issue_md", "personal_prompt", "grader_prompt", "repair_prompt", "question_count", "repair_until", "issue_kind"];

/** Why this envelope's briefing_steps cannot be used, or null. Fail closed: a refusal is a named stop. */
export function stepsRefusal(envelope) {
  const steps = envelope?.briefing_steps;
  if (steps === undefined) return null;
  if (!BRIEFING_SEATS.includes(envelope?.backend_id)) {
    return `briefing_steps (a private file) is only for ${BRIEFING_SEATS.join(" and ")}, never ${envelope?.backend_id}`;
  }
  if (!steps || typeof steps !== "object" || Array.isArray(steps)) return "briefing_steps is not an object";
  const unknown = Object.keys(steps).filter((k) => !STEP_KEYS.includes(k));
  if (unknown.length) return `briefing_steps carries a key the runner does not know: ${unknown.join(", ")}`;
  for (const k of ["reader_md", "last_issue_md", "personal_prompt", "grader_prompt", "repair_prompt"]) {
    if (typeof steps[k] !== "string" || !steps[k].trim()) return `briefing_steps.${k} is missing`;
  }
  if (steps.issue_kind !== undefined && !["daily", "weekly"].includes(steps.issue_kind)) return "briefing_steps.issue_kind is not daily or weekly";
  if (!Number.isInteger(steps.question_count) || steps.question_count < 1 || steps.question_count > 30) return "briefing_steps.question_count is not a small whole number";
  return null;
}

/** Keep the Worker claim's wire shape unchanged across a rolling release: recognise the weekly's
 * exact repo-owned personal-prompt heading (not untrusted task text). An optional explicit kind, when
 * present, is validated by stepsRefusal, but the Worker does not send a new wire key. */
export function briefingIssueKind(steps) {
  if (steps?.issue_kind === "weekly") return "weekly";
  if (steps?.issue_kind === "daily") return "daily";
  return typeof steps?.personal_prompt === "string"
    && steps.personal_prompt.startsWith('# STEP 2 OF 2 — WRITE THE "FOR YOU" PARTS OF THE WEEKLY (')
    ? "weekly" : "daily";
}

const isDraft = (d) => Boolean(d) && typeof d === "object" && !Array.isArray(d);

/** Read GRADE.json: the answers when all `count` came back well-formed, else null. */
export function readAnswers(text, count) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  const list = Array.isArray(raw?.answers) ? raw.answers : null;
  if (!list) return null;
  const seen = new Map();
  for (const a of list) {
    if (!a || typeof a.q !== "number" || !Number.isInteger(a.q) || a.q < 1 || a.q > count || typeof a.ok !== "boolean" || seen.has(a.q)) continue;
    seen.set(a.q, { q: a.q, ok: a.ok, fault: String(a.fault ?? "").slice(0, 400) });
  }
  return seen.size === count ? [...seen.values()].sort((x, y) => x.q - y.q) : null;
}

const failures = (answers) => answers.filter((a) => !a.ok);

/**
 * Run steps 2 and 3. `run(prompt, seconds, phase)` is one more call to the SAME seat with web_tools off.
 * `io` is { write(name, text), read(name), remove(name) } over the workspace.
 * Returns { delivers, commands, risks, grade } where `delivers` is the best draft with `grade` set.
 */
export async function runBriefingSteps({ steps, draft, run, io, now = () => Date.now() }) {
  const risks = [];
  const commands = [];
  const take = (r) => { for (const c of r?.commands ?? []) commands.push(c); };
  // A call that was killed or never started leaves exit_code -1 (or another non-zero) behind. Whatever delivers.json is on the
  // disk then is the step before's file, never this step's answer: it is not read as one, and the cause is named (21 Dec 2026).
  const exitOf = (r) => (r?.commands ?? []).map((c) => c?.exit_code).find((c) => typeof c === "number" && c !== 0);
  let best = isDraft(draft) ? draft : null;
  if (!best) return { delivers: draft ?? null, commands, risks: ["The briefing's step 2 did not run: step 1 left no readable draft."], grade: null };
  const repairUntil = Date.parse(steps.repair_until ?? "") || 0;
  const daily = briefingIssueKind(steps) === "daily";
  const maxRepairs = daily ? MAX_REPAIRS : WEEKLY_MAX_REPAIRS;
  try {
    await io.write("READER.md", steps.reader_md);
    await io.write("LAST_ISSUE.md", steps.last_issue_md);

    // Step 2: the "for you" and last-issue writing.
    try {
      const r = await run(steps.personal_prompt, PERSONAL_SECONDS, "personal");
      take(r);
      const bad = exitOf(r);
      if (bad !== undefined) risks.push(`Step 2 (the for-you writing) exited with code ${bad}, so it wrote nothing; the step 1 draft stands.`);
      else if (isDraft(r?.delivers)) best = r.delivers;
      else risks.push("Step 2 (the for-you writing) did not leave a readable delivers.json; the step 1 draft stands.");
    } catch (err) {
      risks.push(`Step 2 (the for-you writing) failed: ${String(err?.message ?? err).slice(0, 160)}`);
    }

    await io.write("delivers.json", JSON.stringify(best));

    const gradeOnce = async () => {
      await io.remove("GRADE.json");
      try {
        const r = await run(steps.grader_prompt, GRADE_SECONDS, "grade");
        take(r);
        const bad = exitOf(r);
        if (bad !== undefined) { risks.push(`The grader's call exited with code ${bad}, so nothing was graded.`); return null; }
      } catch { return null; }
      let text = null;
      try { text = await io.read("GRADE.json"); } catch { text = null; }
      return text ? readAnswers(text, steps.question_count) : null;
    };

    // Step 3: grade, then at most one targeted daily repair/regrade. A draft that grades no better is not kept.
    let answers = await gradeOnce();
    let bestAnswers = answers;
    let bestDelivers = best;
    let tries = 0;
    const score = (a) => (a ? failures(a).length : Number.POSITIVE_INFINITY);
    while (bestAnswers && failures(bestAnswers).length && tries < maxRepairs && now() < repairUntil) {
      tries += 1;
      const faults = failures(bestAnswers).map((a) => `- Question ${a.q}: ${a.fault || "not met"}`).join("\n");
      let fixed = null;
      try { const r = await run(`${steps.repair_prompt}\n${faults}`, REPAIR_SECONDS, "repair"); take(r); fixed = exitOf(r) === undefined && isDraft(r?.delivers) ? r.delivers : null; } catch { fixed = null; }
      if (!fixed) {
        risks.push(`Repair ${tries} did not leave a readable delivers.json; the best earlier draft stands.`);
        await io.write("delivers.json", JSON.stringify(bestDelivers));
        break;
      }
      await io.write("delivers.json", JSON.stringify(fixed));
      const next = await gradeOnce();
      const noNewFaults = next && failures(next).every((a) => failures(bestAnswers).some((b) => a.q === b.q));
      if (score(next) < score(bestAnswers) && (!daily || noNewFaults)) { bestDelivers = fixed; bestAnswers = next; }
      else {
        risks.push(`Repair ${tries} did not improve the grade; the best earlier draft stands.`);
        // The repaired file is on disk; put the best draft back so the file and the packet agree.
        try { await io.write("delivers.json", JSON.stringify(bestDelivers)); } catch { /* the packet still carries the best draft */ }
        if (daily) break;
      }
    }
    if (bestAnswers && failures(bestAnswers).length && tries < maxRepairs && now() >= repairUntil) {
      risks.push("The time to ship the issue ran out before every repair; it goes with what is still wrong.");
    }
    const grade = bestAnswers
      ? { answers: bestAnswers, tries }
      : { answers: [], tries, note: "The second reader did not return a usable grade, so this issue was not checked." };
    return { delivers: { ...bestDelivers, grade }, commands, risks, grade };
  } finally {
    for (const f of BRIEFING_STEP_FILES) { try { await io.remove(f); } catch { /* already gone */ } }
  }
}

/** The workspace io for a real run. */
export function workspaceIo(cwd) {
  return {
    write: async (name, text) => { const { writeFile } = await import("node:fs/promises"); const { join } = await import("node:path"); await writeFile(join(cwd, name), text, "utf8"); },
    read: async (name) => { const { readFile } = await import("node:fs/promises"); const { join } = await import("node:path"); return readFile(join(cwd, name), "utf8"); },
    remove: async (name) => { const { unlink } = await import("node:fs/promises"); const { join } = await import("node:path"); try { await unlink(join(cwd, name)); } catch (err) { if (err?.code !== "ENOENT") throw err; } },
  };
}
