/**
 * THE SCHEDULE IS THE OFFICIAL RECORD (owner approved the rebalanced week, 1 Nov 2026).
 *
 * src/shared/boss/schedule/manifest.json is what ☰ More → Schedule renders. This holds it to what
 * really fires, everywhere CI can see: the launchd jobs the installer writes (in Central, as written),
 * the duties every migration builds, and this repo's own crons. `npm run schedule:check` does the same
 * on her Mac against the live duties, the plists launchd holds, and every repo's default branch.
 * Each rule is also proven negatively: break the manifest, watch it fail.
 */
import { parseRepoCategories } from "../src/shared/boss/repos/categories.mjs";
import { clockRows } from "../src/shared/boss/schedule/clock.mjs";
import { isContainerEvent, runnerRowProblems } from "../src/shared/boss/schedule/runner.mjs";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonical, chicagoOffset, cronEvents, cronProblems, displayWindow, dutyProblems, dutySlots, gatedCrons, isDeployedWrangler, activeCrons,
  installerJobs, launchdProblems, plistEvents, unloadedLabels, readSchedule, scheduleCategoryProblems, shapeProblems, weekProblems, wranglerCrons, workflowCrons, workflowEntry, workflowDispatchTypes,
  disabledWorkflows, pausedProblems, repoCronFilesApi, repoProblems, unseenRepoProblems,
} from "../scripts/ops/lib/schedule.mjs";
import { composeSpryWeekly, hostAllowed, loopSection, SPRY_WEEKLY } from "../src/shared/boss/spryWeekly/compose.mjs";
import { firedBy, jobTitle } from "../src/client/boss/pages/Schedule";
import { createTestDb, disposeTestDb, type TestDb } from "./helpers/db";
import { ownershipProblems } from "../scripts/validate/scheduled-worker-owners.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const m = readSchedule(ROOT);
/**
 * The installer's text plus the per-job installers it calls whose plists the parser can read
 * (9 Nov 2026: the morning catch-up moved to its own installer, and its 06:32 pin moved with it).
 */
const LAUNCHD_INSTALLERS = ["scripts/ops/install-agent-launchd.sh", "scripts/ops/install-morning-catchup.sh"];
const SH = LAUNCHD_INSTALLERS.map((f) => readFileSync(path.join(ROOT, f), "utf8")).join("\n");
const clone = () => JSON.parse(JSON.stringify(m));

/** Installer jobs whose times are computed in shell (a loop), so the parser cannot read them; the Mac check reads the installed plist. */
const INSTALLER_COMPUTED = ["com.seq.boss-repo-change"];

/** Every Worker this repo deploys that has a clock, found by looking: a new one under workers/ needs no edit here. */
function workerFiles() {
  const dirs = readdirSync(path.join(ROOT, "workers"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `workers/${d.name}/wrangler.toml`);
  return ["wrangler.toml", ...dirs].filter((f) => existsSync(path.join(ROOT, f)) && isDeployedWrangler(f))
    .map((file) => ({ file, crons: [...new Set<string>(wranglerCrons(readFileSync(path.join(ROOT, file), "utf8")))], gated: { "-5": [], "-6": [] } }))
    .filter((f) => f.crons.length);
}

describe("the Schedule manifest", () => {
  it("every row is complete, and carries no owner address", () => {
    expect(m.rows.length).toBeGreaterThan(150);
    expect(shapeProblems(m)).toEqual([]);
    expect(JSON.stringify(m).toLowerCase()).not.toMatch(/@gmail\.com|sequoia@/);
  });

  it("accepts the tracked schedule and owner registry through the CI command", () => {
    const output = execFileSync(process.execPath, ["scripts/validate/scheduled-worker-owners.mjs"], { cwd: ROOT, encoding: "utf8" });
    expect(output).toContain(`Scheduled worker owners: ${Object.keys(m.workerJobs).length} jobs`);
  });

  it("refuses unregistered trigger definitions and a registry job without an owner", () => {
    const unowned = clone();
    delete unowned.workerJobs.properties.owner;
    unowned.rows.push({ id: "orphan-duty", trigger: { duty: "duty_orphan" } });
    const sources = [
      [".github/workflows/job-orphan.yml", "on: workflow_dispatch"],
      ["src/worker/index.ts", "export default { scheduled(event, env, ctx) { ctx.waitUntil(newJob(env)); } }"],
      ["wrangler.toml", '[triggers]\ncrons = ["30 7 * * *"]'],
      ["scripts/ops/new.plist", "<plist><dict><key>Label</key><string>com.seq.orphan</string></dict></plist>"],
    ] as const;
    expect(ownershipProblems(unowned, sources)).toEqual([
      "properties: no Boss OS owner",
      "orphan-duty: Schedule row has no registered owner",
      ".github/workflows/job-orphan.yml: no owned registry job",
      "Worker call newJob: no owned registry job",
      "wrangler.toml 30 7 * * *: no owned registry job",
      "launchd com.seq.orphan: no owned registry job",
    ]);
  });

  it("every repo a row names must sit in one of her repo categories; unreadable categories stop by name", () => {
    const cats = parseRepoCategories("## Repo categories\n**Mine**\n- A: alpha-repo, beta-repo (note)\n**Friends & clients**\n- F: friend-repo\n**The system**\n- seq-bin, boss-os\n## Next\n");
    const rows = { rows: [{ trigger: { repo: "alpha-repo" } }, { trigger: { repo: "friend-repo" } }, { trigger: { repo: "boss-os" } }] };
    expect(scheduleCategoryProblems(rows, [], cats)).toEqual([]);
    expect(scheduleCategoryProblems({ rows: [...rows.rows, { trigger: { repo: "stray-repo" } }] }, [], cats).join(" ")).toMatch(/stray-repo/);
    expect(scheduleCategoryProblems(rows, ["any-scanned-repo"], cats)).toEqual([]); // scans are not judged, rows are
    // A client line whose note runs past its parentheses into prose still names its repo (1 Nov 2026).
    const messy = parseRepoCategories("## Repo categories\n**Mine**\n- A: alpha-repo\n**Friends & clients**\n- Clients: client-repo (site **x.org** — note). **Client's Place: x.org is the main site (owner, 1 Nov: \"ok\"); more** (note), other-client\n**The system**\n- boss-os\n");
    expect((messy as any).friends).toEqual(["client-repo", "other-client"]);
    // 8 Nov 2026: a repo named only inside a note, and a heading that carries its own list, were both
    // read as "in no category" (dianne-place-recovery-services swept as hers; creator-network flagged).
    const live = parseRepoCategories("## Repo categories\n**Mine**\n- A: alpha-repo\n**Friends & clients**\n- Friends: pal-repo (Pal), Pal's Place / Other Name (one business; repo noted-repo)\n**Support systems** (not businesses; serve both): KDP, alpha-repo, standby-repo (on standby)\n**The system**\n- boss-os\n");
    expect([...(live as any).friends].sort()).toEqual(["noted-repo", "pal-repo"]);
    expect((live as any).system).toEqual(["KDP", "alpha-repo", "standby-repo", "boss-os"]);
    expect(scheduleCategoryProblems({ rows: [{ trigger: { repo: "standby-repo" } }, { trigger: { repo: "noted-repo" } }] }, [], live)).toEqual([]);
    expect(scheduleCategoryProblems(rows, [], parseRepoCategories("# no section"))[0]).toMatch(/NAMED STOP \[NO_REPO_CATEGORIES\]/);
  });

  it("every launchd job the installer writes has a row, at the Central time the installer writes", () => {
    const jobs = installerJobs(SH);
    expect(Object.keys(jobs).length).toBeGreaterThan(30);
    // Each per-job installer read here must still contribute its job, or its pin is silently gone.
    for (const f of LAUNCHD_INSTALLERS.slice(1)) expect(Object.keys(installerJobs(readFileSync(path.join(ROOT, f), "utf8"))).length, f).toBeGreaterThan(0);
    expect(jobs["com.seq.boss-slot-catchup"]).toBeTruthy();
    // Every Label stanza and every install_l_job line is read: a job the parser cannot see is one the guard cannot govern.
    const stanzas = (SH.match(/<key>Label<\/key><string>\$[A-Z0-9_]+<\/string>/g) ?? []).length + (SH.match(/^install_l_job \S+ "/gm) ?? []).length;
    expect(Object.keys(jobs).length).toBe(stanzas);
    expect(Object.keys(jobs).filter((l) => (jobs[l] ?? []).length === 0)).toEqual(INSTALLER_COMPUTED);
    for (const l of INSTALLER_COMPUTED) { delete jobs[l]; expect(m.rows.some((r: any) => (r.trigger.launchd ?? []).includes(l)), l).toBe(true); }
    expect(launchdProblems(m, jobs)).toEqual([]);
  });

  it("every installer that writes a calendar plist moves its Central hours to the Mac's zone", () => {
    const dir = path.join(ROOT, "scripts/ops");
    const installers = readdirSync(dir).filter((f) => /^install-.*\.sh$/.test(f));
    expect(installers.length).toBeGreaterThan(2);
    const bypass = installers.filter((f) => {
      const t = readFileSync(path.join(dir, f), "utf8");
      return /StartCalendarInterval/.test(t) && !/plist-central\.mjs|lint_plist /.test(t);
    });
    // 1 Nov 2026: install-simone-commands.sh skipped the mover, so Simone ran 05:00-22:50 Central.
    expect(bypass).toEqual([]);
  });

  it("NEGATIVE: a moved plist, a missing row and a wrong row each fail", () => {
    const jobs = installerJobs(SH);
    delete jobs["com.seq.boss-repo-change"];
    expect(launchdProblems(m, { ...jobs, "com.seq.boss-people": ["tue 07:15"] }).join()).toMatch(/people-worth-a-call: launchd com.seq.boss-people really fires tue 07:15/);
    expect(launchdProblems(m, { ...jobs, "com.seq.boss-new-thing": ["daily 06:00"] }).join()).toMatch(/no Schedule row names it/);
    const broken = clone();
    broken.rows.find((r: any) => r.id === "people-worth-a-call").slots = ["wed 08:30"];
    expect(launchdProblems(broken, jobs).join()).toMatch(/people-worth-a-call/);
  });

  describe("the duties every migration builds", () => {
    let t: TestDb;
    beforeAll(async () => { t = await createTestDb(); });
    afterAll(async () => { await disposeTestDb(t); });
    it("each has a row, at the duty's own day and time", async () => {
      const duties = (await t.db.prepare("SELECT id, name, local_hour, local_minute, cadence, weekday, weekdays, removed_at FROM standing_duties").all()).results as any[];
      expect(duties.length).toBeGreaterThan(30);
      // A duty born at runtime through the approval path has no migration; the Mac check reads it live.
      const born = new Set(m.rows.filter((r: any) => r.trigger.duty_born_live).map((r: any) => r.trigger.duty));
      const local = { ...m, rows: m.rows.filter((r: any) => !born.has(r.trigger.duty)) };
      expect(dutyProblems(local, duties)).toEqual([]);
      // NEGATIVE: the week moved back to Monday is caught by name.
      const back = duties.map((d) => (d.id === "duty_preseed_watch" ? { ...d, weekday: 1 } : d));
      expect(dutyProblems(local, back).join()).toMatch(/duty_preseed_watch runs mon 07:30, the Schedule says tue 07:30/);
      expect(dutyProblems({ ...local, rows: local.rows.filter((r: any) => r.trigger.duty !== "duty_credentials") }, duties).join()).toMatch(/duty_credentials .* no Schedule row/);
    });
  });

  it("this repo's own crons have rows at the times they fire", () => {
    const files: Array<{ file: string; crons: string[]; gated: any; dispatch?: string[] }> = [];
    const wfDir = path.join(ROOT, ".github/workflows");
    for (const f of existsSync(wfDir) ? readdirSync(wfDir) : []) {
      const e = workflowEntry(`.github/workflows/${f}`, readFileSync(path.join(wfDir, f), "utf8"));
      if (e) files.push(e as any);
    }
    files.push(...workerFiles());
    expect(files.length).toBeGreaterThan(0);
    expect(cronProblems(m, "boss-os", files, chicagoOffset())).toEqual([]);
    // NEGATIVE: a cron the manifest does not carry.
    expect(cronProblems(m, "boss-os", [...files, { file: ".github/workflows/x.yml", crons: ["0 3 * * 1"], gated: {} }]).join()).toMatch(/no Schedule row names it/);
    // NEGATIVE: a cloud job's file ticks (trigger.ticks) are held to its real crons, not the duty's slot.
    const moved = { ...m, rows: m.rows.map((r: any) => (r.trigger?.ticks?.[".github/workflows/job-errand-reminders.yml"]
      ? { ...r, trigger: { ...r.trigger, ticks: { ".github/workflows/job-errand-reminders.yml": ["hourly :00"] } } } : r)) };
    expect(cronProblems(moved, "boss-os", files, chicagoOffset()).join()).toMatch(/errand-reminders: says hourly :00, but its crons fire every 10m/);
  });

  it("the WKYS watch, signing check and weekly report each have a row at their real Central time; a template is no job", () => {
    const files = [
      { file: ".github/workflows/entity-backlink-watch.yml", crons: ["23 13 * * 1"], gated: { "-5": [], "-6": [] } },
      { file: ".github/workflows/signwell-live-check.yml", crons: ["41 9 * * *"], gated: { "-5": [], "-6": [] } },
      { file: ".github/workflows/weekly-outcome-report.yml", crons: ["40 13 * * 1"], gated: { "-5": [], "-6": [] } },
    ];
    const theirs = { ...m, rows: m.rows.filter((r: any) => files.some((f) => r.trigger?.repo === "WKYS" && r.trigger.file === f.file)) };
    expect(cronProblems(theirs, "WKYS", files, -6)).toEqual([]);
    for (const f of ["wrangler.toml", "workers/jobs/wrangler.jsonc", "templates-site/wrangler.toml"]) expect(isDeployedWrangler(f), f).toBe(true);
    // a customer fills this file in and runs it on their own account; nothing of hers fires it
    for (const f of ["templates/dashboard/wrangler.jsonc", "tests/fixtures/wrangler.toml", "node_modules/x/wrangler.toml", "wrangler.lock"]) expect(isDeployedWrangler(f), f).toBe(false);
  });

  it("Boss OS's clock (21 Nov 2026): a worker-clocked job has one clock, and its workflow listens", () => {
    const files: Array<{ file: string; crons: string[]; gated: any; dispatch?: string[] }> = [];
    const wfDir = path.join(ROOT, ".github/workflows");
    for (const f of readdirSync(wfDir)) {
      const e = workflowEntry(`.github/workflows/${f}`, readFileSync(path.join(wfDir, f), "utf8"));
      if (e) files.push(e as any);
    }
    files.push(...workerFiles());
    // Counted from the source the Worker fires (clockRows, as cron/dispatch.ts calls it), never a literal: every
    // worker-clocked row is one the Worker's clock fires (a row naming another repo would be fired by nothing).
    const clocked = clockRows(m, "boss-os");
    expect(clocked.length).toBeGreaterThan(0);
    expect(m.rows.filter((r: any) => r.trigger?.clock === "worker").map((r: any) => r.id)).toEqual(clocked.map((r: any) => r.id));
    for (const r of clocked) {
      if (isContainerEvent(r.trigger.event)) continue;
      const f = files.find((x) => x.file === r.trigger.file);
      expect(f?.crons, `${r.trigger.file} keeps no schedule of its own`).toEqual([]);
      expect(f?.dispatch, `${r.trigger.file} listens for ${r.trigger.event}`).toContain(r.trigger.event);
    }
    expect(runnerRowProblems(m)).toEqual([]);
    expect(cronProblems(m, "boss-os", files, chicagoOffset())).toEqual([]);
    // NEGATIVE: two clocks — the workflow kept its schedule after its row moved to the Worker.
    const twice = files.map((f) => (f.file === ".github/workflows/job-your-day.yml" ? { ...f, crons: ["CRON_TZ=America/Chicago 40 6 * * *"] } : f));
    expect(cronProblems(m, "boss-os", twice, chicagoOffset()).join()).toMatch(/your-day: .*job-your-day.yml still has a schedule: of its own.*two clocks/);
    // NEGATIVE: the workflow does not listen for the event the clock sends.
    const deaf = files.map((f) => (f.file === ".github/workflows/job-your-day.yml" ? { ...f, dispatch: [] } : f));
    expect(cronProblems(m, "boss-os", deaf, chicagoOffset()).join()).toMatch(/your-day: Boss OS's clock fires "job-your-day", and .* does not listen for it/);
    // NEGATIVE: a clocked row's own crons are still held to its slots.
    const drift = { ...m, rows: m.rows.map((r: any) => (r.id === "catchups" ? { ...r, trigger: { ...r.trigger, crons: ["CRON_TZ=America/Chicago 25 6 * * *"] } } : r)) };
    expect(cronProblems(drift, "boss-os", files, chicagoOffset()).join()).toMatch(/catchups: says daily 06:20, but its crons fire daily 06:25/);
    // The reader: both YAML shapes of repository_dispatch types.
    expect(workflowDispatchTypes("on:\n  repository_dispatch:\n    types: [job-a, 'job-b']\n  workflow_dispatch:\n")).toEqual(["job-a", "job-b"]);
    expect(workflowDispatchTypes("on:\n  repository_dispatch:\n    types:\n      - job-c\n  push:\n")).toEqual(["job-c"]);
    expect(workflowDispatchTypes("on:\n  workflow_dispatch:\n")).toEqual([]);
  });

  it("every line of the approved week names jobs that really run that day, at that time", () => {
    const { problems, pending } = weekProblems(m);
    expect(problems).toEqual([]);
    expect(m.week.map((d: any) => d.day)).toEqual(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
    // Lines whose jobs live in another repo still being moved are named, and they are the minority.
    // Lines whose jobs live in another repo still being moved (1 Nov 2026) are named by schedule:check
    // as WAITING; they stay the minority, and every one says which jobs it is waiting on or why not.
    expect(pending.length).toBeLessThan(m.week.reduce((a: number, d: any) => a + d.items.length, 0) / 2);
    // NEGATIVE: a line that says Tuesday for a Wednesday job fails.
    const wrong = clone();
    wrong.week.find((d: any) => d.day === "tue").items.push({ time: "8:15", tag: "sl", text: "x", emails: true, refs: ["spry-weekly"] });
    expect(weekProblems(wrong).problems.join()).toMatch(/spry-weekly does not run then/);
  });
});

describe("the slot language", () => {
  it("plists, duties and crons speak it the same way", () => {
    expect(canonical(plistEvents("<key>StartCalendarInterval</key><array><dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict><dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict></array>", 1))).toEqual(["mon,fri 08:00"]);
    // An Eastern Mac's 00:30 on a Sunday is Saturday 23:30 Central.
    expect(canonical(plistEvents("<key>StartCalendarInterval</key><dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>0</integer><key>Minute</key><integer>30</integer></dict>", 1))).toEqual(["sat 23:30"]);
    expect(dutySlots({ local_hour: 5, local_minute: 30, cadence: "daily", weekdays: "[1,3,5]" })).toEqual(["mon,wed,fri 05:30"]);
    expect(dutySlots({ local_hour: 9, local_minute: 30, cadence: "monthly" })).toEqual(["day1 09:30"]);
    expect(canonical(cronEvents("13 13 * * 3", -6))).toEqual(["wed 07:13"]);
    expect(canonical(cronEvents("0 3 * * 1", -6))).toEqual(["sun 21:00"]);
    expect(canonical(cronEvents("*/15 * * * *", -6))).toEqual(["every 15m"]);
    // A cron GitHub reads in Chicago time is Central already, summer and winter.
    expect(workflowCrons('    - cron: "29 9 * * 5"  # all year\n      timezone: America/Chicago\n    - cron: "0 3 * * *"')).toEqual(["CRON_TZ=America/Chicago 29 9 * * 5", "0 3 * * *"]);
    expect(canonical(cronEvents("CRON_TZ=America/Chicago 29 9 * * 5", -5))).toEqual(["fri 09:29"]);
    const yaml = 'if [ "$SCHEDULE" = "13 12 * * 3" ] && [ "$offset" != "-0500" ]; then run=false; fi\nif [ "$SCHEDULE" = "13 13 * * 3" ] && [ "$offset" != "-0600" ]; then run=false; fi';
    expect(activeCrons({ crons: ["13 12 * * 3", "13 13 * * 3"], gated: gatedCrons(yaml) }, -6)).toEqual(["13 13 * * 3"]);
    expect(activeCrons({ crons: ["13 12 * * 3", "13 13 * * 3"], gated: gatedCrons(yaml) }, -5)).toEqual(["13 12 * * 3"]);
    // The clock-hour guard: keep the run only when Chicago shows 03.
    const byHour = (...crons: string[]) => `${crons.map((c) => `    - cron: '${c}'`).join("\n")}\n  hour=$(TZ=America/Chicago date +%H)\n  if [ "$hour" != "03" ]; then echo "go=no"; fi`;
    const pair = ["0 8 * * 0", "0 9 * * 0", "30 15 * * 1"];
    expect(activeCrons({ crons: pair, gated: gatedCrons(byHour(...pair)) }, -6)).toEqual(["0 9 * * 0", "30 15 * * 1"]);
    expect(activeCrons({ crons: pair, gated: gatedCrons(byHour(...pair)) }, -5)).toEqual(["0 8 * * 0", "30 15 * * 1"]);
    expect(activeCrons({ crons: ["0 8 * * 0"], gated: gatedCrons(byHour("0 8 * * 0")) }, -6)).toEqual(["0 8 * * 0"]);
    expect(displayWindow("Before 6am")).toEqual({ from: 0, to: 359 });
    expect(displayWindow("6:45pm")).toEqual({ from: 1125, to: 1125 });
    expect(displayWindow("7:00–8:00")).toEqual({ from: 420, to: 480 });
  });
});

describe("the Schedule page", () => {
  it("shows the brand once whether or not the name already includes it", () => {
    expect(jobTitle({ brand: "Example", name: "Example report" })).toBe("Example report");
    expect(jobTitle({ brand: "Example", name: "Example: Report" })).toBe("Example: Report");
    expect(jobTitle({ brand: "Example", name: "Report" })).toBe("Example: Report");
    expect(jobTitle({ brand: "Authority network", name: "Authority Network Autopilot" })).toBe("Authority Network Autopilot");
    expect(jobTitle({ brand: "Creator Network", name: "Daily Creator Network" })).toBe("Daily Creator Network");
    expect(jobTitle({ name: "Report" })).toBe("Report");
    const rows = (JSON.parse(readFileSync(path.join(ROOT, "src/shared/boss/schedule/manifest.json"), "utf8")) as { rows: Array<{ brand?: string; name: string }> }).rows;
    const branded = rows.filter((r) => r.brand);
    expect(branded.length).toBeGreaterThan(0);
    for (const r of branded) {
      const t = jobTitle(r).toLowerCase(), b = r.brand!.toLowerCase();
      expect(t.split(b).length - 1, `${r.brand} / ${r.name}`).toBe(1);
    }
  });

  it("says which clock starts each GitHub job: Boss OS's own clock for the Worker-fired rows", () => {
    const rows = (JSON.parse(readFileSync(path.join(ROOT, "src/shared/boss/schedule/manifest.json"), "utf8")) as { rows: Array<{ system: string; trigger: { clock?: string } }> }).rows;
    const worker = rows.filter((r) => r.trigger.clock === "worker");
    expect(worker.length).toBeGreaterThan(0);
    const ownClock = firedBy({ system: "github", trigger: { clock: "worker" } });
    const github = firedBy({ system: "github", trigger: {} });
    expect(new Set([ownClock, github, ""]).size).toBe(3);
    for (const r of rows) expect(firedBy(r)).toBe(r.trigger.clock === "worker" ? ownClock : r.system === "github" ? github : "");
  });

  it("renders the manifest itself and sits in ☰ More next to the Email Map", () => {
    const page = readFileSync(path.join(ROOT, "src/client/boss/pages/Schedule.tsx"), "utf8");
    expect(page).toContain('from "@shared/boss/schedule/manifest.json"');
    const shell = readFileSync(path.join(ROOT, "src/client/boss/components/Shell.tsx"), "utf8");
    expect(shell).toMatch(/label: "Maps", tabs: \[[^\n]*"emails", "social", "schedule"/);
    expect(readFileSync(path.join(ROOT, "src/client/boss/App.tsx"), "utf8")).toMatch(/tab === "schedule" \? \(\s*<Schedule \/>/);
  });

  it("the approved plan is committed and points at the page", () => {
    const doc = readFileSync(path.join(ROOT, m.approved.doc), "utf8");
    expect(doc).toContain("☰ More → On and off");
    expect(doc).toContain(m.approved.artifact);
    // No per-line wording pin (8 Nov 2026): the doc is the plan as approved and is "not edited when a time
    // moves (the page is)", so a pin on its words made a real move (How We Know's food nights, 2 Nov)
    // impossible to show. weekProblems still holds every line to the jobs and times that really run.
    expect(weekProblems(m).problems).toEqual([]);
  });
});

describe("the Spry Labs weekly", () => {
  const now = Date.parse("2026-11-04T14:15:00Z");
  const fresh = (sites: any[], extra = {}) => ({ summary: { schema: SPRY_WEEKLY.schema, generated_at: "2026-11-04T13:20:00Z", sites, notes: [], ...extra } });

  it("every source is a weekly report the Schedule carries, and none sends its own email", () => {
    for (const s of SPRY_WEEKLY.sources) {
      const row = m.rows.find((r: any) => r.trigger.repo === s.repo && r.trigger.file === s.workflow);
      expect(row, `${s.repo} ${s.workflow}`).toBeTruthy();
    }
    expect(m.rows.find((r: any) => r.id === "spry-weekly").slots).toEqual(["wed 10:25"]);
  });

  it("every Wednesday source is ready on the slot it promises, before 08:15, on the week's 7:00–8:00 line", () => {
    const wed = m.week.find((d: any) => d.day === "wed").items.find((i: any) => i.time === "7:00–8:00" && i.refs.includes("aplayer-mode-weekly-outcome-report"));
    const timed = SPRY_WEEKLY.sources.filter((s: any) => /^\d\d:\d\d$/.test(s.ready_by_ct));
    expect(timed.map((s: any) => s.repo)).toEqual(expect.arrayContaining(["approvalprep", "dream-wedding-builder"]));
    for (const s of timed) {
      const row = m.rows.find((r: any) => r.trigger.repo === s.repo && r.trigger.file === s.workflow);
      expect(row.slots, s.key).toContain(`wed ${s.ready_by_ct}`);
      expect(s.ready_by_ct < "08:15", s.key).toBe(true);
      expect(wed.refs, s.key).toContain(row.id);
    }
    expect(new Set(timed.map((s: any) => s.ready_by_ct)).size).toBe(timed.length);
  });

  it("a business's four own lines (sales, search, Pinterest, pages) all reach the email", () => {
    const notes = ["Sales: 1 paid order this week.", "Search: not read: no record.", "Pinterest (week to Oct 31): 2 visits from pins.", "Pages this week: 3 pages refreshed."];
    const mail = composeSpryWeekly({ approvalprep: fresh([{ host: "approvalprep.com", state: "fine", why: [] }], { notes }) }, { now });
    const section = mail.sections.find((s: any) => s.title === "ApprovalPrep");
    // Every line reaches her; the system word "not read" says "not measured" on her email (7 Nov 2026).
    for (const n of notes) expect(section!.items).toContain(n.replace(/\bnot read\b/gi, "not measured"));
    expect(section!.items).toContain("Search: not measured: no record.");
    expect(section!.items.join(" ")).not.toMatch(/not read/);
    expect(mail.sections.find((s: any) => s.title === "Dream Wedding")!.items[0]).toMatch(/^No report this week/);
  });

  it("rule 0: a report that did not arrive is a plain line, never silence", () => {
    const mail = composeSpryWeekly({ "aplayer-mode": fresh([{ host: "aplayermode.com", state: "fine", why: [] }]) }, { now });
    // Every business section, then the one "Search loop" section (1 Nov 2026).
    expect(mail.sections).toHaveLength(SPRY_WEEKLY.sources.length + 1);
    expect(mail.missing).toBe(SPRY_WEEKLY.sources.length - 1);
    for (const s of mail.sections.slice(1, SPRY_WEEKLY.sources.length)) expect(s.items[0]).toMatch(/^No report this week/);
    // An unread loop is said for every site, never a zero and never left out.
    const loop = mail.sections[SPRY_WEEKLY.sources.length]!;
    expect(loop.title).toBe("Search loop");
    expect(loop.items).toHaveLength(SPRY_WEEKLY.search_loop.sites.length);
    for (const i of loop.items) expect(i).toMatch(/: could not be read this week\.$/);
    expect(JSON.stringify(loop.items)).not.toMatch(/\b0\b/);
    expect(mail.happened).toMatch(/did not arrive/);
  });

  it("a stale report is named as stale, and client or parked sites are never named", () => {
    const old = { summary: { ...fresh([]).summary, generated_at: "2026-10-28T13:00:00Z" } };
    const site = composeSpryWeekly({ "aplayer-mode": old, "citation-velocity": fresh([
      { host: "horselegalguide.com", state: "needs-a-look", why: ["x"] },
      { host: "heygetonmylevel.com", state: "needs-a-look", why: ["y"] },
      { host: "theindustryguides.com", state: "needs-a-look", why: ["impressions down"] },
    ]) }, { now });
    expect(site.sections[0]!.items[0]).toMatch(/not this week/);
    // The business sections never name a client or a parked business. heygetonmylevel's business is
    // still parked; its SEARCH work is in since 1 Nov 2026, so it has exactly one Search loop line.
    const text = JSON.stringify(site.sections.filter((s: any) => s.title !== "Search loop"));
    expect(text).not.toMatch(/horselegalguide|heygetonmylevel/);
    const loopText = site.sections.find((s: any) => s.title === "Search loop")!.items;
    expect(loopText.filter((i: string) => /heygetonmylevel/.test(i))).toHaveLength(1);
    expect(JSON.stringify(loopText)).not.toMatch(/horse|hicks|dianne|detoxdenver|cynthia|porch/i);
    expect(text).toContain("theindustryguides.com: impressions down.");
    expect(hostAllowed("www.hicksconsulting.org")).toBe(false);
  });

  describe("the search loop line (owner, 1 Nov 2026)", () => {
    const week = (site: string, over: any = {}) => ({ schema: "search-loop-week-v1", site, generated_at: "2026-11-03T12:00:00Z", state: "running", published: 21, indexed: 38, pace: 10, ai_visitors: 4, ai_bot_hits: 90, conversions: 2, wins: 2, undone: 1, merged: 0, held_by_cap: 2, redirected: [], cap: { max_live_pages: 20, live: 18, room: 2, why: "started at 20" }, notes: [], run_url: "https://github.com/x", ...over });
    const all = (v: any) => Object.fromEntries(SPRY_WEEKLY.search_loop.sites.flatMap((x: any) => x.repos).map((r: string) => [r, v]));

    it("her sites only: never a client site, never Porch & Party (not Spry Labs), every Spry Labs seller", () => {
      const repos = SPRY_WEEKLY.search_loop.sites.flatMap((x: any) => x.repos);
      expect(repos.sort()).toEqual(["approvalprep", "dailystory", "dream-wedding-builder", "heygetonmylevel", "local-guides-citation-velocity", "local-guides-generator", "sprylabs-hpc-site"]);
      for (const bad of ["horse-legal-guide-velocity", "hicks-consulting-canonical", "dianne-place-recovery-services", "cynthia-brown-dds-site", "p-n-p"]) expect(repos).not.toContain(bad);
    });

    it("one plain line per site from its report", () => {
      const loop = all({ weeks: [], adopted: false });
      loop["approvalprep"] = { weeks: [week("approvalprep.com")], adopted: true };
      const { section, late } = loopSection(loop, { now });
      expect(section.items).toContain("ApprovalPrep: 21 new pages, 2 more queued, 38 showing in Google, 4 visits from AI tools, 2 sales, 2 improved, 1 rolled back.");
      expect(late).toEqual([]);
    });

    it("several sites in one business add up, and a re-run never counts twice", () => {
      const loop = all({ weeks: [], adopted: false });
      loop["local-guides-generator"] = { weeks: [week("uscisexam.com"), week("uscisexam.com", { generated_at: "2026-11-02T12:00:00Z", published: 99 }), week("dentistryguides.com", { published: 1, merged: 3, redirected: [{ query: "q", strengthen: "https://dentistryguides.com/guides/x/" }] })], adopted: true };
      const { section } = loopSection(loop, { now });
      expect(section.items).toContain("Industry Guides: 22 new pages, 4 more queued, 1 folded into existing pages, 76 showing in Google, 8 visits from AI tools, 4 form fills, 4 improved, 2 rolled back, 3 merged into others (across 2 sites).");
    });

    it("a business whose sites run different engines adds up the caps it read and says how many sites have none", () => {
      const loop = all({ weeks: [], adopted: false });
      loop["local-guides-citation-velocity"] = { weeks: [week("theindustryguides.com", { published: 13, cap: { max_live_pages: 13, live: 13, room: 0, why: "start" }, held_by_cap: 0, redirected: [] })], adopted: true };
      loop["local-guides-generator"] = { weeks: [week("uscisexam.com", { published: 0, cap: undefined, held_by_cap: undefined, redirected: undefined }), week("dentistryguides.com", { published: 0, cap: undefined, held_by_cap: undefined, redirected: undefined })], adopted: true };
      const { section } = loopSection(loop, { now });
      const ig = section.items.find((i: string) => i.startsWith("Industry Guides"))!;
      // The queue read on one site counts; the two without one do not blank it (7 Nov 2026: plain words).
      expect(ig).toMatch(/^Industry Guides: 13 new pages, 0 more queued, .* \(across 3 sites\)\.$/);
      expect(ig).not.toMatch(/not measured yet: [^.]*the queue/);
      // Every site without a cap: still not read, never a 0 cap.
      loop["local-guides-citation-velocity"] = { weeks: [], adopted: false };
      const only = loopSection(loop, { now }).section.items.find((i: string) => i.startsWith("Industry Guides"))!;
      expect(only).toMatch(/not measured yet: [^.]*the queue/);
      expect(only).not.toMatch(/0 more queued/);
    });

    it("rule 0: not adopted says not started yet; adopted with nothing fresh says it did not arrive; a missing number is not read, never 0", () => {
      const loop = all({ weeks: [], adopted: false });
      loop["dailystory"] = { weeks: [week("time-2-read.com", { generated_at: "2026-10-20T12:00:00Z" })], adopted: true };
      loop["approvalprep"] = { weeks: [week("approvalprep.com", { ai_visitors: null, conversions: undefined, cap: undefined })], adopted: true };
      const { section, late } = loopSection(loop, { now });
      expect(section.items).toContain("Dream Wedding: not started yet.");
      expect(section.items).toContain("Time-2-Read: this week's report did not arrive. The team checks why.");
      expect(late).toEqual(["time-2-read"]);
      const ap = section.items.find((i: string) => i.startsWith("ApprovalPrep"))!;
      expect(ap).toMatch(/not measured yet: [^.]*AI visits/);
      expect(ap).toMatch(/not measured yet: [^.]*sales/);
      expect(ap).toMatch(/not measured yet: [^.]*the queue/);
      expect(ap).not.toMatch(/\b0 (visits|sales)|\bnot read\b/);
    });
  });

  it("a quiet week says so in one line", () => {
    const all = Object.fromEntries(SPRY_WEEKLY.sources.map((s: any) => [s.key, fresh([{ host: "aplayermode.com", state: "fine", why: [] }])]));
    expect(composeSpryWeekly(all, { now }).happened).toBe("Every Spry Labs business reported this week, and all is quiet.");
  });
});

describe("schedule-check sees a launchd job that is installed and not loaded (23 Nov 2026)", () => {
  it("names an installed, unloaded label; passes a loaded one and her pauses; a list it could not read is unknown, never loaded", () => {
    const m = { rows: [
      { id: "a", trigger: { launchd: "com.seq.boss-ai-visibility" } },
      { id: "b", trigger: { launchd: "com.seq.loaded-job" } },
      { id: "c", trigger: { launchd: "com.seq.paused-job" } },
      { id: "d", trigger: { launchd: "com.seq.not-installed" } },
    ] };
    const jobs = { "com.seq.boss-ai-visibility": ["tue 12:00"], "com.seq.loaded-job": ["daily 03:00"], "com.seq.paused-job": ["daily 04:00"] };
    const list = "PID\tStatus\tLabel\n-\t0\tcom.seq.loaded-job\n123\t0\tcom.apple.something\n";
    const disabled = 'disabled services = {\n\t"com.seq.paused-job" => disabled\n\t"com.seq.boss-ai-visibility" => enabled\n}';
    expect(unloadedLabels(m, jobs, list, disabled)).toEqual([{ label: "com.seq.boss-ai-visibility", state: "not loaded" }]);
    expect(unloadedLabels(m, jobs, list + "-\t0\tcom.seq.boss-ai-visibility\n", disabled)).toEqual([]);
    expect(unloadedLabels(m, jobs, null, disabled).map((u: any) => u.state)).toEqual(["unknown", "unknown", "unknown"]);
    expect(unloadedLabels(m, jobs, "", "")).toHaveLength(3);
  });
});

describe("the check against GitHub can fail, and never calls an unread job on or off (23 Dec 2026)", () => {
  const WF = ".github/workflows/post.yml";
  const row = (over = {}) => ({ id: "site-post", slots: ["daily 09:00"], trigger: { repo: "site", file: WF }, ...over });
  const b64 = (s: string) => ({ content: Buffer.from(s).toString("base64") });
  const timed = 'on:\n  schedule:\n    - cron: "0 15 * * *"\n';
  /** A pretend GitHub: one switched-on timed workflow, one switched-off one, one wrangler cron. */
  const hub = (over: Record<string, unknown> = {}) => (p: string): any => {
    const answers: Record<string, unknown> = {
      "repos/o/site/actions/workflows?per_page=100": { workflows: [{ path: WF, state: "active" }, { path: ".github/workflows/off.yml", state: "disabled_manually" }] },
      "repos/o/site/git/trees/HEAD?recursive=1": { tree: [WF, ".github/workflows/off.yml", "wrangler.toml", "README.md"].map((path) => ({ type: "blob", path })) },
      [`repos/o/site/contents/${WF}`]: b64(timed),
      "repos/o/site/contents/wrangler.toml": b64('name = "site-worker"\n[triggers]\ncrons = ["30 7 * * *"]\n'),
      ...over,
    };
    if (!(p in answers) || answers[p] instanceof Error) throw answers[p] ?? new Error(`404 ${p}`);
    return answers[p];
  };

  it("reads workflows and wrangler crons, leaving switched-off workflows out", () => {
    const files = repoCronFilesApi("o", "site", { api: hub() });
    expect(files.map((f: any) => f.file)).toEqual([WF, "wrangler.toml"]);
  });

  it("throws, never returns a short list, when GitHub does not give the whole truth", () => {
    expect(() => repoCronFilesApi("o", "site", { api: hub({ "repos/o/site/actions/workflows?per_page=100": new Error("502") }) })).toThrow(/switched off/);
    expect(() => repoCronFilesApi("o", "site", { api: hub({ "repos/o/site/git/trees/HEAD?recursive=1": { truncated: true, tree: [] } }) })).toThrow(/every file/);
    expect(() => repoCronFilesApi("o", "site", { api: hub({ [`repos/o/site/contents/${WF}`]: {} }) })).toThrow(/no content/);
    expect(() => repoCronFilesApi("o", "site", { api: hub({ [`repos/o/site/contents/${WF}`]: new Error("403") }) })).toThrow(/403/);
    expect(disabledWorkflows("o", "site", { api: () => ({ message: "Not Found" }) })).toBeNull();
  });

  it("says could not check for a repo GitHub would not answer for, and counts no file", () => {
    const m = { rows: [row()] };
    const filesOf = () => { throw new Error("rate limited"); };
    const silent = repoProblems(m, ["site"], { disabledOf: () => null, filesOf, offset: -6 });
    const unread = repoProblems(m, ["site"], { disabledOf: () => new Set(), filesOf, offset: -6 });
    // Even when the files themselves can be read, an unknown on/off list means nothing is judged or counted.
    const half = repoProblems(m, ["site"], { disabledOf: () => null, filesOf: () => [{ file: WF, crons: ["0 15 * * *"], dispatch: [] }], offset: -6 });
    for (const got of [silent, unread, half]) {
      expect(got.files).toBe(0);
      expect(got.problems).toHaveLength(1);
      expect(got.problems[0]).toMatch(/^site: could not check/);
    }
  });

  it("flags a paused row only when the workflow still runs, and an unpaused row that is switched off", () => {
    const m = { rows: [row({ paused: "off for now" })] };
    const stillTimed = [{ file: WF, crons: ["0 15 * * *"] }];
    expect(pausedProblems(m, "site", new Set(), stillTimed)).toHaveLength(1);
    expect(pausedProblems(m, "site", new Set(), [{ file: WF, crons: [] }])).toEqual([]);
    expect(pausedProblems(m, "site", new Set(), [])).toEqual([]);
    expect(pausedProblems(m, "site", new Set())).toHaveLength(1);
    expect(pausedProblems({ rows: [row({ paused: "off", trigger: { repo: "site", file: WF, clock: "worker" } })] }, "site", new Set(), [])).toHaveLength(1);
    expect(pausedProblems({ rows: [row()] }, "site", new Set([WF]), [])[0]).toMatch(/switched off on GitHub/);
  });

  it("notes a private repo it cannot see from GitHub, and fails a public one that is gone", async () => {
    const m = { rows: [row(), row({ id: "gone-post", trigger: { repo: "gone", file: WF } })] };
    const priv = await unseenRepoProblems(m, ["gone"], { onGithub: true, isPublic: async () => false });
    expect(priv.problems).toEqual([]);
    expect(priv.notes[0]).toMatch(/^NOT CHECKED site: /);
    const pub = await unseenRepoProblems(m, ["gone"], { onGithub: true, isPublic: async () => true });
    expect(pub.problems).toEqual(["site-post: repo site is not one of hers any more (archived, renamed or a client's)"]);
    const mac = await unseenRepoProblems(m, ["gone"], { isPublic: async () => false });
    expect(mac.problems).toHaveLength(1);
  });
});
