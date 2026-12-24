/**
 * KDP IS PAUSED AND HANDED TO NOELLE (her ruling 5 Dec 2026, spry brain, Settled decisions → KDP):
 * "im so sick of getting a note in my morning email about KDP ----we need to put KDP on puase and let whoever
 * is over it take it over ? is it noelle? do we need any more fucking books? seems like we have enough".
 *
 * One flag, the `kdp` unit's status on business-map.json, silences:
 *   - the Kindle publish job (duty-run.sh asks scripts/ops/map-gate.mjs first: SKIPPED [PAUSED_BY_OWNER],
 *     nothing opens Chrome, nothing asks Amazon for a sign-in);
 *   - the KDP daily business loop's lines in the morning email (it still reads, read-only);
 *   - the KDP Scorecard rows (not judged, alarmed or emailed; their records kept).
 * Flipping the unit back to live resumes all three; each test proves both directions.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUSINESS_MAP, findEntry, pausedBy } from "../src/shared/boss/businessMap.mjs";
import { main as gate, rowIdOf } from "../scripts/ops/map-gate.mjs";
import { main as loops } from "../scripts/ops/business-loops.mjs";
import { judgedRows } from "../scripts/ops/scorecard-monday.mjs";
import { bossDecisions, mapHeldApproval } from "../scripts/ops/your-day.mjs";
import { ROSTER } from "../src/shared/boss/businesses/roster.mjs";
import SCHEDULE from "../src/shared/boss/schedule/manifest.json";
import SCORECARD from "../src/shared/boss/scorecard/manifest.json";
import SITES from "../src/shared/boss/searchReadiness/sites.json";

const REPO = join(__dirname, "..");
const HER_WORDS = "im so sick of getting a note in my morning email about KDP ----we need to put KDP on puase and let whoever is over it take it over ? is it noelle? do we need any more fucking books? seems like we have enough";
const kdpLive = () => {
  const m = JSON.parse(JSON.stringify(BUSINESS_MAP));
  m.businesses.flatMap((b: any) => b.units ?? []).find((u: any) => u.key === "kdp").status = "live";
  return m;
};
const KDP_SCORECARD = ["spry-kdp", "kdp-batch1-keepmyproof", "kdp-batch1-aplayermode", "kdp-batch1-time2read", "kdp-batch1-wedding", "kdp-batch1-uscisexam"];

describe("the map holds KDP paused, owned by Noelle, in her words", () => {
  it("kdp: paused, lead Noelle, Noelle's switch-on as the trigger, her 5 Dec words as the ruling", () => {
    const e = findEntry("kdp") as any;
    expect(e).toMatchObject({ status: "paused", until: null, lead: "Noelle", ruling: { brain: "spry", date: "2026-12-05", words: HER_WORDS } });
    expect(e.trigger).toBe("Noelle switch-on: she decides from sales data whether any line needs another book");
  });

  it("every job a pause lists is real: a Schedule row whose script duty-run.sh runs, and a Scorecard row", () => {
    const installer = readFileSync(join(REPO, "scripts/ops/install-agent-launchd.sh"), "utf8");
    const entries = BUSINESS_MAP.businesses.flatMap((b: any) => [b, ...(b.units ?? [])]).filter((e: any) => e.jobs?.rows || e.jobs?.scorecard);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      for (const id of e.jobs.rows ?? []) {
        expect((SCHEDULE as any).rows.some((r: any) => r.id === id), `${id} is a Schedule row`).toBe(true);
        const row = (SCHEDULE as any).rows.find((r: any) => r.id === id);
        const runs = new RegExp(`duty-run\\.sh ${id}\\.(sh|mjs) `);
        expect(runs.test(installer) || runs.test(row?.trigger?.command ?? ""), `${id} runs through duty-run.sh (Mac installer or its cloud row)`).toBe(true);
      }
      // Nothing skips a `workflows` row, so each one must be a GitHub workflow the Schedule check can read.
      for (const id of e.jobs.workflows ?? []) {
        const file = (SCHEDULE as any).rows.find((r: any) => r.id === id)?.trigger?.file ?? "";
        expect(file, `${id} is a GitHub workflow row`).toMatch(/^\.github\/workflows\//);
      }
      for (const id of e.jobs.scorecard ?? []) expect((SCORECARD as any).rows.some((r: any) => r.id === id), `${id} is a Scorecard row`).toBe(true);
    }
    expect((findEntry("kdp") as any).jobs.scorecard).toEqual(KDP_SCORECARD);
    // A decide kind is a real approval kind: the Worker has a resume handler for it.
    const resume = readFileSync(join(REPO, "src/worker/boss/approvals/resume.ts"), "utf8");
    for (const e of entries) for (const k of e.jobs.decide ?? []) expect(new RegExp(`^\\s+${k}: async`, "m").test(resume), `${k} has a resume handler`).toBe(true);
    expect((findEntry("kdp") as any).jobs.decide).toEqual(["kdp_new_title"]);
  });
});

describe("the Kindle publish job reads the map before anything runs", () => {
  it("pausedBy names the skip while paused and is null once KDP is live or for a job no pause lists", () => {
    expect(pausedBy("rows", "kdp-publish")!.line).toBe("SKIPPED [PAUSED_BY_OWNER] kdp-publish: KDP books is paused — Noelle switch-on: she decides from sales data whether any line needs another book (business map).");
    expect(pausedBy("rows", "kdp-publish", kdpLive())).toBeNull();
    expect(pausedBy("rows", "lp-daily")).toBeNull();
    expect(pausedBy("rows", "")).toBeNull();
    expect(rowIdOf("business-loop-kdp.mjs")).toBe("business-loop-kdp");
  });

  it("map-gate: 10 and the named line when paused, 0 when not listed, 2 with no job, 2 (never 0) when the map cannot be read", async () => {
    const out: string[] = [];
    const log = console.log, err = console.error;
    console.log = (l: string) => out.push(l); console.error = (l: string) => out.push(l);
    try {
      expect(await gate(["kdp-publish.sh"])).toBe(10);
      expect(await gate(["lp-daily.mjs"])).toBe(0);
      expect(await gate([])).toBe(2);
      expect(await gate(["kdp-publish.sh"], { load: async () => { throw new Error("disk gone"); } })).toBe(2);
    } finally { console.log = log; console.error = err; }
    expect(out[0]).toMatch(/^SKIPPED \[PAUSED_BY_OWNER\] kdp-publish: KDP books is paused/);
    expect(out.join("\n")).toMatch(/NAMED STOP \[MAP_UNREAD\]/);
  });

  // The real launchd path: the plist runs `duty-run.sh kdp-publish.sh -- bash kdp-publish.sh`. The command here
  // writes a marker instead of opening Chrome; while KDP is paused it must never run, and the wrapper exits 0.
  const runWrapper = (repo: string) => {
    const home = mkdtempSync(join(tmpdir(), "kdp-pause-home-"));
    const marker = join(home, "ran");
    const r = spawnSync("bash", [join(REPO, "scripts/ops/duty-run.sh"), "kdp-publish.sh", "--", "bash", "-c", `touch ${marker}`], {
      env: { ...process.env, HOME: home, BOSS_OS_REPO: repo, BOSS_PASSCODE: "" }, encoding: "utf8", timeout: 60_000,
    });
    return { rc: r.status, said: `${r.stdout}${r.stderr}`, ran: existsSync(marker) };
  };

  it("duty-run.sh kdp-publish.sh: SKIPPED [PAUSED_BY_OWNER], exit 0, the job never starts", () => {
    const r = runWrapper(REPO);
    expect(r.said).toMatch(/SKIPPED \[PAUSED_BY_OWNER\] kdp-publish: KDP books is paused/);
    expect(r.rc).toBe(0);
    expect(r.ran).toBe(false);
  });

  it("a map gate that fails is NAMED STOP [MAP_UNREAD], exit non-zero, and the job is not run blind", () => {
    const repo = mkdtempSync(join(tmpdir(), "kdp-pause-repo-"));
    mkdirSync(join(repo, "scripts/ops"), { recursive: true });
    writeFileSync(join(repo, "scripts/ops/map-gate.mjs"), "process.exit(3);\n");
    const r = runWrapper(repo);
    expect(r.said).toMatch(/NAMED STOP \[MAP_UNREAD\] rc=3/);
    expect(r.rc).toBe(3);
    expect(r.ran).toBe(false);
  });
});

describe("the KDP daily loop still reads, and says nothing in the morning email while paused", () => {
  const kdp = (ROSTER as any[]).find((e) => e.key === "kdp");
  const deps = (map: unknown) => {
    const written: Record<string, any[]> = {};
    return {
      written,
      d: {
        roster: [kdp], sites: (SITES as any).grid_repos, rows: (SCORECARD as any).rows, map,
        fetch: async () => new Response("ok", { status: 200 }),
        readMetric: async () => ({ raw: 7, error: null }),
        readLeads: async () => ({ ok: true, current: 1, previous: 0 }),
        ctx: {},
        // Yesterday every KDP reading was unread, so today's numbers are all "moved".
        loadState: () => Object.fromEntries(kdp.scorecard.rows.map((id: string) => [`kdp:score:${id}`, "stop"])),
        saveState: () => {},
        toMorning: (section: string, add: { lines: any[] }) => { written[section] = add.lines; return true; },
      },
    };
  };

  it("paused: readings go to the status feed, no KDP line reaches the morning email, exit 0", async () => {
    const { d, written } = deps(BUSINESS_MAP);
    expect(await loops(["--business", "kdp"], d)).toBe(0);
    expect(JSON.stringify(written.business_status)).toMatch(/KDP books/);
    expect(written.businesses).toEqual([]);
  });

  it("paused and nothing readable: SKIPPED, exit 0, never READ_NOTHING; live and nothing readable still stops", async () => {
    const unread = (map: unknown) => {
      const { d } = deps(map);
      return { ...d, fetch: async () => { throw new Error("down"); }, readMetric: async () => ({ raw: null, error: "down" }), readLeads: async () => ({ ok: false, error: "down" }) };
    };
    expect(await loops(["--business", "kdp"], unread(BUSINESS_MAP))).toBe(0);
    expect(await loops(["--business", "kdp"], unread(kdpLive()))).toBe(2);
  });

  it("live again: the same readings reach the morning email", async () => {
    const { d, written } = deps(kdpLive());
    expect(await loops(["--business", "kdp"], d)).toBe(0);
    expect(written.businesses!.length).toBeGreaterThan(0);
    expect(JSON.stringify(written.businesses)).toMatch(/KDP books/);
  });
});

describe("the Scorecard leaves KDP's rows out while paused", () => {
  // Only KDP held: every other map entry live (Time-2-Read, parked 5 Dec 2026, holds rows of its own: t2rParked.test.ts).
  const onlyKdp = (kdpStatus = "paused") => {
    const m = JSON.parse(JSON.stringify(BUSINESS_MAP));
    for (const e of m.businesses.flatMap((b: any) => [b, ...(b.units ?? [])])) e.status = e.key === "kdp" ? kdpStatus : "live";
    return m;
  };
  it("paused: none of the six KDP rows is judged; every other row is", () => {
    const said: string[] = [];
    const rows = judgedRows((SCORECARD as any).rows, onlyKdp(), (l: string) => said.push(l));
    expect(rows.map((r: any) => r.id).filter((id: string) => KDP_SCORECARD.includes(id))).toEqual([]);
    expect(rows.length).toBe((SCORECARD as any).rows.length - KDP_SCORECARD.length);
    expect(said).toHaveLength(6);
    expect(said[0]).toMatch(/^SKIPPED \[PAUSED_BY_OWNER\] spry-kdp: KDP books is paused/);
  });

  it("live again: every row is judged", () => {
    expect(judgedRows((SCORECARD as any).rows, onlyKdp("live"), () => {}).length).toBe((SCORECARD as any).rows.length);
  });
});


describe("a Kindle title waiting on her stays in the Inbox, out of the morning email's Decide, while paused", () => {
  // The live row of 5 Dec 2026, its words cut: a KeepMyProof Kindle draft raised through kdp-kmp-raise.mjs.
  const kdpCard = { id: "apr_test_kdp", title: "TEST The Workplace Incident Log", summary: "A KeepMyProof Kindle book, drafted", kind: "judgement_call", payload: JSON.stringify({ judgement_id: "jdg_test", resume_kind: "kdp_new_title" }), status: "pending" };
  const otherCard = { id: "apr_test_other", title: "TEST another approval", summary: "TEST", kind: "judgement_call", payload: JSON.stringify({ judgement_id: "jdg_test2", resume_kind: "duty_change" }), status: "pending" };
  const keys = (map: unknown) => bossDecisions({ approvals: [kdpCard, otherCard], tasks: [], map }).map((d) => d.key);

  it("paused: the KDP card is not in Decide; every other approval still is", () => {
    expect(keys(BUSINESS_MAP)).toEqual(["approval:apr_test_other"]);
  });
  it("live again: the KDP card is back in Decide", () => {
    expect(keys(kdpLive())).toEqual(["approval:apr_test_kdp", "approval:apr_test_other"]);
  });
  it("an approval whose payload cannot be read is shown, never hidden", () => {
    expect(mapHeldApproval({ payload: "{not json" })).toBeNull();
    expect(mapHeldApproval({})).toBeNull();
  });
});
