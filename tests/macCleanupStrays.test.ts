import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
// @ts-expect-error — plain .mjs ops script, no types
import { cleanAbandoned, cleanStrays, findCheckouts, isSeq23Origin, moveToTrash, pickAbandonedWorktrees, pickStrays, readStray } from "../scripts/ops/mac-cleanup.mjs";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 15);
const HOME = "/Users/t";
const stray = (over = {}) => ({ path: `${HOME}/Documents/GitHub/WKYS`, origin: "https://github.com/seq23/WKYS.git", touched_at: NOW - 20 * DAY, dirty: false, unpushed: 0, stash: 0, ...over });
const pick = (cands: unknown[], procs: string[] | null = [], home = HOME) => pickStrays(cands, procs, NOW, home);

describe("stray seq23 clones: what moves and what is only listed", () => {
  it("moves a clean, fully pushed, old clone, even inside ~/Documents", () => {
    const { move, list } = pick([stray()]);
    expect(move).toHaveLength(1);
    expect(list).toEqual([]);
  });
  it("never moves one with uncommitted work, and lists why", () => {
    const { move, list } = pick([stray({ dirty: true })]);
    expect(move).toEqual([]);
    expect(list[0].why).toBe("uncommitted changes");
  });
  it("never moves one with commits no remote has (HEAD or another branch), and lists them", () => {
    const { move, list } = pick([stray({ unpushed: 3 })]);
    expect(move).toEqual([]);
    expect(list[0].why).toMatch(/3 commits/);
  });
  it("never moves one with a stash", () => {
    const { move, list } = pick([stray({ stash: 1 })]);
    expect(move).toEqual([]);
    expect(list[0].why).toMatch(/stash/);
  });
  it("an unread status, unpushed count, stash or age is unsure: listed, never moved", () => {
    for (const over of [{ dirty: null }, { unpushed: NaN }, { stash: NaN }, { touched_at: NaN }]) {
      const { move, list } = pick([stray(over)]);
      expect(move, JSON.stringify(over)).toEqual([]);
      expect(list, JSON.stringify(over)).toHaveLength(1);
    }
  });
  it("leaves a clone touched in the last 7 days alone, silently", () => {
    expect(pick([stray({ touched_at: NOW - 6 * DAY })])).toEqual({ move: [], list: [] });
    expect(pick([stray({ touched_at: NOW - 6 * DAY, dirty: true })])).toEqual({ move: [], list: [] });
    expect(pick([stray({ touched_at: NOW - 7 * DAY })]).move).toHaveLength(1);
  });
  it("never touches a known home: ~/GitHub, its worktrees, ~/bin, ~/.boss-os runtime and research-tools, ~/.claude, ~/.codex, ~/Library, ~/.Trash", () => {
    const homes = ["GitHub/boss-os", "GitHub/.wt-job", "bin", ".boss-os/runtime", ".boss-os/research-tools", ".boss-os/repo-change/wt-rc_a1", ".claude/plugins/x", ".codex", "Library/x", ".Trash/old"];
    for (const h of homes) expect(pick([stray({ path: `${HOME}/${h}` })]), h).toEqual({ move: [], list: [] });
  });
  it("never touches the home folder itself, or Pictures, Movies, Desktop", () => {
    for (const p of [HOME, `${HOME}/Pictures/x`, `${HOME}/Movies/x`, `${HOME}/Desktop/x`]) expect(pick([stray({ path: p })]), p).toEqual({ move: [], list: [] });
  });
  it("only seq23 origins: another owner, a lookalike, another host or none is left alone", () => {
    for (const origin of ["https://github.com/other/WKYS.git", "https://github.com/seq23-evil/WKYS", "https://gitlab.com/seq23/WKYS", "https://evil.com/github.com/seq23/x", "https://github.com/seq23/x/y", "", null]) {
      expect(pick([stray({ origin })]), String(origin)).toEqual({ move: [], list: [] });
    }
    for (const origin of ["https://github.com/seq23/WKYS", "https://github.com/seq23/WKYS.git", "git@github.com:seq23/WKYS.git", "ssh://git@github.com/seq23/WKYS.git", "https://tok@github.com/SEQ23/WKYS.git"]) expect(isSeq23Origin(origin), origin).toBe(true);
  });
  it("leaves a clone alone while a process names its folder or runs in it; unread processes move nothing", () => {
    expect(pick([stray()], [`node ${HOME}/Documents/GitHub/WKYS/server.js`])).toEqual({ move: [], list: [] });
    expect(pick([stray()], [`${HOME}/Documents/GitHub/WKYS/sub`])).toEqual({ move: [], list: [] });
    expect(pick([stray()], null)).toEqual({ move: [], list: [] });
    expect(pick([stray({ dirty: true })], null)).toEqual({ move: [], list: [] });
  });
});

describe("abandoned job worktrees: which are archived and trashed", () => {
  const root = `${HOME}/.boss-os/repo-change`;
  const wt = (over = {}) => ({ path: `${root}/wt-rc_ab12`, touched_at: NOW - 15 * DAY, ...over });
  const pa = (dirs: unknown[], procs: string[] | null = []) => pickAbandonedWorktrees(dirs, procs, NOW, HOME);
  it("takes one untouched for 14+ days", () => {
    expect(pa([wt()])).toHaveLength(1);
    expect(pa([wt({ touched_at: NOW - 14 * DAY })])).toHaveLength(1);
  });
  it("keeps one touched in the last 14 days, or with an unread age", () => {
    expect(pa([wt({ touched_at: NOW - 13 * DAY })])).toEqual([]);
    expect(pa([wt({ touched_at: NaN })])).toEqual([]);
  });
  it("keeps one a running process names (its path or its job id), and all when processes were not read", () => {
    expect(pa([wt()], [`claude --cwd ${root}/wt-rc_ab12`])).toEqual([]);
    expect(pa([wt()], ["node run rc_ab12 plan"])).toEqual([]);
    expect(pa([wt()], null)).toEqual([]);
  });
  it("only wt-rc_<id> folders directly in ~/.boss-os/repo-change", () => {
    expect(pa([wt({ path: `${root}/rc_ab12` }), wt({ path: `${root}/wt-other` }), wt({ path: `${HOME}/GitHub/wt-rc_ab12` }), wt({ path: `${root}/x/wt-rc_ab12` })])).toEqual([]);
  });
});

// ─── Runners on real temp folders and real git ────────────────────────────────

const tmp: string[] = [];
afterAll(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });
const sh = (cwd: string, ...a: string[]) => {
  const r = spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout;
};
const newHome = () => { const h = mkdtempSync(join(tmpdir(), "stray-home-")); tmp.push(h); return h; };
/** A repo whose origin is seq23's, with its one commit also on origin/main (as a clone has). */
function repo(dir: string, origin = "https://github.com/seq23/WKYS.git") {
  mkdirSync(dir, { recursive: true });
  sh(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "one\n");
  sh(dir, "add", "-A"); sh(dir, "commit", "-qm", "one");
  sh(dir, "remote", "add", "origin", origin);
  sh(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
}
/** Make every file and folder under dir (git's own included) look untouched for `days`. */
function age(dir: string, days: number) {
  const t = (NOW - days * DAY) / 1000;
  const walk = (p: string) => { for (const e of readdirSync(p, { withFileTypes: true })) { const c = join(p, e.name); if (e.isDirectory()) walk(c); if (!e.isSymbolicLink()) utimesSync(c, t, t); } utimesSync(p, t, t); };
  walk(dir);
}
const run = (home: string, procs: string[] | null = []) => { const log: string[] = []; cleanStrays({ home, procs, now: NOW, dry: false, log, finder: null }); return log; };

describe("cleanStrays on a temp home with real git checkouts", () => {
  it("moves a clean stray in ~/Documents to a unique folder in the Trash, never deleting it, and leaves ~/GitHub alone", () => {
    const home = newHome();
    repo(join(home, "Documents/GitHub/WKYS")); age(join(home, "Documents/GitHub/WKYS"), 20);
    repo(join(home, "GitHub/WKYS")); age(join(home, "GitHub/WKYS"), 20);
    const log = run(home);
    const dest = join(home, ".Trash/stray-checkouts-2026-12-18/Documents__GitHub__WKYS");
    expect(log.join("\n")).toMatch(/moved stray checkout .*Documents\/GitHub\/WKYS to the Trash as stray-checkouts-2026-12-18\/Documents__GitHub__WKYS/);
    expect(readFileSync(join(dest, "a.txt"), "utf8")).toBe("one\n");
    expect(existsSync(join(dest, ".git"))).toBe(true);
    expect(existsSync(join(home, "Documents/GitHub/WKYS"))).toBe(false);
    expect(existsSync(join(home, "GitHub/WKYS/a.txt"))).toBe(true);
  });
  it("an untracked node_modules does not make a clone dirty", () => {
    const home = newHome(); const d = join(home, "Work/x");
    repo(d); mkdirSync(join(d, "node_modules/pkg"), { recursive: true }); writeFileSync(join(d, "node_modules/pkg/i.js"), "x"); age(d, 20);
    expect(readStray(d).dirty).toBe(false);
    expect(run(home).join("\n")).toMatch(/^moved stray checkout/);
  });
  it("reading a clone never makes it look touched (git status must not rewrite its index)", () => {
    const home = newHome(); const d = join(home, "w/x"); repo(d); writeFileSync(join(d, "a.txt"), "one\n"); age(d, 20);
    const first = readStray(d).touched_at;
    expect(NOW - first).toBeGreaterThanOrEqual(20 * DAY - 1000);
    expect(readStray(d).touched_at).toBe(first);
  });
  it("lists, never moves, a clone with an untracked file, an unpushed commit, a stash, or a commit only on another branch", () => {
    const home = newHome();
    const dirty = join(home, "a/dirty"); repo(dirty); writeFileSync(join(dirty, "new.txt"), "mine"); age(dirty, 20);
    const ahead = join(home, "a/ahead"); repo(ahead); writeFileSync(join(ahead, "b.txt"), "b"); sh(ahead, "add", "-A"); sh(ahead, "commit", "-qm", "two"); age(ahead, 20);
    const branch = join(home, "a/branch"); repo(branch); sh(branch, "checkout", "-qb", "side"); writeFileSync(join(branch, "c.txt"), "c"); sh(branch, "add", "-A"); sh(branch, "commit", "-qm", "side"); sh(branch, "checkout", "-q", "main"); age(branch, 20);
    const stash = join(home, "a/stash"); repo(stash); writeFileSync(join(stash, "a.txt"), "changed"); sh(stash, "stash"); age(stash, 20);
    const log = run(home).join("\n");
    for (const n of ["dirty", "ahead", "branch", "stash"]) {
      expect(log, n).toMatch(new RegExp(`left alone \\(stray seq23 checkout, [^)]+\\): .*a/${n}$`, "m"));
      expect(existsSync(join(home, "a", n, ".git")), n).toBe(true);
    }
    expect(log).not.toMatch(/moved stray/);
    expect(existsSync(join(home, ".Trash"))).toBe(false);
  });
  it("--dry-run style (dry: true) moves nothing and says what it would", () => {
    const home = newHome(); const d = join(home, "Documents/WKYS"); repo(d); age(d, 20);
    const log: string[] = []; cleanStrays({ home, procs: [], now: NOW, dry: true, log, finder: null });
    expect(log.join("\n")).toMatch(/^would move stray checkout .*Documents\/WKYS to the Trash/);
    expect(existsSync(join(d, "a.txt"))).toBe(true);
    expect(existsSync(join(home, ".Trash"))).toBe(false);
  });
  it("a recent clone, a non-seq23 clone and one a process uses stay; with processes unread nothing moves", () => {
    const home = newHome();
    const recent = join(home, "a/recent"); repo(recent); age(recent, 2);
    const other = join(home, "a/other"); repo(other, "https://github.com/someone/else.git"); age(other, 20);
    const busy = join(home, "a/busy"); repo(busy); age(busy, 20);
    expect(run(home, [`node ${busy}/x.js`])).toEqual(["stray checkout scan: 0 eligible, 0 listed"]);
    expect(run(home, null)).toEqual([]);
    for (const d of [recent, other, busy]) expect(existsSync(join(d, "a.txt"))).toBe(true);
  });
  it("two strays with the same name never share a Trash name", () => {
    const home = newHome();
    const a = join(home, "x/WKYS"); const b = join(home, "x", "WKYS2"); repo(a); repo(b); age(a, 20); age(b, 20);
    const t = join(home, ".Trash/stray-checkouts-2026-12-18"); mkdirSync(join(t, "x__WKYS"), { recursive: true }); writeFileSync(join(t, "x__WKYS/keep.txt"), "hers");
    run(home);
    expect(readFileSync(join(t, "x__WKYS/keep.txt"), "utf8")).toBe("hers");
    expect(existsSync(join(t, "x__WKYS-2/a.txt"))).toBe(true);
    expect(existsSync(join(t, "x__WKYS2/a.txt"))).toBe(true);
  });
  it("finds checkouts to 5 levels, never through a link, hidden folders, node_modules or the known homes", () => {
    const home = newHome();
    repo(join(home, "a/b/c/d/e")); repo(join(home, "a/b/c/d/e/f")); repo(join(home, "a/b/c/d/e2/f/g"));
    repo(join(home, ".hidden/x")); repo(join(home, "w/node_modules/x")); repo(join(home, "bin")); repo(join(home, ".boss-os/runtime")); repo(join(home, "Library/x")); repo(join(home, "Pictures/x"));
    repo(join(home, "real")); symlinkSync(join(home, "real"), join(home, "link"));
    expect(findCheckouts(home).map((p: string) => p.slice(home.length + 1)).sort()).toEqual(["a/b/c/d/e", "real"]);
  });
  it("a failed move (the rename is refused) keeps the folder; EPERM goes to the Finder when given; a Finder that moves nothing is a failure", () => {
    const home = newHome(); const d = join(home, "s/x"); repo(d);
    const refuse = (code: string) => () => { throw Object.assign(new Error(code), { code }); };
    expect(() => moveToTrash(d, join(home, "t"), "s__x", { rename: refuse("EXDEV") })).toThrow(/another disk/);
    expect(() => moveToTrash(d, join(home, "t"), "s__x", { rename: refuse("EPERM") })).toThrow();
    expect(() => moveToTrash(d, join(home, "t"), "s__x", { rename: refuse("EPERM"), finder: () => undefined })).toThrow(/did not move/);
    expect(moveToTrash(d, join(home, "t"), "s__x", { rename: refuse("EACCES"), finder: (p: string) => rmSync(p, { recursive: true }) }).via).toBe("Finder");
    expect(existsSync(d)).toBe(false);
  });
});

describe("cleanAbandoned: archive first, then the Trash, then prune", () => {
  function job(home: string, old = true) {
    const main = join(home, "GitHub/app"); repo(main, "https://github.com/seq23/app.git");
    const wt = join(home, ".boss-os/repo-change/wt-rc_ab12");
    mkdirSync(dirname(wt), { recursive: true });
    sh(main, "worktree", "add", "-q", "-b", "job", wt, "HEAD");
    writeFileSync(join(wt, "a.txt"), "edited\n");                        // tracked change
    writeFileSync(join(wt, "mine.txt"), "untracked work\n");               // untracked
    mkdirSync(join(wt, "node_modules/p"), { recursive: true }); writeFileSync(join(wt, "node_modules/p/i.js"), "no");
    writeFileSync(join(wt, "b.txt"), "b\n"); sh(wt, "add", "b.txt"); sh(wt, "commit", "-qm", "unpushed");
    if (old) { age(wt, 20); age(join(main, ".git/worktrees/wt-rc_ab12"), 20); }
    return { main, wt };
  }
  it("saves the diff, untracked files (not node_modules) and the unpushed commits, then moves it to the Trash and prunes", () => {
    const home = newHome(); const { main, wt } = job(home);
    const log: string[] = []; cleanAbandoned({ home, procs: [], now: NOW, dry: false, log, finder: null });
    const arch = join(home, "Archive/2026-12-18/stray-checkouts/wt-rc_ab12");
    expect(log).toEqual([
      expect.stringMatching(/^moved abandoned job worktree .* after archiving it to .* \(1 untracked files, 1 unpushed commits\)$/),
      "abandoned worktree scan: 1 eligible",
    ]);
    expect(readFileSync(join(arch, "diff.patch"), "utf8")).toMatch(/\+edited/);
    expect(readFileSync(join(arch, "untracked/mine.txt"), "utf8")).toBe("untracked work\n");
    expect(existsSync(join(arch, "untracked/node_modules"))).toBe(false);
    expect(() => sh(main, "bundle", "verify", join(arch, "HEAD.bundle"))).not.toThrow();
    expect(existsSync(wt)).toBe(false);
    expect(readFileSync(join(home, ".Trash/stray-checkouts-2026-12-18/wt-rc_ab12/mine.txt"), "utf8")).toBe("untracked work\n");
    expect(sh(main, "worktree", "list")).not.toMatch(/wt-rc_ab12/);
    expect(sh(main, "branch", "--list", "job")).toMatch(/job/);          // the commits are still in the main repo
  });
  it("dry run archives and moves nothing", () => {
    const home = newHome(); const { wt } = job(home);
    const log: string[] = []; cleanAbandoned({ home, procs: [], now: NOW, dry: true, log, finder: null });
    expect(log.join("\n")).toMatch(/^would archive to .* and move abandoned job worktree/);
    expect(existsSync(join(wt, "mine.txt"))).toBe(true);
    expect(existsSync(join(home, "Archive"))).toBe(false);
    expect(existsSync(join(home, ".Trash"))).toBe(false);
  });
  it("a recent worktree, or one a process names, stays", () => {
    const home = newHome(); const { wt } = job(home, false);
    const log: string[] = [];
    cleanAbandoned({ home, procs: [], now: NOW, dry: false, log, finder: null });
    expect(log).toEqual(["abandoned worktree scan: 0 eligible"]);
    age(wt, 20);
    cleanAbandoned({ home, procs: [`claude ${wt}`], now: NOW, dry: false, log, finder: null });
    cleanAbandoned({ home, procs: null, now: NOW, dry: false, log, finder: null });
    expect(log).toEqual(["abandoned worktree scan: 0 eligible", "abandoned worktree scan: 0 eligible"]);
    expect(existsSync(join(wt, "mine.txt"))).toBe(true);
  });
  it("a failed archive keeps the worktree where it was (nothing moved, nothing pruned)", () => {
    const home = newHome(); const { main, wt } = job(home);
    writeFileSync(join(home, "Archive"), "a file where the archive folder must go");
    const log: string[] = []; cleanAbandoned({ home, procs: [], now: NOW, dry: false, log, finder: null });
    expect(log.join("\n")).toMatch(/^kept abandoned job worktree/);
    expect(existsSync(join(wt, "mine.txt"))).toBe(true);
    expect(sh(main, "worktree", "list")).toMatch(/wt-rc_ab12/);
    expect(lstatSync(join(home, "Archive")).isFile()).toBe(true);
  });
});

describe("checkout scan reporting", () => {
  it("reports both scans when there is no work and omits completion when processes are unread", () => {
    const home = newHome();
    const log: string[] = [];
    const options = { home, now: NOW, dry: true, log };
    cleanStrays({ ...options, procs: null });
    cleanAbandoned({ ...options, procs: null });
    expect(log).toEqual([]);

    cleanStrays({ ...options, procs: [] });
    cleanAbandoned({ ...options, procs: [] });
    expect(log).toEqual([
      "stray checkout scan: 0 eligible, 0 listed",
      "abandoned worktree scan: 0 eligible",
    ]);
  });
});

describe("the real script's --dry-run on a temp home", () => {
  it("prints what it would do and moves nothing", () => {
    const home = newHome(); const d = join(home, "Documents/GitHub/WKYS"); repo(d); age(d, 20); mkdirSync(join(home, "GitHub"));
    const r = spawnSync(process.execPath, ["scripts/ops/mac-cleanup.mjs", "--dry-run"], { encoding: "utf8", env: { ...process.env, HOME: home, BOSS_PASSCODE: "" }, timeout: 120_000 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/would move stray checkout .*Documents\/GitHub\/WKYS to the Trash/);
    const checkoutReport = r.stdout.split("\n").filter((line) => /^(stray checkout scan:|abandoned worktree scan:|census:)/.test(line));
    expect(checkoutReport).toEqual([
      "stray checkout scan: 1 eligible, 0 listed",
      "abandoned worktree scan: 0 eligible",
      expect.stringMatching(/^census:/),
    ]);
    expect(r.stdout).toMatch(/^OUTPUT 1 items removed/m);
    expect(existsSync(join(d, "a.txt"))).toBe(true);
    expect(existsSync(join(home, ".Trash"))).toBe(false);
  });
});
