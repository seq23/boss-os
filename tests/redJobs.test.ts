import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DUTY_WINDOW_MS, classify, dutyFailures, lastStop, lowOutput, main as runRedJobs, redRows, scrub, sectionLines, stopSentence } from "../scripts/ops/red-jobs.mjs";
import { MORNING_SECTION_SPECS } from "../src/shared/boss/mail/morningSections.mjs";
import { buildDay } from "../scripts/ops/your-day.mjs";

// The real 4 Dec 2026 `launchctl list` shape: PID, last exit, label.
const LIST = [
  "PID\tStatus\tLabel",
  "-\t0\tcom.seq.boss-mac-cleanup",
  "-\t13\tcom.seq.boss-ahrefs-audit",
  "-\t7\tcom.seq.boss-repo-change",
  "-\t1\tcom.seq.boss-t2r-groups",
  "-\t-9\tcom.seq.boss-killed",
  "412\t0\tcom.seq.boss-agent",
  "-\t1\tcom.apple.something",
].join("\n");
const T = 1_764_800_000_000;
const main: typeof runRedJobs = (options) => runRedJobs({ paused: () => new Map(), ...options });
const CLEAN = async () => [{ local_job: "risk-watch.mjs", duty_id: "duty_risk_watch", outcome: "ok", finished_at: T, reason: null }];
const LOGS: Record<string, { path: string; mtime: number; tail: string }[]> = {
  "com.seq.boss-ahrefs-audit": [{ path: "/x/ahrefs.log", mtime: T, tail: "[22:24:12] NAMED STOP [AUDIT_UNREAD] the audit page did not load; it tries again at 11:27 PM.\nSALVAGE NONE" }],
  "com.seq.boss-repo-change": [{ path: "/x/repo.log", mtime: T, tail: "=== NAMED STOP [NOTHING_CLAIMABLE] no repo change is waiting for this Mac. ===" }],
  "com.seq.boss-t2r-groups": [{ path: "/x/t2r.log", mtime: T, tail: "t2r-groups stopped: Both research seats were unavailable.\nNOTE [NO_OUTPUT_LINE] printed no OUTPUT line" }],
};

describe("red jobs (Kendra, 4 Dec 2026)", () => {
  it("lists only com.seq jobs whose last exit is nonzero, signals included", () => {
    expect(redRows(LIST)).toEqual([
      { label: "com.seq.boss-ahrefs-audit", status: 13 },
      { label: "com.seq.boss-repo-change", status: 7 },
      { label: "com.seq.boss-t2r-groups", status: 1 },
      { label: "com.seq.boss-killed", status: -9 },
    ]);
  });

  it("reads both named-stop shapes on the Mac, the newest line wins, none is null", () => {
    expect(lastStop("NAMED STOP [A_ONE] x\nNAMED STOP [B_TWO] y")?.code).toBe("B_TWO");
    expect(lastStop("NAMED STOP: DRIVE_BACKUP_FAILED — see /Users/me/Library/Logs/d.log")?.code).toBe("DRIVE_BACKUP_FAILED");
    expect(lastStop("all fine\nOUTPUT 3 rows")).toBeNull();
  });

  it("idle pollers are counted, named stops listed with the job's own sentence, a silent failure is broken", () => {
    const idle = classify({ label: "com.seq.boss-repo-change", status: 7, logs: LOGS["com.seq.boss-repo-change"]! }, "Repo changes");
    expect(idle.kind).toBe("idle");
    const hunt = classify({ label: "com.seq.boss-hunt-ondemand", status: 7, logs: [{ path: "/x/h.log", mtime: T, tail: "NAMED STOP [NO_HUNT_QUEUED] no open task carries a hunt request." }] }, "Buyer hunt on request");
    expect(hunt.kind).toBe("idle");
    const stopped = classify({ label: "com.seq.boss-ahrefs-audit", status: 13, logs: LOGS["com.seq.boss-ahrefs-audit"]! }, "Ahrefs audit fix");
    expect(stopped).toMatchObject({ kind: "stopped", code: "AUDIT_UNREAD" });
    expect(stopped.text).toBe("Ahrefs audit fix stopped on its last run: the audit page did not load; it tries again at 11:27 PM.");
    const broken = classify({ label: "com.seq.boss-t2r-groups", status: 1, logs: LOGS["com.seq.boss-t2r-groups"]! }, "Time-2-Read groups");
    expect(broken.kind).toBe("broken");
    expect(broken.text).toMatch(/failed on its last run without saying why/);
    const nolog = classify({ label: "com.seq.boss-killed", status: -9, logs: [] }, "Killed job");
    expect(nolog.kind).toBe("broken");
  });

  it("a stale second log (another run) never supplies the stop", () => {
    const logs = [
      { path: "/x/new.log", mtime: T, tail: "crashed with no word" },
      { path: "/x/old.err", mtime: T - 30 * 86_400_000, tail: "NAMED STOP [RUN_NOT_RECORDED] from October" },
    ];
    expect(classify({ label: "com.seq.boss-x", status: 1, logs }, "X").kind).toBe("broken");
    const same = [logs[0]!, { ...logs[1]!, mtime: T - 60_000 }];
    expect(classify({ label: "com.seq.boss-x", status: 1, logs: same }, "X").code).toBe("RUN_NOT_RECORDED");
  });

  it("her email gets no code word, path, address or secret from a log", () => {
    expect(stopSentence("NAMED STOP: DRIVE_BACKUP_FAILED — see /Users/me/Library/Logs/drive-backup/2026-12-03.log (if errors)")).toBe("(if errors)");
    expect(scrub("mail owner@example.com key sk-abcdefghijklmnop and " + "a".repeat(44))).toBe("mail [address] key [secret] and [secret]");
    const j = classify({ label: "com.seq.boss-y", status: 2, logs: [{ path: "/x/y.log", mtime: T, tail: "NAMED STOP [ACCOUNT] token ghp_ABCDEFGHIJKLMNOP1234 for st@time-2-read.com refused" }] }, "Y");
    expect(j.text).not.toMatch(/ghp_|@|NAMED STOP|\[ACCOUNT\]/);
    expect(j.detail).not.toMatch(/ghp_ABCDEF|st@time-2-read/);
  });

  it("broken first, then stopped, then one idle line; capped with a count", () => {
    const jobs = [
      classify({ label: "com.seq.boss-ahrefs-audit", status: 13, logs: LOGS["com.seq.boss-ahrefs-audit"]! }, "A"),
      classify({ label: "com.seq.boss-t2r-groups", status: 1, logs: LOGS["com.seq.boss-t2r-groups"]! }, "B"),
      classify({ label: "com.seq.boss-repo-change", status: 7, logs: LOGS["com.seq.boss-repo-change"]! }, "C"),
    ];
    const s = sectionLines(jobs);
    expect(s).toMatchObject({ broken: 1, stopped: 1, idle: 1 });
    expect(s.lines.map((l) => l.text)).toEqual([jobs[1]!.text, jobs[0]!.text, "C: nothing was waiting, which is not a fault."]);
    const many = Array.from({ length: 20 }, (_, i) => classify({ label: `com.seq.j${i}`, status: 1, logs: [] }, `J${i}`));
    const capped = sectionLines(many);
    expect(capped.lines).toHaveLength(16);
    expect(capped.lines[15]!.text).toBe("5 more stopped jobs are on the Schedule page.");
  });

  it("Rule 0: an unreadable launchctl, or one with no com.seq job, is a named stop and writes nothing", async () => {
    const writes: unknown[] = [];
    const errs: string[] = [];
    expect(await main({ duties: CLEAN, list: () => { throw new Error("launchctl: boom"); }, write: (...a) => writes.push(a), log: () => {}, err: (s) => errs.push(s) })).toBe(2);
    expect(await main({ duties: CLEAN, list: () => "PID\tStatus\tLabel\n", write: (...a) => writes.push(a), log: () => {}, err: (s) => errs.push(s) })).toBe(2);
    expect(writes).toHaveLength(0);
    expect(errs.every((e) => e.startsWith("NAMED STOP [LAUNCHCTL_UNREAD]"))).toBe(true);
  });

  it("a section Boss OS did not keep is exit 9, never a quiet success", async () => {
    const errs: string[] = [];
    const rc = await main({ duties: CLEAN, list: () => LIST, logs: (l) => LOGS[l] ?? [], write: () => { throw new Error("NAMED STOP [MORNING_STORE_UNREACHED] x"); }, log: () => {}, err: (s) => errs.push(s) });
    expect(rc).toBe(9);
    expect(errs[0]).toMatch(/SECTION_NOT_WRITTEN/);
  });

  it("writes the red_jobs section with a census line; an all-clear day writes an empty section", async () => {
    const out: string[] = [];
    let written: { section: string; data: { title: string; lines: { text: string }[] } } | null = null;
    expect(await main({ duties: CLEAN, manifest: () => ({ rows: [] }), list: () => LIST, logs: (l) => LOGS[l] ?? [], write: (section, data) => { written = { section, data }; }, log: (s) => out.push(s), err: () => {} })).toBe(0);
    expect(written!.section).toBe("red_jobs");
    expect(written!.data.lines).toHaveLength(4);
    expect(out.at(-1)).toBe("OUTPUT 3 red jobs (2 broken, 1 stopped by name, 1 idle; 0 from Boss OS duties)");
    expect(written!.data.title).toBe("Kendra: 3 jobs stopped");
    expect(await main({ duties: CLEAN, manifest: () => ({ rows: [] }), list: () => "-\t0\tcom.seq.boss-mac-cleanup", logs: () => [], write: (section, data) => { written = { section, data }; }, log: (s) => out.push(s), err: () => {} })).toBe(0);
    expect(written!.data.lines).toEqual([]);
    expect(out.at(-1)).toBe("OUTPUT 0 red jobs (0 broken, 0 stopped by name, 0 idle; 0 from Boss OS duties)");
    expect(written!.data.title).toBe("Kendra: every Mac job and Boss OS duty ran clean");
  });

  it("the section is expected daily and her morning email names what stopped on its one system line, never what is only waiting", () => {
    const spec = MORNING_SECTION_SPECS.find((s: { name: string }) => s.name === "red_jobs");
    expect(spec).toMatchObject({ catchUp: "red:jobs" });
    expect(spec!.expect).toHaveLength(7);
    const lines = [{ text: "Ahrefs audit fix stopped on its last run: every runner is out of usage.", links: [] }, { text: "Waiting for AI plan room, not broken; each runs again on its next slot: Weekly scout.", links: [], quiet: true }];
    const note = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] },
      morning: { red_jobs: { section: "red_jobs", at: "2026-12-05T12:25:00Z", title: "Kendra: 1 Mac job stopped", lines } } }, Date.parse("2026-12-05T12:40:00Z"));
    expect(note.text).toContain("1 thing stopped, and the team has it.");
    expect(note.text).not.toContain("Weekly scout");
    expect(note.text).toContain(lines[0]!.text);
  });
});

describe("red jobs read Boss OS duty failures (4 Dec 2026 redo plan: not just the Mac's exit codes)", () => {
  const NOW = T + 3600_000;
  const MANIFEST = { rows: [
    { name: "Risk watch", trigger: { duty: "duty_risk_watch", launchd: ["com.seq.boss-risk-watch"] } },
    { name: "Ahrefs audit fix", trigger: { duty: "duty_site_audit_repair", launchd: ["com.seq.boss-ahrefs-audit"] } },
  ] };
  // The real 4 Dec 2026 /employees/operations local_jobs shape (latest run per local job).
  const RUNS = [
    { local_job: "risk-watch.mjs", duty_id: "duty_risk_watch", name: "Toni: risk watch", outcome: "failed", finished_at: T, reason: "NAMED STOP [BILLING_MAIL_UNREAD] At least one source will be retried" },
    { local_job: "ahrefs-audit-fix.sh", duty_id: "duty_site_audit_repair", outcome: "failed", finished_at: T, reason: "NAMED STOP [AUDIT_UNREAD] the audit page did not load" },
    { local_job: "ledger-hunt.mjs", duty_id: "duty_ledger_hunt", name: null, outcome: "failed", finished_at: T, reason: "at completeHunt (file:///Users/x/.boss-os/runtime/scripts/ops/ledger-hunt.mjs:12)" },
    { local_job: "repo-change.sh", duty_id: "duty_repo_change", outcome: "failed", finished_at: T, reason: "NAMED STOP [NOTHING_CLAIMABLE] nothing waiting" },
    { local_job: "old.mjs", duty_id: "duty_old", outcome: "failed", finished_at: NOW - DUTY_WINDOW_MS - 1, reason: "NAMED STOP [X_Y] long ago" },
    { local_job: "fine.mjs", duty_id: "duty_fine", outcome: "ok", finished_at: T, reason: null },
  ];

  it("a duty that exits 0 at launchd but failed in Boss OS is listed, named from the Schedule, by its own stop", () => {
    const jobs = dutyFailures(RUNS, { now: NOW, manifest: MANIFEST });
    const risk = jobs.find((j) => j.label === "duty:duty_risk_watch")!;
    expect(risk).toMatchObject({ kind: "stopped", code: "BILLING_MAIL_UNREAD", name: "Risk watch" });
    expect(risk.text).toBe("Risk watch stopped on its last run: At least one source will be retried");
    expect(jobs.find((j) => j.label === "duty:duty_ledger_hunt")).toMatchObject({ kind: "broken", name: "ledger hunt" });
    expect(jobs.find((j) => j.label === "duty:duty_repo_change")).toMatchObject({ kind: "idle" });
    expect(jobs.map((j) => j.label)).not.toContain("duty:duty_old");     // outside the window: paused or not run since
    expect(jobs.map((j) => j.label)).not.toContain("duty:duty_fine");
  });

  it("the edge of the window: a run exactly 30 h old is in, one millisecond older is out", () => {
    const at = (finished_at: number) => dutyFailures([{ ...RUNS[0]!, finished_at }], { now: NOW, manifest: MANIFEST }).length;
    expect(at(NOW - DUTY_WINDOW_MS)).toBe(1);
    expect(at(NOW - DUTY_WINDOW_MS - 1)).toBe(0);
  });

  it("a duty whose launchd job is already red is not listed twice", () => {
    const jobs = dutyFailures(RUNS, { now: NOW, manifest: MANIFEST, macRed: new Set(["com.seq.boss-ahrefs-audit"]) });
    expect(jobs.map((j) => j.label)).not.toContain("duty:duty_site_audit_repair");
    expect(jobs.map((j) => j.label)).toContain("duty:duty_risk_watch");
  });

  it("Rule 0: no list, or an empty one, is unread, never 'no duty failed'", () => {
    expect(() => dutyFailures(undefined)).toThrow(/no list/);
    expect(() => dutyFailures({ error: "x" })).toThrow(/no list/);
    expect(() => dutyFailures([])).toThrow(/no duty runs/);
  });

  it("main lists Mac and duty failures together in one section", async () => {
    const out: string[] = [];
    let written: { title: string; lines: { text: string }[] } | null = null;
    const rc = await main({ list: () => LIST, logs: (l) => LOGS[l] ?? [], duties: async () => RUNS, manifest: () => MANIFEST, now: NOW,
      write: (_s, d) => { written = d; }, log: (s) => out.push(s), err: () => {} });
    expect(rc).toBe(0);
    // ahrefs is red at launchd (exit 13) AND failed as a duty: listed once, from the Mac side.
    expect(written!.lines.filter((l) => /Ahrefs|ahrefs/.test(l.text))).toHaveLength(1);
    expect(written!.lines.some((l) => l.text.startsWith("Risk watch stopped on its last run"))).toBe(true);
    expect(out.at(-1)).toBe("OUTPUT 5 red jobs (3 broken, 2 stopped by name, 2 idle; 3 from Boss OS duties)");
  });

  it("logs held jobs and leaves their previous Mac and duty failures out of the census and section", async () => {
    const out: string[] = [];
    let section: { lines: { job?: string }[] } | undefined;
    const held = new Map([
      ["com.seq.boss-t2r-groups", { until: "manual", why: "owner pause" }],
      ["com.seq.boss-risk-watch", { until: "2026-12-20", why: "waiting on review" }],
    ]);
    const rc = await main({ list: () => LIST, logs: (label) => LOGS[label] ?? [], duties: async () => RUNS,
      manifest: () => MANIFEST, now: NOW, paused: () => held, log: (line) => out.push(line),
      write: (_name, data) => { section = data; } });

    expect(rc).toBe(0);
    expect(out.filter((line) => line.startsWith("HELD "))).toEqual([
      "HELD com.seq.boss-t2r-groups manual owner pause",
      "HELD com.seq.boss-risk-watch 2026-12-20 waiting on review",
    ]);
    expect(out.find((line) => line.startsWith("OUTPUT "))).toMatch(/^OUTPUT 3 red jobs \(2 broken, 1 stopped by name, 2 idle; 2 from Boss OS duties\)/);
    expect(section?.lines.map((line) => line.job).filter(Boolean)).toEqual([
      "com.seq.boss-killed", "duty:duty_ledger_hunt", "com.seq.boss-ahrefs-audit",
    ]);
  });

  it("names an unreadable paused list while still completing the sweep", async () => {
    const out: string[] = [];
    const writes: string[] = [];
    const rc = await main({ list: () => LIST, logs: () => [], duties: CLEAN, manifest: () => ({ rows: [] }), paused: () => null,
      log: (line) => out.push(line), write: (name) => writes.push(name) });

    expect(rc).toBe(0);
    expect(out.some((line) => line.startsWith("NOTE [PAUSED_LIST_UNREAD]"))).toBe(true);
    expect(out.some((line) => line.startsWith("HELD "))).toBe(false);
    expect(out.some((line) => /^OUTPUT 4 red jobs\b/.test(line))).toBe(true);
    expect(writes).toEqual(["red_jobs"]);
  });

  it("outage: Boss OS unreachable still writes the Mac's half, says the duties were not read first, and exits 3", async () => {
    const errs: string[] = [];
    let written: { title: string; lines: { text: string }[] } | null = null;
    const rc = await main({ list: () => LIST, logs: (l) => LOGS[l] ?? [], duties: async () => { throw new Error("NAMED STOP [UNLOCK_FAILED] Boss OS refused the passcode (503)."); },
      manifest: () => MANIFEST, now: NOW, write: (_s, d) => { written = d; }, log: () => {}, err: (s) => errs.push(s) });
    expect(rc).toBe(3);
    expect(written!.lines[0]!.text).toMatch(/could not be asked which of its duties failed/);
    expect(written!.title).toBe("Kendra: 3 jobs stopped; Boss OS duties not read");
    expect(errs.at(-1)).toMatch(/^NAMED STOP \[DUTY_RUNS_UNREAD\]/);
    // An all-clear Mac with Boss OS down is never "ran clean".
    const rc2 = await main({ list: () => "-\t0\tcom.seq.boss-mac-cleanup", logs: () => [], duties: async () => [], manifest: () => MANIFEST, now: NOW,
      write: (_s, d) => { written = d; }, log: () => {}, err: () => {} });
    expect(rc2).toBe(3);
    expect(written!.title).not.toMatch(/ran clean/);
  });
});

describe("21 Dec 2026: what her email called stopped and was not", () => {
  const job = (tail: string) => classify({ label: "com.seq.x", status: 2, logs: [{ path: "/l", mtime: T, tail }] }, "A job");
  it("a stop quoted in a report bullet is not the job's own", () => {
    expect(lastStop("- **The repairs stopped early**: NAMED STOP [WAIT_FOR_CODEX_RESET] old night\nOUTPUT 3 lines")).toBeNull();
    expect(lastStop("- **x**: NAMED STOP [OLD] y\nNAMED STOP [LIST_PARTIAL] the rest go tonight")?.code).toBe("LIST_PARTIAL");
  });
  it("out of plan room is one waiting line, never stopped; a real stop is still listed", () => {
    const limit = job("OUTPUT 0 questions checked — COULDNT-CHECK: her Claude plan's usage limit was reached; 10 sites wait\nCHATGPT-SEARCHES-INCOMPLETE: COULDNT-CHECK");
    expect(limit.kind).toBe("waiting");
    const real = job("NAMED STOP [ADOPT_INCOMPLETE] two checks were not opened");
    expect(real.kind).toBe("stopped");
    expect(job("NAMED STOP [NO_PROGRESS_LIMIT] three tries changed nothing").kind).toBe("stopped");
    expect(job("NAMED STOP [CLAUDE_LIMIT] back at 3 PM").kind).toBe("waiting");
    expect(job("something died").kind).toBe("broken");
    const s = sectionLines([limit, real]);
    expect(s.stopped).toBe(1);
    expect(s.lines.map((l: { text: string }) => l.text).join("\n")).toMatch(/Waiting for AI plan room, not broken.*A job/);
  });
  it("Search for Agents switched off everywhere is not a fault", () => {
    expect(job("NAMED STOP [NO_LIVE_SITES] Search for Agents is on for no site (0 instances, all paused)").kind).toBe("idle");
  });
});

describe("B11: a Mac job that exits 0 and makes nothing", () => {
  const label = "com.seq.yt-comparison-youtube";
  const real = JSON.parse(readFileSync("src/shared/boss/schedule/manifest.json", "utf8"));
  const row = real.rows.find((r: { id: string }) => r.id === "yt-comparison-youtube");
  const manifest = { rows: [row] };
  const NONE = "2026-12-20T13:00:00-06:00 START\nOUTPUT 0 uploads due today; nothing to upload";
  const said = (tail: string | null, mtime = T, extra: object = {}) =>
    lowOutput(manifest, { logs: () => (tail === null ? [] : [{ path: "/y.log", mtime, tail }]), now: T + 3600_000, ...extra }).map((j: { text: string }) => j.text);

  it("the video job's real Schedule row has a floor of one video, judged from its log", () => {
    expect(row.output).toEqual({ metric: "videos scheduled", floor: 1, runs: 2, judged: "log" });
  });
  it("two runs in a row with nothing made are listed, and the morning count includes them", async () => {
    expect(said(`${NONE}\n${NONE}`)).toEqual(["Localgirl23 YouTube ran without an error, but its last 2 runs made under 1 videos scheduled."]);
    const out: string[] = [];
    await main({ list: () => `-\t0\t${label}`, logs: () => [{ path: "/y.log", mtime: T, tail: `${NONE}\n${NONE}` }], duties: CLEAN, manifest: () => manifest, now: T + 3600_000, write: () => {}, log: (l) => out.push(l), err: () => {} });
    expect(out.at(-1)).toContain("OUTPUT 1 red jobs");
  });
  it("one quiet day, a day that made something, or a run that stopped by name is not a low streak", () => {
    expect(said(NONE)).toEqual([]);
    expect(said(`${NONE}\nOUTPUT 3 of 3 YouTube uploads scheduled`)).toEqual([]);
    expect(said(`NAMED STOP [UPLOADS_FAILED] 9 of 10 YouTube uploads worked, 1 failed\n${NONE}`)).toEqual([]);
  });
  it("unknown is never an all clear: no log, no result in it, or a log that stopped moving", () => {
    expect(said(null)[0]).toContain("its log could not be read");
    expect(said("SKIP: today's batch already ran")[0]).toContain("holds no run's result");
    expect(said("OUTPUT 3 of 3 YouTube uploads scheduled", T - 4 * 86_400_000)[0]).toContain("has not moved in 4 days");
  });
  it("made-for-you, which has no floor, is listed when its log has been still past its row's minutes", () => {
    const mfy = real.rows.find((r: { id: string }) => r.id === "pbs-made-for-you");
    expect(mfy.paused).toBeUndefined();
    const pass = "OUTPUT 0 published, queue 0, held 0, late 0";
    const at = (minutes: number) => lowOutput({ rows: [mfy] }, { logs: () => [{ path: "/y.log", mtime: T, tail: `${pass}\n${pass}` }], now: T + minutes * 60_000 }).map((j: { text: string }) => j.text);
    expect(at(mfy.output.quietMinutes)).toEqual([]);
    expect(at(mfy.output.quietMinutes + 1)).toEqual([`Made-for-you sessions ran without an error, but its log has not moved in ${mfy.output.quietMinutes + 1} minutes, so it is not running.`]);
  });
  it("a held job, or one already red, is not listed twice", () => {
    expect(said(null, T, { held: new Map([[label, { until: "manual", why: "x" }]]) })).toEqual([]);
    expect(said(null, T, { macRed: new Set([label]) })).toEqual([]);
  });
});
