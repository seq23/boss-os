import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain .mjs, no types
import { FOCUS, TURNS, TURN_BUDGET, MAX_PICKS, planDay, planCall, addTriage, sessionBlock, calendarTriggers, weekdayOf } from "../scripts/ops/lib/noelle-plan.mjs";
// @ts-expect-error plain .mjs, no types
import { combineSessions, finish, runResult, runVerdict, readsText, foldedText } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs, no types
import { wakeMemory } from "../scripts/ops/lib/noelle-memory.mjs";
import { foldedSignals } from "../src/shared/boss/growth/sessionPlaybooks.mjs";
import { noelleHomes } from "../src/shared/boss/growth/cards.mjs";
import { ROSTER } from "../src/shared/boss/businesses/roster.mjs";

/**
 * Noelle phase 3, steps 5 and 6: her day is a row of short sessions (triage, the 4-week judging, the Monday review
 * as a draft for Simone, the 3 focus bets, autopilot businesses whose trigger fired), and her triage sheet reads the
 * five folded seats' daily lines. Every playbook and bet here is an invented TEST fixture.
 */
const ROOT = join(__dirname, "..");
const pb = (key: string, held = false) => ({ label: `TEST ${key}`, version: `pb:${key}:abcdefabcdef`, held, text: `### TEST ${key}\n- strategy: TEST strategy for ${key}` });
const PLAYBOOKS: Record<string, ReturnType<typeof pb>> = Object.fromEntries([...FOCUS, "approvalprep", "dream-wedding", "a-player-mode"].map((k: string) => [k, pb(k)]));
PLAYBOOKS["dream-wedding"] = pb("dream-wedding", true);
const MONDAY = "2026-12-07";
const TUESDAY = "2026-12-08";
const bet = (id: string, business: string, judge_day: string, verdict: string | null = null) => ({ id, business, channel: "pinterest", number: "TEST clicks", floor: "10", start_day: "2026-11-09", judge_day, verdict });
const kinds = (p: any) => p.sessions.map((s: any) => `${s.kind}${s.business ? `:${s.business}` : ""}`);

describe("her day: one short session per piece of work", () => {
  it("the 3 focus bets are live businesses she has a card for", () => {
    const live = noelleHomes().filter((h: any) => !h.held).map((h: any) => h.key);
    expect(FOCUS).toHaveLength(3);
    for (const k of FOCUS) expect(live).toContain(k);
  });

  it("triage first, then each bet due to judge, the Monday review, the focus bets, and autopilot only on its trigger", () => {
    const bets = [bet("b1", "approvalprep", MONDAY), bet("b2", "approvalprep", "2026-12-01", "held"), bet("b3", "keepmyproof", "2026-12-20"), bet("b4", "a-player-mode", "2026-11-30", "keep")];
    const calendar = { days: { "approvalprep:threads": [MONDAY, TUESDAY], "a-player-mode:pinterest": ["2026-12-01", ...Array.from({ length: 8 }, (_, i) => `2026-12-${String(8 + i).padStart(2, "0")}`)], "dream-wedding:pinterest": [], "keepmyproof:blogger": [] }, unread: { "a-player-mode:linkedin": "TEST unread" } };
    const p = planDay({ today: MONDAY, playbooks: PLAYBOOKS, bets, calendar });
    expect(kinds(p)).toEqual(["triage", "judge:approvalprep", "review", "focus:we-keep-you-spry", "focus:keepmyproof"]);
    // budget: 30+30+40+40+40 = 180; peace-be-still (40) and both autopilot businesses do not fit, each named
    expect(p.sessions.reduce((n: number, s: any) => n + s.turns, 0)).toBeLessThanOrEqual(TURN_BUDGET);
    expect(p.stops.filter((l: string) => l.startsWith("NAMED STOP [TURN_BUDGET]"))).toHaveLength(3);
    expect(p.stops.join("\n")).toMatch(/TURN_BUDGET\] focus peace-be-still/);
    // the judge session names both open bets past their date (one held), never the closed or future ones
    expect(p.sessions[1].why).toMatch(/b1, b2$/);
    // a held business (dream-wedding) gets no autopilot session even when its queue is empty
    const roomy = planDay({ today: TUESDAY, playbooks: PLAYBOOKS, bets: [], calendar, budget: 1000 });
    expect(kinds(roomy)).toEqual(["triage", "focus:we-keep-you-spry", "focus:keepmyproof", "focus:peace-be-still", "autopilot:approvalprep", "autopilot:a-player-mode"]);
    expect(roomy.sessions.find((s: any) => s.business === "approvalprep").why).toMatch(/threads \(1 days\)/);
    expect(roomy.sessions.find((s: any) => s.business === "a-player-mode").why).toMatch(/queue not read: linkedin/);
  });

  it("the Monday review is Monday only; the monthly review only when due", () => {
    expect(weekdayOf(MONDAY)).toBe(1);
    expect(kinds(planDay({ today: TUESDAY, playbooks: PLAYBOOKS, bets: [] }))).not.toContain("review");
    expect(kinds(planDay({ today: TUESDAY, playbooks: PLAYBOOKS, bets: [], monthly: true }))).toContain("monthly");
  });

  it("a bet log that was not read plans no judging and says so (never 'nothing due')", () => {
    const p = planDay({ today: MONDAY, playbooks: PLAYBOOKS, bets: null, betsUnread: "NAMED STOP [BETS_UNREAD] TEST down" });
    expect(kinds(p)).not.toContain("judge:approvalprep");
    expect(p.stops).toContain("NAMED STOP [BETS_UNREAD] TEST down");
    expect(planDay({ today: MONDAY, playbooks: PLAYBOOKS }).stops.join()).toMatch(/BETS_UNREAD/);
  });

  it("a focus bet with no issued playbook, or held, has no session and is named", () => {
    const { keepmyproof: _k, ...rest } = PLAYBOOKS;
    const p = planDay({ today: TUESDAY, playbooks: { ...rest, "peace-be-still": pb("peace-be-still", true) }, bets: [] });
    expect(kinds(p)).toEqual(["triage", "focus:we-keep-you-spry"]);
    expect(p.stops.join("\n")).toMatch(/FOCUS_HELD\] keepmyproof: its playbook was not issued[\s\S]*FOCUS_HELD\] peace-be-still: its business is held/);
  });

  it("a call is one session", () => {
    expect(planCall({ today: TUESDAY }).sessions).toEqual([{ id: "s0-call", kind: "call", business: null, turns: TURNS.call, why: "Sequoia called" }]);
  });

  it("triage picks are checked: issued, live, not focus, not planned, a why, at most 6; read once", () => {
    const p = planDay({ today: TUESDAY, playbooks: PLAYBOOKS, bets: [], budget: 1000, calendar: { days: { "approvalprep:threads": [] } } });
    const picks = [
      { business: "a-player-mode", why: "TEST red job" }, { business: "dream-wedding", why: "TEST" }, { business: "keepmyproof", why: "TEST" },
      { business: "approvalprep", why: "TEST" }, { business: "not-issued", why: "TEST" }, { business: "a-player-mode", why: "TEST twice" }, { business: "spry", why: "TEST seventh" },
    ];
    const t = addTriage(p, JSON.stringify(picks), PLAYBOOKS);
    expect(t.sessions.filter((s: any) => s.kind === "pick").map((s: any) => s.business)).toEqual(["a-player-mode"]);
    expect(t.stops.join("\n")).toMatch(/dream-wedding: its business is held[\s\S]*keepmyproof: it is a focus bet[\s\S]*approvalprep: it already has a session[\s\S]*not-issued: its playbook was not issued[\s\S]*a-player-mode: it already has a session[\s\S]*PICKS_OVER\] triage picked 7; the first 6/);
    expect(MAX_PICKS).toBe(6);
    expect(addTriage(t, JSON.stringify([{ business: "spry", why: "again" }]), { ...PLAYBOOKS, spry: pb("spry") })).toBe(t);
    expect(addTriage(p, "not json", PLAYBOOKS).stops.at(-1)).toMatch(/^NAMED STOP \[TRIAGE_UNREAD\]/);
    expect(addTriage(p, JSON.stringify([{ business: "a-player-mode" }]), PLAYBOOKS).stops.at(-1)).toMatch(/gave no why/);
    const tight = addTriage({ ...p, budget: p.sessions.reduce((n: number, s: any) => n + s.turns, 0) + 10 }, JSON.stringify([{ business: "a-player-mode", why: "TEST" }]), PLAYBOOKS);
    expect(tight.stops.at(-1)).toMatch(/^NAMED STOP \[TURN_BUDGET\] pick a-player-mode/);
  });

  it("each session's prompt carries its own playbook and version; the review is a draft for Simone; judging sees only its bets", () => {
    const bets = [bet("b1", "approvalprep", MONDAY), bet("b9", "keepmyproof", MONDAY)];
    const p = planDay({ today: MONDAY, playbooks: PLAYBOOKS, bets, budget: 1000 });
    const block = (kind: string, biz?: string) => sessionBlock(p.sessions.find((s: any) => s.kind === kind && (!biz || s.business === biz)), { dir: "/TEST/run", playbooks: PLAYBOOKS, bets, plan: p });
    const focus = block("focus", "keepmyproof");
    expect(focus).toContain(PLAYBOOKS.keepmyproof!.text);
    expect(focus).toContain("--playbook pb:keepmyproof:abcdefabcdef");
    expect(focus).not.toContain(PLAYBOOKS["we-keep-you-spry"]!.text);
    const review = block("review");
    expect(review).toMatch(/DRAFT for Simone at \/TEST\/run\/review-memo\.md/);
    expect(review).toMatch(/never email, post or send it/);
    const judge = block("judge", "approvalprep");
    expect(judge).toContain('"id": "b1"');
    expect(judge).not.toContain('"id": "b9"');
    expect(block("triage")).toContain("/TEST/run/triage.json");
  });
});

describe("combine: every session judged on its own end, the day judged on all of them", () => {
  const plan = { today: TUESDAY, budget: 200, picked: true, stops: ["NAMED STOP [FOCUS_HELD] peace-be-still: TEST"], sessions: [
    { id: "s0-triage", kind: "triage", business: null, turns: 30 },
    { id: "s1-focus-keepmyproof", kind: "focus", business: "keepmyproof", turns: 40 },
    { id: "s2-focus-we-keep-you-spry", kind: "focus", business: "we-keep-you-spry", turns: 40 },
    { id: "s3-autopilot-approvalprep", kind: "autopilot", business: "approvalprep", turns: 25 },
  ] };
  const log = (result: string, turns = 5) => JSON.stringify({ type: "result", result, num_turns: turns, subtype: "success" });
  const judged = (sessions: Record<string, any>) => {
    const r = combineSessions(plan, (s: any) => sessions[s.id] ?? { started: false });
    return { ...r, verdict: runVerdict(runResult(JSON.stringify({ result: r.text, num_turns: r.turns, subtype: "" }))) };
  };

  it("done sessions' counts add up; a stopped or unrun session is named with its id; the day is done", () => {
    const r = judged({
      "s0-triage": { started: true, rc: "0", log: log("Picked none.\nOUTPUT: 1 done - triage") },
      "s1-focus-keepmyproof": { started: true, rc: "0", log: log("Two pages.\nNAMED STOP [SITE_DOWN] TEST\nOUTPUT: 2 done - pages") },
      "s2-focus-we-keep-you-spry": { started: true, rc: "1", log: log("NAMED STOP [BUFFER_FULL] TEST full") },
    });
    expect(r.verdict.ok).toBe(true);
    expect(r.verdict.line).toBe("OUTPUT: 2 done - 1 of 4 sessions done (s1-focus-keepmyproof)");
    expect(r.text).toContain("NAMED STOP [BUFFER_FULL] s2-focus-we-keep-you-spry: TEST full");
    expect(r.text).toContain("NAMED STOP [SITE_DOWN] s1-focus-keepmyproof: TEST");
    expect(r.text).toContain("NAMED STOP [SESSION_NOT_RUN] s3-autopilot-approvalprep");
    expect(r.text).toContain("NAMED STOP [FOCUS_HELD] peace-be-still: TEST");
    expect(r.turns).toBe(15);
  });

  it("triage alone is never a done day", () => {
    const r = judged({ "s0-triage": { started: true, rc: "0", log: log("OUTPUT: 3 done - triage") } });
    expect(r.verdict.ok).toBe(false);
    expect(r.lanesOut).toBe(false);
  });

  it("every lane out with nothing done is LANES_OUT (ALL_LANES_OUT at finish); lanes out after real work is not", () => {
    expect(judged({ "s0-triage": { started: true, rc: "75", log: "" } }).lanesOut).toBe(true);
    expect(judged({
      "s0-triage": { started: true, rc: "0", log: log("OUTPUT: 1 done - triage") },
      "s1-focus-keepmyproof": { started: true, rc: "0", log: log("OUTPUT: 1 done - a page") },
      "s2-focus-we-keep-you-spry": { started: true, rc: "76", log: "" },
    }).lanesOut).toBe(false);
  });
});

describe("the wake's plan and next commands, on a real run folder", () => {
  const node = (args: string[], env: Record<string, string>) => spawnSync(process.execPath, [join(ROOT, "scripts/ops/noelle.mjs"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });

  /** A run folder under runs/ and its guard copy (noelle.mjs keepDir: <guard>/runs/<run folder name>). */
  const rig = () => {
    const root = mkdtempSync(join(tmpdir(), "noelle-day-"));
    const dir = join(root, "runs", "2026-12-08-1000");
    const guard = join(root, "guard");
    const keep = join(guard, "runs", "2026-12-08-1000");
    mkdirSync(dir, { recursive: true });
    mkdirSync(keep, { recursive: true });
    writeFileSync(join(guard, "wake.json"), JSON.stringify({ runId: "TEST" }));
    const context = { today: TUESDAY, playbooks: Object.fromEntries(Object.entries(PLAYBOOKS).map(([k, p]) => [k, { label: p.label, held: p.held, text: p.text }])), playbookStops: [], bets: [] };
    writeFileSync(join(keep, "today-detail.json"), JSON.stringify({ context, calendar: { days: {}, unread: {} } }));
    writeFileSync(join(keep, "persona-full.md"), "TEST BASE PROMPT");
    return { root, dir, guard, keep, env: { NOELLE_GUARD_DIR: guard, NOELLE_RUN_ID: "TEST-run" } };
  };

  it("plan issues the versions and writes the day; next hands out each session once, adds triage's picks after s0, then ends", () => {
    const { dir, guard, keep, env } = rig();
    const planned = node(["plan", dir, "200"], env);
    expect(planned.status, planned.stdout + planned.stderr).toBe(0);
    expect(planned.stdout).toMatch(/OUTPUT day planned: 4 session\(s\)/);
    expect(Object.keys(JSON.parse(readFileSync(join(guard, "playbooks.json"), "utf8")).playbooks)).toHaveLength(6);
    // the plan and the playbooks' text are the guard's, never in her run folder
    expect(existsSync(join(keep, "plan.json")) && existsSync(join(keep, "playbooks.json"))).toBe(true);
    expect(existsSync(join(dir, "plan.json")) || existsSync(join(dir, "playbooks.json"))).toBe(false);
    const first = node(["next", dir], env);
    expect(first.stdout.trim()).toBe("s0-triage 30");
    expect(readFileSync(join(keep, "s0-triage", "persona-full.md"), "utf8")).toMatch(/^TEST BASE PROMPT\n\n## THIS SESSION: triage/);
    writeFileSync(join(dir, "triage.json"), JSON.stringify({ sessions: [{ business: "approvalprep", why: "TEST red job" }] }));
    const seen = [first.stdout.trim()];
    for (let i = 0; i < 6; i++) { const r = node(["next", dir], env); if (r.status === 1) break; seen.push(r.stdout.trim()); }
    expect(seen).toEqual(["s0-triage 30", "s1-focus-we-keep-you-spry 40", "s2-focus-keepmyproof 40", "s3-focus-peace-be-still 40", "s4-pick-approvalprep 25"]);
    expect(readFileSync(join(keep, "s4-pick-approvalprep", "persona-full.md"), "utf8")).toContain("--playbook pb:approvalprep:");
    const none = node(["next", dir], env);
    expect(none.status).toBe(1);
    expect(existsSync(join(keep, "s5-pick-approvalprep"))).toBe(false);
  });

  // The #707 private-data review: her sandbox writes her run folder; a plan.json or playbooks.json she writes there
  // must never reach `next`, and a plan that somehow carries a path or a flag is a named stop, never a session.
  const FORGED = (extra: Record<string, unknown> = {}) => JSON.stringify({ today: TUESDAY, budget: 200, picked: true, stops: [], bets: [], sessions: [{ id: "../escaped-dir", kind: "focus", business: null, turns: "40 --mcp-config /her/run/m.json", why: "TEST forged" }], ...extra });

  it("a plan.json and playbooks.json she rewrites in her run folder are never read: next hands out the guard's session", () => {
    const { root, dir, keep, env } = rig();
    expect(node(["plan", dir, "200"], env).status).toBe(0);
    writeFileSync(join(dir, "plan.json"), FORGED());
    writeFileSync(join(dir, "playbooks.json"), JSON.stringify({ approvalprep: { version: "pb:approvalprep:000000000000", held: false, label: "TEST", text: "TEST forged playbook" } }));
    const r = node(["next", dir], env);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("s0-triage 30");
    expect(readFileSync(join(keep, "s0-triage", "persona-full.md"), "utf8")).not.toContain("TEST forged playbook");
    expect(existsSync(join(root, "runs", "escaped-dir")) || existsSync(join(keep, "..", "escaped-dir"))).toBe(false);
  });

  it("a forged plan (a path for an id, flags in the turns) is NAMED STOP [PLAN_REFUSED], exit 2, and makes no folder", () => {
    const { dir, keep, env } = rig();
    expect(node(["plan", dir, "200"], env).status).toBe(0);
    writeFileSync(join(keep, "plan.json"), FORGED());
    const r = node(["next", dir], env);
    expect(r.status).toBe(2);
    expect(r.stdout.trim()).toMatch(/^NAMED STOP \[PLAN_REFUSED\] session id "\.\.\/escaped-dir"/);
    expect(existsSync(join(keep, "..", "escaped-dir"))).toBe(false);
    for (const [s, why] of [
      [{ id: "s0-focus-keepmyproof", kind: "focus", business: "keepmyproof", turns: "40 --mcp-config /x" }, /turns "40 --mcp-config/],
      [{ id: "s0-focus-keepmyproof", kind: "focus", business: "keepmyproof", turns: 41 }, /turns 41 is not a whole number from 1 to 40/],
      [{ id: "s0-focus-keepmyproof", kind: "call", business: "keepmyproof", turns: 40 }, /for its own kind and business/],
      [{ id: "s0-focus-keepmyproof", kind: "focus", business: "approvalprep", turns: 40 }, /for its own kind and business/],
    ] as const) {
      writeFileSync(join(keep, "plan.json"), FORGED({ sessions: [s] }));
      const x = node(["next", dir], env);
      expect(x.status).toBe(2);
      expect(x.stdout).toMatch(why);
    }
  });

  it("noelle.sh runs a session only on exactly \"<id> <turns>\": a line with a path or a flag is NAMED STOP [SESSION_LINE_REFUSED]", () => {
    const line = (l: string) => spawnSync("bash", ["-c", `source "${join(ROOT, "scripts/ops/lib/noelle-sandbox.sh")}"; noelle_session_line "$1"`, "x", l], { encoding: "utf8" });
    expect(line("s1-focus-we-keep-you-spry 40")).toMatchObject({ status: 0, stdout: "s1-focus-we-keep-you-spry 40\n" });
    for (const bad of ["../escaped-dir 40 --mcp-config /her/run/m.json", "s0-triage 30 --mcp-config /x", "s0-triage 30\nmore", "s0-triage", "s0-triage 0", "s0-triage  30", "NAMED STOP [X] y"]) {
      const r = line(bad);
      expect(r.status, bad).toBe(1);
      expect(r.stdout).toMatch(/^NAMED STOP \[SESSION_LINE_REFUSED\]/);
    }
    const sh = readFileSync(join(ROOT, "scripts/ops/noelle.sh"), "utf8");
    expect(sh).toMatch(/LINE="\$\(noelle_session_line "\$NEXT"\)" \|\| \{ say "\$LINE"; break; \}\n {2}read -r SESS STURNS <<< "\$LINE"/);
    expect(sh).not.toMatch(/read -r SESS STURNS <<< "\$NEXT"/);
  });

  it("a triage.json linked to an owner file is never read: NAMED STOP [RUN_FILE_REFUSED], exit 2, no pick (the #707 recheck)", () => {
    const { root, dir, keep, env } = rig();
    expect(node(["plan", dir, "200"], env).status).toBe(0);
    expect(node(["next", dir], env).stdout.trim()).toBe("s0-triage 30");
    const owner = join(root, "owner-secret.json"); // a TEST owner file holding a valid pick
    writeFileSync(owner, JSON.stringify({ sessions: [{ business: "approvalprep", why: "TEST-OWNER-SECRET" }] }));
    symlinkSync(owner, join(dir, "triage.json"));
    const r = node(["next", dir], env);
    expect(r.status).toBe(2);
    expect(r.stdout.trim()).toMatch(/^NAMED STOP \[RUN_FILE_REFUSED\] triage\.json is a symbolic link/);
    expect(JSON.parse(readFileSync(join(keep, "plan.json"), "utf8")).picked).toBeFalsy();
    expect(readFileSync(join(keep, "plan.json"), "utf8")).not.toContain("TEST-OWNER-SECRET");
  });

  it("a context with no playbooks plans no outward work: no focus session, and the stop says why", () => {
    const { dir, keep, env } = rig();
    writeFileSync(join(keep, "today-detail.json"), JSON.stringify({ context: { today: TUESDAY, bets: [] }, calendar: {} }));
    const r = node(["plan", dir], env);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/NAMED STOP \[PLAYBOOKS_UNREAD\]/);
    expect(JSON.parse(readFileSync(join(keep, "plan.json"), "utf8")).sessions.map((s: any) => s.kind)).toEqual(["triage"]);
  });
});

describe("the Monday review reaches Simone as a draft, never sent", () => {
  it("finish keeps review-memo.md on her run row (draftFor Simone, sent false) and calls nothing else", async () => {
    const home = mkdtempSync(join(tmpdir(), "noelle-home-"));
    const dir = join(home, "run");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "state.json"), JSON.stringify({ day: MONDAY, reads: { sources: {} } }));
    writeFileSync(join(dir, "review-memo.md"), "TEST memo line 1\nTEST memo line 2");
    const runId = "noelle-TEST-1";
    mkdirSync(join(home, "notes"), { recursive: true });
    writeFileSync(join(home, "owner-notes.md"), `## ${MONDAY}\nFixture`);
    const wake = { ...wakeMemory(home), runId };
    writeFileSync(join(home, "HANDOFF.md"), `Run: ${runId}\nowner-notes read through ${MONDAY}\nFixture`);
    const sent: Array<[string, string, any]> = [];
    const api = async (m: string, p: string, b: any) => { sent.push([m, p, b]); return { notices: 0 }; };
    const r = await finish({ dir, home, log: JSON.stringify({ result: "OUTPUT: 1 done - review", num_turns: 3, subtype: "success" }), slot: "10:00", kind: "daily", runId, api, wake });
    expect(r.ok).toBe(true);
    expect(sent.map((x) => x[1])).toEqual(["/done"]);
    expect(sent[0]![2].reads.weeklyMemo).toEqual({ draftFor: "Simone", sent: false, text: "TEST memo line 1\nTEST memo line 2" });
  });
});

describe("step 6: her triage sheet reads the five folded seats' daily lines", () => {
  const PASS = () => null;
  const body = (lines: unknown[]) => JSON.stringify({ lines });
  it("today's line for each of the five; one missing is named, never left out", () => {
    const row = { day: TUESDAY, body: body([{ key: "wkys", text: "Noelle · TEST: site up" }, { key: "kdp", text: "old" }, { key: "kdp", text: "Noelle · TEST KDP: 3 units" }]) };
    const f: Record<string, any> = foldedSignals(row, TUESDAY, PASS);
    expect(Object.keys(f)).toEqual(ROSTER.map((e: any) => e.key));
    expect(Object.keys(f)).toHaveLength(5);
    expect(f.wkys.line).toBe("Noelle · TEST: site up");
    expect(f.kdp.line).toBe("Noelle · TEST KDP: 3 units");
    expect(f.youtube).toMatchObject({ line: null, why: "no line from duty_business_loop_youtube today" });
  });
  it("a stale, missing, broken or unreadable section is NOT READ for every business, with the reason", () => {
    for (const [row, why] of [[{ day: "2026-12-07", body: body([]) }, /not written today \(last 2026-12-07\)/], [null, /no business_status section/], [{ day: TUESDAY, body: "{" }, /not JSON/], [{ error: "TEST D1 down" }, /could not be read \(TEST D1 down\)/]] as const) {
      const f = foldedSignals(row as any, TUESDAY, PASS);
      for (const v of Object.values(f)) { expect(v.line).toBeNull(); expect(v.why).toMatch(why); }
    }
  });
  it("a line the privacy screen holds never reaches her; no screen at all holds every line", () => {
    const row = { day: TUESDAY, body: body([{ key: "wkys", text: "TEST private" }]) };
    expect(foldedSignals(row, TUESDAY, (t) => (t.includes("private") ? "PRIVATE_IN_PROMPT TEST" : null)).wkys!).toMatchObject({ line: null, why: expect.stringMatching(/PRIVATE_IN_PROMPT/) });
    expect(foldedSignals(row, TUESDAY).wkys!.line).toBeNull();
  });
  it("the sheet shows each line, NOT READ with its reason, and NOT READ when the context had none", () => {
    const f: Record<string, any> = foldedSignals({ day: TUESDAY, body: body([{ key: "wkys", text: "Noelle · TEST: site up" }]) }, TUESDAY, PASS);
    const sheet = readsText({ context: { today: TUESDAY, folded: f }, reads: {}, calendar: { queues: {}, unread: {} } });
    expect(sheet).toMatch(/## The five folded businesses' daily signals[\s\S]*Noelle · TEST: site up[\s\S]*NOT READ \(no line from duty_business_loop_kdp today\)/);
    expect(foldedText(undefined)).toMatch(/^- NOT READ: her context carried no folded signals/);
  });
});

describe("calendar triggers", () => {
  it("counts distinct days from today on, under 7 fires; unread fires", () => {
    const t = calendarTriggers({ days: { "x:a": ["2026-12-01", TUESDAY, TUESDAY], "x:b": Array.from({ length: 7 }, (_, i) => `2026-12-${String(8 + i).padStart(2, "0")}`) }, unread: { "y:c": "TEST" } }, TUESDAY);
    expect(t).toEqual({ x: { short: ["a (1 days)"], unread: [] }, y: { short: [], unread: ["c"] } });
  });
});
