#!/usr/bin/env node
/**
 * NOELLE'S GITHUB BROKER (24 Nov 2026, the owner's words: "u do it why do u need me for any of this?"). Noelle's run
 * holds no GitHub credential at all: inside her sandbox git and gh are logged out. Her two GitHub verbs run here,
 * outside the sandbox, sent by her broker client over the broker's socket (scripts/ops/noelle-broker.mjs).
 *
 * FROM A FORK (29 Nov 2026, the owner's approved plan, step 6; the hostile review's F4): she contributes like an
 * outsider. Her branch is pushed to the machine account's FORK of the repo (NOELLE_MACHINE_LOGIN, token
 * GITHUB_NOELLE_MACHINE_PAT, both in the vault; that account holds no rights on seq23) and the PR is opened from
 * the fork. GitHub gives a fork's PR runs no secrets and a read-only token whatever its workflow asks, so no repo
 * secret has to move and a workflow she writes cannot push to main or approve itself. The Mac's own gh login only
 * labels her PR and lets its fork runs start (a first-time contributor's runs wait for approval).
 *
 *   push-branch <repo> <branch>                  her branch noelle/<...> to <machine>/<repo>, never forced
 *   open-pr <repo> <branch> <title> <bodyfile>   a PR into seq23/<repo> main from <machine>:<branch>, never a draft
 *
 * Nothing else: no merge, approve, API passthrough, secret, settings or delete verb. Landing stays land-after only.
 *
 * What it refuses (exit 2, a NAMED STOP she reads): a repo that is not exactly one of HER_REPOS (a URL, an owner,
 * another business's repo); a branch that is not noelle/<safe segments> (main, master, refs/…, a refspec with ":",
 * a "+" force, "..", "@{", a ".lock" end); a repository whose main does not require a PR while the machine account
 * can write to it (4 Dec 2026: with no write access, her fork's PR is the only way in), that lets Actions approve
 * PRs, or (search-loop) whose release tags are not locked; no machine account yet (NAMED STOP [MACHINE_ACCOUNT]); a body file
 * outside ~/Work/noelle and her run folder; a 4th PR in
 * one run. What it never reports as done (exit 3): gh logged out, the network down, a rejected push, a push whose
 * sha GitHub does not show, a PR whose URL or state it cannot read back.
 *
 * How the push stays hers: her clone's config and hooks are never run. The branch is fetched (git upload-pack, which
 * git keeps safe to run on an untrusted repository) into a mirror this broker owns, ~/.boss-os/noelle/push/<repo>.git,
 * and pushed from there to a fixed https URL with only gh's credential helper and no other config (system, global
 * and hooks are all off). gh and git get their arguments as an array (execFile), never through a shell, and every
 * value she gives goes in after a flag's "=", so a title like "--base main" is a title.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CLIENT_FOOTERS, HER_REPOS, MAX_PRS, OWN_FOOTERS, noGoHits } from "./noelle-guard.mjs";

export const BODY_MAX = 60000;
export const TITLE_MAX = 256; // GitHub's own limit

class Stop extends Error {
  constructor(code, why, exit) { super(`NAMED STOP [${code}] ${why}`); this.code = code; this.exit = exit; }
}
const refuse = (code, why) => { throw new Stop(code, why, 2); };
const unsure = (code, why) => { throw new Stop(code, why, 3); };

/** The repo she names must be exactly one of hers: no owner, no URL, no path. */
export function checkRepo(repo) {
  const r = String(repo ?? "");
  if (!HER_REPOS.includes(r)) refuse("OTHER_BUSINESS_REPO", `"${r.slice(0, 80)}" is not one of your businesses' repos (give the bare name: ${HER_REPOS.join(", ")})`);
  return r;
}

/** noelle/<segments>, each segment letters, digits, ".", "_" or "-", never "." first or ".lock" last. */
export function checkBranch(branch) {
  const b = String(branch ?? "");
  const segs = b.split("/");
  const ok = b.length <= 100 && segs.length >= 2 && segs[0] === "noelle"
    && segs.slice(1).every((s) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(s) && !s.endsWith(".lock") && !s.endsWith(".") && !s.includes(".."));
  if (!ok) refuse("BRANCH_SHAPE", `"${b.slice(0, 80)}" is not a branch of yours: noelle/<name>, letters, digits, ".", "_" and "-" only (never main, master, refs/, ":", "+" or "..")`);
  return b;
}

const realOr = (p) => { try { return realpathSync(p); } catch { return p; } };

/** A file she names, resolved through every link, lies in her home or a run folder; read once, here. */
export function readHerFile(file, env = process.env) {
  const real = (() => { try { return realpathSync(resolve(env.NOELLE_CALLER_CWD ?? process.cwd(), String(file ?? ""))); } catch { return null; } })();
  // From the broker (noelle-broker.mjs) the file is its copy of her bytes, in an inbox only the broker can touch:
  // NOELLE_FILE_ROOTS is then the ONLY root, so no path of hers is read here at all (#F9, 29 Nov 2026).
  const roots = (env.NOELLE_FILE_ROOTS ? [env.NOELLE_FILE_ROOTS] : [env.NOELLE_HOME ?? join(homedir(), "Work", "noelle"), env.NOELLE_RUNS ?? join(homedir(), ".boss-os", "noelle", "runs")]).map(realOr);
  if (!real || !roots.some((r) => real.startsWith(`${r}/`))) refuse("BODY_PATH", "the PR body file must be in ~/Work/noelle or your run folder");
  const st = statSync(real);
  if (!st.isFile() || st.size > BODY_MAX) refuse("BODY_SHAPE", `the PR body file must be a file of at most ${BODY_MAX} bytes`);
  return readFileSync(real, "utf8");
}

function runner(opts) {
  const env = {
    PATH: opts.env?.PATH ?? process.env.PATH ?? "/opt/homebrew/bin:/usr/bin:/bin",
    HOME: opts.env?.HOME ?? process.env.HOME ?? homedir(),
    TMPDIR: opts.env?.TMPDIR ?? process.env.TMPDIR ?? "/tmp",
    ...(opts.env?.HTTPS_PROXY ? { HTTPS_PROXY: opts.env.HTTPS_PROXY } : {}),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1",
  };
  if (process.env.USER) env.USER = process.env.USER;
  const run = (cmd, args, { input, cwd, env: more } = {}) => {
    try {
      return { ok: true, out: execFileSync(cmd, args, { env: more ? { ...env, ...more } : env, cwd: cwd ?? env.TMPDIR, input: input ?? "", encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 120000 }) };
    } catch (e) {
      return { ok: false, out: String(e.stdout ?? ""), err: String(e.stderr ?? e.message ?? "").trim().split("\n").slice(-2).join(" ").slice(0, 300) };
    }
  };
  return run;
}

function ghLoggedIn(run) {
  const r = run("gh", ["auth", "status", "--hostname", "github.com"]);
  if (!r.ok) unsure("NOELLE_GH_LOGGED_OUT", `the Mac's gh login could not be confirmed (${r.err || "no answer"}); nothing was pushed or opened`);
}

/** The machine account she contributes from: its login and token, from the vault. Missing → a named stop. */
export function machine(env = process.env) {
  const login = String(env.NOELLE_MACHINE_LOGIN ?? "").trim();
  const token = String(env.GITHUB_NOELLE_MACHINE_PAT ?? "").trim();
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(login) || !token) {
    refuse("MACHINE_ACCOUNT", "Noelle's GitHub machine account is not set up yet (vault NOELLE_MACHINE_LOGIN and GITHUB_NOELLE_MACHINE_PAT); Sequoia signs it up once, then her PRs come from its forks");
  }
  if (login.toLowerCase() === "seq23") refuse("MACHINE_ACCOUNT", "the machine account must not be the owner's own account");
  return { login, token };
}

/** git's credential for the fork, given through the environment only (never argv, which other processes can read). */
export function forkAuthEnv(token) {
  return { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader", GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}` };
}

/**
 * Before a push or PR: the repo holds against any fork (29 Nov 2026). main requires a pull request (a ruleset or
 * classic protection), GitHub Actions may not approve PRs, search-loop's v* tags are locked, and the machine
 * account's fork exists and really is a fork of seq23/<repo> (made here on first use). Anything unread is a refusal.
 */
export function requireIsolation(repo, opts, run, m = opts.directPush ? null : machine(opts.env ?? process.env)) {
  const stop = (why) => refuse("REPO_SETTINGS", `seq23/${repo}: ${why}`);
  const api = (path, more = {}) => {
    const result = run("gh", ["api", path], more);
    if (!result.ok) return null;
    try { return JSON.parse(result.out); } catch { return null; }
  };
  const rules = api(`repos/seq23/${repo}/rules/branches/main`);
  if (!Array.isArray(rules)) stop("could not read main's rules");
  const asMachine = { env: { GH_TOKEN: m?.token } };
  if (!rules.some((rule) => rule.type === "pull_request")) {
    // FORK-ONLY (4 Dec 2026): GitHub refuses the Actions app as a ruleset bypass on a personal-account repo (422),
    // so a pull-request rule on main stops every bot that publishes there (creator-studios' receipts job, GH013,
    // 3 Dec). For a fork-only caller (Noelle) the wall the rule stood for is read directly instead: the machine
    // account she contributes from cannot write to seq23/<repo> at all, so a PR from its fork is the only way
    // in and land-after the only way to main. Unread is a refusal.
    const own = opts.forkOnly ? api(`repos/seq23/${repo}`, asMachine) : null;
    const p = own?.permissions;
    const cannotWrite = p && typeof p === "object" && p.push === false && p.maintain === false && p.admin === false;
    if (!cannotWrite) stop(opts.forkOnly && p
      ? `main has no pull-request rule and the machine account ${m.login} can write to it; take its write access away or add the rule`
      : "main must require a pull request (a ruleset), so no branch can push to it");
  }
  const wf = api(`repos/seq23/${repo}/actions/permissions/workflow`);
  if (!wf || wf.can_approve_pull_request_reviews !== false) stop("GitHub Actions must not be allowed to approve pull requests");
  if (repo === "search-loop") {
    const sets = api(`repos/seq23/${repo}/rulesets?includes_parents=true`);
    if (!Array.isArray(sets) || !sets.some((r) => r.target === "tag" && r.enforcement === "active")) stop("its v* release tags must be locked by an active tag ruleset (every grid site runs @v1)");
  }
  // Simone's broker pushes its own branch straight to seq23/<repo> and never uses a fork. Asking her for one refused
  // five finished repairs on 27 Dec 2026. Every wall above still holds for her.
  if (opts.directPush) return;
  let fork = api(`repos/${m.login}/${repo}`, asMachine);
  if (!fork) {
    const made = run("gh", ["api", "--method", "POST", `repos/seq23/${repo}/forks`, "-F", "default_branch_only=true"], asMachine);
    if (!made.ok) unsure("NOELLE_FORK_FAILED", `the machine account could not fork seq23/${repo} (${made.err})`);
    for (let i = 0; i < 10 && !fork; i++) { run("sleep", ["3"]); fork = api(`repos/${m.login}/${repo}`, asMachine); }
  }
  if (!fork || fork.fork !== true || fork.parent?.full_name !== `seq23/${repo}` || fork.owner?.login?.toLowerCase() !== m.login.toLowerCase()) {
    stop(`${m.login}/${repo} is not the machine account's fork of seq23/${repo}`);
  }
}

/**
 * Push her branch. opts (tests only; the wrapper never sets them): base, the GitHub URL root; mirrors, the mirror
 * folder; env, the PATH/HOME/proxy the child processes see. Returns the sha GitHub now shows.
 */
export function pushBranch(repo, branch, opts = {}) {
  const r = checkRepo(repo), b = checkBranch(branch);
  const env = opts.env ?? process.env;
  const run = runner(opts);
  const m = machine(env);
  ghLoggedIn(run);
  requireIsolation(r, { ...opts, forkOnly: true }, run, m);

  const home = env.NOELLE_HOME ?? join(homedir(), "Work", "noelle");
  const reposRoot = realOr(join(home, "repos"));
  const clone = join(home, "repos", r);
  const realClone = realOr(clone);
  if (!existsSync(clone) || !realClone.startsWith(`${reposRoot}/`)) refuse("CLONE_PATH", `your clone must be ~/Work/noelle/repos/${r} (git clone https://github.com/seq23/${r}.git there)`);
  const dotgit = join(realClone, ".git");
  let gst = null;
  try { gst = lstatSync(dotgit); } catch { gst = null; }
  if (!gst?.isDirectory()) refuse("CLONE_PATH", `~/Work/noelle/repos/${r}/.git must be the clone's own folder, not a link or a pointer file`);
  if (existsSync(join(dotgit, "objects", "info", "alternates"))) refuse("CLONE_PATH", "your clone borrows objects from another repository (objects/info/alternates); clone it fresh");

  const mirror = join(opts.mirrors ?? join(homedir(), ".boss-os", "noelle", "push"), `${r}.git`);
  const git = (args, more) => run("git", ["--git-dir", mirror, "-c", "core.hooksPath=/dev/null", ...args], more);
  const fork = `${opts.base ?? "https://github.com"}/${m.login}/${r}.git`;
  const auth = { env: forkAuthEnv(m.token) };
  if (!existsSync(join(mirror, "HEAD"))) {
    mkdirSync(mirror, { recursive: true });
    const i = run("git", ["init", "--quiet", "--bare", mirror]);
    if (!i.ok) unsure("NOELLE_PUSH_FAILED", `the push mirror could not be made (${i.err})`);
  }
  const url = `${opts.base ?? "https://github.com"}/seq23/${r}.git`;
  const head = git(["fetch", "--quiet", "--no-tags", url, "+HEAD:refs/noelle/base"]);
  if (!head.ok) unsure("NOELLE_PUSH_FAILED", `GitHub could not be reached for seq23/${r} (${head.err}); nothing was pushed`);
  const mine = git(["fetch", "--quiet", "--no-tags", `file://${realClone}`, `+refs/heads/${b}:refs/heads/${b}`]);
  if (!mine.ok) refuse("BRANCH_MISSING", `your clone has no branch ${b} to push (${mine.err})`);
  const sha = git(["rev-parse", "--verify", `refs/heads/${b}^{commit}`]).out.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) unsure("NOELLE_PUSH_FAILED", `the branch ${b} could not be read back`);
  const mb = git(["merge-base", "refs/noelle/base", sha]);
  if (!mb.ok) refuse("UNRELATED_HISTORY", `${b} does not share history with seq23/${r}`);
  // Her own repo's no-go paths (NO_GO_PATHS, sites.md): any file the branch adds, changes, deletes or renames there.
  const changed = git(["diff", "--name-only", "--no-renames", "-z", mb.out.trim(), sha]);
  if (!changed.ok) unsure("NOELLE_PUSH_FAILED", `the files ${b} changes could not be read (${changed.err}); nothing was pushed`);
  const hits = noGoHits(r, changed.out.split("\0").filter(Boolean));
  if (hits.length) refuse("FORBIDDEN_PATH", `${b} touches ${hits.slice(0, 5).join(", ")}${hits.length > 5 ? ` and ${hits.length - 5} more` : ""}, which you never change in seq23/${r} (scripts/ops/noelle/sites.md); nothing was pushed`);
  const push = git(["-c", "credential.helper=", "push", "--quiet", "--no-verify", "--porcelain", fork, `refs/heads/${b}:refs/heads/${b}`], auth);
  if (!push.ok) unsure("NOELLE_PUSH_FAILED", `GitHub refused or did not answer the push of ${b} to ${m.login}/${r} (${push.err}); a branch that moved on GitHub is never forced`);
  const seen = run("git", ["-c", "credential.helper=", "ls-remote", fork, `refs/heads/${b}`], auth);
  const there = seen.ok ? seen.out.split(/\s+/)[0] : "";
  if (there !== sha) unsure("NOELLE_PUSH_UNPROVEN", `GitHub shows ${there || "nothing"} for ${b}, not ${sha.slice(0, 12)}; treat it as not pushed`);
  return sha;
}

function guardState(dir) {
  try { return JSON.parse(readFileSync(join(dir, "run.json"), "utf8")); } catch { return null; }
}

/** A fork PR's runs wait for approval (first-time contributor); approve the ones waiting on this PR's head. Best effort. */
export function approveForkRuns(repo, number, run) {
  const head = run("gh", ["pr", "view", String(number), `--repo=seq23/${repo}`, "--json", "headRefOid", "-q", ".headRefOid"]);
  const sha = head.ok ? head.out.trim() : "";
  if (!/^[0-9a-f]{40}$/.test(sha)) return 0;
  let n = 0;
  for (let i = 0; i < 6; i++) {
    const list = run("gh", ["api", `repos/seq23/${repo}/actions/runs?head_sha=${sha}&status=action_required`, "-q", ".workflow_runs[].id"]);
    const ids = list.ok ? list.out.split(/\s+/).filter((x) => /^\d+$/.test(x)) : [];
    for (const id of ids) if (run("gh", ["api", "--method", "POST", `repos/seq23/${repo}/actions/runs/${id}/approve`]).ok) n++;
    if (ids.length) break;
    run("sleep", ["5"]);
  }
  return n;
}

/** Open her PR. opts as pushBranch, plus guardDir. Returns the PR's URL. */
export function openPr(repo, branch, title, bodyFile, opts = {}) {
  const r = checkRepo(repo), b = checkBranch(branch);
  const env = opts.env ?? process.env;
  const t = String(title ?? "");
  if (!t.trim() || t.length > TITLE_MAX || /[\0-\x1f\x7f]/.test(t)) refuse("TITLE_SHAPE", `a PR title is one line of 1 to ${TITLE_MAX} characters`);
  const body = readHerFile(bodyFile, env).split(/\r?\n/)
    .filter((line) => !/^[\s>*_-]*(?:ship-ready|launch-ready|owner override)\s*:/i.test(line)).join("\n")
    // A client site's rule reaches every reviewer by code, never by Noelle's own words (sites.md, "Client sites").
    + (Object.hasOwn(CLIENT_FOOTERS, r) ? `\n\n---\n${CLIENT_FOOTERS[r]}\n` : "")
    // Her own site's no-go paths (sites.md, "We Keep You Spry") reach the reviewer the same way.
    + (Object.hasOwn(OWN_FOOTERS, r) ? `\n\n---\n${OWN_FOOTERS[r]}\n` : "")
    // The playbook version her broker checked (phase 3 receipts): the PR says which playbook it came from.
    + (/^pb:[a-z0-9-]{1,60}:[0-9a-f]{12}$/.test(String(env.NOELLE_PLAYBOOK ?? "")) ? `\n\nPlaybook: ${env.NOELLE_PLAYBOOK}\n` : "");
  const gdir = opts.guardDir ?? env.NOELLE_GUARD_DIR ?? join(homedir(), ".boss-os", "noelle", "guard");
  const lock = join(gdir, "open-pr.lock");
  try { writeFileSync(lock, "", { flag: "wx" }); }
  catch { unsure("GUARD_BUSY", "the broker cannot reserve a PR slot; try once the current request finishes"); }
  try {
    const st = guardState(gdir);
    if (!st) unsure("GUARD_UNREAD", "her run's PR count could not be read; no PR was opened");
    if ((st.prs ?? 0) >= MAX_PRS) refuse("PR_CAP", `${MAX_PRS} PRs is the most in one run; write the rest into your handoff`);
    const run = runner(opts);
    const m = machine(env);
    ghLoggedIn(run);
    requireIsolation(r, { ...opts, forkOnly: true }, run, m);

    // Opened BY the machine account (its token), FROM its fork: a cross-repository PR.
    const made = run("gh", ["pr", "create", `--repo=seq23/${r}`, "--base=main", `--head=${m.login}:${b}`, `--title=${t}`, "--body-file=-"], { input: body, env: { GH_TOKEN: m.token } });
    const url = made.ok ? (made.out.match(/https:\/\/github\.com\/\S+/)?.[0] ?? "") : "";
    const prefix = `https://github.com/seq23/${r}/pull/`;
    const number = url.startsWith(prefix) ? url.slice(prefix.length) : "";
    if (!/^[1-9]\d*$/.test(number)) unsure("NOELLE_PR_FAILED", `the PR from ${b} was not opened (${made.err || "no URL came back"})`);
    // Count an acknowledged creation even when the read-back fails. A retry cannot open a fourth PR.
    writeFileSync(join(gdir, "run.json"), JSON.stringify({ ...st, prs: (st.prs ?? 0) + 1 }));
    // The owner's login labels it for review (the machine account cannot label seq23's PRs) and lets its fork runs
    // start: they run with no secrets and a read-only token, so approving them hands her nothing.
    run("gh", ["pr", "edit", url, "--add-label=review-required"]);
    approveForkRuns(r, number, run);
    const view = run("gh", ["pr", "view", url, "--json", "isDraft,headRefName,baseRefName,state,labels,isCrossRepository,headRepositoryOwner"]);
    let pr = null;
    try { pr = JSON.parse(view.out); } catch { pr = null; }
    if (!view.ok || !pr || pr.isDraft !== false || pr.headRefName !== b || pr.baseRefName !== "main" || pr.isCrossRepository !== true
      || pr.headRepositoryOwner?.login?.toLowerCase() !== m.login.toLowerCase()
      || pr.state !== "OPEN" || !pr.labels?.some((label) => label.name === "review-required")) {
      unsure("NOELLE_PR_UNPROVEN", `${url} could not be confirmed open from ${m.login}'s fork, targeting main, and labeled review-required`);
    }
    const owned = join(gdir, "opened", r);
    mkdirSync(owned, { recursive: true });
    writeFileSync(join(owned, number), b, { flag: "wx" });
    return url;
  } finally {
    unlinkSync(lock);
  }
}

/** Internal to the land-after wrapper. Only persistent broker receipts grant merge eligibility. */
export function checkLand(repo, number, opts = {}) {
  const r = checkRepo(repo);
  if (!/^[1-9][0-9]{0,5}$/.test(number ?? "")) refuse("LAND_SHAPE", "give the pull request number");
  const env = opts.env ?? process.env;
  const gdir = opts.guardDir ?? env.NOELLE_GUARD_DIR ?? join(homedir(), ".boss-os", "noelle", "guard");
  let branch;
  try { branch = readFileSync(join(gdir, "opened", r, number), "utf8"); }
  catch { refuse("PR_NOT_OWNED", `the broker has no opening receipt for seq23/${r}#${number}`); }
  const m = machine(env);
  const run = runner(opts);
  const result = run("gh", ["pr", "view", number, `--repo=seq23/${r}`, "--json", "headRefName,baseRefName,isCrossRepository,headRepositoryOwner,state"]);
  let pr;
  try { pr = JSON.parse(result.out); } catch { pr = null; }
  if (!result.ok || !pr) unsure("NOELLE_PR_UNPROVEN", "could not confirm the pull request on GitHub");
  if (pr.headRefName !== checkBranch(branch) || pr.baseRefName !== "main" || pr.isCrossRepository !== true
    || pr.headRepositoryOwner?.login?.toLowerCase() !== m.login.toLowerCase() || pr.state !== "OPEN") {
    refuse("PR_NOT_OWNED", "the open PR no longer matches the broker receipt (her branch, from the machine account's fork, into main)");
  }
  approveForkRuns(r, number, run); // a push after the PR opened makes new runs that wait too
}

export const USAGE = "usage: noelle-tool push-branch <repo> <noelle/branch> | open-pr <repo> <noelle/branch> <title> <bodyfile>";

/** The CLI: exactly the two verbs and their exact argument counts. Returns the exit code. */
export function cli(argv, opts = {}) {
  const [verb, ...a] = argv;
  try {
    if (verb === "check-land" && a.length === 2) {
      checkLand(a[0], a[1], opts);
      console.log(`OUTPUT verified opening receipt seq23/${a[0]}#${a[1]}`);
      return 0;
    }
    if (verb === "push-branch" && a.length === 2) {
      const sha = pushBranch(a[0], a[1], opts);
      console.log(`OUTPUT push-branch seq23/${a[0]} ${a[1]} ${sha}`);
      return 0;
    }
    if (verb === "open-pr" && a.length === 4) {
      console.log(`OUTPUT open-pr ${openPr(a[0], a[1], a[2], a[3], opts)}`);
      return 0;
    }
    console.error(USAGE);
    return 2;
  } catch (e) {
    console.log(e instanceof Stop ? e.message : `NAMED STOP [NOELLE_GITHUB_FAILED] ${String(e?.message ?? e).slice(0, 300)}`);
    console.log("OUTPUT 0");
    return e instanceof Stop ? e.exit : 3;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(cli(process.argv.slice(2)));
