// Constance's monthly legal watch (scripts/ops/legal-watch.mjs, duty_legal_watch, migration 0406).
// The brain below is invented: rule ids and words are made up, never the real risk brain.
import { describe, expect, it } from "vitest";
import {
  ruleRows, countsTable, withCounts, gapsByArea, calendarDue, readAnswer, withQuestions, loopBodies, run, CLAUDE_ONLY, MODEL, KIND,
} from "../scripts/ops/legal-watch.mjs";
import { chainFor } from "../src/shared/models/chains.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { isBossRoute } from "../src/worker/bossMount";
import { INTAKE_PATH } from "../src/worker/boss/routes/openLoops";

const BRAIN = [
  "# Risk",
  "",
  "## 1. Securities (SEC)",
  "| ID | Rule | Law | Where | Enforced by | Status |",
  "|---|---|---|---|---|---|",
  "| R-SEC-01 | A rule | law | all | `x.js` | enforced |",
  "| R-SEC-02 | B rule | law | all | none | gap |",
  "| R-SEC-03 | C rule | law | all | judgment | judgment |",
  "## 2. Email (EML)",
  "| R-EML-01 | D rule | law | all | none | gap |",
  "| R-EML-02 | E rule | law | all | none | retired |",
  "## 3. AI (AI)",
  "| R-AI-01 | F rule | law | all | `y.ts` | enforced |",
  "",
  "## Counts (checked 1 Nov 2026)",
  "| Area | Rules | Enforced | Judgment | Gap |",
  "|---|---|---|---|---|",
  "| SEC | 9 | 9 | 0 | 0 |",
  "",
  "A rule enforced in one place and open in another counts as a gap.",
  "",
  "## Questions for a lawyer / compliance officer",
  "1. An old question?",
  "",
  "## Legal calendar",
  "- 2026-12-20 — Overdue filing",
  "- 2027-01-15 — Inside the window",
  "- 2027-01-16 — Just outside the window",
  "",
].join("\n");

const TODAY_MS = Date.parse("2026-12-01T18:00:00Z"); // 1 Dec 2026, Central
const TODAY = "2026-12-01";

describe("the risk brain is re-counted by code", () => {
  it("reads every rule row with its area and status, retired kept apart", () => {
    const rows = ruleRows(BRAIN);
    expect(rows.map((r) => r.id)).toEqual(["R-SEC-01", "R-SEC-02", "R-SEC-03", "R-EML-01", "R-EML-02", "R-AI-01"]);
    expect(rows.find((r) => r.id === "R-EML-02")?.status).toBe("retired");
    expect(ruleRows(null)).toEqual([]);
  });
  it("counts by area and status, leaving retired rules out", () => {
    const t = countsTable(ruleRows(BRAIN));
    expect(t).toContain("| SEC | 3 | 1 | 1 | 1 |");
    expect(t).toContain("| EML | 1 | 0 | 0 | 1 |");
    expect(t).toContain("| Total | 5 | 2 | 1 | 2 |");
  });
  it("replaces only the Counts section and keeps every other section", () => {
    const next = withCounts(BRAIN, countsTable(ruleRows(BRAIN)), TODAY)!;
    expect(next).toContain(`## Counts (checked ${TODAY})`);
    expect(next).not.toContain("| SEC | 9 | 9 | 0 | 0 |");
    expect(next.split("## Questions for a lawyer")[1]).toBe(BRAIN.split("## Questions for a lawyer")[1]);
    expect(next.split("## Counts")[0]).toBe(BRAIN.split("## Counts")[0]);
    expect(withCounts("# no counts here", "t", TODAY)).toBeNull();
  });
});

describe("every open gap becomes a dated Open Loops row", () => {
  const rows = ruleRows(BRAIN);
  const gaps = gapsByArea(rows);
  it("names each gap in exactly one row, closes areas with none, and dates every row even without Claude", () => {
    const bodies = loopBodies({ rows, gaps, due: [], today: TODAY });
    const open = bodies.filter((b) => !b.cleared);
    for (const id of ["R-SEC-02", "R-EML-01"]) expect(open.filter((b) => String(b.title).includes(id))).toHaveLength(1);
    expect(bodies.find((b) => b.stop === "LEGAL_GAP_AI")).toMatchObject({ cleared: true });
    for (const b of open) { expect(b.next_date).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(String(b.next_step).length).toBeGreaterThan(10); expect(b.owner).toBe("emp_legal"); }
  });
  it("uses Claude's step and date when given, and refuses areas and dates it was not asked for", () => {
    const a = readAnswer(JSON.stringify({ areas: [
      { area: "SEC", next_step: "Ask fund counsel which exemption applies", next_date: "2026-12-10" },
      { area: "ZZZ", next_step: "not an open area", next_date: "2026-12-10" },
      { area: "EML", next_step: "Build the footer check", next_date: "2031-01-01" },
    ], questions_add: ["Does the new rule apply to us at all?", "x"] }), gaps, TODAY)!;
    expect([...a.steps.keys()].sort()).toEqual(["EML", "SEC"]);
    expect(a.steps.get("EML")?.next_date).toBeNull();
    expect(a.questions).toEqual(["Does the new rule apply to us at all?"]);
    const bodies = loopBodies({ rows, gaps, steps: a.steps, due: [], today: TODAY });
    expect(bodies.find((b) => b.stop === "LEGAL_GAP_SEC")).toMatchObject({ next_step: "Ask fund counsel which exemption applies", next_date: "2026-12-10" });
    expect(bodies.find((b) => b.stop === "LEGAL_GAP_EML")?.next_date).toBe("2026-12-15");
    expect(readAnswer("not json", gaps, TODAY)).toBeNull();
  });
  it("appends only new questions, never rewriting the old ones", () => {
    const { md, added } = withQuestions(BRAIN, ["An old question?", "A brand new question for counsel?"], TODAY);
    expect(added).toBe(1);
    expect(md).toContain("1. An old question?");
    expect(md).toContain("- A brand new question for counsel?");
    expect(md.indexOf("A brand new question")).toBeLessThan(md.indexOf("## Legal calendar"));
  });
  it("flags calendar dates inside 45 days, overdue included, and not one day past", () => {
    expect(calendarDue(BRAIN, "2026-12-01").map((d) => d.date)).toEqual(["2026-12-20", "2027-01-15"]);
    expect(calendarDue(BRAIN, "2026-12-02").map((d) => d.date)).toEqual(["2026-12-20", "2027-01-15", "2027-01-16"]);
  });
});

/** A fake Boss OS: records every write; `brain` null = unreadable, `refuse` = writes fail. */
function fakeBoss({ brain = BRAIN as string | null, refuse = false, editOnPut = [] as string[] } = {}) {
  const state = { brain, editOnPut: [...editOnPut] };
  const writes: { url: string; body: any }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const json = (status: number, data: unknown) => new Response(JSON.stringify({ data }), { status, headers: { "set-cookie": "s=1; Path=/" } });
    // The real Worker's rule: an /api path outside /api/boss is the retired fund API and answers 410.
    if (!isBossRoute(new URL(url).pathname)) return json(410, null);
    if (url.endsWith("/auth/unlock")) return json(200, {});
    if (!init?.method || init.method === "GET") return state.brain === null ? json(503, null) : json(200, { body_md: state.brain });
    const body = JSON.parse(String(init.body));
    if (url.endsWith("/brains/risk") && !refuse) {
      const late = state.editOnPut.shift(); // someone else saves between this run's last read and its save
      if (late) state.brain += late;
      if (body.expected_body_md !== undefined && body.expected_body_md !== state.brain) return json(409, null);
      state.brain = body.body_md;
    }
    writes.push({ url, body });
    return refuse ? json(500, null) : json(200, { action: "opened" });
  }) as unknown as typeof fetch;
  return { fetchImpl, writes, state };
}
const ENV = { BOSS_PASSCODE: "test-only", BOSS_OPEN_LOOPS_TOKEN: "test-only" };
const claudeSays = (text: string) => async () => ({ status: "ok", text });

describe("one run, outages end unsure or refused, never a pass", () => {
  it("an unreadable brain is a named stop and writes nothing", async () => {
    const boss = fakeBoss({ brain: null });
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: claudeSays("{}") });
    expect(r.code).toBe(2);
    expect(r.lines.join("\n")).toContain("LEGAL_WATCH_READ_NOTHING");
    expect(boss.writes).toHaveLength(0);
  });
  it("a brain with no rule rows is a named stop, not a quiet month", async () => {
    const boss = fakeBoss({ brain: "# Risk\n\nnothing here\n" });
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: claudeSays("{}") });
    expect(r.code).toBe(2);
    expect(boss.writes).toHaveLength(0);
  });
  it("owes every rule it read, and owes an unknown number (never zero) when the brain was not read", async () => {
    const read = await run({ env: ENV, fetchImpl: fakeBoss().fetchImpl, now: TODAY_MS, read: claudeSays("{}") });
    expect(read.owed).toBeGreaterThan(0);
    const unread = await run({ env: ENV, fetchImpl: fakeBoss({ brain: null }).fetchImpl, now: TODAY_MS, read: claudeSays("{}") });
    expect(unread.owed).toBeUndefined();
  });
  it("asks Claude routes only, with the text marked private", async () => {
    let seen: any = null;
    const boss = fakeBoss();
    await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: async (input: any, _e: any, _r: any, deps: any) => { seen = { input, lanes: Object.keys(deps.lanes) }; return { status: "ok", text: "{}" }; } });
    expect(seen.lanes.sort()).toEqual([...CLAUDE_ONLY].sort());
    expect(seen.lanes.some((l: string) => /gemini|openrouter|workers_ai|codex|agy/.test(l))).toBe(false);
    expect(seen.input.private).toBe(true);
  });
  it("the kind it reads on runs every Claude lane it keeps on the model its duty row names", () => {
    const steps = chainFor(KIND).filter((st: any) => CLAUDE_ONLY.includes(st.lane));
    expect(steps.map((st: any) => st.lane).sort()).toEqual([...CLAUDE_ONLY].sort());
    for (const st of steps) expect(st.model).toBe(MODEL);
  });
  it("Claude down: the rows still go up with a plain step, and the run ends in a named stop, never exit 0", async () => {
    const boss = fakeBoss();
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: async () => ({ status: "unavailable" }) });
    expect(r.code).toBe(3);
    expect(r.lines.join("\n")).toContain("LEGAL_WATCH_NO_CLAUDE");
    expect(boss.writes.filter((w) => w.url.endsWith("/intake") && !w.body.cleared).length).toBe(4); // SEC, EML gaps + 2 dates due
  });
  it("a refused write is a named stop, never a pass", async () => {
    const boss = fakeBoss({ refuse: true });
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: claudeSays(JSON.stringify({ areas: [], questions_add: [] })) });
    expect(r.code).toBe(9);
    expect(r.lines.join("\n")).toContain("LEGAL_WATCH_NOT_RECORDED");
    expect(boss.writes.some((w) => w.url.endsWith("/intake"))).toBe(false);
  });
  it("a good month saves the re-counted brain and every row, and says how many rules it read", async () => {
    const boss = fakeBoss();
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: claudeSays(JSON.stringify({ areas: [{ area: "SEC", next_step: "Ask fund counsel which exemption applies", next_date: "2026-12-10" }], questions_add: ["A brand new question for counsel?"] })) });
    expect(r.code).toBe(0);
    const put = boss.writes.find((w) => w.url.endsWith("/brains/risk"))!;
    expect(put.body.body_md).toContain("| Total | 5 | 2 | 1 | 2 |");
    expect(put.body.body_md).toContain("A brand new question for counsel?");
    expect(r.lines.at(-1)).toMatch(/^OUTPUT 6 rules/);
  });
  const question = JSON.stringify({ areas: [], questions_add: ["A brand new question for counsel?"] });
  it("an edit made while Claude reads survives, and the counts and rows come from the edited brain", async () => {
    const boss = fakeBoss();
    const ruling = "\nTEST ruling she saved mid-run.\n";
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: async () => {
      boss.state.brain = boss.state.brain!.replace(/^(\| R-SEC-02 \|.*\| )[^|]*( \|)$/m, "$1enforced$2") + ruling;
      return { status: "ok", text: question };
    } });
    expect(r.code).toBe(0);
    expect(boss.state.brain).toContain(ruling.trim());
    expect(boss.state.brain).toContain("A brand new question for counsel?");
    expect(boss.state.brain).toContain("| Total | 5 | 3 | 1 | 1 |");
    // the gap she closed mid-run is closed in Open Loops too, never opened again from the old text
    expect(boss.writes.find((w) => w.body.stop === "LEGAL_GAP_SEC")!.body).toMatchObject({ cleared: true });
  });
  it("an edit saved between the last read and the save is kept: refused once, read again, merged", async () => {
    const boss = fakeBoss({ editOnPut: ["\nTEST late edit.\n"] });
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: claudeSays(question) });
    expect(r.code).toBe(0);
    expect(boss.state.brain).toContain("TEST late edit.");
    expect(boss.state.brain).toContain("A brand new question for counsel?");
  });
  it("a brain that cannot be read again leaves Open Loops alone", async () => {
    const gone = fakeBoss();
    const r = await run({ env: ENV, fetchImpl: gone.fetchImpl, now: TODAY_MS, read: async () => { gone.state.brain = null; return { status: "ok", text: question }; } });
    expect(r.code).toBe(9);
    expect(gone.writes.filter((w) => w.url.endsWith("/brains/risk"))).toHaveLength(0);
    expect(gone.writes.some((w) => w.url.endsWith("/intake"))).toBe(false);
  });
  it("exhausted save conflicts leave Open Loops alone", async () => {
    const busy = fakeBoss({ editOnPut: ["\na1\n", "\na2\n", "\na3\n", "\na4\n"] });
    const b = await run({ env: ENV, fetchImpl: busy.fetchImpl, now: TODAY_MS, read: claudeSays(question) });
    expect(b.code).toBe(9);
    expect(busy.state.brain).toContain("a3");
    expect(busy.state.brain).not.toContain("A brand new question for counsel?");
    expect(busy.writes.some((w) => w.url.endsWith("/intake"))).toBe(false);
  });
  it("dry run writes nothing", async () => {
    const boss = fakeBoss();
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: claudeSays(JSON.stringify({ areas: [], questions_add: [] })), dryRun: true });
    expect(boss.writes).toHaveLength(0);
    expect(r.lines.at(-1)).toContain("dry run");
  });
});

describe("Open Loops rows are posted to an address the Worker serves", () => {
  it("the watch posts every row to the intake route under /api/boss", async () => {
    const boss = fakeBoss();
    const r = await run({ env: ENV, fetchImpl: boss.fetchImpl, now: TODAY_MS, read: claudeSays(JSON.stringify({ areas: [], questions_add: [] })) });
    expect(r.code).toBe(0);
    const posted = boss.writes.map((w) => new URL(w.url).pathname).filter((path) => path.endsWith("/intake"));
    expect(posted.length).toBeGreaterThan(0);
    // The mount strips /boss before the route sees the path.
    for (const path of posted) expect(path.replace(/^\/api\/boss/, "/api")).toBe(INTAKE_PATH);
  });

  it("no ops script builds an address on our own site that only answers 410", () => {
    const dir = new URL("../scripts/", import.meta.url);
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".mjs"));
    expect(files.length).toBeGreaterThan(20);
    const retired = files.flatMap((f) =>
      [...readFileSync(new URL(f, dir), "utf8").matchAll(/\$\{(?:ORIGIN|origin)\}(\/api\/[A-Za-z0-9/_-]*)/g)]
        .map((m) => m[1]!)
        .filter((path) => !isBossRoute(path.replace(/\/$/, "")) && path !== "/api/health" && !path.startsWith("/api/public/posting/"))
        .map((path) => `${f}: ${path}`),
    );
    expect(retired).toEqual([]);
  });
});
