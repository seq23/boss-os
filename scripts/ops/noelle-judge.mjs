/*
 * MAY NOELLE LAND THIS HEAD ALONE? (owner, 27 Dec 2026: "she should be a full agent like simone and walker and
 * wren"). Simone's judge (lib/agent-land-judge.mjs) reads the body, the paths and the diff; this adds what only
 * Noelle has: her switch, her repositories (never a client's, never a paused or unknown business's, never the
 * engine every site shares) and a site whose page publishing is held. Her broker asks it when a pull request is
 * opened (label it for review or not) and again when she asks to land it (noelle-ship.mjs land). Every answer that
 * is not a clean yes is a no.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUSINESS_MAP, statusOf } from "../../src/shared/boss/businessMap.mjs";
import { readSettings } from "../../src/shared/boss/switches/pages.mjs";
import { bodyStop, changedFiles, isCodeTest, judgeDiffNow, readVerdict } from "./lib/agent-land-judge.mjs";
import { CLIENT_FOOTERS, HER_REPOS, REPO_BUSINESS } from "./noelle-guard.mjs";

const SHA = /^[0-9a-f]{40}$/;
/** A site's search settings file, the one that holds or releases its page publishing (switches/pages.mjs). */
const SETTINGS_FILE = /^search-loop[\w.-]*\.config\.json$/;
const failure = (code, why) => ({ ok: false, code, why });

/** What refuses before any diff is read: her switch and whose repository it is. Null when neither does. */
export function noelleStop(repo, map = BUSINESS_MAP) {
  let on;
  try { on = statusOf("Noelle", map); } catch { return failure("NOELLE_UNREAD", "the business map could not be read"); }
  if (on !== "live") return failure("NOELLE_OFF", `Noelle is ${on} on the business map`);
  if (!HER_REPOS.includes(repo) || !Object.hasOwn(REPO_BUSINESS, repo)) return failure("NOELLE_REPO_UNKNOWN", "not one of her repositories");
  if (Object.hasOwn(CLIENT_FOOTERS, repo)) return failure("NOELLE_CLIENT_REPO", "a client's site: a reviewer or Sequoia lands it");
  for (const key of REPO_BUSINESS[repo]) {
    if (key === "*") return failure("NOELLE_SHARED_REPO", "it serves every site: a reviewer or Sequoia lands it");
    const status = statusOf(key, map);
    if (status !== "live") return failure("NOELLE_NOT_LIVE_BUSINESS", `${key} is ${status} on the business map`);
  }
  return null;
}

/** Main's own settings files: null when no site's publishing is held. Asked only for a head that adds a file. */
function holdStop(git) {
  for (const file of git(["ls-tree", "--name-only", "refs/heads/main"]).split("\n").filter((name) => SETTINGS_FILE.test(name))) {
    const sites = readSettings(git(["show", `refs/heads/main:${file}`]));
    if (!sites) return failure("NOELLE_HOLD_UNREAD", `${file} could not be read, so whether publishing is held is unknown`);
    if (Object.values(sites).some((state) => state !== "on")) return failure("NOELLE_PUBLISHING_HELD", `page publishing is held in ${file}`);
  }
  return null;
}

/**
 * The whole answer for one head. `git` takes git's arguments and runs them in an empty folder of the caller's.
 * {ok: true, reads} or a refusal {ok: false, code, why}.
 */
export function judgeHead({ repo, number, head, title = "", body = "", labels = [] }, { git, map = BUSINESS_MAP, verdictOf = readVerdict } = {}) {
  const stopped = noelleStop(repo, map) ?? bodyStop({ labels, body });
  if (stopped) return stopped;
  if (!SHA.test(head ?? "")) return failure("GITHUB_COULD_NOT_CHECK", "no head sha");
  let files, diff;
  try {
    git(["init", "--bare", "--quiet"]);
    git(["fetch", "--no-tags", `https://github.com/seq23/${repo}.git`, "refs/heads/main:refs/heads/main", `refs/pull/${number}/head:refs/heads/pr`]);
    if (git(["rev-parse", "refs/heads/pr"]).trim() !== head) return failure("GITHUB_HEAD_CHANGED", "its head moved");
    const base = git(["merge-base", "refs/heads/main", head]).trim();
    if (!SHA.test(base)) return failure("GITHUB_COULD_NOT_CHECK", "no merge base");
    const commits = git(["rev-list", `${base}..${head}`]).split("\n").filter(Boolean);
    if (!commits.length || commits.length > 20) return failure("LAND_NEEDS_REVIEW", "it holds no commit, or more than 20");
    files = changedFiles(git(["diff", "--no-renames", "--name-status", "-z", base, head]));
    // A publishing hold stops what ADDS to a site. An edit to what is there, a typo on a held site, still lands.
    const held = files?.some(({ status, path }) => status === "A" && !isCodeTest(path)) ? holdStop(git) : null;
    if (held) return held;
    diff = git(["diff", "--no-renames", base, head]);
  } catch { return failure("GITHUB_COULD_NOT_CHECK", "the diff could not be fetched"); }
  if (files?.some(({ path }) => SETTINGS_FILE.test(path))) return failure("LAND_NEEDS_REVIEW", "it changes a site's publishing settings");
  return judgeDiffNow({ repo, title, body, files, diff }, { verdictOf });
}

/** judgeHead in an empty folder of its own, with git that reads no one's config or login. The folder is removed. */
export function judgeInClone(pr, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "noelle-judge-"));
  const env = { HOME: dir, PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
  const git = opts.git ?? ((args) => execFileSync("git", args, { cwd: dir, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 120_000, stdio: ["ignore", "pipe", "ignore"] }));
  try { return judgeHead(pr, { ...opts, git }); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}
