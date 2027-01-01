/**
 * THE #707 RECHECK: a link her sandbox plants in her run folder is never followed from outside her walls. Her sandbox
 * may write ~/.boss-os/noelle/runs/<run> and ~/Work/noelle; the launcher, the lanes and finish run outside it, so each
 * read and write there goes through lib/noelle-runfile.mjs. Every "owner file" here is a TEST file in a temp folder.
 */
import { describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain .mjs, no types
import { readRunFile, writeRunFile } from "../scripts/ops/lib/noelle-runfile.mjs";
// @ts-expect-error plain .mjs, no types
import { finish, PLAYBOOK_SEEDS } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs, no types
import { wakeMemory, memoryFile } from "../scripts/ops/lib/noelle-memory.mjs";
// @ts-expect-error plain .mjs, no types
import { agyLaneSetup, laneGuard, srtProbe, writeLaneWalls, keepRoot } from "../scripts/ops/lib/noelle-lane.mjs";

const ROOT = join(__dirname, "..");
const SECRET = "TEST-OWNER-SECRET-not-hers";
const MONDAY = "2026-12-07";

/** A temp home with an owner file her sandbox could not read, and her run folder beside it. */
function rig() {
  const home = mkdtempSync(join(tmpdir(), "noelle-links-"));
  const owner = join(home, "owner-secret.txt");
  writeFileSync(owner, SECRET);
  const dir = join(home, "runs", "2026-12-07-1000");
  mkdirSync(dir, { recursive: true });
  return { home, owner, dir };
}

describe("readRunFile: a plain file directly in her folder, or a named stop", () => {
  it("reads a plain file; a missing one is missing", () => {
    const { dir } = rig();
    writeFileSync(join(dir, "triage.json"), "TEST");
    expect(readRunFile(dir, "triage.json")).toMatchObject({ text: "TEST" });
    expect(readRunFile(dir, "review-memo.md")).toEqual({ missing: true });
  });
  it("refuses a symlink, a hard link, a folder, an oversize file and a path", () => {
    const { dir, owner } = rig();
    symlinkSync(owner, join(dir, "a.md"));
    expect(() => readRunFile(dir, "a.md")).toThrow(/^NAMED STOP \[RUN_FILE_REFUSED\] a\.md is a symbolic link/);
    linkSync(owner, join(dir, "b.md"));
    expect(() => readRunFile(dir, "b.md")).toThrow(/^NAMED STOP \[RUN_FILE_REFUSED\] b\.md has 2 links/);
    mkdirSync(join(dir, "d.md"));
    expect(() => readRunFile(dir, "d.md")).toThrow(/d\.md is not a plain file/);
    writeFileSync(join(dir, "e.md"), "x".repeat(101));
    expect(() => readRunFile(dir, "e.md", { max: 100 })).toThrow(/e\.md is 101 bytes, over the 100-byte cap/);
    expect(() => readRunFile(dir, "../owner-secret.txt")).toThrow(/is not a bare file name/);
    expect(() => readRunFile(dir, "..")).toThrow(/is not a bare file name/);
  });
  it("memoryFile (her home's notes and the monthly review) refuses a link the same way", () => {
    const { dir, owner } = rig();
    symlinkSync(owner, join(dir, "monthly-review.json"));
    expect(() => memoryFile(join(dir, "monthly-review.json"), true)).toThrow(/RUN_FILE_REFUSED/);
  });
});

describe("writeRunFile: never written through a link", () => {
  it("a planted symlink or hard link is replaced by a new file; the owner file is untouched", () => {
    const { dir, owner } = rig();
    symlinkSync(owner, join(dir, "today.md"));
    linkSync(owner, join(dir, "today-detail.json"));
    writeRunFile(dir, "today.md", "TEST today");
    writeRunFile(dir, "today-detail.json", "{}");
    expect(readFileSync(owner, "utf8")).toBe(SECRET);
    expect(lstatSync(join(dir, "today.md")).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(dir, "today.md"), "utf8")).toBe("TEST today");
    expect(lstatSync(owner).nlink).toBe(1);
  });
  it("a folder at the name, or a path for a name, is refused", () => {
    const { dir } = rig();
    mkdirSync(join(dir, "end.json"));
    expect(() => writeRunFile(dir, "end.json", "{}")).toThrow(/end\.json is a folder/);
    expect(() => writeRunFile(dir, "x/../../owner-secret.txt", "{}")).toThrow(/is not a bare file name/);
  });
  it("the reads step writes today.md and today-detail.json only through writeRunFile", () => {
    const src = readFileSync(join(ROOT, "scripts/ops/noelle.mjs"), "utf8");
    const body = src.slice(src.indexOf("async function cmdReads("), src.indexOf("function retryBlock("));
    expect(body).toMatch(/writeRunFile\(dir, "today\.md",/);
    expect(body).toMatch(/writeRunFile\(dir, "today-detail\.json",/);
    expect(body).not.toMatch(/writeFileSync\(join\(dir,/);
  });
});

describe("finish: her memo and end.json", () => {
  async function run(plant: (dir: string, owner: string) => void, { keepApart = false } = {}) {
    const { home, owner, dir } = rig();
    const keep = keepApart ? join(home, "guard", "runs", "2026-12-07-1000") : dir;
    mkdirSync(keep, { recursive: true });
    writeFileSync(join(keep, "state.json"), JSON.stringify({ day: MONDAY, reads: { sources: {} } }));
    plant(dir, owner);
    const runId = "noelle-TEST-1";
    mkdirSync(join(home, "notes"), { recursive: true });
    writeFileSync(join(home, "owner-notes.md"), `## ${MONDAY}\nFixture`);
    const wake = { ...wakeMemory(home), runId };
    writeFileSync(join(home, "HANDOFF.md"), `Run: ${runId}\nowner-notes read through ${wake.through}\nFixture`);
    const sent: Array<[string, string, any]> = [];
    const api = async (m: string, p: string, b: any) => { sent.push([m, p, b]); return { notices: 0 }; };
    const r = await finish({ dir, keep, home, log: JSON.stringify({ result: "OUTPUT: 1 done - review", num_turns: 3, subtype: "success" }), slot: "10:00", kind: "daily", runId, api, wake });
    return { r, sent, owner, dir, keep, body: sent.find((s) => s[1] === "/done")?.[2] };
  }

  it("a review-memo.md linked to an owner file is never read or sent: the run stops RUN_FILE_REFUSED", async () => {
    const x = await run((dir, owner) => symlinkSync(owner, join(dir, "review-memo.md")));
    expect(x.r.ok).toBe(false);
    expect(x.body).toMatchObject({ state: "stopped", stops: ["RUN_FILE_REFUSED"] });
    expect(JSON.stringify(x.sent)).not.toContain(SECRET);
    expect(x.body.reads.weeklyMemo).toBeUndefined();
  });
  it("a review-memo.md hard-linked to an owner file is refused the same way", async () => {
    const x = await run((dir, owner) => linkSync(owner, join(dir, "review-memo.md")));
    expect(x.body).toMatchObject({ state: "stopped", stops: ["RUN_FILE_REFUSED"] });
    expect(JSON.stringify(x.sent)).not.toContain(SECRET);
  });
  it("a plain memo is still sent as Simone's draft", async () => {
    const x = await run((dir) => writeFileSync(join(dir, "review-memo.md"), "TEST memo"));
    expect(x.r.ok).toBe(true);
    expect(x.body.reads.weeklyMemo).toEqual({ draftFor: "Simone", sent: false, text: "TEST memo" });
  });
  it("end.json goes to the guard's copy, never her run folder; a link planted at its name is never written through", async () => {
    const apart = await run(() => {}, { keepApart: true });
    expect(existsSync(join(apart.keep, "end.json"))).toBe(true);
    expect(existsSync(join(apart.dir, "end.json"))).toBe(false);
    const same = await run((dir, owner) => symlinkSync(owner, join(dir, "end.json")));
    expect(readFileSync(same.owner, "utf8")).toBe(SECRET);
    expect(JSON.parse(readFileSync(join(same.dir, "end.json"), "utf8"))).toMatchObject({ code: null });
  });
});

describe("the retry's persona reads the last try's end from the guard, never her run folder", () => {
  it("an end.json she writes in her last run folder never becomes her retry line", () => {
    const { home, dir: last } = rig();
    const dir = join(home, "runs", "2026-12-07-1300");
    const guard = join(home, "guard");
    const nhome = join(home, "work");
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(nhome, "plays"), { recursive: true });
    mkdirSync(join(nhome, "notes"), { recursive: true });
    for (const [key] of PLAYBOOK_SEEDS) writeFileSync(join(nhome, "plays", `${key}.md`), "TEST");
    writeFileSync(join(nhome, "owner-notes.md"), `## ${MONDAY}\nFixture`);
    writeFileSync(join(home, "rules.md"), "# Working rules\n\n# 1. The bar\n- TEST\n");
    writeFileSync(join(home, "reviewer.md"), "---\nname: reviewer\ndescription: TEST reviewer\n---\nTEST prompt\n");
    mkdirSync(guard, { recursive: true });
    writeFileSync(join(last, "end.json"), JSON.stringify({ code: "X", line: "TEST forged retry line", refused: [] }));
    const env = { ...process.env, NOELLE_GUARD_DIR: guard, NOELLE_HOME: nhome, NOELLE_RULES: join(home, "rules.md"), NOELLE_REVIEWER: join(home, "reviewer.md"), NOELLE_RUN_ID: "noelle-TEST-2" };
    const persona = () => spawnSync(process.execPath, [join(ROOT, "scripts/ops/noelle.mjs"), "persona", dir, last], { encoding: "utf8", env });
    const keep = join(guard, "runs", "2026-12-07-1300");
    let r = persona();
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(readFileSync(join(keep, "persona-full.md"), "utf8")).not.toContain("TEST forged retry line");
    expect(readFileSync(join(keep, "persona-full.md"), "utf8")).toContain("it stopped before your session started");
    mkdirSync(join(guard, "runs", "2026-12-07-1000"), { recursive: true });
    writeFileSync(join(guard, "runs", "2026-12-07-1000", "end.json"), JSON.stringify({ code: "NOTHING_DONE", line: "TEST guard end line", refused: [] }));
    r = persona();
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(readFileSync(join(keep, "persona-full.md"), "utf8")).toContain("TEST guard end line");
  });
});

describe("a call's mark.json in her run folder", () => {
  it("is never written through a link she planted", () => {
    const { owner, dir } = rig();
    symlinkSync(owner, join(dir, "mark.json"));
    const r = spawnSync(process.execPath, [join(ROOT, "scripts/ops/noelle.mjs"), "mark", join(dir, "mark.json"), "stopped", "TEST_CODE", "1", dir], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(owner, "utf8")).toBe(SECRET);
    expect(JSON.parse(readFileSync(join(dir, "mark.json"), "utf8"))).toMatchObject({ state: "stopped", code: "TEST_CODE" });
  });
});

describe("the lanes' walls files live in the guard folder, written without following a link", () => {
  it("laneGuard is the guard's copy of her run folder (beside her settings file)", () => {
    const { home } = rig();
    const settings = join(home, "settings.json");
    expect(laneGuard(settings, join(home, "runs", "2026-12-07-1000"))).toBe(join(keepRoot(settings), "2026-12-07-1000"));
    expect(existsSync(join(keepRoot(settings), "2026-12-07-1000"))).toBe(true);
  });
  it("srt-probe.json: a planted link is replaced, the owner file untouched", () => {
    const { home, owner, dir } = rig();
    writeFileSync(join(home, ".npmrc"), "TEST");
    symlinkSync(owner, join(dir, "srt-probe.json"));
    srtProbe({ srt: "/usr/bin/true", config: { TEST: 1 }, roots: { read: [] }, cd: dir, dir, home });
    expect(readFileSync(owner, "utf8")).toBe(SECRET);
    expect(JSON.parse(readFileSync(join(dir, "srt-probe.json"), "utf8"))).toEqual({ TEST: 1 });
  });
  it("srt-agy.json: agyLaneSetup writes nothing; writeLaneWalls writes it new, never through a link", () => {
    const { home, owner, dir } = rig();
    const agyHome = join(home, "agy-lane");
    const roots = { read: ["/TEST/read"], write: [join(home, "her-run")], keep: [], deny: ["/TEST/home"], env: {}, domains: [], weakerNetwork: false };
    const lane = agyLaneSetup({ roots, agy: process.execPath, dir, home: agyHome });
    expect(lane.file).toBe(join(dir, "srt-agy.json"));
    expect(existsSync(lane.file)).toBe(false);
    symlinkSync(owner, lane.file);
    writeLaneWalls(lane);
    expect(readFileSync(owner, "utf8")).toBe(SECRET);
    expect(JSON.parse(readFileSync(lane.file, "utf8"))).toEqual(lane.config);
  });
  it("agy's walls are written after the probe and before the Keychain and sign-in checks, in the guard folder", () => {
    const src = readFileSync(join(ROOT, "scripts/ops/lib/noelle-lane.mjs"), "utf8");
    const body = src.slice(src.indexOf("async function agyLane("), src.indexOf("function codexLane("));
    const at = (re: RegExp) => body.search(re);
    expect(at(/const guard = laneGuard\(file, /)).toBeGreaterThan(0);
    expect(at(/writeLaneWalls\(lane\)/)).toBeGreaterThan(at(/if \(!p\.ok\) return stop/));
    expect(at(/writeLaneWalls\(lane\)/)).toBeLessThan(at(/agyGate\(agyChecks/));
    expect(body).toMatch(/srtProbe\(\{ config: lane\.config, roots, cd, dir: guard \}\)/);
  });
});

// A FIFO opened without O_NONBLOCK would hang the launcher forever; prove the read returns while no writer exists.
describe("a FIFO never hangs the reader", () => {
  it("returns within a second", async () => {
    const { dir } = rig();
    expect(spawnSync("mkfifo", [join(dir, "triage.json")]).status).toBe(0);
    const child = spawn(process.execPath, ["--input-type=module", "-e", `import { readRunFile } from ${JSON.stringify(join(ROOT, "scripts/ops/lib/noelle-runfile.mjs"))}; try { readRunFile(${JSON.stringify(dir)}, "triage.json"); } catch (e) { console.log(e.message); }`]);
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    const code = await new Promise((ok) => { const t = setTimeout(() => { child.kill(); ok("hung"); }, 5000); child.on("close", (c) => { clearTimeout(t); ok(c); }); });
    expect(code).toBe(0);
    expect(out).toMatch(/RUN_FILE_REFUSED\] triage\.json is not a plain file/);
  });
});
