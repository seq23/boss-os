// A repair's second try must start even when its first left a branch behind (18 repairs stopped on that, 27 Dec 2026).
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error — plain .mjs script, no types
import { addBuildWorktree, stopNote, stoppedMail, worktreeFailure, worktreeStop } from "../scripts/ops/repo-change.mjs";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const B = "work/rc-retry123";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "rc-retry-")); made.push(dir);
  const repo = join(dir, "repo"), origin = join(dir, "origin.git");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const commit = (cwd: string, file: string) => { writeFileSync(join(cwd, file), file); git(cwd, "add", file); git(cwd, "commit", "-qm", file); };
  git(dir, "init", "-q", "--bare", "-b", "main", origin); git(dir, "init", "-q", "-b", "main", repo);
  commit(repo, "base"); git(repo, "remote", "add", "origin", origin); git(repo, "push", "-q", "origin", "main"); git(repo, "fetch", "-q");
  return { dir, repo, git, commit, wt: join(dir, "second") };
}

describe("a repair's copy on a retry", () => {
  it("starts from today's main when the first try left only an empty branch", () => {
    const { repo, git, commit, wt } = setup();
    git(repo, "branch", B); commit(repo, "newer"); git(repo, "push", "-q", "origin", "main"); git(repo, "fetch", "-q");
    expect(addBuildWorktree(repo, wt, B).status).toBe(0);
    expect(existsSync(join(wt, "newer"))).toBe(true);
  });
  it("keeps work the first try committed and never pushed", () => {
    const { dir, repo, git, commit, wt } = setup();
    const first = join(dir, "first");
    git(repo, "worktree", "add", first, "-b", B, "origin/main"); commit(first, "half-done"); git(repo, "worktree", "remove", first);
    expect(addBuildWorktree(repo, wt, B).status).toBe(0);
    expect(existsSync(join(wt, "half-done"))).toBe(true);
  });
  it("goes on from GitHub when the branch was pushed", () => {
    const { dir, repo, git, commit, wt } = setup();
    const first = join(dir, "first");
    git(repo, "worktree", "add", first, "-b", B, "origin/main"); commit(first, "pushed"); git(first, "push", "-q", "origin", B);
    git(repo, "worktree", "remove", first); git(repo, "fetch", "-q");
    expect(addBuildWorktree(repo, wt, B).status).toBe(0);
    expect(existsSync(join(wt, "pushed"))).toBe(true);
  });
  it("makes the branch on a first try", () => {
    const { repo, git, wt } = setup();
    expect(addBuildWorktree(repo, wt, B).status).toBe(0);
    expect(git(wt, "branch", "--show-current")).toBe(B);
  });
  it("keeps a commit made after the last push", () => {
    const { dir, repo, git, commit, wt } = setup();
    const first = join(dir, "first");
    git(repo, "worktree", "add", first, "-b", B, "origin/main"); commit(first, "pushed"); git(first, "push", "-q", "origin", B);
    commit(first, "not-pushed"); git(repo, "worktree", "remove", first); git(repo, "fetch", "-q");
    expect(addBuildWorktree(repo, wt, B).status).toBe(0);
    expect(existsSync(join(wt, "not-pushed"))).toBe(true);
  });
  it("catches up with GitHub when the branch here is older", () => {
    const { dir, repo, git, commit, wt } = setup();
    const first = join(dir, "first");
    git(repo, "worktree", "add", first, "-b", B, "origin/main"); commit(first, "one"); const old = git(first, "rev-parse", "HEAD");
    commit(first, "two"); git(first, "push", "-q", "origin", B); git(first, "reset", "-q", "--hard", old);
    git(repo, "worktree", "remove", first); git(repo, "fetch", "-q");
    expect(addBuildWorktree(repo, wt, B).status).toBe(0);
    expect(existsSync(join(wt, "two"))).toBe(true);
  });
  it("stops and keeps both when this Mac and GitHub have each moved on", () => {
    const { dir, repo, git, commit, wt } = setup();
    const first = join(dir, "first");
    git(repo, "worktree", "add", first, "-b", B, "origin/main"); commit(first, "theirs"); git(first, "push", "-q", "origin", B);
    git(first, "reset", "-q", "--hard", "origin/main"); commit(first, "mine"); const mine = git(first, "rev-parse", "HEAD");
    git(repo, "worktree", "remove", first); git(repo, "fetch", "-q");
    const add = addBuildWorktree(repo, wt, B);
    expect(add.status).not.toBe(0);
    expect(add.stderr).toContain("join them by hand");
    expect(git(repo, "rev-parse", B)).toBe(mine);

    // Her email says what a retry really does: it stops here again.
    const stop = worktreeStop(wt, add);
    const row = { id: "rc_retry123", repo: "seq23/example", pr_url: "https://github.com/seq23/example/pull/1" };
    const mail = JSON.stringify(stoppedMail({ id: row.id, repo: row.repo, ...stopNote(row, "WORKTREE_NOT_MADE", stop.why, "/tmp/log", stop.words) }));
    expect(mail).toContain("the work on your Mac and on GitHub no longer match");
    expect(mail).toContain("Trying again will stop here again until the two are joined by hand");
    expect(mail).toContain(row.pr_url);
    expect(mail).not.toContain("picks up where it stopped");
    expect(mail).not.toContain("git worktree add");
  });
  it("starts again when the first copy's folder was deleted and git still lists it", () => {
    const { repo, git, wt } = setup();
    git(repo, "worktree", "add", wt, "-b", B, "origin/main"); rmSync(wt, { recursive: true, force: true });
    expect(addBuildWorktree(repo, wt, B).status).toBe(0);
    expect(git(wt, "branch", "--show-current")).toBe(B);
  });
  it("never takes the branch from a copy that is still there", () => {
    const { dir, repo, git, commit, wt } = setup();
    const first = join(dir, "first");
    git(repo, "worktree", "add", first, "-B", B, "origin/main"); commit(first, "live");
    expect(addBuildWorktree(repo, wt, B).status).not.toBe(0);
    expect(existsSync(join(first, "live"))).toBe(true);
  });
});

describe("why a copy was not made", () => {
  const add = { stderr: "error: unable to write file big\nfatal: Could not reset index file to revision 'HEAD'." };
  const disk = (bytes: number) => () => ({ bavail: bytes, bsize: 1 });
  it("says the disk is full when git does not", () => {
    expect(worktreeFailure("/x/wt", add, disk(3e6))).toMatch(/^THE MAC'S DISK IS FULL OR NEARLY FULL \(3 MB free\)\. git worktree add \/x\/wt failed: error: unable to write file big/);
  });
  it("says nothing about the disk when there is room", () => {
    expect(worktreeFailure("/x/wt", add, disk(12e9))).toMatch(/^git worktree add \/x\/wt failed: /);
  });
  it("keeps the usual words for any other failure, and the build hands them to the stop", () => {
    const stop = worktreeStop("/x/wt", add, disk(12e9));
    expect(stopNote({ repo: "seq23/example" }, "WORKTREE_NOT_MADE", stop.why, null, stop.words).did).toContain("picks up where it stopped");
    const src = readFileSync(join(__dirname, "../scripts/ops/repo-change.mjs"), "utf8");
    expect(src).toContain('const s = worktreeStop(wt, add); await fail(row, "WORKTREE_NOT_MADE", s.why, log, s.words)');
    expect(src).toContain("const stop = stopNote(row, tag, why, log, words);");
  });
});
