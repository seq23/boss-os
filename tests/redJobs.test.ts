import { describe, expect, it } from "vitest";
import { classify, lastStop, main, redRows, scrub, sectionLines, stopSentence } from "../scripts/ops/red-jobs.mjs";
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
const LOGS: Record<string, { path: string; mtime: number; tail: string }[]> = {
  "com.seq.boss-ahrefs-audit": [{ path: "/x/ahrefs.log", mtime: T, tail: "[22:24:12] NAMED STOP [AI_USAGE_EXHAUSTED] every runner is out of usage; it says to try again at 11:27 PM.\nSALVAGE NONE" }],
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
    expect(stopped).toMatchObject({ kind: "stopped", code: "AI_USAGE_EXHAUSTED" });
    expect(stopped.text).toBe("Ahrefs audit fix stopped on its last run: every runner is out of usage; it says to try again at 11:27 PM.");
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

  it("Rule 0: an unreadable launchctl, or one with no com.seq job, is a named stop and writes nothing", () => {
    const writes: unknown[] = [];
    const errs: string[] = [];
    expect(main({ list: () => { throw new Error("launchctl: boom"); }, write: (...a) => writes.push(a), log: () => {}, err: (s) => errs.push(s) })).toBe(2);
    expect(main({ list: () => "PID\tStatus\tLabel\n", write: (...a) => writes.push(a), log: () => {}, err: (s) => errs.push(s) })).toBe(2);
    expect(writes).toHaveLength(0);
    expect(errs.every((e) => e.startsWith("NAMED STOP [LAUNCHCTL_UNREAD]"))).toBe(true);
  });

  it("a section Boss OS did not keep is exit 9, never a quiet success", () => {
    const errs: string[] = [];
    const rc = main({ list: () => LIST, logs: (l) => LOGS[l] ?? [], write: () => { throw new Error("NAMED STOP [MORNING_STORE_UNREACHED] x"); }, log: () => {}, err: (s) => errs.push(s) });
    expect(rc).toBe(9);
    expect(errs[0]).toMatch(/SECTION_NOT_WRITTEN/);
  });

  it("writes the red_jobs section with a census line; an all-clear day writes an empty section", () => {
    const out: string[] = [];
    let written: { section: string; data: { title: string; lines: { text: string }[] } } | null = null;
    expect(main({ list: () => LIST, logs: (l) => LOGS[l] ?? [], write: (section, data) => { written = { section, data }; }, log: (s) => out.push(s), err: () => {} })).toBe(0);
    expect(written!.section).toBe("red_jobs");
    expect(written!.data.lines).toHaveLength(4);
    expect(out.at(-1)).toBe("OUTPUT 3 red jobs (2 broken, 1 stopped by name, 1 idle)");
    expect(written!.data.title).toBe("Kendra: 3 Mac jobs stopped");
    expect(main({ list: () => "-\t0\tcom.seq.boss-mac-cleanup", logs: () => [], write: (section, data) => { written = { section, data }; }, log: (s) => out.push(s), err: () => {} })).toBe(0);
    expect(written!.data.lines).toEqual([]);
    expect(out.at(-1)).toBe("OUTPUT 0 red jobs (0 broken, 0 stopped by name, 0 idle)");
  });

  it("the section is expected daily and her morning email shows it as its own block", () => {
    const spec = MORNING_SECTION_SPECS.find((s: { name: string }) => s.name === "red_jobs");
    expect(spec).toMatchObject({ catchUp: "red:jobs" });
    expect(spec!.expect).toHaveLength(7);
    const lines = [{ text: "Ahrefs audit fix stopped on its last run: every runner is out of usage.", links: [] }];
    const note = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] },
      morning: { red_jobs: { section: "red_jobs", at: "2026-12-05T12:25:00Z", title: "Kendra: 1 Mac job stopped", lines } } }, Date.parse("2026-12-05T12:40:00Z"));
    expect(note.text).toContain("Kendra: 1 Mac job stopped");
    expect(note.text).toContain(lines[0]!.text);
  });
});
