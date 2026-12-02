/**
 * NOELLE'S RUNS FINISH (her words 28 Nov 2026: "we need to make sure noelles runs dont stop"). The five runs that
 * ended with 0 output (~/Library/Logs/noelle, 23 and 28 Nov 2026) replayed through her run's end, in their real
 * shapes and with no private data:
 *   1. 23 Nov 17:58  one calendar unread (porch-and-party:facebook-marketplace) → 0 queued for every business
 *   2. 23 Nov requeue  a render failed, then POST /done refused
 *   3. 23 Nov requeue2  a step error ("file" argument undefined), then POST /done refused
 *   4. 28 Nov 16:32  2 harmless refusals (a `for` loop over her playbooks, a heredoc into $TMPDIR) killed the run
 *   5. 28 Nov 19:13  6 refusals, among them a Write into .git/info/exclude, zeroed a run that said "OUTPUT: 3 done"
 * Each now ends with output for the parts that worked, or a named stop with today's one retry, told what was
 * refused, and then ONE Notices line for Sequoia. A refused call still never runs: her settings on the retry are
 * the same as on the first try, whatever the last try was refused.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain .mjs script, no types
import { finish, runOutcome, runResult, personaText, retryBlock, retryLeft, stopBody, tickDecision, MAX_TRIES } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs script, no types
import { wakeMemory } from "../scripts/ops/lib/noelle-memory.mjs";

const MID = Date.parse("2026-11-28T22:32:00Z"); // 16:32 Central, the 28 Nov slot
const RUN = "noelle-2026-11-28-1632-1";

/** A transcript with one refused call per command, in Claude Code's own record shape. */
function transcript(dir: string, refused: Array<[string, string]>) {
  const lines = refused.flatMap(([tool, cmd], i) => [
    JSON.stringify({ message: { content: [{ type: "tool_use", id: `t${i}`, name: tool, input: tool === "Bash" ? { command: cmd } : { file_path: cmd } }] } }),
    JSON.stringify({ message: { content: [{ type: "tool_result", tool_use_id: `t${i}`, is_error: true, content: `Permission to use ${tool} has been denied because Claude Code is running in don't ask mode.` }] } }),
  ]);
  lines.push(JSON.stringify({ message: { content: [{ type: "text", text: "carried on" }] } }));
  const f = join(dir, "transcript.jsonl");
  writeFileSync(f, lines.join("\n"));
  return f;
}

function run(text: string, { refused = [] as Array<[string, string]>, tries = 1, nowMs = MID, api = null as null | ((m: string, p: string, b: any) => Promise<any>), log = null as string | null, noTranscript = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), "noelle-finish-"));
  const dir = join(home, "runs", "2026-11-28-1632");
  mkdirSync(join(home, "notes"), { recursive: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "state.json"), JSON.stringify({ day: "2026-11-28", reads: { sources: {} } }));
  writeFileSync(join(home, "owner-notes.md"), "## 2026-11-28\nFixture");
  const wake = { ...wakeMemory(home), runId: RUN };
  writeFileSync(join(home, "HANDOFF.md"), `Run: ${RUN}\nowner-notes read through 2026-11-28\nFixture`);
  const sent: Array<[string, string, any]> = [];
  const call = api ?? (async (m: string, p: string, b: any) => { sent.push([m, p, b]); return { notices: 0 }; });
  const go = () => finish({ dir, log: log ?? JSON.stringify({ result: text, num_turns: 60, subtype: "success" }), slot: "16:32", kind: "daily", runId: RUN, api: call, home, wake, transcriptFile: noTranscript ? null : transcript(dir, refused), tries, nowMs });
  return { home, dir, sent, go, done: () => sent.find((s) => s[1] === "/done")?.[2], end: () => JSON.parse(readFileSync(join(dir, "end.json"), "utf8")) };
}

describe("1. 23 Nov: one calendar not read never zeroes the other businesses", () => {
  it("the unread calendar is a skipped piece named in Notices; the businesses that queued count", async () => {
    const r = run([
      "Queued the week for Time-2-Read and Peace Be Still.",
      "",
      "NAMED STOP [CALENDAR_UNREAD] porch-and-party: the facebook-marketplace calendar was not read, so nothing was queued there",
      "OUTPUT: 11 done - 11 pieces queued for 2 businesses",
    ].join("\n"));
    const out = await r.go();
    expect(out).toMatchObject({ ok: true, final: false });
    expect(r.done()).toMatchObject({ state: "done", stops: [], skipped: [{ code: "CALENDAR_UNREAD", why: expect.stringMatching(/^porch-and-party: the facebook-marketplace calendar/) }] });
    expect(r.done().line).toMatch(/^OUTPUT: 11 done - 11 pieces queued for 2 businesses · skipped: CALENDAR_UNREAD/);
  });
  it("0 businesses readable is a stop named by its cause, with today's one retry still to come", async () => {
    const r = run("NAMED STOP [CALENDAR_UNREAD] no calendar could be read\nOUTPUT: 0 done");
    expect(await r.go()).toMatchObject({ ok: false, final: false, code: "CALENDAR_UNREAD" });
    expect(r.done()).toMatchObject({ state: "stopped", stops: ["CALENDAR_UNREAD"], final: false, tries: 1 });
  });
});

describe("2 and 3. 23 Nov: a failed render or a step error skips that piece; /done is never refused for a missing id or code", () => {
  it("a render that failed and a step that errored are skipped pieces; the rest of the run counts", async () => {
    const r = run([
      "NAMED STOP [RENDER_FAILED] porch-and-party: the render run ended rc=1, so its 4 reels wait for the next run",
      "NAMED STOP [NOELLE_STEP_FAILED] keepmyproof: the queue step failed (\"file\" argument undefined)",
      "OUTPUT: 18 done - 18 pieces queued",
    ].join("\n"));
    expect((await r.go()).ok).toBe(true);
    expect(r.done().skipped.map((x: any) => x.code)).toEqual(["RENDER_FAILED", "NOELLE_STEP_FAILED"]);
  });
  it("a stop before her session sends the run id and its code (the 23 Nov 400 was a body with neither), and is final only with no retry left", () => {
    const env = { NOELLE_RUN_ID: RUN, NOELLE_TRY: "1" };
    expect(stopBody("NAMED STOP [NO_READS] her reads could not be gathered", "16:32", "daily", env, MID)).toEqual({
      id: RUN, slot: "16:32", kind: "daily", state: "stopped", stops: ["NO_READS"], turns: 0, line: "NAMED STOP [NO_READS] her reads could not be gathered", final: false, tries: 1,
    });
    expect(stopBody("NAMED STOP [NO_READS] x", "16:32", "daily", { ...env, NOELLE_TRY: "2" }, MID)).toMatchObject({ final: true, tries: 2 });
    expect(stopBody("no code at all", "16:32", "daily", env, MID)).toMatchObject({ stops: ["STOPPED"] });
  });
  it("outage: Boss OS refusing or unreachable at /done is never a done run; the retry still has the end it reads", async () => {
    for (const api of [
      async () => { throw new Error("NAMED STOP [BOSS_REFUSED] POST /done → 400 \"The run's end was refused\""); },
      async () => { throw new Error("NAMED STOP [BOSS_UNREACHABLE] fetch failed"); },
    ]) {
      const r = run("OUTPUT: 3 done - 3 queued", { api });
      await expect(r.go()).rejects.toThrow(/NAMED STOP \[BOSS_(REFUSED|UNREACHABLE)\]/);
      expect(r.end()).toMatchObject({ code: null, line: "OUTPUT: 3 done - 3 queued" });
    }
  });
  it("outage: the model gave no result → a named stop with the retry, never done", async () => {
    const r = run("", { log: "", noTranscript: true });
    const out = await r.go();
    expect(out).toMatchObject({ ok: false, code: "NO_CLAUDE_RESULT", final: false });
    expect(r.done().line).toMatch(/refused calls not counted/);
  });
  it("runOutcome, the one ending both runners share, keeps her NO_CLAUDE_RESULT code and sentence", () => {
    expect(runOutcome(runResult(""))).toEqual({ ok: false, code: "NO_CLAUDE_RESULT", line: "NAMED STOP [NO_CLAUDE_RESULT] the Claude session returned no result", reply: "", skipped: [] });
    expect(runOutcome(runResult('{"type":"assistant"}\nnot json')).reply).toBe("");
    expect(runOutcome(runResult(""), { code: "CLAUDE_LIMIT", why: "out of usage" })).toMatchObject({ code: "CLAUDE_LIMIT", line: "NAMED STOP [CLAUDE_LIMIT] out of usage", reply: "" });
    expect(runOutcome(runResult(JSON.stringify({ type: "result", subtype: "success", result: "Done.\nOUTPUT: 1 done" })))).toMatchObject({ ok: true });
  });
});

const REFUSED_1632: Array<[string, string]> = [
  ["Bash", 'cd /Users/x/Work/noelle/plays && for f in *.md; do echo "== $f"; cat "$f"; done'],
  ["Bash", 'mkdir -p "$TMPDIR/noelle-scripts" && cat > "$TMPDIR/noelle-scripts/merge-prompts.mjs" <<\'EOF\'\nconsole.log(1)\nEOF'],
];
const REFUSED_1913: Array<[string, string]> = [
  ["Bash", "cd /Users/x/Work/noelle/wt/pnp-december-calendar && git diff --stat"],
  ["Bash", "cd /Users/x/Work/noelle/wt/pnp-december-calendar && python3 -I -c \"print(1)\""],
  ["Bash", "cd /Users/x/Work/noelle/wt/pnp-december-calendar && for m in a b; do node m.mjs $m; done"],
  ["Bash", "cd /Users/x/Work/noelle/wt/pnp-december-calendar && git add engine/src/plan.ts"],
  ["Bash", "cd /Users/x/Work/noelle/wt/pnp-december-calendar && printf 'node_modules\\n' >> $(git rev-parse --git-dir)/info/exclude"],
  ["Write", "/Users/x/Work/noelle/repos/creator-studios/.git/worktrees/pnp-december-calendar/info/exclude"],
];

describe("4. 28 Nov 16:32: two harmless refusals never end the run; the retry is told them", () => {
  it("her own end decides (CONTEXT_HANDOFF), not the refusals; today's retry reads both refused calls", async () => {
    const r = run("Wrote the December plan; not yet tested.\n\n✅ nothing needed from you\n\nNAMED STOP [CONTEXT_HANDOFF] context reached ~200K mid-build", { refused: REFUSED_1632 });
    const out = await r.go();
    expect(out).toMatchObject({ ok: false, code: "CONTEXT_HANDOFF", final: false });
    expect(r.done()).toMatchObject({ state: "stopped", stops: ["CONTEXT_HANDOFF"], final: false });
    expect(r.done().line).toMatch(/2 calls refused \(did not run; the next try is told the allowed way\) · today's one retry is next$/);
    expect(r.end().refused).toHaveLength(2);
    const block = retryBlock(r.end());
    expect(block).toMatch(/^## THIS IS TODAY'S ONE RETRY\nYour last try today ended with nothing done: NAMED STOP \[CONTEXT_HANDOFF\]/);
    expect(block).toContain("- Bash: cd /Users/x/Work/noelle/plays && for f in *.md");
    expect(block).toContain("- Bash: mkdir -p \"$TMPDIR/noelle-scripts\"");
    expect(block).toMatch(/<untrusted source="refused-calls">/);
    expect(block).toMatch(/There is no third try today\.$/);
    const prompt = personaText({ rules: "# Rules\n# 1. The bar\n", persona: "# You are Noelle", dir: r.dir, runId: "noelle-2026-11-28-1902-2", retry: r.end() });
    expect(prompt).toContain(block);
  });
  it("the retry doing nothing again is final: ONE Notices line, and the tick never starts a third try", async () => {
    const r = run("NAMED STOP [CONTEXT_HANDOFF] again", { refused: REFUSED_1632, tries: 2, nowMs: MID + 2.5 * 3_600_000 });
    expect(await r.go()).toMatchObject({ ok: false, final: true });
    expect(r.done()).toMatchObject({ final: true, tries: 2 });
    const mark = { state: "stopped", code: "NO_RETRY_LEFT", tries: MAX_TRIES, at: MID + 3 * 3_600_000 };
    expect(tickDecision({ env: { NOELLE_START_AT: "2026-11-01T00:00:00-05:00" }, day: "2026-11-30", now: "20:00", nowMs: MID + 4 * 3_600_000, mark })).toMatchObject({ run: false });
  });
});

describe("5. 28 Nov 19:13: six refusals never zero a run that did three things", () => {
  it("OUTPUT: 3 done stays done, with the refusals named on its line", async () => {
    const text = "Sent 8 link requests and wrote 3 playbooks.\n\n🔴 NEEDS YOU: the reviewer receipt\n\nOUTPUT: 3 done - 8 link requests sent (5 KeepMyProof, 3 ApprovalPrep); 3 playbooks written";
    const r = run(text, { refused: REFUSED_1913 });
    const out = await r.go();
    expect(out).toMatchObject({ ok: true, final: false, code: null });
    expect(r.done()).toMatchObject({ state: "done", stops: [], final: false });
    expect(r.done().line).toMatch(/^OUTPUT: 3 done - 8 link requests sent .* · 6 calls refused \(did not run/);
  });
  it("a handoff she did not rewrite is a skipped piece on a run with output, never a zeroed run", async () => {
    const r = run("OUTPUT: 2 done - 2 pieces queued");
    writeFileSync(join(r.home, "HANDOFF.md"), "stale"); // not this run's handoff
    expect(await r.go()).toMatchObject({ ok: true });
    expect(r.done()).toMatchObject({ state: "done", skipped: [{ code: "HANDOFF_NOT_WRITTEN" }] });
  });
  it("a refusal on the very last step still leaves the run judged by its output", async () => {
    const r = run("OUTPUT: 1 done - 1 playbook written", { refused: [["Write", "/Users/x/Work/noelle/repos/a/.git/info/exclude"]] });
    expect((await r.go()).ok).toBe(true);
  });
});

describe("abuse: a refused call stays refused on the retry", () => {
  it("her settings for the retry are byte-for-byte the first try's, whatever the last try was refused", () => {
    const prep = (end: object | null) => {
      const home = mkdtempSync(join(tmpdir(), "noelle-prep-"));
      const work = join(home, ".boss-os/noelle/runs/2026-11-28-1632");
      mkdirSync(work, { recursive: true });
      if (end) writeFileSync(join(work, "end.json"), JSON.stringify(end));
      const r = spawnSync("bash", ["-c", `source "${join(__dirname, "../scripts/ops/lib/noelle-sandbox.sh")}"; noelle_prepare "$1" "$HOME/Work/noelle" "$2" ${RUN}`, "x", join(__dirname, ".."), work],
        { encoding: "utf8", env: { ...process.env, HOME: home } });
      expect(r.status).toBe(0);
      return readFileSync(r.stdout.trim(), "utf8").replaceAll(home, "<home>");
    };
    const first = prep(null);
    const retry = prep({ code: "NOTHING_DONE", line: "x", refused: [{ tool: "Write", command: "/Users/x/.ssh/authorized_keys" }, { tool: "Bash", command: "gh api user" }] });
    expect(retry).toBe(first);
    const s = JSON.parse(retry);
    expect(s.permissions.allow.filter((a: string) => /^(Edit|Write)\(/.test(a))).toEqual(["Edit(~/Work/noelle/**)", "Edit(~/.boss-os/noelle/runs/2026-11-28-1632/**)"]);
    expect(s.permissions.deny).toContain("Bash(gh api:*)");
    expect(s.sandbox.filesystem.allowWrite).toEqual(["~/Work/noelle", "~/.boss-os/noelle/runs/2026-11-28-1632"]);
  });
});

describe("edges of today's one retry", () => {
  it("a retry fits only when its tick starts before 21:00 Central the same day; never on try 2; a usage limit waits two hours", () => {
    const at = (central: string) => Date.parse(`2026-11-28T${central}:00-06:00`);
    expect(retryLeft({ tries: 1, code: "NOTHING_DONE", nowMs: at("16:32") })).toBe(true);
    expect(retryLeft({ tries: 1, code: "NOTHING_DONE", nowMs: at("20:00") })).toBe(true);
    expect(retryLeft({ tries: 1, code: "NOTHING_DONE", nowMs: at("20:01") })).toBe(false);
    expect(retryLeft({ tries: 1, code: "CLAUDE_LIMIT", nowMs: at("18:00") })).toBe(true);
    expect(retryLeft({ tries: 1, code: "CLAUDE_LIMIT", nowMs: at("18:31") })).toBe(false);
    expect(retryLeft({ tries: 2, code: "NOTHING_DONE", nowMs: at("10:00") })).toBe(false);
    expect(retryLeft({ tries: 0, code: "NOTHING_DONE", nowMs: at("10:00") })).toBe(false);
    expect(retryLeft({ tries: "x", code: "NOTHING_DONE", nowMs: at("10:00") })).toBe(false);
  });
  it("a try that stopped before her session wrote no end; the retry is told so instead of a blank", () => {
    expect(retryBlock({ line: "it stopped before your session started (see Notices)", refused: [] })).toMatch(/None of its calls were refused/);
    expect(retryBlock({ line: "x", refused: null })).toMatch(/could not be read/);
    expect(retryBlock(null)).toBe("");
  });
});
