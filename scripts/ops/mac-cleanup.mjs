#!/usr/bin/env node
/**
 * KENDRA: KEEP THE MAC'S DISK FROM FILLING UP (owner-approved 26 Oct 2026). Daily 09:00 Central
 * (weekly until 3 Nov 2026, when the Mac hit a watchdog panic on low swap with 15 GB free, 11 GB of it
 * How We Know render working folders), launchd com.seq.boss-mac-cleanup through duty-run.sh →
 * duty_mac_cleanup.
 *
 * What it removes, and only this:
 *   · git worktrees under ~/GitHub older than 24 h (never a Boss OS job's wt-rc_* one: a repair waits days for its
 *     Monday or Thursday build, and those have their own 14-day rule below), with no uncommitted tracked change, whose HEAD is
 *     on a remote branch (`git worktree remove`). A worktree anything touched in the last 24 h is
 *     never touched; one with unpushed commits is LISTED, never removed.
 *   · `npm cache clean --force`, `pip3 cache purge`, `brew cleanup -s`, only under PACKAGE_CACHE_GB free (28 Dec 2026:
 *     it ran every day, so every install downloaded everything again).
 *   · `npx` installs in ~/.npm/_npx over 3 days old that no running process uses (14 Dec 2026: `npm cache
 *     clean` never touches them, and they had grown to 5 GB). npx downloads one again when it is asked for.
 *   · reinstallable packages (PACKAGE_DIR names only) a finished Boss OS job left in ~/.boss-os/repo-change/rc_*
 *     (her yes 14 Dec 2026): its wt-rc_* worktree is gone, nothing in the folder changed for 24 h and no
 *     process names it. The job's logs, plans, proofs and screenshots stay.
 *   · how-we-know renders/*.mp4 older than 14 days, ONLY for an episode the repo's own publish record
 *     (research/published.json) lists; the .json sidecars stay.
 *   · ms-playwright browser versions no project here uses, keeping the newest of each. "Uses" is read from the
 *     browsers.json of every installed playwright-core (28 Dec 2026: newest-only deleted versions Boss OS and West Peek
 *     OS still needed, nearly every day, and they were downloaded again). No list read = none removed.
 *   · how-we-know render WORKING folders (3 Nov 2026): every `*.work` dir in renders/ and
 *     renders/food/<ep>/, and every 12-hex script-sha dir in renders/food/<ep>/ (loop/food_lane.py's
 *     work dir), ONLY when its newest file is over 48 h old, the episode's renders/<ep>-final.mp4
 *     exists (stitch is the lane's last stage, so nothing resumes from it after that), and no running
 *     ffmpeg / batch-session / food-session / assemble process names its path or episode.
 *   · ONE CHECKOUT PER REPO (her order 18 Dec 2026, after a stale second WKYS clone in ~/Documents/GitHub/WKYS
 *     confused another app; rule one-checkout-per-repo). A git checkout anywhere under ~ (5 levels deep) whose
 *     origin is github.com/seq23/*, outside every known home (~/GitHub and its worktrees, ~/bin, ~/.boss-os,
 *     ~/.claude, ~/.codex, ~/Library, ~/.Trash), untouched 7+ days, named by no running process, with nothing
 *     uncommitted (untracked node_modules aside), nothing on any local branch or HEAD missing from a remote
 *     and no stash, is MOVED to ~/.Trash/stray-checkouts-<date>/<unique name>. Never rm, never deleted.
 *     One with unique work is LISTED on the run's report, never moved.
 *   · abandoned Boss OS job worktrees ~/.boss-os/repo-change/wt-rc_* untouched 14+ days and named by no running
 *     process: `git diff HEAD`, untracked files (not node_modules) and a bundle of HEAD --not --remotes are saved
 *     to ~/Archive/<date>/stray-checkouts/<name>/ first; only when that is whole is the folder moved to the Trash
 *     and `git worktree prune` run in its main repo.
 * Never ~/.Trash's contents: that is hers (these two moves only add a stray-checkouts-<date> folder to it). Over
 * 2 GB in the Trash or under 20 GB free → one macOS notification ("Mac space"), at most once a day. Every run
 * logs a census line: free disk, swap, Trash.
 * Never anything in ~/Documents, ~/Pictures, ~/Movies or ~/Desktop, and never a repo's tracked file. The ONE
 * exception is a seq23 clone found by the stray-checkout rule above (e.g. ~/Documents/GitHub/WKYS): moved to the
 * Trash when clean and fully pushed, never deleted. ~/Pictures, ~/Movies and ~/Desktop are never scanned.
 * Under 20 GB free on /System/Volumes/Data after the clean: one line to Simone's email.
 *
 *   npm run mac:cleanup              # clean, log, and email if the disk is still low
 *   npm run mac:cleanup -- --dry-run # say what it would remove, remove nothing
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { raiseCard } from "./notify.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

const HOME = os.homedir();
const GITHUB = path.join(HOME, "GitHub");
const DAY = 86_400_000;
export const NEVER = ["Documents", "Pictures", "Movies", "Desktop"].map((d) => path.join(HOME, d));
export const LOW_GB = 20;
export const TRASH_GB = 2;
/** Package caches save downloads, so they are emptied only when space is short (the disk-sweep guard's number). */
export const PACKAGE_CACHE_GB = 15;
const WORK_AGE = 2 * DAY;
const NPX_AGE = 3 * DAY;
const PACKAGE_DIR = /^(?:(?:[a-z]+-)*node_modules|node-dependencies|npm-cache)$/;
const HEX_DIR = /^[0-9a-f]{12}$/;

/** Never a path inside her own folders. */
export const forbidden = (p) => NEVER.some((n) => path.resolve(p) === n || path.resolve(p).startsWith(`${n}${path.sep}`));

/**
 * Which worktrees go (pure). Each: { path, main, touched_at, dirty, on_remote, unpushed }.
 * `remove`: older than 24 h, clean, HEAD on a remote branch, nothing unpushed. `list`: unpushed work.
 */
export const isJobWorktree = (p, home = HOME) => path.dirname(path.resolve(p)) === path.join(home, ".boss-os", "repo-change") && /^wt-rc_[a-z0-9]+$/.test(path.basename(p));

export function pickWorktrees(trees, now = Date.now()) {
  const remove = [];
  const list = [];
  for (const t of trees) {
    if (t.main || forbidden(t.path) || isJobWorktree(t.path)) continue;
    if (now - Number(t.touched_at ?? now) < DAY) continue; // an agent may be in it
    if (t.unpushed > 0) { list.push(t); continue; }
    if (t.dirty || !t.on_remote) continue;
    remove.push(t);
  }
  return { remove, list };
}

/** Which renders go (pure): .mp4 only, older than 14 days, and the episode is published. */
export function pickRenders(files, published, now = Date.now()) {
  const slugs = new Set((published ?? []).map((s) => String(s).toLowerCase()));
  return files.filter((f) => {
    if (!/\.mp4$/i.test(f.name) || now - f.mtime < 14 * DAY) return false;
    const slug = f.name.toLowerCase().replace(/\.mp4$/, "").replace(/-final$/, "").replace(/^\d+-/, "");
    return slugs.has(slug);
  });
}

/**
 * Which render working folders go (pure). Each: { path, rel, kind: "work"|"hash", episode, final,
 * newest } where `final` says renders/<episode>-final.mp4 exists and `newest` is the newest mtime
 * inside it. `procs` is the pgrep -fl lines of every render process; null means they were not read,
 * and then nothing goes. Kept: no final, anything touched in the last 48 h, anything a process names.
 */
export function pickRenderWork(dirs, procs, now = Date.now()) {
  if (!Array.isArray(procs)) return [];
  return dirs.filter((d) => {
    if (!d.final || forbidden(d.path)) return false;
    if (!Number.isFinite(d.newest) || now - d.newest < WORK_AGE) return false;
    if (d.kind === "hash" && !HEX_DIR.test(path.basename(d.path))) return false;
    if (d.kind === "work" && !/\.work$/.test(d.path)) return false;
    return !procs.some((l) => [d.path, d.rel, d.episode].some((n) => n && l.includes(n)));
  });
}

/** The episode a top-level renders/<x>.work belongs to: assemble.py writes <out>.mp4 → <out>.mp4.work. */
export const workEpisode = (name) => name.replace(/\.work$/, "").replace(/\.mp4$/i, "").replace(/-final$/, "");

/** The macOS notification for her (pure), or null. Trash over 2 GB, or under 20 GB free. */
export function spaceNotice(freeGb, trashGb) {
  const trashBig = Number.isFinite(trashGb) && trashGb > TRASH_GB;
  const low = Number.isFinite(freeGb) && freeGb < LOW_GB;
  if (!trashBig && !low) return null;
  if (!low) return `Empty the Trash to get back ${trashGb.toFixed(1)} GB`;
  if (trashBig) return `Mac disk: ${Math.round(freeGb)} GB free — empty the Trash to get back ${trashGb.toFixed(1)} GB`;
  if (Number.isFinite(trashGb) && trashGb < 0.1) return `Mac disk: ${Math.round(freeGb)} GB free (the Trash is already empty)`;
  return `Mac disk: ${Math.round(freeGb)} GB free — empty the Trash`;
}

/**
 * The pop-up for her, and the same words in the alert door. Emptying the Trash is hers, so the pop-up stays
 * and the card is a reminder: listed, ringing nobody.
 */
export async function showSpaceNotice(notice, today, { run = spawnSync, raise = raiseCard } = {}) {
  const r = run("osascript", ["-e", `display notification ${JSON.stringify(notice)} with title "Mac space"`], { encoding: "utf8", timeout: 30_000 });
  await raise({ name: "Simone" }, { kind: "reminder", key: `mac-space:${today}`, subject: notice }, fetch, new Set(), "The pop-up is not affected.");
  if (r.status === 0) return { shown: true, line: `notified: ${notice}` };
  return { shown: false, line: `notification NOT shown (${String(r.stderr || r.status).trim().slice(0, 100)}): ${notice}` };
}

/** Old Playwright browsers (pure): every version but the newest of each family. */
export function pickPlaywright(dirs, needed) {
  if (!needed || needed.size === 0) return []; // not read is never "unused"
  const fam = new Map();
  for (const d of dirs) {
    const m = /^(.*)-(\d+)$/.exec(d);
    if (!m) continue;
    const list = fam.get(m[1]) ?? [];
    list.push({ d, v: Number(m[2]) });
    fam.set(m[1], list);
  }
  return [...fam.values()].flatMap((l) => l.sort((a, b) => b.v - a.v).slice(1).map((x) => x.d)).filter((d) => !needed.has(d));
}

/** The browser folders one playwright-core's browsers.json asks for (pure), per-platform revisions included. */
export function browserFolders(manifest) {
  return (manifest?.browsers ?? []).flatMap((b) =>
    [b.revision, ...Object.values(b.revisionOverrides ?? {})].map((rev) => `${b.name.replace(/-/g, "_")}-${rev}`));
}

/**
 * Every browser folder an installed Playwright still needs: the checkouts under ~/GitHub plus the installs Playwright
 * itself recorded in .links (each file holds one playwright-core path). An install that is gone needs nothing; one
 * that is there but cannot be read makes the whole answer null, and then nothing is removed.
 */
export function neededBrowsers(githubDir, cacheDir) {
  const cores = new Set();
  try {
    for (const d of fs.readdirSync(githubDir)) cores.add(path.join(githubDir, d, "node_modules", "playwright-core"));
    const links = path.join(cacheDir, ".links");
    if (fs.existsSync(links)) for (const f of fs.readdirSync(links)) cores.add(fs.readFileSync(path.join(links, f), "utf8").trim());
    const needed = new Set();
    for (const core of cores) {
      const file = path.join(core, "browsers.json");
      if (!fs.existsSync(file)) continue;
      for (const folder of browserFolders(JSON.parse(fs.readFileSync(file, "utf8")))) needed.add(folder);
    }
    return needed;
  } catch { return null; }
}

/**
 * Which npx installs go (pure). Each: { path, key, touched_at }. `procs` is the pgrep -fl lines of every
 * process running out of _npx; null means they were not read, and then nothing goes.
 */
export function pickNpx(dirs, procs, now = Date.now()) {
  if (!Array.isArray(procs)) return [];
  return dirs.filter((d) => /^[0-9a-f]{16}$/.test(d.key) && Number.isFinite(d.touched_at)
    && now - d.touched_at > NPX_AGE && !procs.some((l) => l.includes(`_npx/${d.key}`)));
}

/**
 * Which leftover package folders of finished jobs go (pure). Each: { path, job, name, worktree, touched_at },
 * `worktree` true while the job's own worktree still exists. `procs` null (not read) removes nothing.
 */
export function pickJobPackages(dirs, procs, now = Date.now()) {
  if (!Array.isArray(procs)) return [];
  return dirs.filter((d) => /^rc_[a-z0-9]+$/.test(d.job) && PACKAGE_DIR.test(d.name) && !d.worktree
    && Number.isFinite(d.touched_at) && now - d.touched_at > DAY && !procs.some((l) => l.includes(d.job)));
}

// ─── One checkout per repo (18 Dec 2026) ─────────────────────────────────────

const STRAY_AGE = 7 * DAY;
const ABANDONED_AGE = 14 * DAY;
const STRAY_DEPTH = 5;
/** github.com/seq23/<repo> over https, ssh:// or scp-style; any other owner, host or extra path is not hers. */
const SEQ23_ORIGIN = /^(?:https?:\/\/(?:[^@/\s]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)seq23\/[^/\s]+?(?:\.git)?\/?$/i;
export const isSeq23Origin = (url) => SEQ23_ORIGIN.test(String(url ?? "").trim());

/** Live systems and the one real home of every repo: a stray scan never looks in, and never moves, any of these. */
export const knownHomes = (home = HOME) => ["GitHub", "bin", ".boss-os", ".claude", ".codex", "Library", ".Trash"].map((d) => path.join(home, d));
const STRAY_NEVER = ["Pictures", "Movies", "Desktop"];
const inside = (p, root) => { const a = path.resolve(p); const r = path.resolve(root); return a === r || a.startsWith(`${r}${path.sep}`); };

/**
 * Which stray seq23 clones go to the Trash (pure). Each: { path, origin, touched_at, dirty, unpushed, stash }
 * where `dirty` is true/false/null (null = not read), `unpushed` the count of commits on HEAD or any local branch
 * that no remote has, `stash` the stash count (NaN = not read). `procs` is every running process's command line and
 * working folder; null means they were not read, and then nothing moves. `move`: clean, fully pushed, no stash.
 * `list`: a stray holding (or possibly holding) unique work, with `why`; never moved. Anything else is skipped:
 * not seq23's, a known home, recent, or in use.
 */
export function pickStrays(cands, procs, now = Date.now(), home = HOME) {
  const move = [];
  const list = [];
  if (!Array.isArray(procs)) return { move, list };
  const homes = knownHomes(home);
  for (const c of cands) {
    const p = path.resolve(c.path);
    if (p === path.resolve(home) || homes.some((h) => inside(p, h)) || STRAY_NEVER.some((d) => inside(p, path.join(home, d)))) continue;
    if (!isSeq23Origin(c.origin)) continue;
    if (Number.isFinite(c.touched_at) && now - c.touched_at < STRAY_AGE) continue;
    if (procs.some((l) => l.includes(p))) continue;
    const why = !Number.isFinite(c.touched_at) ? "age not read"
      : c.dirty === true ? "uncommitted changes"
      : c.dirty !== false ? "changes not read"
      : !Number.isFinite(c.unpushed) ? "unpushed commits not read"
      : c.unpushed > 0 ? `${c.unpushed} commits no remote has`
      : !Number.isFinite(c.stash) ? "stash not read"
      : c.stash > 0 ? `${c.stash} stashed changes`
      : "";
    if (why) list.push({ ...c, why }); else move.push(c);
  }
  return { move, list };
}

/**
 * Which abandoned Boss OS job worktrees are archived then moved to the Trash (pure). Each: { path, touched_at }.
 * Only ~/.boss-os/repo-change/wt-rc_<id>, untouched 14+ days, no running process naming its path or job id;
 * `procs` null (not read) moves nothing.
 */
export function pickAbandonedWorktrees(dirs, procs, now = Date.now(), home = HOME) {
  if (!Array.isArray(procs)) return [];
  return dirs.filter((d) => {
    const name = path.basename(d.path);
    if (!isJobWorktree(d.path, home)) return false;
    if (!Number.isFinite(d.touched_at) || now - d.touched_at < ABANDONED_AGE) return false;
    return !procs.some((l) => l.includes(path.resolve(d.path)) || l.includes(name.slice(3)));
  });
}

/** The one line for her, only when the disk is still low. */
export function lowDiskLine(freeGb, cleanedGb, biggest, trashGb) {
  if (freeGb >= LOW_GB) return null;
  // In words (6 Nov 2026 live read: "Trash not read; biggest: GitHub 63 gb, Downloads 0 gb").
  const trash = Number.isFinite(trashGb) ? ` Your Trash holds ${trashGb.toFixed(1)} GB; emptying it frees that.` : "";
  const big = biggest.filter((b) => !/\b0 GB$/.test(b));
  return `Mac disk: ${Math.round(freeGb)} GB free after today's clean-up, which cleared ${cleanedGb.toFixed(1)} GB.${trash} Biggest folders: ${big.join(", ") || "nothing stood out"}.`;
}

// ─── Reading the Mac ─────────────────────────────────────────────────────────

const git = (cwd, ...a) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" });
const sizeOf = (p) => { try { return Number(execFileSync("du", ["-sk", p], { encoding: "utf8" }).split("\t")[0]) * 1024; } catch { return 0; } };
const freeGb = () => { try { const l = execFileSync("df", ["-k", "/System/Volumes/Data"], { encoding: "utf8" }).trim().split("\n").pop().split(/\s+/); return Number(l[3]) / 1024 / 1024; } catch { return NaN; } };

/** Newest mtime anywhere under p (the dir itself included, so an empty dir has its own age). */
function newestUnder(p, skip = null) {
  let newest = 0;
  const stack = [p];
  while (stack.length) {
    const d = stack.pop();
    if (skip && d !== p && skip.has(path.basename(d))) continue;
    let st; try { st = fs.lstatSync(d); } catch { continue; }
    newest = Math.max(newest, st.mtimeMs);
    if (st.isDirectory()) { try { for (const e of fs.readdirSync(d)) stack.push(path.join(d, e)); } catch { /* gone */ } }
  }
  return newest;
}

/** Every render working folder, with what pickRenderWork needs. */
function renderWorkDirs(rdir) {
  const out = [];
  const isDir = (p) => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
  const add = (p, kind, episode) => out.push({ path: p, rel: path.relative(path.dirname(rdir), p), kind, episode, final: fs.existsSync(path.join(rdir, `${episode}-final.mp4`)), newest: newestUnder(p) });
  if (!isDir(rdir)) return out;
  for (const n of fs.readdirSync(rdir)) if (n.endsWith(".work") && isDir(path.join(rdir, n))) add(path.join(rdir, n), "work", workEpisode(n));
  const food = path.join(rdir, "food");
  if (isDir(food)) for (const ep of fs.readdirSync(food)) {
    const e = path.join(food, ep);
    if (!isDir(e)) continue;
    for (const n of fs.readdirSync(e)) {
      const p = path.join(e, n);
      if (!isDir(p)) continue;
      if (n.endsWith(".work")) add(p, "work", ep);
      else if (HEX_DIR.test(n)) add(p, "hash", ep);
    }
  }
  return out;
}

/** Command lines of every process matching `pattern`; null when pgrep itself failed (then nothing is removed). */
function procsMatching(pattern) {
  const r = spawnSync("pgrep", ["-fl", pattern], { encoding: "utf8" });
  if (r.status === 1) return [];
  if (r.status !== 0) return null;
  return r.stdout.split("\n").filter(Boolean);
}

/** Bytes in ~/.Trash, read only. du first; macOS privacy can refuse that, then Finder is asked. */
function trashBytes() {
  try { return Number(execFileSync("du", ["-sk", path.join(HOME, ".Trash")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\t")[0]) * 1024; } catch { /* privacy */ }
  const script = 'tell application "Finder"\nset s to 0\nrepeat with i in (items of trash)\ntry\nset s to s + (size of i)\nend try\nend repeat\nreturn s as text\nend tell';
  const r = spawnSync("osascript", ["-e", script], { encoding: "utf8", timeout: 60_000 });
  const n = Number(String(r.stdout).trim().replace(/,/g, ""));
  return r.status === 0 && Number.isFinite(n) ? n : NaN;
}

function swapLine() {
  try { return execFileSync("sysctl", ["-n", "vm.swapusage"], { encoding: "utf8" }).trim().replace(/\s+/g, " "); } catch { return "not read"; }
}

function newestMtime(p) {
  let newest = 0;
  for (const name of ["", ".git", "index"].map((n) => path.join(p, n))) { try { newest = Math.max(newest, fs.statSync(name).mtimeMs); } catch { /* none */ } }
  try { for (const e of fs.readdirSync(p).slice(0, 200)) { try { newest = Math.max(newest, fs.statSync(path.join(p, e)).mtimeMs); } catch { /* gone */ } } } catch { /* gone */ }
  const gitFile = path.join(p, ".git");
  try { const gd = fs.readFileSync(gitFile, "utf8").match(/gitdir: (.*)/)?.[1]; if (gd) for (const n of ["index", "HEAD", "logs/HEAD"]) { try { newest = Math.max(newest, fs.statSync(path.join(gd.trim(), n)).mtimeMs); } catch { /* none */ } } } catch { /* main */ }
  return newest;
}

function worktrees() {
  const out = [];
  for (const repo of fs.readdirSync(GITHUB)) {
    const dir = path.join(GITHUB, repo);
    if (!fs.existsSync(path.join(dir, ".git")) || !fs.statSync(path.join(dir, ".git")).isDirectory()) continue;
    const r = git(dir, "worktree", "list", "--porcelain");
    if (r.status !== 0) continue;
    const blocks = r.stdout.trim().split("\n\n");
    blocks.forEach((b, i) => {
      const wt = /^worktree (.*)$/m.exec(b)?.[1];
      if (!wt || !fs.existsSync(wt)) return;
      const dirty = git(wt, "status", "--porcelain", "--untracked-files=no").stdout.trim() !== "";
      const onRemote = git(wt, "branch", "-r", "--contains", "HEAD").stdout.trim() !== "";
      const unpushed = git(wt, "rev-list", "--count", "HEAD", "--not", "--remotes").stdout.trim();
      out.push({ repo, path: wt, main: i === 0, touched_at: newestMtime(wt), dirty, on_remote: onRemote, unpushed: Number(unpushed) || 0 });
    });
  }
  return out;
}

// ─── Reading and moving strays ───────────────────────────────────────────────

/** Every running process's command line, plus each one's working folder (lsof); null when either cannot be read. */
function allProcs() {
  const ps = spawnSync("ps", ["-axo", "command="], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (ps.status !== 0) return null;
  const cwd = spawnSync("lsof", ["-a", "-d", "cwd", "-Fn"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (cwd.error || !cwd.stdout) return null;
  return [...ps.stdout.split("\n").filter(Boolean), ...cwd.stdout.split("\n").filter((l) => l.startsWith("n/")).map((l) => l.slice(1))];
}

/** The git folders of a checkout (a `.git` directory, or the gitdir a worktree's `.git` file names). */
function gitDirsOf(dir) {
  const g = path.join(dir, ".git");
  try {
    if (fs.statSync(g).isDirectory()) return [g];
    const gd = fs.readFileSync(g, "utf8").match(/gitdir: (.*)/)?.[1]?.trim();
    return gd ? [path.resolve(dir, gd)] : [];
  } catch { return []; }
}

/** When anything last touched a checkout: its files (not node_modules or .git), and its index, HEAD and logs. */
function touchedDeep(dir) {
  let newest = newestUnder(dir, new Set(["node_modules", ".git"]));
  for (const gd of gitDirsOf(dir)) {
    for (const n of ["index", "HEAD", "logs/HEAD", "FETCH_HEAD", "ORIG_HEAD"]) { try { newest = Math.max(newest, fs.statSync(path.join(gd, n)).mtimeMs); } catch { /* none */ } }
  }
  return newest || NaN;
}

// GIT_OPTIONAL_LOCKS=0: `git status` must not refresh .git/index, which would make every checkout look touched today.
const gitOut = (cwd, args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
const NO_NODE_MODULES = [":(exclude)node_modules", ":(exclude,glob)**/node_modules/**"];

/** Every git checkout (a `.git` folder) under home, up to 5 levels deep, outside the known homes and hidden folders. */
export function findCheckouts(home = HOME, maxDepth = STRAY_DEPTH) {
  const found = [];
  const homes = knownHomes(home);
  const skipTop = new Set(["Applications", "Pictures", "Movies", "Desktop", "Music"]);
  const skipDeep = new Set(["node_modules", "__pycache__", "venv"]);
  const visit = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (depth >= 1 && entries.some((e) => e.name === ".git" && e.isDirectory())) { found.push(dir); return; }
    if (depth >= maxDepth) return;
    for (const e of entries) {
      // isDirectory() is false for a symlink: a link is never followed.
      if (!e.isDirectory() || e.name.startsWith(".") || skipDeep.has(e.name) || (depth === 0 && skipTop.has(e.name))) continue;
      const child = path.join(dir, e.name);
      if (!homes.some((h) => inside(child, h))) visit(child, depth + 1);
    }
  };
  visit(home, 0);
  return found;
}

/** What pickStrays needs for one checkout; every field a read could not get stays null/NaN, never "clean". */
export function readStray(dir) {
  const touched_at = touchedDeep(dir); // before any git call, so reading never changes the answer
  const origin = gitOut(dir, ["remote", "get-url", "origin"]);
  const status = gitOut(dir, ["status", "--porcelain", "--untracked-files=all", "--", ".", ...NO_NODE_MODULES]);
  const unpushed = gitOut(dir, ["rev-list", "--count", "HEAD", "--branches", "--not", "--remotes"]);
  const stash = gitOut(dir, ["stash", "list"]);
  return {
    path: dir,
    origin: origin.status === 0 ? origin.stdout.trim() : "",
    touched_at,
    dirty: status.status === 0 ? status.stdout.trim() !== "" : null,
    unpushed: unpushed.status === 0 ? Number(unpushed.stdout.trim()) : NaN,
    stash: stash.status === 0 ? stash.stdout.split("\n").filter(Boolean).length : NaN,
  };
}

/**
 * Move a folder into trashRoot under a name no other folder there has (`WKYS`, then `WKYS-2`…). A rename on the
 * same volume only: never copy-then-delete, never rm. When macOS refuses the rename (privacy: EPERM/EACCES) the
 * Finder is asked to put it in the Trash, if `finder` is given. Throws, leaving the folder where it was.
 */
export function moveToTrash(src, trashRoot, name, { rename = fs.renameSync, finder = null } = {}) {
  if (!fs.existsSync(src)) throw new Error("already gone");
  fs.mkdirSync(trashRoot, { recursive: true });
  let dest = path.join(trashRoot, name);
  for (let i = 2; fs.existsSync(dest); i++) dest = path.join(trashRoot, `${name}-${i}`);
  try {
    rename(src, dest);
    return { dest, via: "rename" };
  } catch (e) {
    if (finder && (e?.code === "EPERM" || e?.code === "EACCES")) { finder(src); if (fs.existsSync(src)) throw new Error("the Finder did not move it"); return { dest: "~/.Trash", via: "Finder" }; }
    throw new Error(e?.code === "EXDEV" ? "on another disk, not moved" : String(e?.message ?? e).slice(0, 100));
  }
}

/** The Finder's own "move to Trash" (what the Delete key does); refuses a path that cannot be quoted safely. */
function finderTrash(p) {
  if (/[\u0000-\u001f"\\]/.test(p)) throw new Error("path has a character the Finder call cannot quote");
  const r = spawnSync("osascript", ["-e", `tell application "Finder" to delete POSIX file ${JSON.stringify(p)}`], { encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) throw new Error(`the Finder refused (${String(r.stderr).trim().slice(0, 80)})`);
}

/**
 * Save a job worktree's unique work to dest: diff.patch (`git diff HEAD --binary`), untracked/ (every untracked
 * file but node_modules), HEAD.bundle (HEAD --not --remotes, only when there is something) and README.txt.
 * Throws on any failed step, so the caller never moves a worktree whose archive is not whole.
 */
export function archiveWorktree(wt, dest, today) {
  const must = (r, what) => { if (r.status !== 0) throw new Error(`${what} failed: ${String(r.stderr).trim().slice(0, 100)}`); return r; };
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, "diff.patch"), must(gitOut(wt, ["diff", "HEAD", "--binary"]), "git diff").stdout);
  const files = must(gitOut(wt, ["ls-files", "--others", "--exclude-standard", "-z", "--", ".", ...NO_NODE_MODULES]), "git ls-files").stdout.split("\0").filter(Boolean);
  for (const f of files) {
    const from = path.join(wt, f);
    const to = path.join(dest, "untracked", f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    const [a, b] = [fs.lstatSync(from), fs.lstatSync(to)];
    if (a.isFile() && (!b.isFile() || a.size !== b.size)) throw new Error(`copy of ${f} is short`);
  }
  const ahead = Number(must(gitOut(wt, ["rev-list", "--count", "HEAD", "--not", "--remotes"]), "git rev-list").stdout.trim());
  if (!Number.isFinite(ahead)) throw new Error("unpushed count not read");
  if (ahead > 0) {
    const bundle = path.join(dest, "HEAD.bundle");
    must(gitOut(wt, ["bundle", "create", bundle, "HEAD", "--not", "--remotes"]), "git bundle");
    must(gitOut(wt, ["bundle", "verify", bundle]), "git bundle verify");
  }
  const head = gitOut(wt, ["rev-parse", "HEAD"]).stdout.trim();
  fs.writeFileSync(path.join(dest, "README.txt"), `Archived ${today} by mac-cleanup before the worktree was moved to the Trash.\nWas: ${wt}\nHEAD: ${head}\n${files.length} untracked files, ${ahead} commits no remote had.\nRestore: git apply diff.patch; git fetch HEAD.bundle; copy untracked/ back.\n`);
  return { untracked: files.length, ahead };
}

/** Move every stray seq23 clone under home that pickStrays allows; list the ones with unique work. Lines go to `log`. */
export function cleanStrays({ home, procs, now, dry, log, finder = finderTrash }) {
  const day = new Date(now).toISOString().slice(0, 10);
  const trashDir = path.join(home, ".Trash", `stray-checkouts-${day}`);
  const { move, list } = pickStrays(Array.isArray(procs) ? findCheckouts(home).map(readStray) : [], procs, now, home);
  for (const c of move) {
    const size = `${(sizeOf(c.path) / 1e9).toFixed(2)} GB, freed when the Trash is emptied`;
    if (dry) { log.push(`would move stray checkout ${c.path} to the Trash (${size})`); continue; }
    try {
      const r = moveToTrash(c.path, trashDir, path.relative(home, c.path).split(path.sep).join("__"), { finder });
      log.push(`moved stray checkout ${c.path} to the Trash as ${r.via === "rename" ? path.relative(path.join(home, ".Trash"), r.dest) : "(by the Finder)"} (${size})`);
    } catch (e) { log.push(`kept stray checkout ${c.path}: ${e.message}`); }
  }
  for (const c of list) log.push(`left alone (stray seq23 checkout, ${c.why}): ${c.path}`);
  if (Array.isArray(procs)) log.push(`stray checkout scan: ${move.length} eligible, ${list.length} listed`);
}

/** Archive, then move to the Trash, every abandoned ~/.boss-os/repo-change/wt-rc_* worktree; prune its main repo. */
export function cleanAbandoned({ home, procs, now, dry, log, finder = finderTrash }) {
  const day = new Date(now).toISOString().slice(0, 10);
  const trashDir = path.join(home, ".Trash", `stray-checkouts-${day}`);
  const root = path.join(home, ".boss-os", "repo-change");
  const dirs = !Array.isArray(procs) || !fs.existsSync(root) ? [] : fs.readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^wt-rc_[a-z0-9]+$/.test(e.name))
    .map((e) => ({ path: path.join(root, e.name), touched_at: touchedDeep(path.join(root, e.name)) }));
  const eligible = pickAbandonedWorktrees(dirs, procs, now, home);
  for (const d of eligible) {
    const name = path.basename(d.path);
    const archive = path.join(home, "Archive", day, "stray-checkouts", name);
    if (dry) { log.push(`would archive to ${archive} and move abandoned job worktree ${d.path} to the Trash`); continue; }
    try {
      const common = gitOut(d.path, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
      if (common.status !== 0) throw new Error("its main repo was not read");
      const mainRepo = path.dirname(common.stdout.trim());
      const a = archiveWorktree(d.path, archive, day);
      moveToTrash(d.path, trashDir, name, { finder });
      const pruned = gitOut(mainRepo, ["worktree", "prune"]);
      log.push(`moved abandoned job worktree ${d.path} to the Trash after archiving it to ${archive} (${a.untracked} untracked files, ${a.ahead} unpushed commits)${pruned.status === 0 ? "" : "; worktree prune failed"}`);
    } catch (e) { log.push(`kept abandoned job worktree ${d.path}: ${e.message}`); }
  }
  if (Array.isArray(procs)) log.push(`abandoned worktree scan: ${eligible.length} eligible`);
}

function sh(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 900_000 });
  return r.status === 0 ? "ok" : `failed (${String(r.stderr || r.error?.message || r.status).trim().slice(0, 120)})`;
}

export async function main(argv = process.argv) {
  const DRY = argv.includes("--dry-run");
  const now = Date.now();
  const before = freeGb();
  const log = [];
  let freed = 0;

  const { remove, list } = pickWorktrees(worktrees(), now);
  for (const t of remove) {
    const bytes = sizeOf(t.path);
    if (!DRY) { const r = git(path.join(GITHUB, t.repo), "worktree", "remove", t.path); if (r.status !== 0) { log.push(`kept ${t.path}: ${r.stderr.trim().slice(0, 100)}`); continue; } }
    freed += bytes; log.push(`${DRY ? "would remove" : "removed"} worktree ${t.path} (${(bytes / 1e9).toFixed(2)} GB)`);
  }
  for (const t of list) log.push(`left alone (unpushed commits: ${t.unpushed}): ${t.path}`);

  const hwk = path.join(GITHUB, "how-we-know");
  let published = [];
  try { published = JSON.parse(fs.readFileSync(path.join(hwk, "research", "published.json"), "utf8")).published ?? []; } catch { log.push("how-we-know publish record not read; no render removed"); }
  const rdir = path.join(hwk, "renders");
  const files = fs.existsSync(rdir) ? fs.readdirSync(rdir).map((name) => ({ name, mtime: fs.statSync(path.join(rdir, name)).mtimeMs })) : [];
  for (const f of pickRenders(files, published, now)) {
    const p = path.join(rdir, f.name);
    if (git(hwk, "ls-files", "--error-unmatch", `renders/${f.name}`).status === 0) continue; // tracked: never
    const bytes = fs.statSync(p).size;
    if (!DRY) fs.rmSync(p);
    freed += bytes; log.push(`${DRY ? "would remove" : "removed"} render ${f.name} (${(bytes / 1e9).toFixed(2)} GB)`);
  }

  const procs = procsMatching("ffmpeg|batch-session|food-session|food_lane|food_episode|assemble");
  if (procs === null) log.push("render processes not read (pgrep failed); no render working folder removed");
  for (const d of pickRenderWork(renderWorkDirs(rdir), procs, now)) {
    const bytes = sizeOf(d.path);
    if (!DRY) fs.rmSync(d.path, { recursive: true, force: true });
    freed += bytes; log.push(`${DRY ? "would remove" : "removed"} render working folder ${d.rel} (${(bytes / 1e9).toFixed(2)} GB)`);
  }

  const pw = path.join(HOME, "Library", "Caches", "ms-playwright");
  const needed = neededBrowsers(path.join(HOME, "GitHub"), pw);
  if (!needed?.size) log.push("Playwright: which versions are in use could not be read; none removed");
  if (fs.existsSync(pw)) for (const d of pickPlaywright(fs.readdirSync(pw), needed)) {
    const p = path.join(pw, d); const bytes = sizeOf(p);
    if (!DRY) fs.rmSync(p, { recursive: true, force: true });
    freed += bytes; log.push(`${DRY ? "would remove" : "removed"} Playwright ${d} (${(bytes / 1e9).toFixed(2)} GB)`);
  }

  const npx = path.join(HOME, ".npm", "_npx");
  const npxProcs = procsMatching("_npx/");
  if (npxProcs === null) log.push("npx processes not read (pgrep failed); no npx install removed");
  const npxDirs = fs.existsSync(npx) ? fs.readdirSync(npx).map((key) => ({ key, path: path.join(npx, key), touched_at: newestMtime(path.join(npx, key)) })) : [];
  for (const d of pickNpx(npxDirs, npxProcs, now)) {
    const bytes = sizeOf(d.path);
    if (!DRY) fs.rmSync(d.path, { recursive: true, force: true });
    freed += bytes; log.push(`${DRY ? "would remove" : "removed"} npx install ${d.key} (${(bytes / 1e9).toFixed(2)} GB)`);
  }

  // One checkout per repo (18 Dec 2026). Processes read once; unread means nothing here moves.
  const procsAll = allProcs();
  if (procsAll === null) log.push("processes not read (ps or lsof failed); no stray checkout or abandoned worktree moved");
  cleanStrays({ home: HOME, procs: procsAll, now, dry: DRY, log });
  cleanAbandoned({ home: HOME, procs: procsAll, now, dry: DRY, log });

  // After the worktrees above, so a job whose worktree went in this run counts as finished.
  const jobs = path.join(HOME, ".boss-os", "repo-change");
  const jobProcs = procsMatching("rc_");
  if (jobProcs === null) log.push("job processes not read (pgrep failed); no job packages removed");
  const jobDirs = (fs.existsSync(jobs) ? fs.readdirSync(jobs, { withFileTypes: true }) : [])
    .filter((j) => j.isDirectory() && j.name.startsWith("rc_"))
    .flatMap((j) => {
      const dir = path.join(jobs, j.name);
      const worktree = fs.existsSync(path.join(jobs, `wt-${j.name}`));
      const touched_at = newestMtime(dir);
      // isDirectory() is false for a symlink, so a link to a repo's own node_modules is never followed.
      return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())
        .map((e) => ({ path: path.join(dir, e.name), job: j.name, name: e.name, worktree, touched_at }));
    });
  for (const d of pickJobPackages(jobDirs, jobProcs, now)) {
    const bytes = sizeOf(d.path);
    if (!DRY) fs.rmSync(d.path, { recursive: true, force: true });
    freed += bytes; log.push(`${DRY ? "would remove" : "removed"} job packages ${d.job}/${d.name} (${(bytes / 1e9).toFixed(2)} GB)`);
  }

  const spaceNow = freeGb();
  if (spaceNow >= PACKAGE_CACHE_GB) log.push(`package caches kept: ${spaceNow.toFixed(1)} GB free, emptied only under ${PACKAGE_CACHE_GB}`);
  else if (!DRY) {
    log.push(`npm cache: ${sh("npm", ["cache", "clean", "--force"])}`);
    log.push(`pip cache: ${sh("pip3", ["cache", "purge"])}`);
    log.push(`brew cleanup: ${sh("/opt/homebrew/bin/brew", ["cleanup", "-s"])}`);
  }
  const after = freeGb();
  const cleaned = Number.isFinite(after - before) ? Math.max(after - before, freed / 1e9) : freed / 1e9;
  log.push(`free space: ${before.toFixed(1)} GB before, ${after.toFixed(1)} GB after; cleaned ${cleaned.toFixed(1)} GB`);
  const trashGb = trashBytes() / 1e9;
  log.push(`census: free ${after.toFixed(1)} GB; swap ${swapLine()}; Trash ${Number.isFinite(trashGb) ? `${trashGb.toFixed(1)} GB` : "not read"}`);
  const logDir = path.join(HOME, ".boss-os", "mac-cleanup");
  fs.mkdirSync(logDir, { recursive: true });
  const notice = spaceNotice(after, trashGb);
  const today = new Date(now).toISOString().slice(0, 10);
  const stamp = path.join(logDir, "notified-on");
  if (notice && !DRY) {
    let last = ""; try { last = fs.readFileSync(stamp, "utf8").trim(); } catch { /* never */ }
    if (last === today) log.push(`notification already shown today: ${notice}`);
    else {
      const said = await showSpaceNotice(notice, today);
      if (said.shown) fs.writeFileSync(stamp, `${today}\n`);
      log.push(said.line);
    }
  }
  fs.writeFileSync(path.join(logDir, `${new Date(now).toISOString().slice(0, 10)}.log`), `${log.join("\n")}\n`);
  for (const l of log) console.log(l);

  const removed = log.filter((l) => /^(removed|would remove|moved|would move|would archive) /.test(l)).length;
  // Sized only when the disk is low: the line below is null otherwise, and du over ~/GitHub is slow.
  const big = after >= LOW_GB ? [] : ["Library/Caches", "GitHub", "Library/Developer", "Downloads"].map((d) => ({ d, b: sizeOf(path.join(HOME, d)) })).sort((a, b) => b.b - a.b).slice(0, 3).map((x) => `${x.d.split("/").pop()} ${Math.round(x.b / 1e9)} GB`);
  const line = lowDiskLine(after, cleaned, big, trashGb);
  /*
   * ON THE UPDATES PAGE, NEVER AN EMAIL (owner, 7 Nov 2026: "Mac disk: N GB free" every day said
   * "nothing to decide"; the team fixes disk, she does not). One row a day on ☰ More → Updates,
   * counted in the morning email's one Updates line.
   */
  if (line && !DRY) {
    const r = await postUpdate({ key: `mac-disk:${today}`, from_name: "Simone", subject: `Mac disk: ${Math.round(after)} GB free`, body: line });
    if (!r.ok) { console.error(`NAMED STOP [UPDATE_REFUSED] the low-disk line did not reach the Updates page: ${r.error}`); process.exit(9); }
    console.log(`UPDATES: 1 (${r.already ? "already on the Updates page today" : "on the Updates page"})`);
  }
  const { owed } = cleanupOwed(log);
  console.log(owedLines(owed, "items removed", "nothing old enough to clear was found"));
  console.log(censusOutput({ removed, cleanedGb: cleaned, freeGb: after }));
}

/**
 * The run's census as duty-run.sh reads it (`OUTPUT <n> <metric>`, the last one printed). Every run
 * prints it: a healthy day with nothing removed is still a census taken, never a stop (16 Nov 2026: eight
 * days logged NO_OUTPUT_LINE because only the low-disk Updates row printed one). Pure.
 */
export function censusOutput({ removed, cleanedGb, freeGb }) {
  const gb = (n) => (Number.isFinite(n) ? `${n.toFixed(1)} GB` : "not read");
  return `OUTPUT ${Math.max(0, Math.trunc(removed) || 0)} items removed (cleaned ${gb(cleanedGb)}, ${gb(freeGb)} free)`;
}

/**
 * What this run owed, from its own log: every item it removed plus every one it tried and had to keep. A part
 * it could not read (so nothing there was looked at) leaves the count unknown (null), never zero. Pure.
 */
export function cleanupOwed(log) {
  if (log.some((l) => /not read.*; no /.test(l))) return { owed: null };
  return { owed: log.filter((l) => /^(removed|would remove|moved|would move|would archive|kept) /.test(l)).length };
}

/** Post one Updates-page row to Boss OS (passcode from the vault). `{ ok, already?, error? }`. */
export async function postUpdate(body, { fetchImpl = fetch, origin = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com" } = {}) {
  if (!process.env.BOSS_PASSCODE) return { ok: false, error: "NO_PASSCODE: run through the vault (npm run mac:cleanup)" };
  const u = await fetchImpl(`${origin}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }) }).catch((e) => ({ ok: false, status: String(e?.message ?? e) }));
  if (!u.ok) return { ok: false, error: `unlock refused (${u.status})` };
  const cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
  const r = await fetchImpl(`${origin}/api/boss/task-notices/update`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }).catch((e) => ({ ok: false, status: String(e?.message ?? e) }));
  if (!r.ok) return { ok: false, error: `the Updates page refused it (${r.status})` };
  const j = await r.json().catch(() => ({}));
  return { ok: true, already: Boolean(j?.data?.already) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
}
